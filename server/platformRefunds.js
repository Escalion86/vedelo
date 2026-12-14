import { createHash, randomUUID } from 'node:crypto'
import Payments from '@models/Payments'
import Users from '@models/Users'
import {
  bankRefundProvider, isBankRefundPayment, isSubscriptionFunding,
  refundAmountKopecks, serializeBankRefund,
} from '@helpers/bankRefunds.mjs'
import { getMobileBillingUserFilter } from './mobile/billingStore'
import { inspectPlatformRefund, preparePlatformRefundSubmission, submitPlatformRefund } from './platformRefundProviders'

export class PlatformRefundError extends Error {
  constructor(message, status = 409) {
    super(message)
    this.status = status
  }
}

const findPayment = (filter) => Payments.findOne(filter).select('+bankRefund +subscriptionRefunds').lean()

async function updateRefund(filter, values) {
  const fields = Object.fromEntries(Object.entries(values).map(([field, value]) => [`bankRefund.${field}`, value]))
  const result = await Payments.updateOne(filter, { $set: fields })
  if (!result.matchedCount) throw new PlatformRefundError('Возврат уже проверяется. Повторите чуть позже')
}

const sourceRows = (payment, compare) => ({ $filter: {
  input: { $ifNull: ['$walletSources', []] }, as: 'source',
  cond: { [compare]: ['$$source.paymentId', String(payment._id)] },
} })

// For pre-tracking deposits the only usable funds are the unallocated cash
// balance. Never deduct a bonus or the remainder of an unrelated bank order.
function availableCash(payment) {
  const amountKopecks = refundAmountKopecks(payment.amount)
  const cash = { $subtract: [{ $ifNull: ['$balance', 0] }, { $ifNull: ['$bonusBalance', 0] }] }
  const cashKopecks = { $round: [{ $multiply: [cash, 100] }, 0] }
  const tracked = { $sum: '$walletSources.amountKopecks' }
  if (!payment.walletTracked) return { $expr: { $gte: [cashKopecks, { $add: [tracked, amountKopecks] }] } }
  return {
    walletSources: { $elemMatch: { paymentId: String(payment._id), amountKopecks } },
    $expr: { $and: [
      { $gte: [cashKopecks, tracked] },
      { $eq: [{ $size: sourceRows(payment, '$eq') }, 1] },
    ] },
  }
}

const isWalletRefundable = async (payment) => !payment.walletTracked ||
  Boolean(await Users.exists({ ...getMobileBillingUserFilter(payment), ...availableCash(payment) }))

async function reconcileAccount(payment) {
  const { amountKopecks, external } = payment.bankRefund
  if (payment.bankRefund.cancellationId) {
    // The prepaid principal was removed on cancellation. Flag the related
    // rewards for review, without debiting any wallet or bonus a second time.
    if (payment.purpose !== 'balance') return false
    if (payment.paymentMethodType === 'sbp' || payment.referralRewardPending) return true
    const user = await Users.findOne(getMobileBillingUserFilter(payment)).select('referrerId').lean()
    return !user || Boolean(user.referrerId)
  }
  if (external || (payment.purpose !== 'balance' && !payment.walletTracked)) return true

  const filter = getMobileBillingUserFilter(payment)
  const marker = `bankRefundAdjustments.${payment._id}`
  const amount = amountKopecks / 100
  // The balance and the replay marker are changed by the same MongoDB operation.
  const updated = await Users.findOneAndUpdate(
    { ...filter, ...availableCash(payment), [marker]: { $exists: false } },
    [{ $set: {
      balance: { $round: [{ $subtract: ['$balance', amount] }, 2] },
      ...(payment.walletTracked ? { walletSources: sourceRows(payment, '$ne') } : {}),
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
  const suffix = refund.cancellationId ? `:${refund.cancellationId}` : ''
  const ledgerId = createHash('sha256')
    .update(`vedelo:bank-refund:${payment.tenantId}:${payment._id}${suffix}`)
    .digest('hex').slice(0, 24)
  const filter = { _id: ledgerId, tenantId: payment.tenantId ?? null, userId: payment.userId }
  await Payments.updateOne(filter, { $setOnInsert: {
    ...filter,
    type: 'refund',
    source: provider,
    provider,
    bankRefundOf: payment._id,
    amount: refund.amountKopecks / 100,
    purpose: refund.cancellationId ? 'tariff' : payment.purpose,
    tariffId: payment.tariffId,
    status: 'succeeded',
    paidAt: refund.bankConfirmedAt,
    comment: refund.cancellationId ? 'Возврат за неиспользованный срок подписки'
      : payment.purpose === 'tariff' ? 'Банковский возврат оплаты тарифа' : 'Банковский возврат пополнения баланса',
  } }, { upsert: true, runValidators: true })
  if (refund.cancellationId) {
    const { cancellationId, amountKopecks, providerRefundId, bankConfirmedAt } = refund
    const saved = await Payments.updateOne(leaseFilter, {
      $set: { 'bankRefund.status': 'succeeded', 'bankRefund.adjustmentRequired': adjustmentRequired },
      $addToSet: { subscriptionRefunds: { cancellationId, amountKopecks, providerRefundId, bankConfirmedAt } },
    })
    if (!saved.matchedCount) throw new PlatformRefundError('Возврат уже проверяется. Повторите чуть позже')
    return
  }
  await updateRefund(leaseFilter, { status: 'succeeded', adjustmentRequired })
}

async function finishObservedState(payment, leaseFilter, bank) {
  const refund = payment.bankRefund
  if (bank.state === 'refunded') {
    const confirmedAt = new Date()
    const external = !refund.attemptedAt
    const confirmed = { bankConfirmedAt: confirmedAt, external,
      ...(bank.providerRefundId ? { providerRefundId: bank.providerRefundId } : {}) }
    await updateRefund(leaseFilter, confirmed)
    payment.bankRefund = { ...refund, ...confirmed }
    await completeRefund(payment, leaseFilter)
    return
  }
  const status = bank.state === 'failed' || (bank.state === 'paid' && !refund.attemptedAt && !refund.cancellationId)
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
    await updateRefund(leaseFilter, {
      status: payment.bankRefund.attemptedAt || payment.bankRefund.cancellationId ? 'reconciliation_required' : 'failed',
    })
    return
  }

  if (action === 'start' && !payment.bankRefund.attemptedAt && bank.state === 'paid') {
    if (!payment.bankRefund.cancellationId && !await isWalletRefundable(payment)) {
      await updateRefund(leaseFilter, { status: 'failed' })
      throw new PlatformRefundError('Эти средства уже использованы. Проверьте текущий остаток платежа.')
    }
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
  if (isSubscriptionFunding(payment) && !(action === 'sync' && payment.bankRefund?.cancellationId))
    throw new PlatformRefundError('Для оплаты подписки используйте перерасчёт при прекращении доступа')
  if (payment.bankRefund?.status === 'succeeded') return serializeBankRefund(payment)
  if (action === 'sync' && !payment.bankRefund) throw new PlatformRefundError('Возврат ещё не создан', 404)

  if (action === 'start' && (!payment.bankRefund || payment.bankRefund.status === 'failed')) {
    if (!await isWalletRefundable(payment))
      throw new PlatformRefundError('Эти средства уже использованы. Проверьте текущий остаток платежа.')
    const current = payment.bankRefund?.key
    await Payments.updateOne({ ...filter, subscriptionFunding: { $ne: true }, ...(current
      ? { 'bankRefund.key': current, 'bankRefund.status': 'failed' }
      : { bankRefund: null }) }, { $set: { bankRefund: {
      key: randomUUID(), status: 'pending', amountKopecks: refundAmountKopecks(payment.amount), requestedBy: actorId,
    } } }, { runValidators: true })
    payment = await findPayment(filter)
    if (!payment?.bankRefund || isSubscriptionFunding(payment))
      throw new PlatformRefundError('Платёж уже используется для подписки')
  }

  return runRefund(payment, filter, action)
}

// Internal only. The subscription service allocates one amount per source
// payment and cancellation, and removes that prepaid time before calling us.
export async function processSubscriptionRefund({
  paymentId, tenantId, userId, actorId, action, amountKopecks, cancellationId,
}) {
  const isId = (id) => (typeof id === 'string' || id?._bsontype === 'ObjectId') &&
    /^[a-f\d]{24}$/i.test(String(id))
  if (![paymentId, tenantId, userId, actorId].every(isId) ||
      typeof cancellationId !== 'string' || !/^[\w:-]{1,128}$/.test(cancellationId) ||
      !['start', 'sync'].includes(action) || !Number.isSafeInteger(amountKopecks) || amountKopecks <= 0)
    throw new PlatformRefundError('Некорректные данные возврата за подписку', 400)
  const filter = { _id: paymentId, tenantId, userId }
  const read = async () => {
    const payment = await findPayment(filter)
    if (!payment) throw new PlatformRefundError('Платёж не найден', 404)
    if (!isBankRefundPayment(payment) || !isSubscriptionFunding(payment))
      throw new PlatformRefundError('Платёж не подтверждён как источник оплаты подписки')
    return payment
  }
  const result = (payment) => {
    const done = payment.subscriptionRefunds?.find((row) => row.cancellationId === cancellationId)
    const current = payment.bankRefund
    const record = done || (current?.cancellationId === cancellationId ? current : null)
    if (!record) return null
    if (record.amountKopecks !== amountKopecks)
      throw new PlatformRefundError('Сумма уже оформленного возврата изменилась')
    return { status: done ? 'succeeded' : record.status, amountKopecks }
  }
  let payment = await read()
  let state = result(payment)
  if (!state) {
    if (action !== 'start') throw new PlatformRefundError('Возврат ещё не создан', 404)
    const current = payment.bankRefund
    const history = payment.subscriptionRefunds ?? []
    if (current && (current.status !== 'succeeded' || !current.cancellationId ||
      !history.some((row) => row.cancellationId === current.cancellationId && row.amountKopecks === current.amountKopecks)))
      throw new PlatformRefundError('Сначала завершите сверку предыдущего возврата')
    const refunded = history.reduce((total, row) => total + row.amountKopecks, 0)
    if (history.some((row) => !Number.isSafeInteger(row.amountKopecks) || row.amountKopecks <= 0) ||
      !Number.isSafeInteger(refunded) || amountKopecks > refundAmountKopecks(payment.amount) - refunded)
      throw new PlatformRefundError('Сумма возврата превышает остаток платежа')
    // Compare the active operation key. Only one new request can consume the
    // remaining amount, even when two cancellations race on the same deposit.
    await Payments.updateOne({
      ...filter, status: 'succeeded',
      ...(current ? { 'bankRefund.key': current.key, 'bankRefund.status': 'succeeded' } : { bankRefund: null }),
    }, { $set: { bankRefund: {
      key: randomUUID(), status: 'pending', amountKopecks, requestedBy: actorId, cancellationId,
    } } }, { runValidators: true })
    payment = await read()
    state = result(payment)
    if (!state) throw new PlatformRefundError('Другой возврат уже выполняется')
  }
  if (state.status === 'succeeded') return state
  await runRefund(payment, filter, state.status === 'pending' ? action : 'sync')
  return result(await read())
}

async function runRefund(payment, filter, action) {
  const now = new Date()
  const lease = new Date(now.getTime() + 120_000)
  const keyFilter = { ...filter, 'bankRefund.key': payment.bankRefund.key }
  const claimed = await Payments.findOneAndUpdate({
    ...keyFilter,
    'bankRefund.status': { $ne: 'succeeded' },
    $or: [{ 'bankRefund.leaseUntil': { $exists: false } }, { 'bankRefund.leaseUntil': { $lte: now } }],
  }, { $set: { 'bankRefund.leaseUntil': lease } }, { returnDocument: 'after' })
    .select('+bankRefund +subscriptionRefunds').lean()
  if (!claimed) return serializeBankRefund(await findPayment(filter) || payment)
  const leaseFilter = { ...keyFilter, 'bankRefund.leaseUntil': lease }
  try {
    await reconcileRefund(claimed, leaseFilter, action)
  } finally {
    await Payments.updateOne(leaseFilter, { $unset: { 'bankRefund.leaseUntil': '' } })
  }
  return serializeBankRefund(await findPayment(filter))
}
