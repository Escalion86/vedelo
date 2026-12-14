import Payments from '@models/Payments'
import SiteSettings from '@models/SiteSettings'
import Tariffs from '@models/Tariffs'
import Users from '@models/Users'
import { BRAND } from '@helpers/brand.mjs'
import { billingIdentity, canSelectTariff, sameTariffId } from '@helpers/personalTariffs.mjs'
import { recordPaymentSucceeded } from '@server/acquisitionFunnel'
import { getBillingConfig } from '@server/billingConfig'
import dbConnect from '@server/dbConnect'
import { getMobileBillingUserFilter } from '@server/mobile/billingStore'
import { claimPaymentIntent, getReusablePaymentIntentData, resolvePaymentIdempotenceKey } from '@server/paymentIntent'
import personalTariffs from '@server/personalTariffs'
import { createReferralRewardForBalanceTopup } from '@server/referralRewards'
import { resolveTrustedRequestOrigin } from '@server/trustedOrigin'
import { getOzonBillingCredentials, isOzonBillingConfigured, OZON_BILLING_PROVIDER } from './ozonBillingConfig'
import { createOzonPayOrder, getOzonPayOrderStatus, OzonPayApiError, verifyOzonPayNotificationSignature } from './ozonPayClient.mjs'
import { checkedOzonPayUrl, getOzonPaymentState, isOzonPayId, verifyOzonOrderIdentity } from './ozonPayDomain.mjs'

const MIN_AMOUNT = 100
const MAX_AMOUNT = 300000
const PAYMENT_TTL = 24 * 60 * 60 * 1000
const PAID = 'STATUS_PAID'
const WEBHOOK_PATH = '/api/billing/ozon-pay/webhook'
const EXTERNAL_ID = /^vb_[a-z\d_-]{32}$/i

export class OzonBillingError extends Error {
  constructor(code, message, status = 400) {
    super(message)
    this.code = code
    this.status = status
  }
}

function amountInKopecks(value) {
  const raw = typeof value === 'number' || typeof value === 'string' ? String(value).trim() : ''
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return NaN
  const [whole, fraction = ''] = raw.split('.')
  const amount = Number(whole) * 100 + Number(fraction.padEnd(2, '0'))
  return Number.isSafeInteger(amount) ? amount : NaN
}

const paymentFilter = (payment) => ({
  _id: payment._id, tenantId: payment.tenantId, userId: payment.userId, provider: OZON_BILLING_PROVIDER,
})

export const getOzonBillingOrderIdentity = (payment) => ({
  _id: `vb_${Buffer.from(`${payment.tenantId}${payment._id}`, 'hex').toString('base64url')}`,
  amountKopecks: amountInKopecks(payment.amount),
  isTest: payment.ozonTestMode,
  bankOrderId: payment.providerPaymentId,
})

function getCredentials() {
  const credentials = getOzonBillingCredentials()
  if (!credentials) throw new OzonBillingError('PAYMENT_UNAVAILABLE', 'Ozon Банк не настроен', 503)
  return credentials
}

function getReturnUrl(returnUrl, paymentId) {
  let url
  try { url = new URL(returnUrl) } catch { throw new OzonBillingError('PAYMENT_RETURN_INVALID', 'Некорректный адрес возврата') }
  if (resolveTrustedRequestOrigin(null, url.origin) !== url.origin || url.username || url.password ||
    !['/cabinet/tariff-select', '/payment'].includes(url.pathname)) {
    throw new OzonBillingError('PAYMENT_RETURN_INVALID', 'Некорректный адрес возврата')
  }
  url.searchParams.set('paymentId', String(paymentId))
  return url.href
}

function providerFailure(error) {
  if (error instanceof OzonPayApiError && ['unavailable', 'not_found'].includes(error.kind)) {
    return new OzonBillingError('PAYMENT_TEMPORARILY_UNAVAILABLE', 'Ozon Банк пока не подтвердил запрос. Повторите попытку', 503)
  }
  return new OzonBillingError('PAYMENT_PROVIDER_ERROR', 'Не удалось получить подтверждение от Ozon Банка', 502)
}

function assertOrderMatches(order, bank, notificationOrderId) {
  try { verifyOzonOrderIdentity(order, bank, notificationOrderId) } catch {
    throw new OzonBillingError('PAYMENT_PROVIDER_MISMATCH', 'Ozon Банк вернул данные другого платежа', 502)
  }
}

export async function createOzonBillingPayment({ body, userId, tenantId, returnUrl }) {
  const config = await getBillingConfig()
  if (config.paymentProvider !== OZON_BILLING_PROVIDER)
    throw new OzonBillingError('PAYMENT_PROVIDER_INACTIVE', 'Для новых платежей выбран другой банк', 409)
  if (!isOzonBillingConfigured())
    throw new OzonBillingError('PAYMENT_UNAVAILABLE', 'Ozon Банк не настроен', 503)
  const user = await Users.findOne(getMobileBillingUserFilter({ userId, tenantId })).lean()
  if (!user) throw new OzonBillingError('USER_NOT_FOUND', 'Пользователь не найден', 404)

  const purpose = body?.purpose ?? 'balance'
  if (!['tariff', 'balance'].includes(purpose))
    throw new OzonBillingError('PAYMENT_PURPOSE_INVALID', 'Неизвестное назначение платежа')
  let tariff = null
  let tariffOrder
  let description = 'Пополнение баланса Ведело'
  if (purpose === 'tariff') {
    if (!isOzonPayId(body?.tariffId)) throw new OzonBillingError('TARIFF_INVALID', 'Тариф не найден')
    tariff = await Tariffs.findById(body.tariffId).lean()
    if (!canSelectTariff(user, tariff)) throw new OzonBillingError('TARIFF_NOT_FOUND', 'Тариф не найден', 404)
    const prepared = await personalTariffs.prepare({
      user, tariff, months: body.months, quoteKey: body.quoteKey, config, upgrade: body.upgrade,
    })
    if (!prepared.ok)
      throw new OzonBillingError(prepared.code || 'TARIFF_INVALID', prepared.error, prepared.status)
    tariffOrder = prepared.order
    description = `Оплата тарифа Ведело «${String(tariff.title || '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 100)}»`
  }
  if (tariffOrder) description += tariffOrder.upgrade ? ' до конца периода' : ` на ${tariffOrder.months} мес.`
  const amountKopecks = amountInKopecks(tariffOrder ? tariffOrder.paymentAmount : body?.amount)
  const amount = amountKopecks / 100
  if (!Number.isSafeInteger(amountKopecks) || amount < MIN_AMOUNT || amount > MAX_AMOUNT) {
    throw new OzonBillingError('TOPUP_AMOUNT_INVALID', `Сумма должна быть от ${MIN_AMOUNT} до ${MAX_AMOUNT} руб. с точностью до копейки`)
  }
  const { key: idempotenceKey } = resolvePaymentIdempotenceKey(body?.idempotenceKey)
  if (!idempotenceKey) throw new OzonBillingError('PAYMENT_KEY_INVALID', 'Некорректный ключ платёжного запроса')
  const expected = { provider: OZON_BILLING_PROVIDER, purpose, tariffId: tariff?._id ?? null, amount, tariffOrder }
  const { payment } = await claimPaymentIntent({
    PaymentsModel: Payments,
    tenantId,
    userId: user._id,
    idempotenceKey,
    values: { ...expected, type: 'topup', source: OZON_BILLING_PROVIDER, status: 'pending', comment: description },
  })
  const expiresAt = new Date(new Date(payment.createdAt).getTime() + PAYMENT_TTL)
  if (payment.status !== 'pending' || expiresAt <= new Date() ||
    payment.provider !== expected.provider || payment.purpose !== purpose ||
    payment.tariffOrder?.months !== tariffOrder?.months ||
    payment.tariffOrder?.quoteKey !== tariffOrder?.quoteKey ||
    payment.tariffOrder?.sourceKey !== tariffOrder?.sourceKey ||
    String(payment.tariffId || '') !== String(expected.tariffId || '') || Number(payment.amount) !== amount) {
    throw new OzonBillingError('PAYMENT_INTENT_CONFLICT', 'Платёж уже обработан, истёк или имеет другие параметры', 409)
  }
  if (payment.rawProviderStatus === PAID)
    throw new OzonBillingError('PAYMENT_PENDING_SYNC', 'Платёж проверяется', 409)
  const reusable = getReusablePaymentIntentData(payment, expected)
  if (reusable && checkedOzonPayUrl(reusable.confirmationUrl)) return { data: reusable, status: 200 }

  const order = getOzonBillingOrderIdentity(payment)
  const redirect = getReturnUrl(returnUrl, payment._id)
  const email = String(user.email || '').trim()
  const receiptEmail = email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) ? email : undefined
  let bank
  try {
    // Ozon uses extId as the idempotence key even if the previous response was lost.
    bank = await createOzonPayOrder({
      ...getCredentials(), extId: order._id, amountKopecks, expiresAt: expiresAt.toISOString(),
      serviceName: payment.comment,
      receiptEmail,
      notificationUrl: `${BRAND.primaryUrl}${WEBHOOK_PATH}`,
      successUrl: redirect,
      failUrl: redirect,
    })
  } catch (error) {
    if (error instanceof OzonBillingError) throw error
    throw providerFailure(error)
  }
  assertOrderMatches(order, bank)
  const confirmationUrl = checkedOzonPayUrl(bank.payLink)
  if (!confirmationUrl)
    throw new OzonBillingError('PAYMENT_CONFIRMATION_INVALID', 'Ozon Банк не вернул безопасную ссылку на оплату', 502)
  const stored = await Payments.updateOne(
    { ...paymentFilter(payment), status: 'pending', rawProviderStatus: { $ne: PAID },
      providerPaymentId: { $in: ['', bank.id] } },
    { $set: {
      confirmationUrl,
      providerPaymentId: bank.id,
      rawProviderStatus: bank.status === PAID ? 'CREATED' : bank.status,
      ...(typeof bank.isTestMode === 'boolean' ? { ozonTestMode: bank.isTestMode } : {}),
    } },
  )
  if (!stored.matchedCount) throw new OzonBillingError('PAYMENT_PENDING_SYNC', 'Платёж уже проверяется', 409)
  return {
    status: 201,
    data: {
      paymentId: String(payment._id), providerPaymentId: bank.id, status: bank.status === PAID ? 'CREATED' : bank.status,
      amount: amount.toFixed(2), confirmationUrl,
    },
  }
}

async function completeReferral(payment) {
  if (!payment.referralRewardPending) return
  try {
    await createReferralRewardForBalanceTopup({ payment, UsersModel: Users, PaymentsModel: Payments, SiteSettingsModel: SiteSettings })
  } catch {
    console.error('Ozon billing: deferred referral reward')
  }
}

async function settleConfirmedPayment(payment) {
  const filter = paymentFilter(payment)
  const userFilter = getMobileBillingUserFilter(payment)
  const paymentId = String(payment._id)
  const creditMarker = `ozonBillingCredits.${paymentId}`
  // The credit and its durable replay marker are stored in the same MongoDB write.
  await Users.updateOne(
    { ...userFilter, [creditMarker]: { $exists: false } },
    [{ $set: {
      balance: { $round: [{ $add: [{ $ifNull: ['$balance', 0] }, Number(payment.amount)] }, 2] },
      walletSources: { $concatArrays: [
        { $ifNull: ['$walletSources', []] },
        [{ paymentId, amountKopecks: amountInKopecks(payment.amount) }],
      ] },
      billingRevision: { $add: [{ $ifNull: ['$billingRevision', 0] }, 1] },
      [creditMarker]: 'credited',
    } }],
    { updatePipeline: true },
  )
  const user = await Users.findOne(userFilter).select('+ozonBillingCredits +pendingBillingReceipt +walletSources').lean()
  if (!user?.ozonBillingCredits?.[paymentId])
    throw new OzonBillingError('PAYMENT_USER_NOT_FOUND', 'Не удалось найти получателя платежа', 409)

  let warning
  if (payment.purpose === 'tariff') {
    if (user.ozonBillingCredits[paymentId] === 'tariff') {
      await personalTariffs.flushReceipt(user)
    } else {
      const tariff = await Tariffs.findById(payment.tariffId).lean()
      const tariffAvailable = canSelectTariff(user, tariff) && (payment.tariffOrder
        ? amountInKopecks(payment.tariffOrder.paymentAmount) === amountInKopecks(payment.amount)
        : !sameTariffId(tariff._id, user.tariffId) && amountInKopecks(tariff.price) === amountInKopecks(payment.amount))
      if (tariffAvailable) {
        const result = await personalTariffs.change({ user, tariff, paidOzonOrderId: paymentId, paidOrder: payment.tariffOrder })
        if (!result.ok && result.status !== 402 && !['TARIFF_QUOTE_CHANGED', 'TARIFF_BLOCKED'].includes(result.code))
          throw new OzonBillingError('PAYMENT_PENDING_SYNC', 'Платёж получен. Повторите сверку тарифа', 409)
        if (!result.ok) warning = 'Платёж зачислен на баланс. Проверьте текущий тариф и остаток средств.'
      } else {
        warning = 'Платёж зачислен на баланс. Тариф изменился или уже подключён.'
      }
    }
  }

  const completed = await Payments.findOneAndUpdate(
    { ...filter, status: 'pending', rawProviderStatus: PAID },
    { $set: {
      status: 'succeeded',
      paidAt: new Date(),
      referralRewardPending: payment.purpose === 'balance',
      walletTracked: true,
      ...(warning ? { comment: `${payment.comment}. ${warning}`, billingWarning: warning } : {}),
    } },
    { returnDocument: 'after' },
  ).lean()
  if (!completed) {
    const refreshed = await Payments.findOne(filter).lean()
    if (refreshed?.status === 'succeeded')
      return { ok: true, status: 'succeeded', alreadyProcessed: true, warning: refreshed.billingWarning }
    throw new OzonBillingError('PAYMENT_PENDING_SYNC', 'Платёж получен. Повторите проверку', 409)
  }
  await completeReferral(completed)
  try { await recordPaymentSucceeded(completed.userId, completed.paidAt) } catch {
    console.error('Ozon billing: acquisition update failed')
  }
  return { ok: true, status: 'succeeded', warning }
}

async function reconcilePayment(payment, notificationOrderId) {
  if (payment.status === 'succeeded') {
    await completeReferral(payment)
    return { ok: true, status: 'succeeded', alreadyProcessed: true, warning: payment.billingWarning }
  }
  if (payment.status !== 'pending') return { ok: true, status: payment.status }
  const order = getOzonBillingOrderIdentity(payment)
  if (payment.rawProviderStatus === PAID) return settleConfirmedPayment(payment)

  let bank
  try { bank = await getOzonPayOrderStatus({ ...getCredentials(), extId: order._id }) } catch (error) {
    if (error instanceof OzonBillingError) throw error
    throw providerFailure(error)
  }
  assertOrderMatches(order, bank, notificationOrderId)
  const state = getOzonPaymentState({ ...order, status: payment.status }, bank)
  if (state === 'review')
    throw new OzonBillingError('PAYMENT_PROVIDER_MISMATCH', 'Ozon Банк вернул данные, которые требуют сверки', 502)

  const filter = paymentFilter(payment)
  const status = ['test_paid', 'canceled', 'expired', 'refunded'].includes(state) ? 'canceled' : 'pending'
  const current = await Payments.findOneAndUpdate(
    { ...filter, status: 'pending', rawProviderStatus: { $ne: PAID }, providerPaymentId: { $in: ['', bank.id] } },
    { $set: {
      status,
      providerPaymentId: bank.id,
      rawProviderStatus: state === 'test_paid' ? 'TEST_PAID' : bank.status,
    } },
    { returnDocument: 'after' },
  ).lean() || await Payments.findOne(filter).lean()
  if (!current) throw new OzonBillingError('PAYMENT_NOT_FOUND', 'Платёж не найден', 404)
  if (current.status === 'pending' && current.rawProviderStatus === PAID) return settleConfirmedPayment(current)
  return { ok: true, status: current.status, warning: current.billingWarning }
}

export async function syncOzonBillingPayment({ paymentId, userId, tenantId }) {
  if (!isOzonPayId(paymentId)) throw new OzonBillingError('PAYMENT_ID_INVALID', 'Некорректный платёж')
  const payment = await Payments.findOne({ _id: paymentId, userId, tenantId, provider: OZON_BILLING_PROVIDER }).lean()
  if (!payment) throw new OzonBillingError('PAYMENT_NOT_FOUND', 'Платёж не найден', 404)
  return reconcilePayment(payment)
}

export async function acceptOzonBillingNotification(payload) {
  const externalId = payload?.extOrderID
  if (typeof externalId !== 'string' || !EXTERNAL_ID.test(externalId) ||
    !verifyOzonPayNotificationSignature(payload, getCredentials()))
    throw new OzonBillingError('PAYMENT_SIGNATURE_INVALID', 'Неверная подпись уведомления', 403)
  const id = Buffer.from(externalId.slice(3), 'base64url').toString('hex')
  const tenantId = id.slice(0, 24)
  const paymentId = id.slice(24)
  await dbConnect()
  const payment = await Payments.findOne({ _id: paymentId, tenantId, provider: OZON_BILLING_PROVIDER }).lean()
  if (!payment) throw new OzonBillingError('PAYMENT_NOT_FOUND', 'Платёж не найден', 404)
  const order = getOzonBillingOrderIdentity(payment)
  if (String(order.amountKopecks) !== String(payload.amount) ||
    (order.bankOrderId && order.bankOrderId !== payload.orderID)) {
    throw new OzonBillingError('PAYMENT_PROVIDER_MISMATCH', 'Уведомление не соответствует платежу', 409)
  }
  return reconcilePayment(payment, payload.orderID)
}
