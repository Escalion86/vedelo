import Events from '@models/Events'
import Clients from '@models/Clients'
import Transactions from '@models/Transactions'
import OzonPayOrders from '@models/OzonPayOrders'
import OzonPaySettings from '@models/OzonPaySettings'
import { BRAND } from '@helpers/brand.mjs'
import { recordActivityHistory } from '@server/activityHistory'
import {
  createOzonPayOrder,
  getOzonPayOrderDetails,
  getOzonPayOrderStatus,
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
} from './ozonPayDomain.mjs'

const lifetimeMs = 24 * 60 * 60 * 1000
const withCredentials = '+credentials +accessKey'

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
  const transaction = {
    ...filter,
    clientId: linkedClient ? clientId : null,
    amount: order.amountKopecks / 100,
    type: 'income',
    category: 'final_payment',
    paymentMethod: 'account',
    comment: 'Оплата через Ozon Pay',
    date: new Date(),
  }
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
    if (error?.code !== 11000 || !(await Transactions.exists(filter))) throw error
  }
  return _id
}

async function saveLeasedOzonOrder(filter, update) {
  const saved = await OzonPayOrders.findOneAndUpdate(filter, { $set: update },
    { returnDocument: 'after' }).lean()
  if (!saved) throw new OzonPayError('Платёж уже проверяется. Повторите чуть позже', 409)
  return saved
}

async function withOzonOrderLease(filter, run) {
  const now = new Date()
  const lease = new Date(now.getTime() + 30_000)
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

export async function syncOzonPayment(filter, notificationOrderId) {
  return withOzonOrderLease(filter, async (order, leasedOrder) => {
    const credentials = { ...openOzonCredentials(order), extId: String(order._id) }
    let bank
    try {
      bank = await getOzonPayOrderStatus(credentials)
    } catch (error) {
      if (error.kind !== 'not_found' || notificationOrderId || order.bankOrderId || order.expiresAt > new Date()) throw error
      return saveLeasedOzonOrder(leasedOrder, { status: 'expired' })
    }
    verifyOzonOrderIdentity(order, bank, notificationOrderId)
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
