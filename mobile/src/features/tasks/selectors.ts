import type { Event } from '../../shared/domain/types'
import { personalDateInput, type PersonalItem } from '../../shared/domain/personalItems'
import { getTaskSegment, parseDate, segments, type AttentionItem, type Segment } from '../attention/selectors'
import { buildCalendarMonth } from '../events/calendar'

type PersonalRow = { key: string; kind: 'personal'; item: PersonalItem }
export type TaskRow = AttentionItem | PersonalRow
export type Origin = 'all' | 'personal' | 'linked'
export type TaskStatus = 'all' | 'open' | 'completed'
const personalRow = (item: PersonalItem): PersonalRow => ({ key: 'personal:' + item._id, kind: 'personal', item })
export const isDone = (row: TaskRow) => row.kind === 'personal' ? row.item.status === 'completed' : Boolean(row.task.done)
export const rowDate = (row: TaskRow, attention = false) => row.kind === 'personal'
  ? row.item.startAt || (attention && row.item.remindAt)
  : row.task.date
const byDate = (attention = false) => (a: TaskRow, b: TaskRow) =>
  Number(isDone(a)) - Number(isDone(b)) ||
  (Date.parse(rowDate(a, attention) || '') || Infinity) - (Date.parse(rowDate(b, attention) || '') || Infinity)

export const taskRows = (events: Event[], items: PersonalItem[], origin: Origin, status: TaskStatus): TaskRow[] => {
  const rows: TaskRow[] = origin === 'linked' ? [] : items.filter(item => !item.deletedAt).map(personalRow)
  if (origin !== 'personal') {
    for (const event of events) {
      event.additionalEvents?.forEach((task, index) => {
        if (task.kind === 'event') return
        if (!task.done && ['closed', 'canceled'].includes(event.status)) return
        rows.push({ key: event._id + ':task:' + (task._id || index), kind: 'task', event, task, index })
      })
    }
  }
  return rows.filter(row => status === 'all' || isDone(row) === (status === 'completed')).sort(byDate())
}

type TaskGroup = Segment | 'later' | 'withoutDate' | 'completed'

// Keep one FlatList cell per task, including in large overdue groups.
export const taskListEntries = (rows: TaskRow[], now: Date) => {
  const groups = new Map<TaskGroup, TaskRow[]>()
  for (const row of rows) {
    const date = rowDate(row) || null
    const group = isDone(row) ? 'completed'
      : getTaskSegment(date, now) ?? (parseDate(date) ? 'later' : 'withoutDate')
    const items = groups.get(group)
    if (items) items.push(row)
    else groups.set(group, [row])
  }
  return Array.from(groups).flatMap(([group, items]) =>
    items.map((row, index) => ({ row, group, index, count: items.length })))
}

export const personalSegment = (item: PersonalItem, now: Date) => {
  if (item.deletedAt || item.status === 'completed') return null
  return getTaskSegment(item.startAt || item.remindAt, now)
}

export const withPersonalAttention = <T extends { groups: Record<Segment, AttentionItem[]> }>(
  data: T, items: PersonalItem[], now: Date
) => {
  const groups: Record<Segment, TaskRow[]> = {
    overdue: [...data.groups.overdue], today: [...data.groups.today], tomorrow: [...data.groups.tomorrow],
  }
  const pending = { overdue: 0, today: 0, tomorrow: 0 }
  for (const item of items) {
    const segment = personalSegment(item, now)
    if (segment) groups[segment].push(personalRow(item))
  }
  for (const segment of segments) {
    groups[segment].sort(byDate(true))
    pending[segment] = groups[segment].filter(row => !isDone(row)).length
  }
  return { ...data, groups, pending } as Omit<T, 'groups' | 'pending'> & { groups: typeof groups; pending: typeof pending }
}

// Bound interval expansion to the visible calendar grid, even for long events.
// End is exclusive. A meeting ending at midnight does not occupy the next day.
export const personalCalendar = (items: PersonalItem[], month: Date, selected: string) => {
  const days = new Set(buildCalendarMonth(month).map(day => day.dateKey))
  days.add(selected)
  const counts: Record<string, number> = {}
  const rows: PersonalRow[] = []
  for (const item of items) {
    if (!item.startAt || item.deletedAt) continue
    const start = personalDateInput(item.startAt, item.timeZone).slice(0, 10)
    const end = item.endAt
      ? personalDateInput(new Date(Date.parse(item.endAt) - 1).toISOString(), item.timeZone).slice(0, 10) : start
    for (const day of days) {
      if (day < start || day > end) continue
      counts[day] = (counts[day] || 0) + 1
      if (day === selected) rows.push(personalRow(item))
    }
  }
  return { counts, rows: rows.sort(byDate()) }
}
