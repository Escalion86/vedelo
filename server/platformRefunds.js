import { createHash, randomUUID } from 'node:crypto'
import Payments from '@models/Payments'
import Users from '@models/Users'
import { bankRefundProvider, isBankRefundPayment, refundAmountKopecks, serializeBankRefund } from '@helpers/bankRefunds.mjs'
import { getMobileBillingUserFilter } from './mobile/billingStore'
import { inspectPlatformRefund, preparePlatformRefundSubmission, submitPlatformRefund } from './platformRefundProviders'

export class PlatformRefundError extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

const findPayment = (filter) => Payments.findOne(filter).select('+bankRefund').lean()

async function updateRefund(filter, values) {
  const fields = Object.fromEntries(Object.entries(values).map(([field, value]) => [`bankRefund.${field}`, value]))
  const result = await Payments.updateOne(filter, { $set: fields })
  if (!result.matchedCount) throw new PlatformRefundError('Возврат уже проверяется. Повторите чуть позже')
}

async function reconcileAccount(payment) {
  const { amountKopecks, external } = payment.bankRefund
  if (external || payment.purpose !== 'balance') return true

  const filter = getMobileBillingUserFilter(payment)
  const marker = `bankRefundAdjustments.${payment._id}`
  const amount = amountKopecks / 100
  // The balance and the replay marker are changed by the same MongoDB operation.
  const updated = await Users.findOneAndUpdate(
    { ...filter, balance: { $gte: amount }, [marker]: { $exists: false } },
    [{ $set: {
      balance: { $round: [{ $subtract: ['$balance', amount] }, 2] },
      billingRevision: { $add: [{ $ifNull: ['$billingRevision', 0] }, 1] },
      [marker]: true,
    } }],
    { returnDocument: 'after', updatePipeline: true },
  ).select('+bankRefundAdjustments referrerId').lean()
  const user = updated || await Users.findOne(filter).select('+bankRefundAdjustments referrerId').lean()
  return user?.bankRefundAdjustments?.[String(payment._id)] !== true ||
    payment.paymentMethodType === 'sbp' || Boolean(user.referrerId)
}

async function completeRefund(payment, leaseFilter) {
  const refund = payment.bankRefund
  const provider = bankRefundProvider(payment)
  const adjustmentRequired = await reconcileAccount(payment)
  const ledgerId = createHash('sha256')
    .update(`vedelo:bank-refund:${payment.tenantId}:${payment._id}`)
    .digest('hex').slice(0, 24)
  const filter = { _id: ledgerId, tenantId: payment.tenantId ?? null, userId: payment.userId }
  await Payments.updateOne(filter, { $setOnInsert: {
    ...filter,
    type: 'refund',
    source: provider,
    provider,
    bankRefundOf: payment._id,
    amount: refund.amountKopecks / 100,
    purpose: payment.purpose,
    tariffId: payment.tariffId,
    status: 'succeeded',
    paidAt: refund.bankConfirmedAt,
    comment: payment.purpose === 'tariff' ? 'Банковский возврат оплаты тарифа' : 'Банковский возврат пополнения баланса',
  } }, { upsert: true, runValidators: true })
  await updateRefund(leaseFilter, { status: 'succeeded', adjustmentRequired })
}

async function finishObservedState(payment, leaseFilter, bank) {
  const refund = payment.bankRefund
  if (bank.state === 'refunded') {
    const confirmedAt = new Date()
    const external = !refund.attemptedAt
    await updateRefund(leaseFilter, { bankConfirmedAt: confirmedAt, external })
    payment.bankRefund = { ...refund, bankConfirmedAt: confirmedAt, external }
    await completeRefund(payment, leaseFilter)
    return
  }
  const status = bank.state === 'failed' || (bank.state === 'paid' && !refund.attemptedAt)
    ? 'failed'
    : bank.state === 'pending' || (bank.state === 'paid' && refund.acknowledged)
      ? 'pending'
      : 'reconciliation_required'
  await updateRefund(leaseFilter, { status })
}

async function reconcileRefund(payment, leaseFilter, action) {
  if (payment.bankRefund.bankConfirmedAt) {
    await completeRefund(payment, leaseFilter)
    return
  }

  let bank
  let positions
  try {
    bank = await inspectPlatformRefund(payment)
    if (action === 'start' && !payment.bankRefund.attemptedAt && bank.state === 'paid')
      positions = await preparePlatformRefundSubmission(payment, bank)
  } catch {
    await updateRefund(leaseFilter, { status: payment.bankRefund.attemptedAt ? 'reconciliation_required' : 'failed' })
    return
  }

  if (action === 'start' && !payment.bankRefund.attemptedAt && bank.state === 'paid') {
    const attemptedAt = new Date()
    // Record the attempt before sending. A lost response is recovered via the bank's status, never a second POST.
    await updateRefund(leaseFilter, { attemptedAt })
    payment.bankRefund.attemptedAt = attemptedAt
    try {
      const providerRefundId = await submitPlatformRefund(payment, bank, positions)
      const accepted = { acknowledged: true, ...(providerRefundId ? { providerRefundId } : {}) }
      await updateRefund(leaseFilter, accepted)
      payment.bankRefund = { ...payment.bankRefund, ...accepted }
    } catch {
      // Transport failures may mean the bank is already processing the refund.
    }
    try {
      bank = await inspectPlatformRefund(payment)
    } catch {
      await updateRefund(leaseFilter, { status: 'reconciliation_required' })
      return
    }
  }
  await finishObservedState(payment, leaseFilter, bank)
}

export async function processPlatformRefund({ paymentId, tenantId, actorId, action }) {
  const filter = { _id: paymentId, tenantId }
  let payment = await findPayment(filter)
  if (!payment) throw new PlatformRefundError('Платёж не найден', 404)
  if (!isBankRefundPayment(payment)) throw new PlatformRefundError('Для этой операции банковский возврат недоступен')
  if (payment.bankRefund?.status === 'succeeded') return serializeBankRefund(payment)
  if (action === 'sync' && !payment.bankRefund) throw new PlatformRefundError('Возврат ещё не создан', 404)

  if (action === 'start' && (!payment.bankRefund || payment.bankRefund.status === 'failed')) {
    const current = payment.bankRefund?.key
    await Payments.updateOne({ ...filter, ...(current
      ? { 'bankRefund.key': current, 'bankRefund.status': 'failed' }
      : { bankRefund: null }) }, { $set: { bankRefund: {
      key: randomUUID(), status: 'pending', amountKopecks: refundAmountKopecks(payment.amount), requestedBy: actorId,
    } } }, { runValidators: true })
    payment = await findPayment(filter)
  }

  const now = new Date()
  const lease = new Date(now.getTime() + 120_000)
  const keyFilter = { ...filter, 'bankRefund.key': payment.bankRefund.key }
  const claimed = await Payments.findOneAndUpdate({
    ...keyFilter,
    'bankRefund.status': { $ne: 'succeeded' },
    $or: [{ 'bankRefund.leaseUntil': { $exists: false } }, { 'bankRefund.leaseUntil': { $lte: now } }],
  }, { $set: { 'bankRefund.leaseUntil': lease } }, { returnDocument: 'after' }).select('+bankRefund').lean()
  if (!claimed) return serializeBankRefund(await findPayment(filter) || payment)
  const leaseFilter = { ...keyFilter, 'bankRefund.leaseUntil': lease }
  try {
    await reconcileRefund(claimed, leaseFilter, action)
  } finally {
    await Payments.updateOne(leaseFilter, { $unset: { 'bankRefund.leaseUntil': '' } })
  }
  return serializeBankRefund(await findPayment(filter))
}
