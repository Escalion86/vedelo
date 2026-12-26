import { linkedEventTiming } from './additionalEvents.js'
import { taskRows } from './personalItems.mjs'
import { expandTransactions } from './transactionAllocations.mjs'

const before = (date, now) => Boolean(date) && new Date(date).getTime() < +now

export const agendaTasks = (personal, events, now) =>
  taskRows(personal, events, 'all', now).map(row => {
    const date = row.date || row.personal?.remindAt || null
    if (row.task?.kind === 'event') {
      return { ...row, ...linkedEventTiming(row.task, now), overdue: false }
    }
    return { ...row, date, overdue: !row.done && before(date, now) }
  })

const waitsForDeposit = event => event.waitDeposit &&
  event.status !== 'closed' && event.status !== 'canceled'

export const needsDepositCheck = (events, now) =>
  events.some(event => waitsForDeposit(event) && before(event.depositDueAt, now))

// Распределённый платёж погашает только свою долю. Обязательство не является поступлением.
export const agendaDeposits = (events, entries, now) => {
  const deposits = new Map()
  if (!entries) return deposits
  const paid = new Set(entries.filter(row => row.type === 'income' &&
    row.paymentMethod !== 'obligation' && ['deposit', 'advance'].includes(row.category) &&
    Number(row.amount) > 0).map(row => row.eventId))
  for (const event of events) {
    if (!waitsForDeposit(event) || (event.status !== 'draft' && paid.has(event._id))) continue
    const date = event.depositDueAt
    deposits.set(event._id, {
      key: 'deposit:' + event._id, kind: 'deposit', date,
      amount: Number(event.depositExpectedAmount) || 0, overdue: before(date, now),
    })
  }
  return deposits
}

export const overdueTaskCount = (personal, events, transactions, now) => {
  let count = agendaTasks(personal, events, now).filter(row => row.overdue).length
  if (transactions) {
    const deposits = agendaDeposits(events, expandTransactions(transactions), now)
    for (const row of deposits.values()) if (row.overdue) count++
  }
  return count
}
