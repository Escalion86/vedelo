import dayjs from 'dayjs'
import { DEFAULT_ADDRESS } from '@helpers/constants'

export const normalizeAddressValue = (rawAddress) => {
  const normalized = { ...DEFAULT_ADDRESS }

  if (!rawAddress) return normalized

  if (typeof rawAddress === 'string') {
    return { ...normalized, comment: rawAddress }
  }

  if (typeof rawAddress !== 'object') return normalized

  Object.keys(DEFAULT_ADDRESS).forEach((key) => {
    if (
      key in rawAddress &&
      rawAddress[key] !== undefined &&
      rawAddress[key] !== null
    ) {
      normalized[key] = rawAddress[key]
    }
  })

  return normalized
}

export const getChangedPastDate = (value, previousValue, today) => {
  if (!value) return null
  const date = dayjs(value)
  if (!date.isBefore(today, 'day')) return null
  if (previousValue && date.isSame(dayjs(previousValue), 'day')) return null
  return date.format('DD.MM.YYYY')
}

export const normalizeOtherContacts = (contacts) => {
  if (!Array.isArray(contacts)) return []
  return contacts
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      return {
        clientId: item.clientId ?? null,
        comment: typeof item.comment === 'string' ? item.comment : '',
      }
    })
    .filter(Boolean)
}

export const normalizeAdditionalEvents = (items) => {
  if (!Array.isArray(items)) return []
  return items
    .map((item) => {
      if (!item || typeof item !== 'object') return null
      const kind = item.kind === 'event' ? 'event' : 'task'
      const done = kind === 'task' && Boolean(item.done)
      return {
        _id: item._id,
        kind,
        googleSyncMode: item.googleSyncMode,
        googleDurationMinutes: item.googleDurationMinutes,
        title: typeof item.title === 'string' ? item.title : '',
        description:
          typeof item.description === 'string' ? item.description : '',
        date: item.date ?? null,
        done,
        doneAt: done ? item.doneAt ?? null : null,
        googleCalendarEventId:
          typeof item.googleCalendarEventId === 'string'
            ? item.googleCalendarEventId
            : '',
      }
    })
    .filter(Boolean)
}

export const requiresStartDate = (status) => status !== 'draft' && status !== 'canceled'

export const getSuggestedDecisionAdditionalEventDate = (eventDateValue) => {
  const now = new Date()
  const suggested = new Date(now)
  suggested.setDate(suggested.getDate() + 3)
  suggested.setSeconds(0, 0)

  if (!eventDateValue) return suggested.toISOString()
  const eventDate = new Date(eventDateValue)
  if (Number.isNaN(eventDate.getTime())) return suggested.toISOString()

  const latestAllowed = new Date(eventDate)
  latestAllowed.setDate(latestAllowed.getDate() - 1)
  latestAllowed.setSeconds(0, 0)

  return (
    suggested.getTime() > latestAllowed.getTime() ? latestAllowed : suggested
  ).toISOString()
}
