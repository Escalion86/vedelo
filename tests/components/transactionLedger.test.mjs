import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  ledgerDay, ledgerMonth, stepLedgerRange, ledgerDayTitle, groupLedger, ledgerTotals, ledgerBalances,
} from '../../helpers/transactionLedger.mjs'

test('Переход между месяцами учитывает високосный февраль, переход года и произвольный интервал', () => {
  const leap = ledgerMonth('2024-02-20')
  assert.deepEqual(leap, { from: '2024-02-01', to: '2024-02-29' })
  assert.deepEqual(stepLedgerRange(leap, 1), { from: '2024-03-01', to: '2024-03-31' })
  assert.deepEqual(stepLedgerRange(ledgerMonth('2025-01-01'), -1), { from: '2024-12-01', to: '2024-12-31' })
  assert.deepEqual(stepLedgerRange({ from: '2025-02-28', to: '2025-03-01' }, 1),
    { from: '2025-03-02', to: '2025-03-03' })
  assert.deepEqual(stepLedgerRange({ from: '', to: '' }, 1), { from: '', to: '' })
  assert.equal(ledgerDay('2026-03-04'), '2026-03-04')
  assert.equal(ledgerDay('invalid'), '')
  assert.match(ledgerDayTitle('2025-12-31', '2026-01-01'), /^Вчера.*2025/)
})

test('Одна виртуальная строка на операцию, сумма дня не содержит обещанных платежей', () => {
  const rows = [
    { type: 'expense', amount: 0.1, date: '2026-10-07' },
    { type: 'income', amount: 300, paymentMethod: 'obligation', date: '2026-10-08' },
    { type: 'income', amount: 0.3, date: '2026-10-07' },
    { type: 'expense', amount: 100, paymentMethod: 'obligation', date: '2026-10-07' },
    { type: 'income', amount: 1 },
  ]
  const grouped = groupLedger(rows)
  assert.equal(grouped.length, rows.length)
  assert.deepEqual(grouped.map(item => [item.first, item.last, item.net]), [
    [true, true, null], [true, false, 0.2], [false, false, 0.2], [false, true, 0.2], [true, true, 1],
  ])
  const totals = ledgerTotals(rows)
  assert.equal(totals.profit, 1.2)
  assert.equal(totals.promises, 2)
  assert.equal(totals.promisedIncome, 300)
  assert.equal(totals.plannedExpense, 100)
})

test('Распределённая операция учитывается в кассе один раз, в карточке каждая доля учитывает историю', () => {
  const events = [
    { _id: 'a', contractSum: 55000, waitDeposit: true, depositExpectedAmount: 16000, status: 'active' },
    { _id: 'b', contractSum: 70000, status: 'closed' },
  ]
  const current = [
    { type: 'income', amount: 42000, allocations: [
      { eventId: 'a', amount: 12000, category: 'deposit' },
      { eventId: 'b', amount: 30000, category: 'final_payment' },
    ] },
    { eventId: 'a', type: 'income', amount: 800, category: 'tips' },
    { eventId: 'a', type: 'income', amount: 43000, category: 'final_payment', paymentMethod: 'obligation' },
  ]
  assert.equal(ledgerTotals(current).income, 42800)
  const balances = ledgerBalances(events, [
    { eventId: 'a', type: 'income', amount: 3000, category: 'advance' }, ...current,
  ])
  assert.equal(balances.get('a').paid, 15000)
  assert.equal(balances.get('a').depositRemaining, 1000)
  assert.equal(balances.get('a').remaining, 40000)
  assert.equal(balances.get('b').paid, 30000)
  assert.equal(balances.get('b').remaining, 0)
})
