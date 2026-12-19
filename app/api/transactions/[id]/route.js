import { NextResponse } from 'next/server'
import Transactions from '@models/Transactions'
import Events from '@models/Events'
import Clients from '@models/Clients'
import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import {
  getOptionalRelationUpdateValue,
  normalizeOptionalRelationId,
} from '@server/transactionsCore'
import { OBLIGATION_PAYMENT_METHOD } from '@helpers/transactionObligation'
import { recordSyncTombstone } from '@server/mobile/sync'
import { recordActivityHistory } from '@server/activityHistory'
import { normalizeTransactionCategory as normalizeCategory } from '@helpers/transactionCategory.mjs'
import { transactionParticipant } from '@server/transactionParticipant.mjs'
import { hasAllocations } from '@helpers/transactionAllocations.mjs'
import { deleteCreatedResource } from '@server/idempotentResourceCreation'
import {
  prepareAllocationChange,
  transactionConflict,
  transactionWriteFilter,
} from '@server/transactionAllocations'

const fail = ({ error, status }) =>
  NextResponse.json({ success: false, error }, { status })

const TRANSACTION_TYPES = new Set(['income', 'expense'])
const TRANSACTION_PAYMENT_METHODS = new Set([
  'transfer',
  'account',
  'cash',
  'barter',
  OBLIGATION_PAYMENT_METHOD,
])

export const PUT = async (req, { params }) => {
  const { id } = await params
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
    return fail({ error: 'Некорректный запрос', status: 400 })
  await dbConnect()
  const existing = await Transactions.findOne({ _id: id, tenantId }).lean()
  if (!existing)
    return NextResponse.json(
      { success: false, error: 'Транзакция не найдена' },
      { status: 404 }
    )

  const changesAllocation =
    hasAllocations(existing) || Object.hasOwn(body, 'allocations')
  if (
    (changesAllocation || body.syncVersion !== undefined) &&
    body.syncVersion !== (existing.syncVersion ?? 1)
  )
    return fail(transactionConflict())
  const split = changesAllocation
    ? await prepareAllocationChange({ tenantId, existing, body })
    : null
  if (split?.error) return fail(split)

  const update = {}
  if (body.amount !== undefined) update.amount = Number(body.amount) || 0
  if (body.date !== undefined)
    update.date = body.date ? new Date(body.date) : new Date()
  if (body.comment !== undefined) update.comment = body.comment ?? ''
  if (body.type && TRANSACTION_TYPES.has(body.type)) update.type = body.type
  if (body.category !== undefined)
    update.category = normalizeCategory(body.category)
  if (
    body.paymentMethod &&
    TRANSACTION_PAYMENT_METHODS.has(body.paymentMethod)
  ) {
    update.paymentMethod = body.paymentMethod
  }

  const nextEventId = getOptionalRelationUpdateValue({
    body,
    existing,
    field: 'eventId',
  })
  let event = null
  if (nextEventId && !split) {
    event = await Events.findOne({ _id: nextEventId, tenantId }).lean()
    if (!event)
      return NextResponse.json(
        { success: false, error: 'Мероприятие не найдено' },
        { status: 404 }
      )
    if (event?.status === 'draft')
      return NextResponse.json(
        { success: false, error: 'Транзакции недоступны для заявки' },
        { status: 400 }
      )
  }

  const fallbackClientId = getOptionalRelationUpdateValue({
    body,
    existing,
    field: 'clientId',
  })
  const nextClientId = event?.clientId
    ? String(event.clientId)
    : normalizeOptionalRelationId(fallbackClientId)

  if (nextClientId && !split) {
    const client = await Clients.findOne({ _id: nextClientId, tenantId }).lean()
    if (!client)
      return NextResponse.json(
        { success: false, error: 'Клиент не найден' },
        { status: 404 }
      )
  }

  update.eventId = nextEventId
  update.clientId = nextClientId
  const participant = await transactionParticipant({
    tenantId, body, existing, event, split, clients: Clients,
    category: update.category ?? normalizeCategory(existing.category),
  })
  if (participant.error) return fail(participant)
  Object.assign(update, participant.fields)
  update.syncVersion = Number(existing?.syncVersion || 1) + 1
  if (split) Object.assign(update, split.fields)

  const transaction = await Transactions.findOneAndUpdate(
    transactionWriteFilter(tenantId, existing),
    {
      $set: update,
      ...(split && !split.fields.allocations
        ? { $unset: { allocations: 1 } }
        : {}),
    },
    {
      returnDocument: 'after',
    }
  )
  if (!transaction) return fail(transactionConflict())

  await recordActivityHistory({
    req,
    context,
    entityType: 'transaction',
    entityId: transaction._id,
    operation: 'update',
    before: existing,
    after: transaction.toJSON?.() ?? transaction,
  })

  return NextResponse.json(
    { success: true, data: transaction },
    { status: 200 }
  )
}

export const DELETE = async (req, { params }) => {
  const { id } = await params
  const context = await getRequestContext(req)
  const { tenantId } = context
  if (!tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }
  await dbConnect()
  const existing = await Transactions.findOne({ _id: id, tenantId }).lean()
  if (!existing)
    return NextResponse.json(
      { success: false, error: 'Транзакция не найдена' },
      { status: 404 }
    )
  const version = new URL(req.url).searchParams.get('syncVersion')
  if (
    (hasAllocations(existing) || version !== null) &&
    Number(version) !== (existing.syncVersion ?? 1)
  )
    return fail(transactionConflict())
  if (hasAllocations(existing)) {
    const result = await prepareAllocationChange({
      tenantId,
      existing,
      deleting: true,
    })
    if (result.error) return fail(result)
  }
  const deleted = await deleteCreatedResource(
    Transactions,
    transactionWriteFilter(tenantId, existing)
  )
  if (!deleted) return fail(transactionConflict())
  await recordActivityHistory({
    req,
    context,
    entityType: 'transaction',
    entityId: existing._id,
    operation: 'delete',
    before: existing,
  })
  await recordSyncTombstone({
    tenantId,
    entityType: 'transactions',
    entityId: id,
    version: existing.syncVersion,
  })
  return NextResponse.json({ success: true }, { status: 200 })
}
