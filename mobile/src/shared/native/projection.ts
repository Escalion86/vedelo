import type { Client, Event, MobileSettings } from '../domain/types'
import { resolveMobileWorkItemTerminology } from '../domain/workItemTerminology'
import { eventPlainText } from '../domain/eventForm'
import { buildWidgetCalendarOccurrences, toDateKey, type EventCalendarOccurrence } from '../../features/events/calendar'

const timestamp = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? Date.parse(value) : 0

const projectWork = (event: Event) => ({
  id: event._id, clientId: event.clientId, title: event.eventType || 'Работа', status: event.status,
  clientIds: [event.clientId, ...(event.otherContacts || []).map(contact => contact.clientId)].filter(Boolean),
  start: timestamp(event.eventDate), end: timestamp(event.dateEnd || event.eventDate),
  description: (event.description || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 240),
})

type CalendarAgendaEntry = [kind: 'work' | 'task', time: string, title: string]
const maxAgendaEntries = 4096
const maxAgendaEntriesPerDay = 48
const maxProjectionBytes = 8 * 1024 * 1024
const dateOnly = /^\d{4}-\d{2}-\d{2}$/

const calendarAgendaTitle = (value?: string) => {
  const characters = Array.from(eventPlainText(value).replace(/[\p{Cc}\p{Bidi_Control}\s]+/gu, ' ').trim())
  return characters.length > 56 ? characters.slice(0, 55).join('') + '…' : characters.join('')
}

const widgetCalendarIndex = (events: Event[], now: number) => {
  const calendarDays: Record<string, [work: number, tasks: number]> = {}
  const calendarAgenda: Record<string, CalendarAgendaEntry[]> = {}
  const occurrencesByDay = new Map<string, EventCalendarOccurrence[]>()
  for (const occurrence of buildWidgetCalendarOccurrences(events)) {
    const { dateKey, kind } = occurrence
    const counts = (calendarDays[dateKey] ??= [0, 0])
    counts[kind === 'event' ? 0 : 1]++

    const occurrences = occurrencesByDay.get(dateKey)
    if (occurrences) occurrences.push(occurrence)
    else occurrencesByDay.set(dateKey, [occurrence])
  }

  // Prefer dates close to today when the agenda reaches its size limit.
  // Counts cover every eligible occurrence, including the ones omitted from the agenda.
  const today = Date.parse(toDateKey(new Date(now)) || '')
  const nearbyDays = Array.from(occurrencesByDay, ([key, occurrences]) => ({
    key, distance: Math.abs(Date.parse(key) - today), occurrences,
  })).sort((left, right) => left.distance - right.distance || right.key.localeCompare(left.key))
  let remaining = maxAgendaEntries
  for (const { key, occurrences } of nearbyDays) {
    if (!remaining) break
    const entries: CalendarAgendaEntry[] = occurrences
      .map(occurrence => ({ occurrence, time: dateOnly.test(occurrence.date) ? -Infinity : Date.parse(occurrence.date) }))
      .sort((left, right) => left.time - right.time)
      .slice(0, Math.min(remaining, maxAgendaEntriesPerDay))
      .map(({ occurrence, time }) => {
        const when = Number.isFinite(time) ? new Date(time) : null
        const clock = when
          ? `${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
          : ''
        const isWork = occurrence.kind === 'event'
        return [isWork ? 'work' : 'task', clock, calendarAgendaTitle(isWork ? occurrence.event.eventType : occurrence.title)]
      })
    calendarAgenda[key] = entries
    remaining -= entries.length
  }
  return { calendarDays, calendarAgenda }
}

export function buildDeviceProjection(clients: Client[], events: Event[], lastSync?: string | null, settings?: MobileSettings | null) {
  const now = Date.now()
  const clientIds = new Set(clients.map(client => client._id))
  const latestClosedByClient = new Map<string, ReturnType<typeof projectWork>>()
  const futureClosed: ReturnType<typeof projectWork>[] = []
  for (const event of events) {
    if (event.status !== 'closed') continue
    const closed = projectWork(event)
    if (closed.start <= 0 || closed.end < closed.start) continue
    const linkedClients = closed.clientIds.filter((id): id is string => Boolean(id && clientIds.has(id)))
    if (closed.end >= now) {
      if (linkedClients.length) futureClosed.push(closed)
      continue
    }
    for (const id of linkedClients) {
      const latest = latestClosedByClient.get(id)
      if (!latest || closed.end > latest.end || (closed.end === latest.end && closed.start > latest.start)) {
        latestClosedByClient.set(id, closed)
      }
    }
  }

  return {
    version: 1, syncedAt: timestamp(lastSync),
    workItemMode: resolveMobileWorkItemTerminology(settings).mode,
    clients: clients.map(client => ({ id: client._id,
      name: [client.firstName, client.secondName, client.thirdName].filter(Boolean).join(' ').trim(),
      phones: [client.phone, client.telegramPhone, client.whatsapp, client.viber].filter(phone => phone != null).map(phone => String(phone).trim()).filter(Boolean),
    })),
    events: events.filter(event => ['active', 'draft'].includes(event.status)).map(event => {
      const endDate = event.dateEnd || event.eventDate
      return {
        ...projectWork(event),
        ...(event.eventDate && dateOnly.test(event.eventDate) ? { widgetStartDay: event.eventDate } : {}),
        ...(endDate && dateOnly.test(endDate) ? { widgetEndDay: endDate } : {}),
        tasks: (event.additionalEvents || []).filter(task => task.kind !== 'event' && !task.done).map(task => ({ title: task.title || 'Следующий контакт', date: timestamp(task.date) })),
      }
    }),
    // Closed call context belongs to the caller. Calendar counts come from all dated occurrences.
    closedEvents: [...new Set(latestClosedByClient.values()), ...futureClosed],
    ...widgetCalendarIndex(events, now),
  }
}

const exceedsProjectionLimit = (json: string) => {
  if (json.length * 3 <= maxProjectionBytes) return false
  let bytes = json.length
  for (let index = 0; index < json.length && bytes <= maxProjectionBytes; index++) {
    const codePoint = json.codePointAt(index)!
    if (codePoint > 0x7ff) bytes += 2
    else if (codePoint > 0x7f) bytes++
    if (codePoint > 0xffff) index++ // A surrogate pair already contributes two code units to json.length.
  }
  return bytes > maxProjectionBytes
}

type DeviceProjection = ReturnType<typeof buildDeviceProjection> & { coach?: { owner: string; steps: string[] } }

export function serializeDeviceProjection(projection: DeviceProjection): string {
  const json = JSON.stringify(projection)
  if (!exceedsProjectionLimit(json)) return json
  // Keep snapshots the native store could already accept before the agenda was added.
  const { calendarAgenda: _agenda, ...countOnly } = projection
  const withoutAgenda = JSON.stringify(countOnly)
  if (!exceedsProjectionLimit(withoutAgenda)) return withoutAgenda
  const events = countOnly.events.map(({ widgetStartDay: _startDay, widgetEndDay: _endDay, ...event }) => event)
  const compact = JSON.stringify({ ...countOnly, events })
  if (!countOnly.coach || !exceedsProjectionLimit(compact)) return compact
  // A local script must not prevent the original caller snapshot from being refreshed.
  return JSON.stringify({ ...countOnly, events, coach: undefined })
}
