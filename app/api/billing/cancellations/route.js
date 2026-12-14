import { randomUUID } from 'node:crypto'
import Users from '@models/Users'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import { PlatformRefundError, processSubscriptionRefund } from '@server/platformRefunds'

const isId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)
const json = (body, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const fail = (error, status) => json({ success: false, error }, status)
const pending = ['requested', 'pending', 'review']
const limit = 20

async function authorize() {
  const context = await getTenantContext()
  if (!context?.user?._id || !context.tenantId) return { error: fail('Не авторизован', 401) }
  if (context.user.role !== 'dev' || context.user.archive || context.user.impersonation?.active ||
      context.session?.user?.impersonation?.active) return { error: fail('Нет доступа', 403) }
  await dbConnect()
  return { actorId: context.user._id }
}

// Platform-wide like billing/operations. Return only open requests and their
// immutable payment references, never the wallet or a user's full history.
export async function GET(request) {
  const { error } = await authorize()
  if (error) return error
  const page = Number(new URL(request.url).searchParams.get('page') ?? 1)
  if (!Number.isSafeInteger(page) || page < 1 || page > 100000) return fail('Некорректная страница', 400)
  const filter = { 'subscriptionCancellations.status': { $in: pending } }
  const rows = await Users.aggregate([
    { $match: { ...filter, $or: [{ tenantId: { $type: 'objectId' } }, { tenantId: null }] } },
    { $project: {
      tenantId: { $ifNull: ['$tenantId', '$_id'] }, firstName: 1, secondName: 1, subscriptionCancellations: 1,
    } },
    { $unwind: '$subscriptionCancellations' },
    { $match: filter },
    { $sort: { 'subscriptionCancellations.requestedAt': 1, _id: 1 } },
    { $skip: (page - 1) * limit },
    { $limit: limit + 1 },
  ])
  const data = rows.slice(0, limit).map(({ _id, tenantId, firstName, secondName, subscriptionCancellations: item }) => ({
    userId: _id, tenantId, name: [firstName, secondName].filter(Boolean).join(' '),
    cancellationId: item.id, requestedAt: item.requestedAt, tariffTitle: item.tariffTitle,
    manualAmount: item.manualResolvedAt ? 0 : item.manualAmount, bonusAmount: item.bonusAmount,
    parts: item.parts.map(({ paymentId, amountKopecks, status }) => ({ paymentId, amountKopecks, status })),
  }))
  return json({ success: true, data, hasMore: rows.length > limit })
}

function statusOf(item) {
  if (item.parts.some((part) => ['failed', 'reconciliation_required'].includes(part.status))) return 'review'
  if (item.parts.some((part) => part.status === 'requested')) return 'requested'
  if (item.parts.some((part) => part.status !== 'succeeded')) return 'pending'
  return item.manualAmount > 0 && !item.manualResolvedAt ? 'review' : 'succeeded'
}

export async function POST(request) {
  const { error, actorId } = await authorize()
  if (error) return error
  const body = await request.json().catch(() => null)
  const { userId, tenantId, cancellationId, paymentId, action } = body || {}
  const manual = action === 'resolveManual'
  if (!isId(tenantId) || !isId(userId) || typeof cancellationId !== 'string' ||
      !/^[a-f\d-]{36}$/i.test(cancellationId) ||
      !['start', 'sync', 'resolveManual'].includes(action) ||
      (manual ? body.confirmed !== true || paymentId !== undefined : !isId(paymentId)))
    return fail('Некорректный запрос возврата', 400)

  const identity = { _id: userId, $or: [{ tenantId }, { tenantId: null, _id: tenantId }] }
  const user = await Users.findOne(identity).select('_id +subscriptionCancellations').lean()
  const index = user?.subscriptionCancellations?.findIndex((item) => item.id === cancellationId)
  if (!(index >= 0)) return fail('Заявка не найдена', 404)
  const item = user.subscriptionCancellations[index]
  const part = item.parts.find((row) => row.paymentId === paymentId)
  if (manual ? !item.manualAmount : !part) return fail('Сумма для возврата не найдена', 404)
  if (manual ? item.manualResolvedAt : part.status === 'succeeded')
    return json({ success: true, data: { status: item.status } })
  if (!manual && action === 'sync' && part.status === 'requested') return fail('Сначала подтвердите возврат', 409)

  // Append-only requests. Serialize updates of different parts as well as
  // duplicate clicks. The bank also deduplicates by payment + cancellation.
  const path = 'subscriptionCancellations.' + index
  const token = randomUUID()
  const lock = await Users.updateOne({
    ...identity, [path + '.id']: cancellationId,
    subscriptionCancellations: { $elemMatch: {
      id: cancellationId, revision: item.revision ?? null, status: { $in: pending },
      $or: [{ leaseUntil: null }, { leaseUntil: { $lt: new Date() } }],
    } },
  }, {
    $set: { [path + '.lease']: token, [path + '.leaseUntil']: new Date(Date.now() + 120000) },
    $inc: { [path + '.revision']: 1 },
  })
  if (!lock.modifiedCount) return fail('Заявка уже обрабатывается. Обновите список', 409)
  const locked = { ...identity, [path + '.id']: cancellationId, [path + '.lease']: token }
  const release = { [path + '.lease']: 1, [path + '.leaseUntil']: 1 }
  try {
    if (manual) {
      // Only a developer's attestation for funds with no recorded source.
      // It cannot mark a bank refund as complete.
      item.manualResolvedAt = new Date()
      item.manualResolvedBy = actorId
    } else {
      const result = await processSubscriptionRefund({
        userId, tenantId, actorId, cancellationId, paymentId,
        amountKopecks: part.amountKopecks, action: part.status === 'requested' ? action : 'sync',
      })
      part.status = result.status
      part.checkedAt = new Date()
      part.checkedBy = actorId
    }
    const status = statusOf(item)
    const updates = {
      [path + '.status']: status, [path + '.parts']: item.parts,
      ...(manual ? {
        [path + '.manualResolvedAt']: item.manualResolvedAt,
        [path + '.manualResolvedBy']: item.manualResolvedBy,
      } : {}),
    }
    const saved = await Users.updateOne(locked, {
      $set: updates, $unset: release, $inc: { [path + '.revision']: 1 },
    })
    if (!saved.modifiedCount) return fail('Проверьте состояние заявки', 409)
    return json({ success: true, data: { status } })
  } catch (reason) {
    await Users.updateOne(locked, { $unset: release })
    if (reason instanceof PlatformRefundError) return fail(reason.message, reason.status)
    return fail('Не удалось подтвердить возврат. Проверьте статус', 503)
  }
}
