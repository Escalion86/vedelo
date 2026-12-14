import Events from '@models/Events'
import Services from '@models/Services'
import Transactions from '@models/Transactions'
import { getEventCardTitle } from '@helpers/eventCardTitle.mjs'
import { getEventCloseSuggestionState } from '@helpers/eventCloseSuggestion'
import {
  hasAllocations,
  transactionEventFilter,
  transactionsForEvent,
} from '@helpers/transactionAllocations.mjs'

const isId = (id) => typeof id === 'string' && /^[a-f\d]{24}$/i.test(id)
const isVersion = (value) => Number.isSafeInteger(value) && value > 0

// В этом режиме меняется только статус. Поля работы и суммы берём из БД.
export const isCloseAfterPaymentRequest = (body, id) => {
  const guard = body.afterPayment
  return (
    isId(id) &&
    body.status === 'closed' &&
    (body._id === undefined || body._id === id) &&
    Object.keys(body).every((key) => ['_id', 'status', 'afterPayment'].includes(key)) &&
    isId(guard?.paymentId) &&
    isVersion(guard.paymentSyncVersion) &&
    isVersion(guard.eventSyncVersion) &&
    Object.keys(guard).length === 3
  )
}

const paymentsFor = (tenantId, ids) =>
  Transactions.find({ tenantId, ...transactionEventFilter(ids) })
    .select('eventId allocations clientId type amount category paymentMethod syncVersion')
    .lean()

const findPayment = (payments, paymentId, version) =>
  payments.find((item) =>
    String(item._id) === paymentId.toLowerCase() &&
    (item.syncVersion ?? 1) === version &&
    !item.eventId && item.clientId &&
    item.type === 'income' && item.paymentMethod !== 'obligation' &&
    hasAllocations(item) && item.allocations.length >= 2
  )

const eligible = (event, payment, payments, now) => {
  if (
    event.status !== 'active' ||
    String(event.clientId) !== String(payment.clientId) ||
    event.additionalEvents?.some((item) => item && !item.done)
  ) return false
  const rows = transactionsForEvent(payments, event._id)
  if (!rows.some((row) => String(row._id) === String(payment._id) && row.amount > 0))
    return false
  return getEventCloseSuggestionState(event, rows, now).shouldSuggestClosing
}

export async function canCloseAfterPayment(tenantId, event, guard) {
  if ((event.syncVersion ?? 1) !== guard.eventSyncVersion) return false
  const payments = await paymentsFor(tenantId, event._id)
  const payment = findPayment(payments, guard.paymentId, guard.paymentSyncVersion)
  return Boolean(payment && eligible(event, payment, payments, new Date()))
}

export async function getPaymentCloseCandidates(tenantId, id, version) {
  if (!isId(id) || !isVersion(version))
    return { status: 400, error: 'Укажите платёж и его версию.' }
  const source = await Transactions.findOne({ tenantId, _id: id })
    .select('allocations.eventId syncVersion')
    .lean()
  if (!source) return { status: 404, error: 'Платёж не найден.' }
  const changed = { status: 409, error: 'Распределение изменилось. Обновите платёж.' }
  if (!hasAllocations(source) || (source.syncVersion ?? 1) !== version) return changed

  // Порядок строк соответствует распределению. Выборки ограничены работами
  // из найденной транзакции, включая те, которых нет в кэше клиента.
  const ids = [...new Set(source.allocations.map((part) => String(part.eventId)))]
  const [events, payments] = await Promise.all([
    Events.find({ tenantId, _id: { $in: ids }, status: 'active' })
      .select('status eventType servicesIds eventDate dateEnd contractSum isByContract clientId additionalEvents.done syncVersion')
      .lean(),
    paymentsFor(tenantId, { $in: ids }),
  ])
  const payment = findPayment(payments, id, version)
  if (!payment) return changed
  const now = new Date()
  const byId = new Map(events.map((event) => [String(event._id), event]))
  const candidates = ids
    .map((key) => byId.get(key))
    .filter((event) => event && eligible(event, payment, payments, now))
  const serviceIds = candidates.flatMap((event) => event.servicesIds || [])
  const services = serviceIds.length
    ? await Services.find({ tenantId, _id: { $in: serviceIds } }).select('title').lean()
    : []
  const titles = services.map((service) => ({ ...service, _id: String(service._id) }))
  return {
    data: candidates.map((event) => ({
      _id: String(event._id),
      title: getEventCardTitle({
        eventType: event.eventType,
        servicesIds: (event.servicesIds || []).map(String),
      }, titles),
      eventDate: event.eventDate ?? null,
      dateEnd: event.dateEnd ?? null,
      syncVersion: event.syncVersion ?? 1,
    })),
  }
}
