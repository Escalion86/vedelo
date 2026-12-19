import cases from '../../shared/domain/__fixtures__/paymentSummary.json'
import type { Event, Transaction } from '../../shared/domain/types'
import { buildEventPaymentControl } from '../../shared/domain/finance'
import { isWaitingForDeposit } from '../../shared/domain/deposits'
import { eventTransactionsFor } from '../../shared/domain/transactionAllocations'
import { getEventCardFinance } from '../events/eventCard'
import { getEventDetailFinance } from '../events/eventDetail'
import { calculateStatistics, readStatistics, statisticsCsv } from './statistics'
import { withStatisticsMethods } from './statisticsMethods'

const filters = { year: 2026, town: '', status: 'all' as const }
const report = (event: Event, rows: Transaction[]) => readStatistics({ success: true, data: {
  filters, clients: [],
  events: [{ clientId: null, eventType: '', description: '', dateEnd: null, address: { town: '', street: '', house: '' }, ...event }],
  transactions: eventTransactionsFor(rows, event._id).map(row => ({ clientId: null, comment: '', ...row })),
} }, filters)

it.each(cases)('$name · карточка, детализация, контроль и отчёт согласованы', input => {
  const event = input.event as Event
  const rows = input.transactions as Transaction[]
  const { paid, remaining, profit, forecast } = input.expected
  expect(getEventCardFinance(event, rows)).toMatchObject(input.expected)
  expect(getEventDetailFinance(event, rows)).toMatchObject(input.expected)
  const controls = buildEventPaymentControl([event], rows)
  if (event.status === 'active' && remaining > 0) expect(controls[0]).toMatchObject({ paid, contractRemaining: remaining })
  else expect(controls).toEqual([])
  if (event.status === 'draft' && event.waitDeposit) {
    expect(isWaitingForDeposit(event, rows)).toBe(true)
    const confirmed = { ...event, status: 'active' as const }
    expect(isWaitingForDeposit(confirmed, rows)).toBe(false)
    expect(getEventCardFinance(confirmed, rows)).toMatchObject(input.expected)
  }
  const data = report(event, rows)
  const stats = calculateStatistics(data, new Date('2026-03-01'))
  expect(stats).toMatchObject({ net: profit, paymentLeft: remaining, forecast })
  expect(stats.months[0]).toMatchObject({ monthKey: '2026-12', profit, paymentLeft: remaining, forecast, received: paid })
  if (rows.some(row => row.paymentMethod === 'obligation')) expect(statisticsCsv(data, 'Заказ')).toMatch(/К получению|К выплате/)
})

it('статистика нового API не требует доступа к журналу', async () => {
  const data = report(cases[1].event as Event, cases[1].transactions as Transaction[])
  const journal = jest.fn()
  expect(await withStatisticsMethods(data, 'tenant', journal)).toBe(data)
  expect(journal).not.toHaveBeenCalled()
})

it('прежний API · обязательство сверяется по кабинету и операции, вне периода ничего не добавляется', async () => {
  const rows = cases[1].transactions as Transaction[]
  const data = report(cases[1].event as Event, rows.map(row => ({ ...row, paymentMethod: undefined })))
  const load = async () => ({ success: true, data: [
    ...rows.map(row => ({ ...row, tenantId: 'tenant' })),
    { ...rows[2], tenantId: 'tenant', _id: 'ignored', paymentMethod: 'cash' },
    { ...rows[2], tenantId: 'other', paymentMethod: 'cash' },
  ] })
  const stats = calculateStatistics(await withStatisticsMethods(data, 'tenant', load))
  expect(stats).toMatchObject({ net: 2500, paymentLeft: 6000, forecast: 8500, promisedIncome: 6000 })
  await expect(withStatisticsMethods(data, 'wrong', load)).rejects.toThrow('STATISTICS_METHODS_UNAVAILABLE')
  await expect(withStatisticsMethods(data, 'tenant', () => Promise.reject({ status: 403 }))).rejects.toMatchObject({ status: 403 })
})

it('прежний API · исполнение в другом месяце при неизменной сумме и категории требует обновления', async () => {
  const { event, transactions } = cases[1]
  const row = transactions[2] as Transaction
  const data = report(event as Event, [{ ...row, paymentMethod: undefined }])
  const load = (date: string) => async () => ({ success: true, data: [
    { ...row, date, tenantId: 'tenant', paymentMethod: 'cash' },
  ] })
  const matched = await withStatisticsMethods(data, 'tenant', load('2027-01-03T19:00:00+07:00'))
  expect(matched.transactions[0].paymentMethod).toBe('cash')
  await expect(withStatisticsMethods(data, 'tenant', load('2027-02-03T12:00:00Z')))
    .rejects.toThrow('STATISTICS_METHODS_UNAVAILABLE')
})

it('прежний API · сравнение с долей, изменение суммы не подтверждает способ оплаты', async () => {
  const { event, transactions } = cases.find(item => item.transactions.some(row => 'allocations' in row))!
  const rows = transactions as Transaction[]
  const data = report(event as Event, rows.map(row => ({ ...row, paymentMethod: undefined })))
  const load = async () => ({ success: true, data: rows.map(row => ({ ...row, tenantId: 'tenant' })) })
  const matched = await withStatisticsMethods(data, 'tenant', load)
  expect(matched.transactions).toHaveLength(1)
  expect(matched.transactions[0]).toMatchObject({ eventId: 'E', amount: 400, paymentMethod: 'transfer' })
  data.transactions[0].amount = 400.01
  await expect(withStatisticsMethods(data, 'tenant', load)).rejects.toThrow('STATISTICS_METHODS_UNAVAILABLE')
})

