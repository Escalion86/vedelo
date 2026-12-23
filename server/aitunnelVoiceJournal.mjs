const AITUNNEL_ORIGIN = 'https://api.aitunnel.ru'
const TRANSCRIPTION_ENDPOINT = '/v1/audio/transcriptions'
export const AITUNNEL_TRANSCRIPTION_URL = AITUNNEL_ORIGIN + TRANSCRIPTION_ENDPOINT
const LOOKUP_TIMEOUT_MS = 3000
const CLOCK_SKEW_MS = 5000

// Формат ID журнала AITunnel, не ID нижележащего провайдера и не путь.
export const isAitunnelRequestId = (id) =>
  typeof id === 'string' && /^[a-z][a-z0-9]{0,15}-[A-Za-z0-9]{22}$/.test(id)

const parseUtcDate = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(value)) return NaN
  const date = new Date(value)
  // Date может нормализовать невозможную календарную дату.
  return Number.isFinite(+date) && date.toISOString().slice(0, 19) === value.slice(0, 19) ? +date : NaN
}

export const isNumericAitunnelCost = (cost) =>
  typeof cost === 'number' && cost >= 0 && Number.isSafeInteger(Math.round(cost * 1_000_000))

const refusalStatuses = Object.freeze({
  invalid_request: 400,
  model_not_found: 400,
  sensitive_data_blocked: 400,
  authentication_failed: 401,
  insufficient_balance: 402,
  budget_exceeded: 402,
  permission_denied: 403,
})
// provider_error не доказывает стадию отказа; upstream_invalid_response
// тем более может означать уже выполненную генерацию. Только диагностика.
const diagnosticTypes = new Set([...Object.keys(refusalStatuses), 'provider_error', 'upstream_invalid_response'])
export const safeVoiceProviderCategory = (type) => diagnosticTypes.has(type) ? type : undefined
export const isVoiceRefusalPair = (type, status) => typeof type === 'string' &&
  Object.hasOwn(refusalStatuses, type) && refusalStatuses[type] === status

export const hasCompleteVoiceJournal = (journal) => Boolean(journal &&
  isAitunnelRequestId(journal.requestId) &&
  typeof journal.sessionId === 'string' && journal.sessionId.trim() &&
  journal.sentAt instanceof Date && journal.receivedAt instanceof Date &&
  Number.isFinite(+journal.sentAt) && Number.isFinite(+journal.receivedAt) && journal.receivedAt >= journal.sentAt)

export const readAitunnelVoiceRefusal = (response, payload) => {
  const error = payload?.error
  if (!response || response.ok || response.redirected ||
      (response.url && response.url !== AITUNNEL_TRANSCRIPTION_URL) ||
      response.headers.has('x-aitunnel-cost-pending') ||
      response.headers.has('x-aitunnel-cost-rub') ||
      response.headers.has('cost-rub') ||
      !payload || Array.isArray(payload) || Object.keys(payload).length !== 1 ||
      !error || Array.isArray(error) ||
      // Не интерпретируем произвольную metadata: там могут быть признаки
      // начисления. Любое расширение формы остаётся на обычной сверке.
      Object.keys(error).some((key) => !['code', 'type', 'message', 'request_id'].includes(key)) ||
      typeof error.message !== 'string' || !isVoiceRefusalPair(error.type, response.status) ||
      error.code !== response.status || !isAitunnelRequestId(error.request_id) ||
      error.request_id !== response.headers.get('x-request-id')) return null
  return { category: error.type, status: response.status, requestId: error.request_id }
}

export const readAitunnelVoiceCost = async ({ requestId, sessionId, sentAt, receivedAt, model, key }) => {
  if (!key || !isAitunnelRequestId(requestId) || !sessionId || !model ||
      !Number.isFinite(+sentAt) || !Number.isFinite(+receivedAt) || +receivedAt < +sentAt) return null
  try {
    const response = await fetch(`${AITUNNEL_ORIGIN}/v1/aitunnel/requests/${requestId}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${key}` },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    })
    if (response.status !== 200 || response.redirected) return null
    const result = await response.json()
    const createdAt = parseUtcDate(result?.created_at)
    if (result?.object !== 'request' || result.id !== requestId ||
        result.endpoint !== TRANSCRIPTION_ENDPOINT || result.model !== model || result.session_id !== sessionId ||
        result.parent_id != null || result.tools != null ||
        !(createdAt >= +sentAt - CLOCK_SKEW_MS && createdAt <= +receivedAt + CLOCK_SKEW_MS) ||
        !isNumericAitunnelCost(result.cost_rub)) return null
    const seconds = result.usage?.transcription_seconds
    return { cost_rub: result.cost_rub, seconds: typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds : 0 }
  } catch {
    // Не логируем URL, тело, идентификатор или произвольную ошибку клиента HTTP.
    return null
  }
}
