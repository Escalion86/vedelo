import crypto from 'crypto'
import { refundAmountKopecks } from '../helpers/bankRefunds.mjs'

const YOOKASSA_API_URL = 'https://api.yookassa.ru/v3'
const REFUND_REQUEST_TIMEOUT_MS = 15_000

const refundErrorMessages = {
  auth: 'ЮKassa отклонила ключи магазина',
  not_found: 'ЮKassa не нашла оплату или возврат',
  rejected: 'ЮKassa отклонила возврат',
  unavailable: 'Не удалось получить результат операции от ЮKassa',
  invalid_response: 'ЮKassa вернула неожиданный ответ по возврату',
}

class YookassaRefundError extends Error {
  constructor(kind, status) {
    super(refundErrorMessages[kind])
    this.name = 'YookassaRefundError'
    this.kind = kind
    this.status = status
  }
}

const getYookassaConfig = () => {
  const shopId = String(process.env.YOOKASSA_SHOP_ID || '').trim()
  const secretKey = String(process.env.YOOKASSA_SECRET_KEY || '').trim()
  const returnUrl = String(
    process.env.YOOKASSA_RETURN_URL || `${process.env.DOMAIN || 'https://vedelo.ru'}/cabinet/tariff-select`
  ).trim()
  return { shopId, secretKey, returnUrl }
}

const isYookassaConfigured = () => {
  const { shopId, secretKey } = getYookassaConfig()
  return Boolean(shopId && secretKey)
}

const getAuthHeader = () => {
  const { shopId, secretKey } = getYookassaConfig()
  return `Basic ${Buffer.from(`${shopId}:${secretKey}`).toString('base64')}`
}

const normalizeAmount = (amount) => {
  const value = Number(amount)
  if (!Number.isFinite(value) || value <= 0) return ''
  return value.toFixed(2)
}

const buildReceipt = ({ amount, description, user }) => {
  if (process.env.YOOKASSA_SEND_RECEIPT !== 'true') return undefined
  const vatCode = Number(process.env.YOOKASSA_VAT_CODE || 1)
  const customer = {}
  if (user?.email) customer.email = user.email
  if (user?.phone) customer.phone = String(user.phone).replace(/\D/g, '')
  if (!customer.email && !customer.phone) return undefined

  return {
    customer,
    items: [
      {
        description: String(description || 'Оплата Ведело').slice(0, 128),
        quantity: '1.00',
        amount: {
          value: normalizeAmount(amount),
          currency: 'RUB',
        },
        vat_code: vatCode,
        payment_mode: 'full_payment',
        payment_subject: 'service',
      },
    ],
  }
}

const createYookassaPayment = async ({
  amount,
  description,
  metadata,
  returnUrl,
  idempotenceKey,
  user,
}) => {
  const value = normalizeAmount(amount)
  if (!value) throw new Error('Некорректная сумма платежа')
  const config = getYookassaConfig()
  if (!config.shopId || !config.secretKey) {
    throw new Error('ЮKassa не настроена')
  }

  const body = {
    amount: {
      value,
      currency: 'RUB',
    },
    capture: true,
    confirmation: {
      type: 'redirect',
      return_url: returnUrl || config.returnUrl,
    },
    description: String(description || 'Оплата Ведело').slice(0, 128),
    metadata,
    receipt: buildReceipt({ amount, description, user }),
  }
  if (!body.receipt) delete body.receipt

  const response = await fetch(`${YOOKASSA_API_URL}/payments`, {
    method: 'POST',
    headers: {
      Authorization: getAuthHeader(),
      'Content-Type': 'application/json',
      'Idempotence-Key': idempotenceKey || crypto.randomUUID(),
    },
    body: JSON.stringify(body),
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(payload?.description || payload?.message || 'Ошибка ЮKassa')
  }
  return payload
}

const getYookassaPayment = async (paymentId) => {
  if (!paymentId) return null
  const config = getYookassaConfig()
  if (!config.shopId || !config.secretKey) {
    throw new Error('ЮKassa не настроена')
  }
  const response = await fetch(`${YOOKASSA_API_URL}/payments/${paymentId}`, {
    headers: {
      Authorization: getAuthHeader(),
      'Content-Type': 'application/json',
    },
  })
  const payload = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(payload?.description || payload?.message || 'Ошибка ЮKassa')
  }
  return payload
}

const isProviderId = (value) => typeof value === 'string' && /^[\w-]{1,128}$/.test(value)
const isUuid = (value) => typeof value === 'string' && /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(value)

function refundErrorKind(status, payload) {
  if (status === 401 || status === 403) return 'auth'
  if (status === 404) return 'not_found'
  if (status === 400 && payload?.type === 'error') return 'rejected'
  if (status >= 500 || [408, 429].includes(status)) return 'unavailable'
  return 'invalid_response'
}

async function requestRefund(path, { fetchImpl, body, idempotenceKey }) {
  if (!isYookassaConfigured()) throw new YookassaRefundError('auth')
  let response
  try {
    response = await fetchImpl(`${YOOKASSA_API_URL}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        Authorization: getAuthHeader(),
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json', 'Idempotence-Key': idempotenceKey } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(REFUND_REQUEST_TIMEOUT_MS),
      cache: 'no-store',
      redirect: 'error',
    })
  } catch {
    throw new YookassaRefundError('unavailable')
  }
  const { status } = response
  const payload = await response.json().catch(() => null)
  if (!response.ok) throw new YookassaRefundError(refundErrorKind(status, payload), status)
  return payload
}

function assertRefund(refund, { paymentId, refundId, amountKopecks } = {}) {
  const amount = typeof refund?.amount?.value === 'string' ? refundAmountKopecks(refund.amount.value) : null
  if (!isProviderId(refund?.id) || !isProviderId(refund.payment_id) ||
    !['pending', 'succeeded', 'canceled'].includes(refund.status) ||
    refund.amount?.currency !== 'RUB' || !(amount > 0) ||
    (paymentId !== undefined && refund.payment_id !== paymentId) ||
    (refundId !== undefined && refund.id !== refundId) ||
    (amountKopecks !== undefined && amount !== amountKopecks)) {
    throw new YookassaRefundError('invalid_response')
  }
  return refund
}

const createYookassaRefund = async ({ paymentId, amountKopecks, idempotenceKey, receipt }, { fetchImpl = fetch } = {}) => {
  if (!isProviderId(paymentId) || !Number.isSafeInteger(amountKopecks) || amountKopecks <= 0 || !isUuid(idempotenceKey)) {
    throw new YookassaRefundError('rejected')
  }
  const value = `${Math.floor(amountKopecks / 100)}.${String(amountKopecks % 100).padStart(2, '0')}`
  const refund = await requestRefund('/refunds', {
    fetchImpl,
    idempotenceKey,
    body: {
      payment_id: paymentId,
      amount: { value, currency: 'RUB' },
      ...(receipt ? { receipt } : {}),
    },
  })
  return assertRefund(refund, { paymentId, amountKopecks })
}

const getYookassaRefund = async (refundId, { fetchImpl = fetch } = {}) => {
  if (!isProviderId(refundId)) throw new YookassaRefundError('rejected')
  const refund = await requestRefund(`/refunds/${encodeURIComponent(refundId)}`, { fetchImpl })
  return assertRefund(refund, { refundId })
}

const listYookassaRefunds = async ({ paymentId, cursor }, { fetchImpl = fetch } = {}) => {
  if (!isProviderId(paymentId)) throw new YookassaRefundError('rejected')
  const params = new URLSearchParams({ payment_id: paymentId, limit: '100' })
  if (cursor) params.set('cursor', cursor)
  const result = await requestRefund(`/refunds?${params}`, { fetchImpl })
  if (!Array.isArray(result?.items)) throw new YookassaRefundError('invalid_response')
  return { ...result, items: result.items.map((item) => assertRefund(item, { paymentId })) }
}

export {
  YookassaRefundError,
  createYookassaPayment,
  createYookassaRefund,
  getYookassaConfig,
  getYookassaPayment,
  getYookassaRefund,
  isYookassaConfigured,
  listYookassaRefunds,
  normalizeAmount,
}
