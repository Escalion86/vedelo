import { createHash, timingSafeEqual } from 'node:crypto'

const OZON_PAY_API_URL = 'https://payapi.ozon.ru'
const REQUEST_TIMEOUT_MS = 10_000
const PAYMENT_ALGORITHM = 'PAY_ALGO_SMS'
const FISCALIZATION_TYPE = 'FISCAL_TYPE_SINGLE'

export const OZON_PAY_CURRENCY_CODE = '643'
export const OZON_PAY_VAT_RATES = Object.freeze([
  'VAT_NONE',
  'VAT_0',
  'VAT_5',
  'VAT_7',
  'VAT_10',
  'VAT_22',
  'VAT_5_105',
  'VAT_7_107',
  'VAT_10_110',
  'VAT_22_122',
  'VAT_18',
  'VAT_18_118',
])

const ERROR_MESSAGES = {
  auth: 'Ozon Банк отклонил ключ или подпись запроса',
  not_found: 'Ozon Банк не нашёл оплату',
  rejected: 'Ozon Банк отклонил запрос',
  unavailable: 'Ozon Банк временно недоступен',
  invalid_response: 'Ozon Банк вернул неожиданный ответ',
}

export class OzonPayApiError extends Error {
  constructor(kind, { status, code } = {}) {
    super(ERROR_MESSAGES[kind])
    this.name = 'OzonPayApiError'
    this.kind = kind
    this.status = status
    this.code = code
  }
}

const sha256 = (value) => createHash('sha256').update(value, 'utf8').digest('hex')
const rublesInKopecks = (value) => ({ currencyCode: OZON_PAY_CURRENCY_CODE, value: String(value) })
const isPositiveKopeckAmount = (value) => Number.isSafeInteger(value) && value > 0
const isOzonPositionId = (value) => typeof value === 'string' && /^[1-9]\d{0,18}$/.test(value) &&
  (value.length < 19 || value <= '9223372036854775807')

export const readOzonKopecks = (amount) => amount?.currencyCode === OZON_PAY_CURRENCY_CODE &&
  typeof amount.value === 'string' && /^\d+$/.test(amount.value) ? Number(amount.value) : NaN

async function postOzonPay(path, body, fetchImpl) {
  let response
  try {
    response = await fetchImpl(`${OZON_PAY_API_URL}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: 'no-store',
      redirect: 'error',
    })
  } catch {
    throw new OzonPayApiError('unavailable')
  }

  const { status } = response
  if (status >= 500 || [408, 425, 429].includes(status)) {
    throw new OzonPayApiError('unavailable', { status })
  }
  if (status === 401 || status === 403) {
    throw new OzonPayApiError('auth', { status })
  }

  let payload
  try {
    payload = await response.json()
  } catch {
    throw new OzonPayApiError('invalid_response', { status })
  }
  if (response.ok) return payload

  const rawCode = payload?.code
  const code = /^\d{1,2}$/.test(String(rawCode)) ? Number(rawCode) : undefined
  const errorInfo = { status, code }
  if (code === 16 || code === 7) throw new OzonPayApiError('auth', errorInfo)
  if (code === 5 && status === 404) throw new OzonPayApiError('not_found', errorInfo)
  if (status === 400 && (code === 3 || code === 9)) {
    throw new OzonPayApiError('rejected', errorInfo)
  }
  throw new OzonPayApiError('invalid_response', errorInfo)
}

function assertOrderResponse(order, extId) {
  if (typeof order?.id !== 'string' || !order.id || order.extId !== extId ||
    typeof order.status !== 'string' || !order.status) {
    throw new OzonPayApiError('invalid_response')
  }
  return order
}

export async function createOzonPayOrder({
  accessKey,
  secretKey,
  extId,
  expiresAt,
  amountKopecks,
  serviceName,
  vat,
  receiptEmail,
  notificationUrl,
  successUrl,
  failUrl,
}, { fetchImpl = fetch } = {}) {
  if (!isPositiveKopeckAmount(amountKopecks) || !OZON_PAY_VAT_RATES.includes(vat)) {
    throw new OzonPayApiError('rejected')
  }

  const amount = rublesInKopecks(amountKopecks)
  const requestSign = sha256([
    accessKey, expiresAt, extId, FISCALIZATION_TYPE, PAYMENT_ALGORITHM,
    amount.currencyCode, amount.value, secretKey,
  ].join(''))
  const payload = await postOzonPay('/v1/createOrder', {
    accessKey,
    extId,
    expiresAt,
    amount,
    paymentAlgorithm: PAYMENT_ALGORITHM,
    fiscalizationType: FISCALIZATION_TYPE,
    enableFiscalization: true,
    mode: 'MODE_FULL',
    items: [{ name: serviceName, price: amount, quantity: 1, type: 'TYPE_SERVICE', vat }],
    receiptEmail,
    notificationUrl,
    successUrl,
    failUrl,
    requestSign,
  }, fetchImpl)
  return assertOrderResponse(payload?.order, extId)
}

function getOrderRequest({ accessKey, secretKey, extId }) {
  // Only extId is sent, so the first signature component (the Ozon order id) is empty.
  return { accessKey, extId, requestSign: sha256(`${extId}${accessKey}${secretKey}`) }
}

export async function getOzonPayOrderStatus(credentials, { fetchImpl = fetch } = {}) {
  const payload = await postOzonPay('/v1/getOrderStatus', getOrderRequest(credentials), fetchImpl)
  return assertOrderResponse(payload, credentials.extId)
}

export async function getOzonPayOrderDetails(credentials, { fetchImpl = fetch } = {}) {
  const payload = await postOzonPay('/v1/getOrderDetails', getOrderRequest(credentials), fetchImpl)
  const order = assertOrderResponse(payload?.item ?? payload?.order, credentials.extId)
  const operations = payload.operations
  if (!operations || typeof operations !== 'object') return order
  return { ...order, operations: Array.isArray(operations) ? operations : [operations] }
}

export function getOzonRefundOperationStatus(details, extId, amountKopecks) {
  if (!extId || !isPositiveKopeckAmount(amountKopecks)) return null
  const operations = Array.isArray(details?.operations) ? details.operations : []
  const matching = operations.filter((operation) => operation?.operationType === 'REFUND' &&
    operation.extId === extId && readOzonKopecks(operation.amount) === amountKopecks)
  if (matching.some(({ status }) => status === 'REFUND_SUCCESS')) return 'REFUND_SUCCESS'
  if (matching.some(({ status }) => status === 'REFUND_FAILED')) return 'REFUND_FAILED'
  return null
}

export function getOzonFullRefundPositions(details, amountKopecks) {
  if (details?.mode !== 'MODE_FULL' || !Array.isArray(details.items) || !details.items.length ||
    !isPositiveKopeckAmount(amountKopecks) || readOzonKopecks(details.remainingAmount) !== amountKopecks) {
    throw new OzonPayApiError('rejected')
  }

  const positions = details.items.flatMap((item) => {
    if (!Array.isArray(item?.positions) || !item.positions.length) throw new OzonPayApiError('rejected')
    return item.positions.map((position) => {
      const { id, price, remainingAmount, refundType, markIsMissing } = position || {}
      const amount = readOzonKopecks(price)
      if (!isOzonPositionId(id) || !isPositiveKopeckAmount(amount) || readOzonKopecks(remainingAmount) !== amount ||
        refundType === 'TYPE_RESTRICTED' || markIsMissing) {
        throw new OzonPayApiError('rejected')
      }
      return { id, amountKopecks: amount }
    })
  })
  if (positions.reduce((total, position) => total + position.amountKopecks, 0) !== amountKopecks ||
    new Set(positions.map((position) => position.id)).size !== positions.length) {
    throw new OzonPayApiError('rejected')
  }
  return positions
}

// Platform orders contain a single service. Do not distribute a partial
// refund between fiscal items or assume that a bank permits a split.
export function getOzonSubscriptionRefundPositions(details, original, remaining, amountKopecks) {
  const item = details?.items?.[0]
  const position = item?.positions?.[0]
  if (details?.mode !== 'MODE_FULL' || !Array.isArray(details.items) || details.items.length !== 1 ||
    (item?.type && item.type !== 'TYPE_SERVICE') || !Array.isArray(item?.positions) || item.positions.length !== 1 ||
    !isOzonPositionId(position?.id) || position.markIsMissing || position.refundType !== 'TYPE_PARTIAL' ||
    !isPositiveKopeckAmount(original) || !isPositiveKopeckAmount(remaining) || original < remaining ||
    !isPositiveKopeckAmount(amountKopecks) || amountKopecks > remaining ||
    readOzonKopecks(details.remainingAmount) !== remaining || readOzonKopecks(position.remainingAmount) !== remaining ||
    readOzonKopecks(position.price) !== original) {
    throw new OzonPayApiError('rejected')
  }
  return [{ id: position.id, amountKopecks }]
}

export async function refundOzonPayOrder({
  accessKey,
  secretKey,
  id,
  extId,
  amountKopecks,
  positions,
}, { fetchImpl = fetch } = {}) {
  if (typeof id !== 'string' || !id || typeof extId !== 'string' || !extId ||
    !isPositiveKopeckAmount(amountKopecks) || !Array.isArray(positions) || !positions.length) {
    throw new OzonPayApiError('rejected')
  }

  const positionIds = new Set()
  let total = 0
  const bankPositions = positions.map((position) => {
    const positionId = position?.id
    if (!isOzonPositionId(positionId) || positionIds.has(positionId) || !isPositiveKopeckAmount(position.amountKopecks)) {
      throw new OzonPayApiError('rejected')
    }
    positionIds.add(positionId)
    total += position.amountKopecks
    return { id: positionId, amount: rublesInKopecks(position.amountKopecks) }
  })
  if (total !== amountKopecks) throw new OzonPayApiError('rejected')

  const amount = rublesInKopecks(amountKopecks)
  const requestSign = sha256([id, extId, accessKey, amount.currencyCode, amount.value, secretKey].join(''))
  const response = await postOzonPay('/v1/refundOrder', {
    id, extId, accessKey, amount, positions: bankPositions, requestSign,
  }, fetchImpl)
  if (!response || typeof response !== 'object' || Array.isArray(response)) {
    throw new OzonPayApiError('invalid_response')
  }
  return response
}

function isSignedField(value) {
  return typeof value === 'string' && !value.includes('|')
}

function isUnsignedInteger(value) {
  return (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) ||
    (typeof value === 'string' && /^\d+$/.test(value))
}

export function verifyOzonPayNotificationSignature(payload, { accessKey, notificationSecretKey }) {
  const { orderID, transactionID, extOrderID, amount, currencyCode, requestSign } = payload ?? {}
  if (!accessKey || !isSignedField(accessKey) ||
    !notificationSecretKey || !isSignedField(notificationSecretKey) ||
    (payload?.accessKey != null && payload.accessKey !== accessKey) ||
    !orderID || !isSignedField(orderID) || !isSignedField(extOrderID ?? '') ||
    (transactionID != null && transactionID !== '' && !isUnsignedInteger(transactionID)) ||
    !isUnsignedInteger(amount) || currencyCode !== OZON_PAY_CURRENCY_CODE ||
    typeof requestSign !== 'string' || !/^[0-9a-f]{64}$/i.test(requestSign)) {
    return false
  }

  // The documented signature covers identifiers and money only. Reconcile status with the API.
  const expected = sha256([
    accessKey, orderID, transactionID ?? '', extOrderID ?? '', amount, currencyCode, notificationSecretKey,
  ].join('|'))
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(requestSign, 'hex'))
}
