import Events from '@models/Events'
import Clients from '@models/Clients'
import Transactions from '@models/Transactions'
import OzonPayOrders from '@models/OzonPayOrders'
import OzonPaySettings from '@models/OzonPaySettings'
import { BRAND } from '@helpers/brand.mjs'
import { recordActivityHistory } from '@server/activityHistory'
import {
  createOzonPayOrder,
  getOzonFullRefundPositions,
  getOzonPayOrderDetails,
  getOzonPayOrderStatus,
  getOzonRefundOperationStatus,
  OzonPayApiError,
  refundOzonPayOrder,
  verifyOzonPayNotificationSignature,
} from './ozonPayClient.mjs'
import {
  checkedOzonPayUrl,
  getOzonPaymentState,
  isOzonPayId,
  openOzonCredentials,
  OzonPayError,
  ozonPayOrderId,
  verifyOzonOrderIdentity,
  verifyOzonRefundAmount,
} from './ozonPayDomain.mjs'

const lifetimeMs = 24 * 60 * 60 * 1000
const withCredentials = '+credentials +accessKey'
const refundComment = 'Возврат оплаты через Ozon Pay'

export const ozonPayUrls = (tenantId) => ({
  webhookUrl: `${BRAND.primaryUrl}/api/public/ozon-pay/webhook/${tenantId}`,
  returnUrl: `${BRAND.primaryUrl}/api/public/ozon-pay/return`,
})

const getOrder = (filter) => OzonPayOrders.findOne(filter).select(withCredentials).lean()

export async function makeOzonPayment({ tenantId, event, input }) {
  const eventId = String(event._id)
  const _id = ozonPayOrderId(tenantId, eventId, input.requestId)
  const filter = { _id, eventId, tenantId }
  let order = await getOrder(filter)
  if (!order) {
    if (!['active', 'closed'].includes(event.status))
      throw new OzonPayError('Ссылка доступна для подтверждённой или закрытой работы', 409)
    const settings = await OzonPaySettings.findOne({ _id: tenantId, tenantId, enabled: true })
      .select('+credentials').lean()
    if (!settings) throw new OzonPayError('Сначала подключите Ozon Pay в «Интеграциях»', 409)
    const clientId = event.clientId || null
    if (clientId && !(await Clients.exists({ _id: clientId, tenantId })))
      throw new OzonPayError('Клиент не найден', 404)
    const { accessKey, credentials, vat } = settings
    openOzonCredentials(settings)
    try {
      order = (await OzonPayOrders.create({
        ...filter, clientId, accessKey, credentials, vat,
        amountKopecks: input.amountKopecks,
        serviceName: input.serviceName,
        receiptEmail: input.receiptEmail,
        expiresAt: new Date(Date.now() + lifetimeMs),
      })).toObject()
    } catch (error) {
      if (error?.code !== 11000) throw error
      order = await getOrder(filter)
      if (!order) throw error
    }
  }
  if (order.amountKopecks !== input.amountKopecks || order.serviceName !== input.serviceName ||
    order.receiptEmail !== input.receiptEmail) {
    throw new OzonPayError('Данные ранее созданной ссылки отличаются', 409)
  }
  if (order.payUrl || order.status !== 'pending') return order
  return resumeOzonPayment({ ...filter, event })
}

export async function resumeOzonPayment({ event, ...filter }) {
  if (!['active', 'closed'].includes(event.status))
    throw new OzonPayError('Ссылка доступна для подтверждённой или закрытой работы', 409)
  const { tenantId } = filter
  if (!(await OzonPaySettings.exists({ _id: tenantId, tenantId, enabled: true })))
    throw new OzonPayError('Сначала подключите Ozon Pay в «Интеграциях»', 409)

  return withOzonOrderLease(filter, async (order, leasedOrder) => {
    if (order.payUrl || order.status !== 'pending') return order
    if (order.expiresAt <= new Date())
      throw new OzonPayError('Срок ссылки истёк. Проверьте статус оплаты', 409)

    const { webhookUrl, returnUrl } = ozonPayUrls(tenantId)
    let bank
    try {
      bank = await createOzonPayOrder({
        ...openOzonCredentials(order),
        extId: String(order._id),
        expiresAt: order.expiresAt.toISOString(),
        amountKopecks: order.amountKopecks,
        serviceName: order.serviceName,
        vat: order.vat,
        receiptEmail: order.receiptEmail,
        notificationUrl: webhookUrl,
        successUrl: returnUrl,
        failUrl: returnUrl,
      })
    } catch (error) {
      if (['auth', 'rejected'].includes(error.kind) && !order.bankOrderId) {
        await OzonPayOrders.updateOne(leasedOrder, { $set: { status: 'creation_failed' } })
      }
      throw error
    }
    verifyOzonOrderIdentity(order, bank)
    const payUrl = checkedOzonPayUrl(bank.payLink)
    return saveLeasedOzonOrder(leasedOrder, {
      bankOrderId: bank.id,
      ...(payUrl ? { payUrl } : {}),
      ...(typeof bank.isTestMode === 'boolean' ? { isTest: bank.isTestMode } : {}),
    })
  })
}

async function postOzonIncome(order) {
  const { _id, tenantId, eventId, clientId } = order
  if (!(await Events.exists({ _id: eventId, tenantId }))) return null
  const linkedClient = clientId && (await Clients.exists({ _id: clientId, tenantId }))
  const filter = { _id, tenantId, eventId }
  return postOzonTransaction({
    ...filter,
    clientId: linkedClient ? clientId : null,
    amount: order.amountKopecks / 100,
    type: 'income',
    category: 'final_payment',
    paymentMethod: 'account',
    comment: 'Оплата через Ozon Pay',
    date: new Date(),
  })
}

async function postOzonTransaction(transaction) {
  const { _id, eventId, tenantId, type, category } = transaction
  try {
    const created = await Transactions.create(transaction)
    await recordActivityHistory({
      tenantId,
      entityType: 'transaction',
      entityId: _id,
      operation: 'create',
      source: 'ozon_pay',
      after: created.toObject(),
    })
  } catch (error) {
    if (error?.code !== 11000 || !(await Transactions.exists({ _id, eventId, tenantId, type, category }))) throw error
  }
  return _id
}

const refundExpenseId = (order) => ozonPayOrderId(
  String(order.tenantId), String(order.eventId), `refund:${order._id}`,
)

const refundOperationId = (order) => ozonPayOrderId(
  String(order.tenantId), String(order.eventId), `refund:${order._id}:${order.refundAttempt || 1}`,
)

async function postOzonRefund(order) {
  if (!order.transactionId) return {}
  const { tenantId, eventId } = order
  const income = await Transactions.findOne({
    _id: order.transactionId, tenantId, eventId, type: 'income',
  }).select('clientId').lean()
  if (!income) return { refundAdjustmentRequired: true }

  const refundId = refundExpenseId(order)
  const filter = { tenantId, eventId, type: 'expense', category: 'refund' }
  if (await Transactions.exists({ ...filter, _id: refundId })) return { refundTransactionId: refundId }

  const amount = order.amountKopecks / 100
  if (order.refundStatus !== 'pending') {
    const automaticIds = await OzonPayOrders.distinct('refundTransactionId', {
      tenantId, eventId, refundTransactionId: { $exists: true },
    })
    const matchingExpense = await Transactions.exists({
      ...filter, amount, createdAt: { $gte: order.createdAt }, _id: { $nin: automaticIds },
      ...(income.clientId ? { clientId: { $in: [income.clientId, null] } } : {}),
    })
    if (matchingExpense) return { refundAdjustmentRequired: true }
  }

  const clientExists = income.clientId && await Clients.exists({ _id: income.clientId, tenantId })
  const refundTransactionId = await postOzonTransaction({
    ...filter, _id: refundId, amount, date: new Date(),
    clientId: clientExists ? income.clientId : null,
    paymentMethod: 'account', comment: refundComment,
  })
  return { refundTransactionId }
}

async function saveLeasedOzonOrder(filter, update) {
  const saved = await OzonPayOrders.findOneAndUpdate(filter, { $set: update },
    { returnDocument: 'after' }).lean()
  if (!saved) throw new OzonPayError('Платёж уже проверяется. Повторите чуть позже', 409)
  return saved
}

async function withOzonOrderLease(filter, run, leaseMs = 30_000) {
  const now = new Date()
  const lease = new Date(now.getTime() + leaseMs)
  const order = await OzonPayOrders.findOneAndUpdate(
    { ...filter, $or: [{ syncLeaseUntil: { $exists: false } }, { syncLeaseUntil: { $lte: now } }] },
    { $set: { syncLeaseUntil: lease } },
    { returnDocument: 'after' },
  ).select(withCredentials).lean()
  if (!order) {
    if (await OzonPayOrders.exists(filter)) throw new OzonPayError('Платёж уже проверяется. Повторите чуть позже', 409)
    throw new OzonPayError('Платёж не найден', 404)
  }

  const leasedOrder = { ...filter, syncLeaseUntil: lease }
  try {
    return await run(order, leasedOrder)
  } finally {
    await OzonPayOrders.updateOne(leasedOrder, { $unset: { syncLeaseUntil: '' } })
  }
}

async function completeOzonRefund(order, leasedOrder, bank) {
  verifyOzonRefundAmount(order, bank)
  const posting = await postOzonRefund(order)
  return saveLeasedOzonOrder(leasedOrder, {
    ...posting,
    bankOrderId: bank.id,
    status: 'refunded',
    refundStatus: 'succeeded',
  })
}

const failOzonRefund = (order, leasedOrder) => saveLeasedOzonOrder(leasedOrder, {
  refundStatus: 'failed', refundAttempt: (order.refundAttempt || 1) + 1,
})

export async function startOzonRefund(filter) {
  return withOzonOrderLease(filter, async (order, leasedOrder) => {
    if (order.isTest === true)
      throw new OzonPayError('Тестовый платёж не подлежит возврату', 409)
    if (order.status === 'refunded' || ['pending', 'succeeded'].includes(order.refundStatus)) return order
    if (order.status !== 'paid')
      throw new OzonPayError('Возврат доступен для подтверждённой оплаты', 409)

    const credentials = { ...openOzonCredentials(order), extId: String(order._id) }
    const bank = await getOzonPayOrderStatus(credentials)
    verifyOzonOrderIdentity(order, bank)
    if (bank.status === 'STATUS_REFUNDED') return completeOzonRefund(order, leasedOrder, bank)
    if (bank.status !== 'STATUS_PAID')
      throw new OzonPayError('Банк не подтвердил возможность полного возврата', 409)
    verifyOzonRefundAmount(order, bank)

    const details = await getOzonPayOrderDetails(credentials)
    verifyOzonOrderIdentity(order, details, bank.id)
    if (details.status !== 'STATUS_PAID' || details.isTestMode === true)
      throw new OzonPayError('Банк не подтвердил возможность полного возврата', 409)
    const positions = getOzonFullRefundPositions(details, order.amountKopecks)
    const requested = await saveLeasedOzonOrder(leasedOrder, {
      refundStatus: 'pending',
    })
    try {
      await refundOzonPayOrder({
        ...credentials, id: bank.id, extId: refundOperationId(order),
        amountKopecks: order.amountKopecks, positions,
      })
    } catch (error) {
      // Transport failures and malformed responses cannot prove the bank rejected the request.
      if (!(error instanceof OzonPayApiError)) throw error
      if (!['auth', 'rejected', 'not_found'].includes(error.kind)) return requested
      if (order.refundStatus === 'failed') await saveLeasedOzonOrder(leasedOrder, { refundStatus: 'failed' })
      else await OzonPayOrders.updateOne(leasedOrder, { $unset: { refundStatus: '' } })
      throw error
    }

    const confirmed = await getOzonPayOrderStatus(credentials).catch(() => null)
    if (!confirmed) return requested
    verifyOzonOrderIdentity(order, confirmed, bank.id)
    return confirmed.status === 'STATUS_REFUNDED'
      ? completeOzonRefund(requested, leasedOrder, confirmed)
      : requested
  }, 50_000)
}

export async function syncOzonPayment(filter, notificationOrderId) {
  return withOzonOrderLease(filter, async (order, leasedOrder) => {
    if (order.status === 'refunded' || order.refundStatus === 'succeeded') return order
    const credentials = { ...openOzonCredentials(order), extId: String(order._id) }
    let bank
    try {
      bank = await getOzonPayOrderStatus(credentials)
    } catch (error) {
      if (error.kind !== 'not_found' || notificationOrderId || order.bankOrderId || order.expiresAt > new Date()) throw error
      return saveLeasedOzonOrder(leasedOrder, { status: 'expired' })
    }
    verifyOzonOrderIdentity(order, bank, notificationOrderId)
    if (bank.status === 'STATUS_REFUNDED') {
      // An incoming notification can trigger payment reconciliation, never refund accounting.
      return notificationOrderId || order.isTest === true
        ? order
        : completeOzonRefund(order, leasedOrder, bank)
    }
    if (!notificationOrderId && order.refundStatus === 'pending' && bank.status === 'STATUS_PAID') {
      verifyOzonRefundAmount(order, bank)
      const details = await getOzonPayOrderDetails(credentials)
      verifyOzonOrderIdentity(order, details, bank.id)
      if (details.status === 'STATUS_PAID' &&
        getOzonRefundOperationStatus(details, refundOperationId(order), order.amountKopecks) === 'REFUND_FAILED')
        return failOzonRefund(order, leasedOrder)
    }
    let status = getOzonPaymentState(order, bank)
    let transactionId = order.transactionId
    if (status === 'paid' && !transactionId) {
      transactionId = await postOzonIncome(order)
      if (!transactionId) status = 'review'
    }
    const update = { bankOrderId: bank.id, status }
    if (transactionId) update.transactionId = transactionId
    if (typeof bank.isTestMode === 'boolean' && typeof order.isTest !== 'boolean') update.isTest = bank.isTestMode
    if (status === 'pending' && !order.payUrl) {
      const details = await getOzonPayOrderDetails(credentials)
      verifyOzonOrderIdentity(order, details, bank.id)
      const payUrl = checkedOzonPayUrl(details.payLink)
      if (payUrl) update.payUrl = payUrl
    }
    return saveLeasedOzonOrder(leasedOrder, update)
  })
}

export async function handleOzonNotification(tenantId, notification) {
  const { extOrderID, orderID, amount, currencyCode } = notification || {}
  if (!isOzonPayId(extOrderID) || typeof orderID !== 'string' || !orderID || currencyCode !== '643')
    throw new OzonPayError('Некорректное уведомление', 400)
  const filter = { _id: extOrderID, tenantId }
  const order = await getOrder(filter)
  if (!order || !verifyOzonPayNotificationSignature(notification, openOzonCredentials(order)))
    throw new OzonPayError('Неверная подпись уведомления', 403)
  if (String(amount) !== String(order.amountKopecks) || (order.bankOrderId && order.bankOrderId !== orderID))
    throw new OzonPayError('Уведомление не соответствует платежу', 409)
  return syncOzonPayment(filter, orderID)
}
