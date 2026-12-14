import { isObject } from './integrationContract'

export type LineFields = {
  did: string
  mobile: string
  callerId: string
  displayMode: 'company' | 'caller'
}

export type CoachLine = LineFields & {
  enabled: boolean
  status: 'off' | 'pending' | 'ready'
}

export type LineUpdate = ({ enabled: true } & LineFields) | { enabled: false }

const isStoredNumber = (value: unknown, enabled: boolean): value is string =>
  typeof value === 'string' && ((!enabled && !value) || /^\d{7,15}$/.test(value))

export function readCoachLine(response: unknown, expected?: LineUpdate): CoachLine {
  if (!isObject(response) || response.success !== true || !isObject(response.line)) {
    throw new Error('INVALID_LINE')
  }
  const { did, mobile, callerId, displayMode, enabled, status } = response.line
  if (
    typeof enabled !== 'boolean' ||
    (status !== 'off' && status !== 'pending' && status !== 'ready') ||
    enabled !== (status !== 'off') ||
    (displayMode !== 'company' && displayMode !== 'caller') ||
    !isStoredNumber(did, enabled) || !isStoredNumber(mobile, enabled) || !isStoredNumber(callerId, enabled)
  ) throw new Error('INVALID_LINE')
  if (expected && (expected.enabled !== enabled || (expected.enabled && (
    expected.did !== did || expected.mobile !== mobile || expected.callerId !== callerId ||
    expected.displayMode !== displayMode
  )))) throw new Error('UNCONFIRMED_LINE')
  return { did, mobile, callerId, displayMode, enabled, status }
}

function normalizeNumber(input: string) {
  const value = input.trim()
  if (!/^\+?[\d ().-]+$/.test(value)) return ''
  const digits = value.replace(/\D/g, '')
  if (digits.length === 10) return '7' + digits
  if (digits.length === 11 && digits[0] === '8') return '7' + digits.slice(1)
  return /^\d{7,15}$/.test(digits) ? digits : ''
}

export function prepareLine(fields: LineFields): LineUpdate | string {
  const did = normalizeNumber(fields.did)
  const mobile = normalizeNumber(fields.mobile)
  const callerId = fields.callerId.trim() ? normalizeNumber(fields.callerId) : did
  if (!did) return 'Проверьте входящий номер Novofon.'
  if (!mobile) return 'Проверьте мобильный номер для переадресации.'
  if (!callerId) return 'Проверьте номер компании или оставьте поле пустым.'
  if (mobile === did || mobile === callerId) return 'Мобильный должен отличаться от входящего номера и АОН.'
  return { enabled: true, did, mobile, callerId, displayMode: fields.displayMode }
}

export function lineError(reason: unknown, writing: boolean) {
  const status = isObject(reason) ? reason.status : null
  if (status === 401) return 'Войдите в Ведело повторно.'
  if (status === 403) return writing
    ? 'Проверьте, включены ли «Помощник разговора» в тарифе и ИИ в интеграциях.'
    : 'Проверьте, что вы вошли в свой аккаунт и в тарифе включён «Помощник разговора».'
  if (status === 409) return 'Номер уже занят или настройки изменились. Проверьте статус линии.'
  if (status === 400) return 'Проверьте номера и режим отображения на мобильном.'
  return writing
    ? 'Сохранение не подтверждено. Проверьте статус линии перед повторной попыткой.'
    : 'Не удалось получить настройки линии. Попробуйте ещё раз.'
}
