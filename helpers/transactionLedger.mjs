import { dateKey, parseDateKey, shiftDay } from './webPeriodRange.mjs'
import { addMoney, eventPayments, paymentSummary } from './paymentSummary.mjs'
import { expandTransactions } from './transactionAllocations.mjs'

export function ledgerMonth(key = dateKey(), delta = 0) {
  const cursor = parseDateKey(key.slice(0, 7) + '-01')
  if (!cursor) return { from: '', to: '' }
  cursor.setUTCMonth(cursor.getUTCMonth() + delta)
  const from = dateKey(cursor, 'UTC')
  cursor.setUTCMonth(cursor.getUTCMonth() + 1)
  return { from, to: shiftDay(dateKey(cursor, 'UTC'), -1) }
}

export function stepLedgerRange(range, direction) {
  const start = parseDateKey(range.from)
  const end = parseDateKey(range.to)
  if (!start || !end || start > end) return range
  if (range.from.endsWith('-01') && ledgerMonth(range.from).to === range.to)
    return ledgerMonth(range.from, direction)
  const days = (1 + Math.round((end - start) / 86400000)) * direction
  return { from: shiftDay(range.from, days), to: shiftDay(range.to, days) }
}

export function ledgerDay(value) {
  if (!value) return ''
  const date = parseDateKey(value)
  if (date) return value
  const stamp = new Date(value)
  return Number.isNaN(stamp.valueOf()) ? '' : dateKey(stamp)
}

export function ledgerDayTitle(day, today = dateKey()) {
  if (!day) return 'Без даты'
  const stamp = parseDateKey(day)
  const label = stamp.toLocaleDateString('ru-RU', {
    day: 'numeric', month: 'long', timeZone: 'UTC',
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: 'numeric' }),
  })
  if (day === today) return 'Сегодня · ' + label
  if (day === shiftDay(today, -1)) return 'Вчера · ' + label
  return label
}

// Keep each transaction as a single virtual row. The first row of each group
// owns the day heading and its measured space, including during filtering.
export function groupLedger(rows) {
  const days = new Map()
  for (const item of rows) {
    const day = ledgerDay(item.date)
    if (!days.has(day)) days.set(day, [])
    days.get(day).push(item)
  }
  return [...days].sort(([a], [b]) => b.localeCompare(a)).flatMap(([day, items]) => {
    const net = items.some(row => row.paymentMethod !== 'obligation')
      ? paymentSummary(items).profit : null
    const title = ledgerDayTitle(day)
    return items.map((item, index) => ({
      item, day, title, first: !index, last: index === items.length - 1, net,
    }))
  })
}

// The ledger counts an allocation once. Only the work balances use its parts,
// across all dates, including deposits received before the selected period.
export const ledgerBalances = (events, transactions) =>
  eventPayments(events, expandTransactions(transactions))

export function ledgerTotals(rows) {
  const financial = paymentSummary(rows)
  const promises = rows.filter(row => row.paymentMethod === 'obligation')
  return { ...financial, promises: promises.length,
    scheduled: addMoney(financial.promisedIncome, -financial.plannedExpense) }
}
