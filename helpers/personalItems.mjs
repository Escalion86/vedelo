import { getAdditionalEventSegment, getLinkedEventPhase } from './additionalEvents.js'

export const reminderOptions = [
  { value: 'none', name: 'Не напоминать' },
  { value: '0', name: 'В момент начала' },
  { value: '15', name: 'За 15 минут' },
  { value: '60', name: 'За час' },
  { value: '1440', name: 'За сутки' },
  { value: 'custom', name: 'Указать дату и время' },
]

export const reminderMode = (item) => {
  if (!item?.remindAt) return 'none'
  if (!item.startAt) return 'custom'
  const minutes = (Date.parse(item.startAt) - Date.parse(item.remindAt)) / 60000
  return reminderOptions.find(({ value }) => value === String(minutes))?.value ?? 'custom'
}

export const resolveReminder = (mode, startAt, custom) => {
  if (mode === 'custom') return custom || null
  if (mode === 'none' || !startAt) return null
  return new Date(Date.parse(startAt) - Number(mode) * 60000).toISOString()
}

// При переносе сохраняем длительность и расстояние между напоминанием и началом.
export const movePersonalItem = (item, nextStart) => {
  const start = new Date(nextStart)
  const offset = start.getTime() - Date.parse(item.startAt)
  const shift = (date) => date ? new Date(Date.parse(date) + offset).toISOString() : null
  return {
    startAt: start.toISOString(),
    endAt: shift(item.endAt),
    remindAt: shift(item.remindAt),
  }
}

export const taskRows = (personal, events, scope, now = new Date()) => {
  const rows = []
  if (scope !== 'linked') {
    for (const item of personal) {
      if (item.deletedAt) continue
      rows.push({
        key: `personal:${item._id}`,
        personal: item,
        date: item.startAt,
        done: item.status === 'completed',
        doneAt: item.completedAt,
      })
    }
  }
  if (scope !== 'personal') {
    for (const event of events) {
      if (!Array.isArray(event.additionalEvents)) continue
      event.additionalEvents.forEach((task, index) => {
        if (!task) return
        if (['closed', 'canceled'].includes(event.status)) {
          if (task.kind === 'event') {
            if (event.status !== 'closed' || getLinkedEventPhase(task, now) !== 'past') return
          } else if (!task.done) return
        }
        rows.push({
          key: `linked:${event._id}:${task._id ?? index}`,
          event,
          task,
          date: task.date,
          done: task.kind === 'event' ? false : task.done,
          doneAt: task.kind === 'event' ? null : task.doneAt,
        })
      })
    }
  }
  return rows
}

export const personalAttentionRows = (items, now) => {
  const rows = []
  for (const item of items) {
    if (item.deletedAt) continue
    const date = item.startAt ?? item.remindAt
    const segment = getAdditionalEventSegment(date, now)
    if (item.status === 'completed') {
      if (item.completedAt && new Date(item.completedAt).toDateString() === now.toDateString()) {
        rows.push({ personal: item, date, segment: segment ?? 'today', reminderType: 'personal_done' })
      }
    } else if (segment) {
      rows.push({ personal: item, date, segment, reminderType: 'personal' })
    }
  }
  return rows
}

// Разворачиваем только дни видимой сетки. Полночь окончания в интервал не входит.
export const personalCalendarItems = (items, days) => {
  const result = []
  for (const item of items) {
    if (!item.startAt || item.deletedAt) continue
    const start = Date.parse(item.startAt)
    const end = item.endAt ? Date.parse(item.endAt) : start + 1
    for (const day of days) {
      const midnight = new Date(day.date)
      midnight.setHours(0, 0, 0, 0)
      const next = new Date(midnight)
      next.setDate(next.getDate() + 1)
      if (start >= next || end <= midnight) continue
      result.push({
        key: day.key,
        type: 'personal',
        personal: item,
        date: new Date(Math.max(start, midnight.getTime())),
        title: item.title,
        done: item.status === 'completed',
      })
    }
  }
  return result
}
