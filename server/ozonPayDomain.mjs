import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

export class OzonPayError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export const isOzonPayId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)

export const ozonPayOrderId = (tenantId, eventId, requestId) =>
  createHash('sha256').update(`ozon-pay:${tenantId}:${eventId}:${requestId}`).digest('hex').slice(0, 24)

export function readOzonPaymentInput(body) {
  const { amount, serviceName, receiptEmail, requestId } = body || {}
  const decimalAmount = typeof amount === 'number' || typeof amount === 'string' ? String(amount) : ''
  const money = /^(\d+)(?:\.(\d{1,2}))?$/.exec(decimalAmount)
  const amountKopecks = money && (Number(money[1]) * 100 + Number((money[2] || '').padEnd(2, '0')))
  if (!Number.isSafeInteger(amountKopecks) || amountKopecks <= 0)
    throw new OzonPayError('Укажите сумму в рублях с точностью до копейки')
  const name = typeof serviceName === 'string' ? serviceName.trim() : ''
  if (!name || name.length > 128 || /[\u0000-\u001f\u007f]/u.test(name))
    throw new OzonPayError('Укажите наименование услуги для чека, до 128 символов')
  const email = typeof receiptEmail === 'string' ? receiptEmail.trim() : ''
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email))
    throw new OzonPayError('Укажите email клиента для отправки чека')
  if (typeof requestId !== 'string' || !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i.test(requestId))
    throw new OzonPayError('Некорректный идентификатор запроса')
  return { amountKopecks, serviceName: name, receiptEmail: email, requestId: requestId.toLowerCase() }
}

function getEncryptionKey() {
  const key = process.env.OZON_PAY_ENCRYPTION_KEY || ''
  if (!/^[a-f\d]{64}$/i.test(key))
    throw new OzonPayError('Хранение ключей Ozon Pay не настроено на сервере', 503)
  return Buffer.from(key, 'hex')
}

export function sealOzonCredentials(tenantId, accessKey, credentials) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', getEncryptionKey(), iv)
  cipher.setAAD(Buffer.from(`${tenantId}:${accessKey}`))
  const encrypted = Buffer.concat([cipher.update(JSON.stringify(credentials), 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), encrypted].map((item) => item.toString('base64url')).join('.')
}

export function openOzonCredentials({ tenantId, accessKey, credentials }) {
  const key = getEncryptionKey()
  try {
    const [iv, tag, encrypted] = credentials.split('.').map((item) => Buffer.from(item, 'base64url'))
    const cipher = createDecipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(`${tenantId}:${accessKey}`))
    cipher.setAuthTag(tag)
    const payload = JSON.parse(Buffer.concat([cipher.update(encrypted), cipher.final()]).toString('utf8'))
    return { accessKey, secretKey: payload.secretKey, notificationSecretKey: payload.notificationSecretKey }
  } catch {
    throw new OzonPayError('Не удалось прочитать ключи Ozon Pay', 503)
  }
}

export const toOzonPaymentDto = (order, { canManageRefund = false } = {}) => ({
  id: String(order._id),
  amount: order.amountKopecks / 100,
  serviceName: order.serviceName,
  receiptEmail: order.receiptEmail,
  status: order.status,
  payUrl: order.payUrl || null,
  isTest: order.isTest === true,
  transactionId: order.transactionId ? String(order.transactionId) : null,
  refundStatus: order.refundStatus || null,
  refundTransactionId: order.refundTransactionId ? String(order.refundTransactionId) : null,
  refundAdjustmentRequired: order.refundAdjustmentRequired === true,
  canRefund: canManageRefund && order.status === 'paid' && order.isTest !== true &&
    (order.refundStatus === undefined || order.refundStatus === 'failed'),
  createdAt: order.createdAt,
})

export function checkedOzonPayUrl(value) {
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port &&
      url.hostname.endsWith('.ozon.ru')) return url.href
  } catch {
    // The provider can omit the link while it prepares the order.
  }
  return null
}

export function verifyOzonOrderIdentity(order, bank, notificationOrderId) {
  if (typeof bank?.id !== 'string' || !bank.id || bank.extId !== String(order._id) ||
    (order.bankOrderId && order.bankOrderId !== bank.id) ||
    (notificationOrderId && notificationOrderId !== bank.id)) {
    throw new OzonPayError('Ozon Pay вернул данные другого платежа', 502)
  }
}

export function getOzonPaymentState(order, bank) {
  const isTest = typeof bank.isTestMode === 'boolean' ? bank.isTestMode : order.isTest
  if (bank.status === 'STATUS_PAID') {
    const amount = bank.originalAmount
    if (amount?.currencyCode !== '643' || String(amount.value) !== String(order.amountKopecks) ||
      typeof isTest !== 'boolean' || (typeof order.isTest === 'boolean' && isTest !== order.isTest)) {
      return 'review'
    }
    return isTest ? 'test_paid' : 'paid'
  }
  if (bank.status === 'STATUS_CANCELED') return 'canceled'
  if (bank.status === 'STATUS_EXPIRED') return 'expired'
  if (bank.status === 'STATUS_REFUNDED') return 'refunded'
  if (['STATUS_NEW', 'STATUS_PAYMENT_PENDING', 'STATUS_AUTHORIZED'].includes(bank.status)) {
    return order.status === 'pending' ? 'pending' : order.status
  }
  return 'review'
}

export function verifyOzonRefundAmount(order, bank) {
  if (bank.originalAmount?.currencyCode !== '643' || String(bank.originalAmount.value) !== String(order.amountKopecks) ||
    (bank.isTestMode ?? order.isTest) !== false || order.isTest === true) {
    throw new OzonPayError('Ozon Pay вернул другие сведения о сумме или режиме оплаты', 502)
  }
}
