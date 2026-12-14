import { randomBytes } from 'node:crypto'
import CallCoachLines from '@models/CallCoachLines'
import dbConnect from '@server/dbConnect'

const defaults = {
  enabled: false,
  did: '',
  mobile: '',
  callerId: '',
  displayMode: 'company',
}
const fields = Object.keys(defaults)

export async function getCoachLine(tenantId, userId) {
  if (!tenantId || !userId || String(tenantId) !== String(userId)) return null
  await dbConnect()
  // Не разрешаем первый запрос до готовности уникальных индексов.
  await CallCoachLines.init()
  return CallCoachLines.findOne({
    tenantId: String(tenantId),
    userId: String(userId),
  })
    .select('+lineKey +approvedKey')
    .lean()
}

export function publicCoachLine(row) {
  const { enabled, did, mobile, callerId, displayMode } = row ?? defaults
  const ready =
    /^[a-f0-9]{32}$/.test(row?.lineKey) && row.lineKey === row.approvedKey
  return {
    enabled,
    did,
    mobile,
    callerId,
    displayMode,
    status: !enabled ? 'off' : ready ? 'ready' : 'pending',
  }
}

function normalize(value) {
  if (typeof value !== 'string' || value.length > 40) return null
  const text = value.trim()
  if (!text) return ''
  if (!/^\+?[0-9 ().-]+$/.test(text)) return null
  const digits = text.replace(/\D/g, '')
  if (digits.length === 10) return '7' + digits
  if (digits.length === 11 && digits.startsWith('8'))
    return '7' + digits.slice(1)
  return /^\d{7,15}$/.test(digits) ? digits : null
}

export async function saveCoachLine(tenantId, userId, input) {
  if (!tenantId || !userId || String(tenantId) !== String(userId))
    return { status: 403, error: 'Доступ к линии запрещён' }
  if (
    typeof input?.enabled !== 'boolean' ||
    Object.keys(input).some((k) => !fields.includes(k))
  )
    return { status: 400, error: 'Проверьте параметры линии' }
  const previous = await getCoachLine(tenantId, userId)
  const { enabled } = input
  const next =
    !enabled && Object.keys(input).length === 1
      ? { ...publicCoachLine(previous), enabled }
      : {
          enabled,
          did: normalize(input.did),
          mobile: normalize(input.mobile),
          callerId: normalize(input.callerId),
          displayMode: input.displayMode,
        }
  if (!['company', 'caller'].includes(next.displayMode))
    return { status: 400, error: 'Выберите режим отображения номера' }
  if (
    [next.did, next.mobile, next.callerId].some(
      (value) => value === null || (enabled && !value)
    )
  )
    return { status: 400, error: 'Проверьте номера линии, телефона и АОН' }
  if (
    next.mobile &&
    (next.mobile === next.did || next.mobile === next.callerId)
  )
    return {
      status: 400,
      error: 'Номер мобильного должен отличаться от входящего номера и АОН',
    }

  const values = Object.fromEntries(fields.map((key) => [key, next[key]]))
  if (fields.every((key) => values[key] === (previous ?? defaults)[key]))
    return { changed: false, row: previous }

  const owner = { tenantId: String(tenantId), userId: String(userId) }
  const update = {
    ...values,
    lineKey: randomBytes(16).toString('hex'),
    approvedKey: '',
  }
  try {
    if (!previous)
      return {
        changed: true,
        row: await CallCoachLines.create({ ...owner, ...update }),
      }
    // Устаревший запрос не может затереть новую настройку, даже при отключении.
    const row = await CallCoachLines.findOneAndUpdate(
      { ...owner, lineKey: previous.lineKey },
      { $set: update },
      { returnDocument: 'after', runValidators: true }
    )
      .select('+lineKey +approvedKey')
      .lean()
    if (!row)
      return {
        status: 409,
        error: 'Линия изменилась. Откройте настройки заново',
      }
    return { changed: true, row }
  } catch (error) {
    if (error?.code === 11000)
      return {
        status: 409,
        error: 'Номер уже занят или настройки изменились. Обновите страницу',
      }
    throw error
  }
}
