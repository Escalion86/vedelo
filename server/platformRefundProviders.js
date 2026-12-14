import { bankRefundProvider, refundAmountKopecks } from '@helpers/bankRefunds.mjs'
import { getOzonBillingCredentials } from './ozonBillingConfig'
import { getOzonBillingOrderIdentity } from './ozonBilling'
import {
  getOzonFullRefundPositions,
  getOzonPayOrderDetails,
  getOzonPayOrderStatus,
  getOzonRefundOperationStatus,
  getOzonSubscriptionRefundPositions,
  readOzonKopecks,
  refundOzonPayOrder,
} from './ozonPayClient.mjs'
import { verifyOzonOrderIdentity, verifyOzonRefundAmount } from './ozonPayDomain.mjs'
import { createTochkaRefund, getTochkaRefundStatus } from './tochka'
import { createYookassaRefund, getYookassaPayment, getYookassaRefund, listYookassaRefunds } from './yookassa'

const matchesAmount = (amount, currency, expected) =>
  amount?.currency === currency && refundAmountKopecks(amount.value) === expected

const ozonRefundExtId = (payment) => payment.bankRefund.key.replaceAll('-', '')
// Only methods supporting a standard partial refund without additional data.
const yookassaPartialMethods = new Set([
  'bank_card', 'sbp', 'yoo_money', 'sberbank', 'tinkoff_bank', 'sber_bnpl', 'mobile_balance',
])

function verifyExternal(condition) {
  if (!condition) throw new Error('Unconfirmed refund details')
}

// Reconcile the bank's complete set of successful refunds with our ledger.
// One previously unseen operation must explain the exact difference. Never
// accept an older refund with the same amount as proof of this cancellation.
function checkHistory(payment, operations, total, expectedId = payment.bankRefund.providerRefundId) {
  const unseen = new Map()
  let sum = 0
  for (const { id, amount } of operations) {
    if (typeof id !== 'string' || !id.trim() || unseen.has(id) || !Number.isSafeInteger(amount) || amount <= 0)
      return { state: 'review' }
    unseen.set(id, amount)
    sum += amount
  }
  if (!Number.isSafeInteger(sum) || sum !== total || sum > refundAmountKopecks(payment.amount))
    return { state: 'review' }
  for (const previous of payment.subscriptionRefunds ?? []) {
    if (unseen.get(previous.providerRefundId) !== previous.amountKopecks) return { state: 'review' }
    unseen.delete(previous.providerRefundId)
  }
  if (!unseen.size) return { state: 'paid' }
  const [[id, amount]] = unseen
  if (unseen.size !== 1 || amount !== payment.bankRefund.amountKopecks || (expectedId && expectedId !== id))
    return { state: 'review' }
  return { state: 'refunded', providerRefundId: id }
}

async function checkOzon(payment, amountKopecks) {
  const identity = getOzonBillingOrderIdentity(payment)
  const credentials = getOzonBillingCredentials()
  verifyExternal(Boolean(credentials))
  const lookup = { ...credentials, extId: identity._id }
  const order = await getOzonPayOrderStatus(lookup)
  verifyOzonOrderIdentity(identity, order)
  verifyOzonRefundAmount(identity, order)
  if (payment.bankRefund.cancellationId) {
    if (!['STATUS_PAID', 'STATUS_REFUNDED'].includes(order.status)) return { state: 'review' }
    const details = await getOzonPayOrderDetails(lookup)
    verifyOzonOrderIdentity(identity, details)
    verifyExternal(details.status === order.status && details.isTestMode !== true)
    const remaining = readOzonKopecks(details.remainingAmount)
    if (order.remainingAmount && readOzonKopecks(order.remainingAmount) !== remaining) return { state: 'review' }
    const refunds = (details.operations ?? []).filter((row) => row.operationType === 'REFUND')
    if (refunds.some((row) => !['REFUND_SUCCESS', 'REFUND_FAILED'].includes(row.status))) return { state: 'review' }
    const successes = refunds.filter((row) => row.status === 'REFUND_SUCCESS')
      .map((row) => ({ id: row.extId, amount: readOzonKopecks(row.amount) }))
    const extId = ozonRefundExtId(payment)
    const failed = getOzonRefundOperationStatus(details, extId, amountKopecks) === 'REFUND_FAILED'
    const result = checkHistory(payment, successes, identity.amountKopecks - remaining,
      payment.bankRefund.attemptedAt && !failed ? extId : null)
    if (order.status === 'STATUS_REFUNDED' && (remaining !== 0 || result.state !== 'refunded')) return { state: 'review' }
    if (result.state !== 'paid') return result
    if (failed) return { state: 'failed' }
    return { state: 'paid', identity, credentials, details, remaining }
  }
  if (order.status === 'STATUS_REFUNDED') return { state: 'refunded' }
  if (order.status !== 'STATUS_PAID') return { state: 'review' }
  if (payment.bankRefund.attemptedAt) {
    const details = await getOzonPayOrderDetails(lookup)
    verifyOzonOrderIdentity(identity, details)
    verifyExternal(details.isTestMode !== true)
    const status = getOzonRefundOperationStatus(details, ozonRefundExtId(payment), amountKopecks)
    if (status === 'REFUND_SUCCESS') return { state: 'pending' }
    if (status === 'REFUND_FAILED' && details.status === 'STATUS_PAID') return { state: 'failed' }
  }
  return { state: 'paid', identity, credentials }
}

async function checkTochka(payment) {
  const bank = await getTochkaRefundStatus(payment.providerPaymentId)
  const original = refundAmountKopecks(payment.amount)
  verifyExternal(String(bank.operationId) === String(payment.providerPaymentId) &&
    refundAmountKopecks(bank.amount) === original)
  if (bank.status === 'ON-REFUND') return { state: 'pending' }
  if (payment.bankRefund.cancellationId) {
    const refunds = (bank.Order ?? []).filter((row) => row.type === 'refund')
      .map((row) => ({
        id: Number.isSafeInteger(row.orderId) ? String(row.orderId) : row.orderId,
        amount: refundAmountKopecks(row.amount),
      }))
    const total = refunds.reduce((sum, row) => sum + row.amount, 0)
    const result = checkHistory(payment, refunds, total)
    if (result.state === 'refunded' &&
      bank.status === (total === original ? 'REFUNDED' : 'REFUNDED_PARTIALLY')) return result
    if (result.state !== 'paid') return { state: 'review' }
  } else if (bank.status === 'REFUNDED') return { state: 'refunded' }
  if ([bank.paymentType, bank.payment_type, payment.paymentMethodType].includes('digitalRuble')) return { state: 'review' }
  return { state: bank.status === 'APPROVED' ? 'paid' : 'review' }
}

async function checkYookassa(payment, amountKopecks) {
  const paymentId = payment.providerPaymentId
  const subscription = Boolean(payment.bankRefund.cancellationId)
  if (payment.bankRefund.providerRefundId && !subscription) {
    const savedId = payment.bankRefund.providerRefundId
    const refund = await getYookassaRefund(savedId)
    verifyExternal(refund.id === savedId && refund.payment_id === paymentId &&
      matchesAmount(refund.amount, 'RUB', amountKopecks))
    if (refund.status === 'succeeded') return { state: 'refunded' }
    if (refund.status === 'pending') return { state: 'pending' }
    if (refund.status === 'canceled') return { state: 'failed' }
    return { state: 'review' }
  }
  const bank = await getYookassaPayment(paymentId)
  const original = refundAmountKopecks(payment.amount)
  verifyExternal(bank.id === paymentId && bank.test === false && matchesAmount(bank.amount, 'RUB', original))
  if (!subscription && matchesAmount(bank.refunded_amount, 'RUB', amountKopecks)) return { state: 'refunded' }
  const { items, next_cursor: nextCursor } = await listYookassaRefunds({ paymentId })
  if (subscription) {
    if (nextCursor || bank.status !== 'succeeded' || items.some((row) => row.payment_id !== paymentId) ||
      (bank.refunded_amount && bank.refunded_amount.currency !== 'RUB')) return { state: 'review' }
    if (items.some((refund) => refund.status === 'pending')) return { state: 'pending' }
    const total = bank.refunded_amount ? refundAmountKopecks(bank.refunded_amount.value) : 0
    const successes = items.filter((row) => row.status === 'succeeded')
      .map((row) => ({ id: row.id, amount: row.amount.currency === 'RUB' && refundAmountKopecks(row.amount.value) }))
    const failed = items.some((row) => row.status === 'canceled' && row.id === payment.bankRefund.providerRefundId)
    const result = checkHistory(payment, successes, total, failed ? null : payment.bankRefund.providerRefundId)
    if (result.state !== 'paid') return result
    if (failed) return { state: 'failed' }
    // YooKassa requires at least one rouble for both a partial refund and
    // any non-zero remainder. Never round the user's entitlement up or down.
    const remaining = original - total - amountKopecks
    const method = bank.payment_method?.type ?? payment.paymentMethodType
    if (bank.refundable !== true || (amountKopecks < original && (
      !yookassaPartialMethods.has(method) || amountKopecks < 100 || (remaining !== 0 && remaining < 100)
    )))
      return { state: 'review' }
    return { state: 'paid' }
  }
  if (items.some((refund) => refund.status === 'succeeded' && matchesAmount(refund.amount, 'RUB', amountKopecks)))
    return { state: 'refunded' }
  if (items.some((refund) => refund.status === 'pending')) return { state: 'pending' }
  if (nextCursor || items.some((refund) => refund.status === 'succeeded')) return { state: 'review' }
  if ((bank.refunded_amount && !matchesAmount(bank.refunded_amount, 'RUB', 0)) || bank.refundable === false)
    return { state: 'review' }
  return { state: bank.status === 'succeeded' ? 'paid' : 'review' }
}

export async function inspectPlatformRefund(payment) {
  const provider = bankRefundProvider(payment)
  const { amountKopecks } = payment.bankRefund
  if (provider === 'ozon-pay') return checkOzon(payment, amountKopecks)
  if (provider === 'tochka') return checkTochka(payment)
  if (provider === 'yookassa') return checkYookassa(payment, amountKopecks)
  throw new Error('Unsupported refund provider')
}

export async function preparePlatformRefundSubmission(payment, bank) {
  if (bankRefundProvider(payment) !== 'ozon-pay') return null
  const details = bank.details ?? await getOzonPayOrderDetails({ ...bank.credentials, extId: bank.identity._id })
  verifyOzonOrderIdentity(bank.identity, details)
  verifyExternal(details.status === 'STATUS_PAID' && details.isTestMode !== true)
  if (payment.bankRefund.cancellationId && payment.bankRefund.amountKopecks < bank.identity.amountKopecks)
    return getOzonSubscriptionRefundPositions(details, bank.identity.amountKopecks, bank.remaining, payment.bankRefund.amountKopecks)
  return getOzonFullRefundPositions(details, payment.bankRefund.amountKopecks)
}

export async function submitPlatformRefund(payment, bank, positions) {
  const id = payment.providerPaymentId
  const { amountKopecks, key } = payment.bankRefund
  const provider = bankRefundProvider(payment)
  if (provider === 'ozon-pay') {
    await refundOzonPayOrder({ ...bank.credentials, id, extId: ozonRefundExtId(payment), amountKopecks, positions })
    return null
  }
  if (provider === 'tochka') {
    const refund = await createTochkaRefund({ operationId: id, amountKopecks })
    verifyExternal(refund.isRefund === true)
    return String(refund.orderId)
  }
  if (provider === 'yookassa') {
    const refund = await createYookassaRefund({ paymentId: id, amountKopecks, idempotenceKey: key })
    return refund.id
  }
  throw new Error('Unsupported refund provider')
}
