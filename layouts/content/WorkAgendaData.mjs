import { agendaDeposits, agendaTasks } from '../../helpers/agendaDue.mjs'
import { getAdditionalEventsDisplayGroups, getAdditionalEventEnd, getRequestsWithoutNextStep } from '../../helpers/additionalEvents.js'
import { eventPayments } from '../../helpers/paymentSummary.mjs'
import { expandTransactions } from '../../helpers/transactionAllocations.mjs'
import { isPastRequest } from '../../helpers/pastRequests.js'

const stamp = value => value ? new Date(value).getTime() : NaN
export const dayStart = (value, offset = 0) => {
  const day = new Date(value)
  day.setHours(0, 0, 0, 0)
  day.setDate(day.getDate() + offset)
  return day
}
export const dayKey = date => [date.getFullYear(), date.getMonth() + 1, date.getDate()]
  .map(part => String(part).padStart(2, '0')).join('-')
export const prettyDay = (value, options = {}) => new Date(value).toLocaleDateString('ru-RU', {
  day: 'numeric', month: 'short', ...options,
}).replace(/\.$/, '')
const linkedEventDay = (event, now) => {
  if (!event) return ''
  if (!Number.isFinite(stamp(event.eventDate))) return 'Без даты'
  const date = new Date(event.eventDate)
  const year = date.getFullYear()
  return prettyDay(date) + (year === now.getFullYear() ? '' : ' ' + year)
}
export const clock = value => new Date(value).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
export const dayTitle = (value, now) => {
  if (!Number.isFinite(stamp(value))) return ''
  const date = +dayStart(value)
  if (date === +dayStart(now)) return 'Сегодня'
  if (date === +dayStart(now, 1)) return 'Завтра'
  if (date === +dayStart(now, -1)) return 'Вчера'
  return prettyDay(value, new Date(value).getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {})
}
export const rubles = value => Number(value || 0).toLocaleString('ru-RU') + ' ₽'
export const clean = value => String(value ?? '').replace(/<[^>]+>/g, '').trim()
const fold = text => String(text).toLocaleLowerCase('ru').replace(/ё/g, 'е').replace(/[\s()+-]/g, '')
export const matches = (entry, query) => {
  const needle = fold(query)
  if (!needle) return true
  const { event, title, note, date, name, client, amount, eventDay } = entry
  return [name, title, note, client?.phone, event?.eventType, event?.description, event?.importantNote, event?.number,
    event?.address?.town, event?.address?.street, amount, amount && rubles(amount),
    date && clock(date), date && prettyDay(date), eventDay,
  ].some(value => value && fold(value).includes(needle))
}

export const buildAgenda = ({ personal, events, contacts, transactions, now }) => {
  const lookup = (event, item) => contacts.get(String(item?.clientId ?? event?.clientId)) ?? {}
  const jobs = []
  const payments = []
  const tasks = agendaTasks(personal, events, now).map(row => {
    const source = row.personal || row.task
    const event = row.event
    const isEventKind =
      row.personal?.kind === 'event' ||
      (!row.personal && row.task?.kind === 'event')
    const linkedEnd =
      row.task?.kind === 'event'
        ? getAdditionalEventEnd(source)?.toISOString() ?? null
        : null
    return {
      ...row, ...lookup(event, row.personal),
      eventDay: linkedEventDay(event, now),
      kind: isEventKind ? 'event' : 'task',
      title:
        clean(source.title) ||
        (row.task?.kind === 'event' ? 'Событие' : 'Задача'),
      note: clean(source.description),
      index: event?.additionalEvents.indexOf(source),
      end: row.personal?.endAt ?? linkedEnd,
    }
  })
  const entries = expandTransactions(transactions || [])
  const paid = eventPayments(events, entries)
  const deposits = agendaDeposits(events, transactions && entries, now)
  for (const event of events) {
    if (event.status === 'canceled') continue
    const base = { event, ...lookup(event) }
    if (Number.isFinite(stamp(event.eventDate))) {
      jobs.push({ ...base, key: 'work:' + event._id, kind: event.status === 'draft' ? 'lead' : 'book',
        title: clean(event.eventType), date: event.eventDate, end: event.dateEnd })
    }
    if (!transactions || event.status === 'closed') continue
    const finance = paid.get(event._id)
    const deposit = deposits.get(event._id)
    if (deposit) {
      const { amount, date } = deposit
      const row = { ...base, ...deposit, eventDay: linkedEventDay(event, now),
        title: amount ? 'Задаток ' + rubles(amount) : 'Задаток' }
      tasks.push(row)
      if (!row.overdue && (!date || stamp(date) < +dayStart(now, 8))) payments.push(row)
    } else if (event.status === 'active' && finance.remaining > 0 && stamp(event.eventDate) < +dayStart(now, 1)) {
      payments.push({ ...base, key: 'balance:' + event._id, kind: 'balance', title: 'Остаток', amount: finance.remaining, date: event.eventDate })
    }
  }
  payments.sort((a, b) => a.kind !== b.kind ? a.kind === 'deposit' ? -1 : 1
    : a.kind === 'deposit' ? (stamp(a.date) || Infinity) - (stamp(b.date) || Infinity) : stamp(b.date) - stamp(a.date))
  const leads = getRequestsWithoutNextStep(events, now).filter(event => !isPastRequest(event, now))
    .sort((a, b) => (stamp(a.eventDate) || 0) - (stamp(b.eventDate) || 0) ||
      stamp(b.requestCreatedAt || b.createdAt) - stamp(a.requestCreatedAt || a.createdAt))
    .map(event => ({ event, key: 'lead:' + event._id, ...lookup(event), date: event.eventDate }))
  const attentionTasks = tasks.filter(row => row.linkedPhase !== 'past')
  return { tasks, attentionTasks, jobs, payments, leads }
}

export const selectTaskGroups = (rows, now, query, source, status) => {
  const filtered = rows.filter(row => row.linkedPhase !== 'past' && matches(row, query) && (source === 'all' ||
    (source === 'personal' && row.personal) || (source === 'linked' && row.event) || row.kind === source))
  const buckets = {
    open: filtered.filter(row => !row.done),
    withoutDate: filtered.filter(row => !row.done && !row.date),
    completed: filtered.filter(row => row.done),
    all: filtered,
  }
  const groups = getAdditionalEventsDisplayGroups(buckets[status], now)
  return { buckets, groups }
}

// Полуоткрытые интервалы: полночь завершившегося события не занимает следующий день.
// Для дел без окончания показываем время начала, не придумывая интервал занятости.
export const dayRows = (rows, day) => {
  const midnight = +dayStart(day)
  const tomorrow = +dayStart(day, 1)
  const visible = []
  for (const row of rows) {
    const from = stamp(row.date)
    const until = stamp(row.end)
    const duration = until > from
    if (row.done || !Number.isFinite(from) || from >= tomorrow || (duration ? until <= midnight : from < midnight)) continue
    if (row.overdue && !duration) continue
    visible.push({ ...row, start: Math.max(midnight, from), finish: duration ? Math.min(until, tomorrow) : null,
      untilMidnight: duration && until >= tomorrow })
  }
  return visible.sort((a, b) => a.start - b.start || b.finish - a.finish)
}

export const intersections = entries => {
  const pairs = []
  const slots = entries.filter(row => row.finish > row.start).sort((a, b) => a.start - b.start)
  for (let i = 0; i < slots.length; i++) {
    const left = slots[i]
    for (let j = i + 1; j < slots.length && slots[j].start < left.finish; j++) {
      const right = slots[j]
      pairs.push({ left, right, start: right.start, finish: Math.min(left.finish, right.finish) })
    }
  }
  return pairs
}
