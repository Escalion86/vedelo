import type { SyncState } from './types'

export type PersonalValues = {
  kind: 'task' | 'event'
  title: string
  description: string
  clientId: string | null
  startAt: string | null
  endAt: string | null
  remindAt: string | null
  timeZone: string
  status: 'open' | 'completed'
}

export type PersonalItem = PersonalValues & {
  _id: string
  requestId: string
  ownerUserId: string
  tenantId: string
  syncVersion: number
  completedAt: string | null
  deletedAt?: string | null
  updatedAt?: string
  syncStatus?: SyncState
  // Local revision identifies edits made during an in-flight write.
  revision?: string
  conflict?: { operationId: string; message: string; remote?: PersonalItem }
}

export const personalLabel = (kind: PersonalValues['kind']) => kind === 'event' ? 'Событие' : 'Задача'
export const personalValues = ({ kind, title, description, clientId, startAt, endAt, remindAt, timeZone, status }: PersonalValues): PersonalValues =>
  ({ kind, title, description, clientId, startAt, endAt, remindAt, timeZone, status })
export const isOwnedPersonalItem = (item: PersonalItem, user?: { _id: string; tenantId?: string } | null) =>
  Boolean(user?._id && item.ownerUserId === user._id && item.tenantId === (user.tenantId || user._id))

export const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const formatters = new Map<string, Intl.DateTimeFormat>()
const localParts = (iso: string, timeZone: string) => {
  let formatter = formatters.get(timeZone)
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-GB', {
      timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
    formatters.set(timeZone, formatter)
  }
  return Object.fromEntries(formatter.formatToParts(new Date(iso)).map(({ type, value }) => [type, value]))
}

export const personalDateInput = (iso: string | null, zone: string) => {
  if (!iso) return ''
  const { year, month, day, hour, minute } = localParts(iso, zone)
  return [year, month, day].join('-') + ' ' + hour + ':' + minute
}

const readWallTime = (input: string) => {
  if (!/^\d{4}-\d\d-\d\d \d\d:\d\d$/.test(input)) return NaN
  return Date.parse(input.replace(' ', 'T') + ':00Z')
}

// Round-trip in the stored IANA zone rejects invalid days and spring DST gaps.
// Keeping the original instant also preserves the second occurrence of a repeated hour.
export const personalDateIso = (value: string, zone: string, original?: string | null) => {
  const input = value.trim()
  if (!input) return null
  if (original && personalDateInput(original, zone) === input) return original
  const wall = readWallTime(input)
  if (Number.isFinite(wall)) {
    let candidate = wall
    for (let i = 0; i < 4; i++) {
      const iso = new Date(candidate).toISOString()
      const current = personalDateInput(iso, zone)
      if (current === input) return iso
      candidate += wall - readWallTime(current)
    }
  }
  throw new Error('Проверьте дату и время. Используйте формат ГГГГ-ММ-ДД ЧЧ:ММ.')
}

export const personalDateLabel = (item: PersonalItem) => {
  const label = (value: string) => {
    const { day, month, year, hour, minute } = localParts(value, item.timeZone)
    return day + '.' + month + '.' + year + ' ' + hour + ':' + minute
  }
  const start = item.startAt ? label(item.startAt) : 'Без срока'
  const end = item.endAt ? label(item.endAt) : ''
  const when = end ? start + ' – ' + (start.slice(0, 10) === end.slice(0, 10) ? end.slice(11) : end) : start
  return when + (item.timeZone === deviceZone() ? '' : ' · ' + item.timeZone)
}

export const shiftedTime = (iso: string | null, deltaMs: number) =>
  iso ? new Date(Date.parse(iso) + deltaMs).toISOString() : null

export const movePersonalItem = (item: PersonalItem, day: string) => {
  const at = item.startAt || item.remindAt
  if (!at) throw new Error('Укажите срок в редакторе записи.')
  const next = personalDateIso(day + personalDateInput(at, item.timeZone).slice(10), item.timeZone, at)!
  const delta = Date.parse(next) - Date.parse(at)
  return {
    ...personalValues(item),
    startAt: shiftedTime(item.startAt, delta),
    endAt: shiftedTime(item.endAt, delta),
    remindAt: shiftedTime(item.remindAt, delta),
  }
}

export const validatePersonalValues = (values: PersonalValues) => {
  if (!values.title.trim() || values.title.trim().length > 200) throw new Error('Введите название до 200 символов.')
  if (values.description.length > 5000) throw new Error('Описание не должно превышать 5000 символов.')
  if (values.kind === 'event' && !values.startAt) throw new Error('Укажите начало события.')
  if (values.endAt && (values.kind !== 'event' || !values.startAt || Date.parse(values.endAt) <= Date.parse(values.startAt)))
    throw new Error('Окончание события должно быть позже начала.')
  return { ...personalValues(values), title: values.title.trim(), description: values.description.trim() }
}
