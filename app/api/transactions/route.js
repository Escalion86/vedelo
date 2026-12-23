import { NextResponse } from 'next/server'
import Transactions from '@models/Transactions'
import Events from '@models/Events'
import Clients from '@models/Clients'
import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import { normalizeOptionalRelationId } from '@server/transactionsCore'
import { OBLIGATION_PAYMENT_METHOD } from '@helpers/transactionObligation'
import { recordActivityHistory } from '@server/activityHistory'
import { normalizeTransactionCategory as normalizeCategory } from '@helpers/transactionCategory.mjs'
import { transactionParticipant } from '@server/transactionParticipant.mjs'
import { transactionEventFilter } from '@helpers/transactionAllocations.mjs'
import { prepareAllocationChange } from '@server/transactionAllocations'
import {
  hasConcurrentAiFullPayment,
  isContractPaymentSlotConflict,
  nextContractPaymentSlots,
} from '@server/contractPaymentSlots'
import {
  prepareResourceCreation,
  withCreationErrors,
} from '@server/idempotentResourceCreation'

export const GET = async (req) => {
  const { tenantId } = await getRequestContext(req)
  if (!tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }
  await dbConnect()
  const { searchParams } = new URL(req.url)
  const eventIds = (searchParams.get('eventIds') || '')
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
  const clientId = (searchParams.get('clientId') || '').trim()
  const query = { tenantId }
  if (eventIds.length > 0)
    Object.assign(query, transactionEventFilter({ $in: eventIds }))
  if (clientId) query.clientId = clientId
  const transactions = await Transactions.find(query)
    .sort({ date: -1, createdAt: -1 })
    .lean()
  return NextResponse.json(
    { success: true, data: transactions },
    { status: 200 }
  )
}

export const POST = withCreationErrors(async (req) => {
  const context = await getRequestContext(req)
  const { tenantId } = context
  if (!tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }
  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return NextResponse.json(
      { success: false, error: 'Некорректный запрос' },
      { status: 400 }
    )
  await dbConnect()

  // Сначала проверяем повтор. После потери ответа работа уже могла закрыться
  // или пользователь мог исправить платёж на другом устройстве.
  const allocating = Object.hasOwn(body, 'allocations')
  const creation = allocating && body.requestId !== undefined
    ? await prepareResourceCreation({
        model: Transactions,
        kind: 'transaction-allocation',
        context,
        body,
        includeCreationStatus: true,
      })
    : null
  if (creation?.existing)
    return NextResponse.json({ success: true, data: creation.existing })

  const split = allocating
    ? await prepareAllocationChange({ tenantId, body })
    : null
  if (split?.error)
    return NextResponse.json(
      { success: false, error: split.error },
      { status: split.status }
    )

  const eventId = normalizeOptionalRelationId(body.eventId)
  const bodyClientId = normalizeOptionalRelationId(body.clientId)
  let event = null

  if (eventId) {
    event = await Events.findOne({ _id: eventId, tenantId }).lean()
    if (!event)
      return NextResponse.json(
        { success: false, error: 'Мероприятие не найдено' },
        { status: 404 }
      )
    if (event?.status === 'draft') {
      return NextResponse.json(
        { success: false, error: 'Транзакции недоступны для заявки' },
        { status: 400 }
      )
    }
  }

  const clientId = event?.clientId ? String(event.clientId) : bodyClientId

  if (clientId && !split) {
    const client = await Clients.findOne({ _id: clientId, tenantId }).lean()
    if (!client)
      return NextResponse.json(
        { success: false, error: 'Клиент не найден' },
        { status: 404 }
      )
  }

  const paymentMethod =
    body.paymentMethod &&
    [
      'transfer',
      'account',
      'cash',
      'barter',
      OBLIGATION_PAYMENT_METHOD,
    ].includes(body.paymentMethod)
      ? body.paymentMethod
      : 'transfer'

  const category = normalizeCategory(body.category)
  const participant = await transactionParticipant({
    tenantId, body, event, split, category, clients: Clients,
  })
  if (participant.error) return NextResponse.json(
    { success: false, error: participant.error }, { status: participant.status }
  )
  const draft = {
    tenantId,
    eventId,
    clientId,
    amount: Number(body.amount) || 0,
    type: body.type ?? 'expense',
    category,
    ...participant.fields,
    date: body.date ? new Date(body.date) : new Date(),
    comment: body.comment ?? '',
    paymentMethod,
    ...split?.fields,
  }
  const contractEventIds = split?.fields.allocations?.map(part => part.eventId) ?? (
    eventId && paymentMethod !== OBLIGATION_PAYMENT_METHOD && (
      (draft.type === 'income' && ['deposit', 'final_payment'].includes(category)) ||
      (draft.type === 'expense' && category === 'refund')
    ) ? [eventId] : []
  )
  const insert = async (data) => creation
    ? creation.create(data)
    : { item: await Transactions.create(data), created: true }
  let inserted
  if (!contractEventIds.length) inserted = await insert(draft)
  else {
    let firstSlots
    for (let attempt = 0; attempt < 8; attempt++) {
      const slots = await nextContractPaymentSlots(tenantId, contractEventIds)
      if (firstSlots && await hasConcurrentAiFullPayment(tenantId, firstSlots)) break
      firstSlots ??= slots
      try {
        inserted = await insert({ ...draft, aiEditRemainder: slots })
        break
      } catch (error) {
        if (!isContractPaymentSlotConflict(error)) throw error
      }
    }
  }
  if (!inserted) return NextResponse.json({
    success: false, error: 'Оплаты по договору изменились. Проверьте транзакции и повторите действие.',
  }, { status: 409 })
  const { item: transaction, created } = inserted
  if (!created) return NextResponse.json({ success: true, data: transaction })

  await recordActivityHistory({
    req,
    context,
    entityType: 'transaction',
    entityId: transaction._id,
    operation: 'create',
    after: transaction.toJSON?.() ?? transaction,
  })

  if (body.contractSum !== undefined && eventId) {
    await Events.findOneAndUpdate(
      { _id: eventId, tenantId },
      {
        $set: { contractSum: Number(body.contractSum) || 0 },
      }
    )
  }

  return NextResponse.json(
    { success: true, data: transaction },
    { status: 201 }
  )
})
