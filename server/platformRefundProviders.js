import { bankRefundProvider, refundAmountKopecks } from '@helpers/bankRefunds.mjs'
import { getOzonBillingCredentials } from './ozonBillingConfig'
import { getOzonBillingOrderIdentity } from './ozonBilling'
import {
  getOzonFullRefundPositions,
  getOzonPayOrderDetails,
  getOzonPayOrderStatus,
  getOzonRefundOperationStatus,
  refundOzonPayOrder,
} from './ozonPayClient.mjs'
import { verifyOzonOrderIdentity, verifyOzonRefundAmount } from './ozonPayDomain.mjs'
import { createTochkaRefund, getTochkaRefundStatus } from './tochka'
import { createYookassaRefund, getYookassaPayment, getYookassaRefund, listYookassaRefunds } from './yookassa'

const matchesAmount = (amount, currency, expected) =>
  amount?.currency === currency && refundAmountKopecks(amount.value) === expected

const ozonRefundExtId = (payment) => payment.bankRefund.key.replaceAll('-', '')

function verifyExternal(condition) {
  if (!condition) throw new Error('Unconfirmed refund details')
}

async function checkOzon(payment, amountKopecks) {
  const identity = getOzonBillingOrderIdentity(payment)
  const credentials = getOzonBillingCredentials()
  verifyExternal(Boolean(credentials))
  const lookup = { ...credentials, extId: identity._id }
  const order = await getOzonPayOrderStatus(lookup)
  verifyOzonOrderIdentity(identity, order)
  verifyOzonRefundAmount({ ...identity, amountKopecks }, order)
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

async function checkTochka(payment, amountKopecks) {
  const bank = await getTochkaRefundStatus(payment.providerPaymentId)
  verifyExternal(String(bank.operationId) === String(payment.providerPaymentId) &&
    refundAmountKopecks(bank.amount) === amountKopecks)
  if (bank.status === 'REFUNDED') return { state: 'refunded' }
  if (bank.status === 'ON-REFUND') return { state: 'pending' }
  return { state: bank.status === 'APPROVED' ? 'paid' : 'review' }
}

async function checkYookassa(payment, amountKopecks) {
  const paymentId = payment.providerPaymentId
  if (payment.bankRefund.providerRefundId) {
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
  verifyExternal(bank.id === paymentId && bank.test === false && matchesAmount(bank.amount, 'RUB', amountKopecks))
  if (matchesAmount(bank.refunded_amount, 'RUB', amountKopecks)) return { state: 'refunded' }
  const { items, next_cursor: nextCursor } = await listYookassaRefunds({ paymentId })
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
  if (provider === 'tochka') return checkTochka(payment, amountKopecks)
  if (provider === 'yookassa') return checkYookassa(payment, amountKopecks)
  throw new Error('Unsupported refund provider')
}

export async function preparePlatformRefundSubmission(payment, bank) {
  if (bankRefundProvider(payment) !== 'ozon-pay') return null
  const details = await getOzonPayOrderDetails({ ...bank.credentials, extId: bank.identity._id })
  verifyOzonOrderIdentity(bank.identity, details)
  verifyExternal(details.status === 'STATUS_PAID' && details.isTestMode !== true)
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
    return null
  }
  if (provider === 'yookassa') {
    const refund = await createYookassaRefund({ paymentId: id, amountKopecks, idempotenceKey: key })
    return refund.id
  }
  throw new Error('Unsupported refund provider')
}
