// @ts-nocheck
// Generated from helpers/paymentSummary.mjs by generate-pwa-domain.cjs.
// Вход для одной работы — уже выделенные доли платежей. Для журнала
// передаём исходные операции, для статистики — доли выбранных работ.
export const moneyCents = (amount) => {
  const cents = Math.round(Number(amount ?? 0) * 100)
  return Number.isSafeInteger(cents) ? cents : 0
}

export const addMoney = (...values) =>
  values.reduce((total, value) => total + moneyCents(value), 0) / 100

// Старые записи без категории были обычными оплатами. Явное «Другое»,
// чаевые и вознаграждения входят в прибыль, но не погашают договор.
const deposits = new Set(['deposit', 'advance'])
const payments = new Set(['', 'final_payment', 'client_payment'])

export const paymentSummary = (rows, event = {}) => {
  let income = 0
  let expense = 0
  let promisedIncome = 0
  let plannedExpense = 0
  let deposit = 0
  let finalPayment = 0
  let refund = 0
  let hasObligations = false
  for (const row of rows) {
    const amount = moneyCents(row?.amount)
    if (row?.paymentMethod === 'obligation') {
      hasObligations = true
      if (row.type === 'income') promisedIncome += amount
      if (row.type === 'expense') plannedExpense += amount
      continue
    }
    const category = String(row?.category ?? '').trim()
    if (row?.type === 'income') {
      income += amount
      if (deposits.has(category)) deposit += amount
      if (payments.has(category)) finalPayment += amount
    } else if (row?.type === 'expense') {
      expense += amount
      if (category === 'refund') refund += amount
    }
  }

  const contract = moneyCents(event.contractSum)
  const paid = Math.max(0, deposit + finalPayment - refund)
  const settled = event.status === 'canceled' || event.status === 'closed'
  const remaining = settled ? 0 : Math.max(0, contract - paid)
  const profit = income - expense
  const expected = moneyCents(event.depositExpectedAmount)
  // Возврат не указывает исходный платёж. Сначала уменьшаем окончательную
  // оплату, чтобы оставшийся задаток не превышал оплату по договору.
  const depositPaid = Math.max(0, Math.min(deposit, paid))

  return {
    contractSum: contract / 100,
    paid: paid / 100,
    remaining: remaining / 100,
    overpaid: Math.max(0, paid - contract) / 100,
    depositPaid: depositPaid / 100,
    depositRemaining: event.waitDeposit && !settled ? Math.max(0, expected - depositPaid) / 100 : 0,
    depositPending: Boolean(event.waitDeposit && !settled && (expected > 0 ? depositPaid < expected : !depositPaid)),
    income: income / 100,
    expense: expense / 100,
    profit: profit / 100,
    hasObligations,
    promisedIncome: promisedIncome / 100,
    plannedExpense: plannedExpense / 100,
    forecast: (profit + remaining - plannedExpense) / 100,
  }
}

export const eventPayments = (events, rows) => {
  const byEvent = new Map()
  for (const row of rows) {
    if (!row.eventId) continue
    if (!byEvent.has(row.eventId)) byEvent.set(row.eventId, [])
    byEvent.get(row.eventId).push(row)
  }
  return new Map(events.map(event => [
    event._id, paymentSummary(byEvent.get(event._id) || [], event),
  ]))
}

// Совместимость с вызывающим кодом, где до перехода на paymentSummary
// передавались только суммарные доходы и расходы по работе.
export const eventBalance = (event, finance) => {
  if (event.status === 'canceled' || event.status === 'closed') return 0
  const paid = Math.max(0, finance?.paid ?? finance?.income ?? 0)
  return Math.max(0, addMoney(event.contractSum, -paid))
}
