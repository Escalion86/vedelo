export const defaultHours = { from: 540, to: 1260, length: 60 }

export const calendarDate = (key, fallback = new Date()) => {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(key)
    ? new Date(key + 'T00:00:00')
    : null
  return date && date.getDate() === Number(key.slice(8))
    ? date
    : new Date(fallback.getFullYear(), fallback.getMonth(), fallback.getDate())
}

export const setCalendarMonth = (date, month, year = date.getFullYear()) =>
  new Date(
    year,
    month,
    Math.min(date.getDate(), new Date(year, month + 1, 0).getDate())
  )

const midnight = (date, n = 0) =>
  new Date(date.getFullYear(), date.getMonth(), date.getDate() + n)
export const calendarDays = (date, week) => {
  const first = week ? date : new Date(date.getFullYear(), date.getMonth(), 1)
  const offset = (first.getDay() + 6) % 7
  const days = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
  return Array.from(
    { length: week ? 7 : Math.ceil((offset + days) / 7) * 7 },
    (_, index) => midnight(first, index - offset)
  )
}

export const minuteOfDay = (time) => {
  const value = new Date(time)
  return value.getHours() * 60 + value.getMinutes()
}

export const timeLabel = (minute) =>
  [Math.floor(minute / 60), minute % 60]
    .map((value) => String(value).padStart(2, '0'))
    .join(':')

export const slotDate = (day, minutes) => {
  const date = midnight(day)
  date.setMinutes(minutes)
  return date.toISOString()
}

// Clip long bookings to the displayed range before expanding them into days.
export const calendarIndex = (rows, firstDay, lastDay) => {
  const days = new Map()
  const limit = +midnight(lastDay, 1)
  for (const row of rows) {
    if (!row.date || row.done || row.event?.status === 'canceled') continue
    const start = new Date(row.date)
    if (!Number.isFinite(+start) || +start >= limit) continue
    const end = row.end && new Date(row.end)
    const duration = end && +end > +start
    const stop = duration ? Math.min(+end, limit) : +midnight(start, 1)
    const kind = row.kind === 'event' ? 'personal' : row.kind
    for (let day = Math.max(+midnight(start), +firstDay); day < stop; ) {
      const next = +midnight(new Date(day), 1)
      const a = +start < day ? 0 : minuteOfDay(start)
      const unknown = !duration && kind !== 'task'
      const b = duration
        ? +end >= next
          ? 1440
          : minuteOfDay(end)
        : unknown
          ? 1440
          : a
      if (!days.has(day)) days.set(day, [])
      days
        .get(day)
        .push({
          ...row,
          kind,
          a,
          b,
          unknown,
          earlier: +start < day,
          later: +end > next,
        })
      day = next
    }
  }
  for (const items of days.values())
    items.sort((x, y) => x.a - y.a || y.b - x.b)
  return days
}

// A task is a reminder, not a reservation. An unknown end blocks suggestions
// but does not by itself prove a scheduling conflict.
export const calendarConflicts = (items) => {
  const pairs = []
  const timed = items.filter(
    (item) =>
      !item.unknown &&
      item.b > item.a &&
      item.kind !== 'task' &&
      !item.event?.isTransferred
  )
  for (let i = 0; i < timed.length; i++) {
    const left = timed[i]
    for (let j = i + 1; j < timed.length && timed[j].a < left.b; j++) {
      const right = timed[j]
      pairs.push({ left, right, a: right.a, b: Math.min(left.b, right.b) })
    }
  }
  return pairs
}

export const freeWindows = (items, day, now, hours = defaultHours) => {
  const { from, to, length } = hours
  const today = +midnight(now)
  if (+day < today || !(to > from && length > 0)) return []
  let cursor =
    +day === today
      ? Math.max(
          from,
          minuteOfDay(now) +
            Number(!!(now.getSeconds() || now.getMilliseconds()))
        )
      : from
  const gaps = []
  const addUntil = (end) => {
    if (end - cursor >= length) gaps.push({ a: cursor, b: end })
  }
  for (const row of items) {
    if (row.kind === 'task' || row.event?.isTransferred || row.b <= cursor) continue
    if (row.a >= to) break
    addUntil(row.a)
    cursor = Math.max(cursor, row.b)
  }
  addUntil(to)
  return gaps
}
