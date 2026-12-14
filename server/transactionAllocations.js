import { createHash } from 'node:crypto'
import Clients from '@models/Clients'
import Events from '@models/Events'
import OzonPayOrders from '@models/OzonPayOrders'
import Transactions from '@models/Transactions'
import { hasAllocations, toKopecks } from '@helpers/transactionAllocations.mjs'

const paymentMethods = new Set(['transfer', 'account', 'cash', 'barter'])
const categories = new Set(['deposit', 'final_payment'])
const idOf = (value) =>
  typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)
    ? value.toLowerCase()
    : null
const invalid = (error, status = 400) => ({ error, status })

export const transactionConflict = () =>
  invalid('Транзакция изменилась. Обновите данные и повторите действие.', 409)

// Даже обычный платёж могли распределить из другой вкладки после чтения.
// У старых документов syncVersion может ещё не быть.
export const transactionWriteFilter = (tenantId, existing) => ({
  tenantId,
  _id: existing._id,
  syncVersion:
    existing.syncVersion === undefined
      ? { $exists: false }
      : existing.syncVersion,
})

const isAutomaticPayment = async (tenantId, existing) => {
  const { _id, eventId } = existing
  const depositId = createHash('sha256')
    .update(`deposit-received:${tenantId}:${eventId}`)
    .digest('hex')
    .slice(0, 24)
  return (
    String(_id) === depositId ||
    (await OzonPayOrders.exists({ tenantId, _id })) ||
    (await Transactions.exists({
      tenantId,
      _id,
      aiEditPaymentFingerprint: { $exists: true },
    }))
  )
}

// Только явный [] возвращает платёж к одной работе. Старый клиент,
// который не знает о поле allocations, не должен затереть распределение.
const parseAllocation = (body, existing) => {
  if (!Array.isArray(body.allocations))
    return invalid(
      'Откройте платёж целиком, чтобы изменить распределение.',
      409
    )
  const single = body.allocations.length === 0 && hasAllocations(existing)
  if (!single && (body.allocations.length < 2 || body.eventId != null))
    return invalid('Для распределения выберите хотя бы две разные работы.')
  const clientId = idOf(body.clientId)
  const total = toKopecks(body.amount)
  if (!clientId || !total || total < 0 || toKopecks(total / 100) !== total)
    return invalid(
      'Укажите клиента и положительную сумму платежа с точностью до копейки.'
    )
  if (body.type !== 'income' || !paymentMethods.has(body.paymentMethod))
    return invalid('Распределить можно только полученный платёж.')
  if (
    body.date != null &&
    (typeof body.date !== 'string' || !Number.isFinite(Date.parse(body.date)))
  )
    return invalid('Проверьте дату платежа.')
  if (body.comment != null && typeof body.comment !== 'string')
    return invalid('Проверьте комментарий к платежу.')

  const shares = new Map()
  let sum = 0
  for (const item of single ? [body] : body.allocations) {
    const eventId = idOf(item?.eventId)
    const amount = toKopecks(item?.amount)
    if (!eventId || shares.has(eventId))
      return invalid('Укажите каждую работу только один раз.')
    if (
      !amount ||
      amount < 0 ||
      toKopecks(amount / 100) !== amount ||
      !categories.has(item.category)
    )
      return invalid('Проверьте сумму и категорию каждой части платежа.')
    sum += amount
    shares.set(eventId, {
      eventId,
      amount: amount / 100,
      category: item.category,
    })
  }
  if (sum !== total)
    return invalid('Сумма всех частей должна совпадать с суммой платежа.')
  const fields = {
    clientId,
    amount: total / 100,
    type: 'income',
    paymentMethod: body.paymentMethod,
    eventId: single ? idOf(body.eventId) : null,
    category: single ? body.category : 'other',
  }
  if (!single) fields.allocations = [...shares.values()]
  return { fields, shares }
}

export async function prepareAllocationChange({
  tenantId,
  existing,
  body,
  deleting = false,
}) {
  const parsed = deleting
    ? { shares: new Map() }
    : parseAllocation(body, existing)
  if (parsed.error) return parsed
  const { shares, fields } = parsed
  if (existing && !hasAllocations(existing)) {
    if (
      existing.type !== 'income' ||
      (await isAutomaticPayment(tenantId, existing))
    )
      return invalid(
        'Для распределения выберите поступление, внесённое вручную.',
        409
      )
  }

  // Проверяем также исключённые строки, чтобы сохранить привязки чеков
  // и не дать убрать платёж из закрытой работы.
  const ids = new Set(shares.keys())
  if (existing?.eventId) ids.add(String(existing.eventId))
  for (const row of existing?.allocations ?? []) ids.add(String(row.eventId))
  const events = await Events.find({ tenantId, _id: { $in: [...ids] } })
    .select('status clientId documents.transactionId')
    .lean()
  if (events.length !== ids.size) return invalid('Работа не найдена.', 404)
  for (const event of events) {
    const share = shares.get(String(event._id))
    if (event.status === 'closed' || (share && event.status !== 'active'))
      return invalid(
        'Распределение доступно только для подтверждённых работ.',
        409
      )
    if (share && String(event.clientId) !== fields.clientId)
      return invalid('Выберите работы одного клиента.')
    if (
      existing &&
      (!share || fields.paymentMethod === 'barter') &&
      event.documents?.some((doc) => doc.transactionId === String(existing._id))
    )
      return invalid(
        'Сначала отвяжите чек от платежа в документах работы.',
        409
      )
  }
  if (!deleting && !(await Clients.exists({ tenantId, _id: fields.clientId })))
    return invalid('Клиент не найден.', 404)
  return { fields }
}
