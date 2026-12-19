import { getEventCardFinance } from '../../features/events/eventCard'
import { getEventDetailFinance } from '../../features/events/eventDetail'
import { isWaitingForDeposit, receivedDeposit } from './deposits'
import { buildEventPaymentControl, summarizeTransactions } from './finance'
import { eventTransactionsFor, groupTransactionsByEvent, suggestAllocation, toKopecks, validateAllocationPayment } from './transactionAllocations'
import type { Event, Transaction } from './types'

const transfer: Transaction = {
  _id: 'payment', clientId: 'client', eventId: null, type: 'income', amount: 1000, category: 'other', paymentMethod: 'transfer',
  allocations: [
    { eventId: 'one', category: 'deposit', amount: 250.25 },
    { eventId: 'two', category: 'final_payment', amount: 749.75 },
  ],
}
const first: Event = { _id: 'one', status: 'active', waitDeposit: true, depositExpectedAmount: 250.25, contractSum: 500 }
const second: Event = { ...first, _id: 'two', contractSum: 749.75 }

it('учитывает перевод один раз и показывает по заказу только его долю, включая копейки', () => {
  const grouped = groupTransactionsByEvent([transfer])
  const rows = eventTransactionsFor([transfer], first._id)
  expect(grouped.get('one')).toEqual(rows)
  expect(rows).toEqual([{ ...transfer, ...transfer.allocations![0] }])
  expect(eventTransactionsFor(rows, 'one')).toEqual(rows)
  expect(eventTransactionsFor(rows, 'two')).toEqual([])
  expect(eventTransactionsFor([transfer], 'unknown')).toEqual([])
  expect(getEventCardFinance(first, [transfer])).toMatchObject({ paid: 250.25, depositPaid: 250.25 })
  expect(getEventDetailFinance(second, [transfer])).toMatchObject({ paid: 749.75, depositPaid: 0, remaining: 0 })
  expect(summarizeTransactions([transfer])).toEqual({ income: 1000, expense: 0, obligation: 0 })
  expect(transfer.eventId).toBeNull()
})

it('подсказка учитывает возврат, но не гасит долг обещанием или чаевыми', () => {
  const event: Event = { ...first, contractSum: 100, waitDeposit: false }
  const paid: Transaction = { ...transfer, allocations: undefined, eventId: event._id, category: 'deposit', amount: 70 }
  const rows: Transaction[] = [
    paid,
    { ...paid, _id: 'refund', amount: 20, type: 'expense', category: 'refund' },
    { ...paid, _id: 'tips', amount: 10, category: 'tips' },
    { ...paid, _id: 'plan', amount: 50, category: 'final_payment', paymentMethod: 'obligation' },
  ]
  expect(suggestAllocation(event, rows)).toMatchObject({ amount: '50', category: 'final_payment' })
  expect(suggestAllocation({ ...event, waitDeposit: true, depositExpectedAmount: 80 }, rows))
    .toMatchObject({ amount: '30', category: 'deposit' })
})

it('снимает ожидание задатка только по соответствующей части', () => {
  expect(isWaitingForDeposit(first, [transfer])).toBe(false)
  expect(isWaitingForDeposit(second, [transfer])).toBe(true)
  expect(receivedDeposit('one', [transfer])).toMatchObject({ _id: 'payment', eventId: 'one', amount: 250.25 })
  expect(receivedDeposit('two', [transfer])).toBeUndefined()
  expect(buildEventPaymentControl([first, second], [transfer])).toMatchObject([
    { paid: 250.25, contractRemaining: 249.75, depositPaid: 250.25, depositPending: false },
    { paid: 749.75, contractRemaining: 0, depositPaid: 0, depositPending: true },
  ])
})

it('проверяет суммы в целых копейках и не округляет лишние знаки', () => {
  expect(toKopecks('1 234,05')).toBe(123405)
  expect(toKopecks('0.009')).toBeNull()
  expect(toKopecks('9e3')).toBeNull()
  expect(toKopecks(Number.MAX_SAFE_INTEGER)).toBeNull()
  const events = [first, second].map(item => ({ ...item, clientId: 'client' }))
  const clients = [{ _id: 'client' }]
  const shares = [{ eventId: 'one', amount: 0.1, category: 'deposit' }, { eventId: 'two', amount: 0.2, category: 'final_payment' }] as const
  const payment: Transaction = { ...transfer, allocations: [...shares], amount: 0.3 }
  expect(validateAllocationPayment(payment, events, clients)).toBeNull()
  expect(validateAllocationPayment({ ...payment, amount: 0.31 }, events, clients)).toContain('0,01')
  expect(validateAllocationPayment({ ...payment, allocations: [shares[0], shares[0]] }, events, clients)).toContain('один раз')
  expect(validateAllocationPayment({ ...payment, paymentMethod: 'obligation' }, events, clients)).toContain('полученный')
  expect(validateAllocationPayment(payment, [events[0], { ...events[1], clientId: 'other' }], clients)).toContain('одного клиента')
  expect(validateAllocationPayment(payment, events, [{ ...clients[0], syncStatus: 'conflict' }])).toContain('синхронизированного')
})
