import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { eventPayments, paymentSummary } from './paymentSummary.mjs'
import { isWaitingForDeposit } from './additionalEvents.js'
import { transactionsForEvent } from './transactionAllocations.mjs'
import { buildStatisticsChartData } from './buildStatisticsChartData.js'
import { getStatisticsMonthDetails } from './getStatisticsMonthDetails.js'

const cases = JSON.parse(readFileSync(new URL('../mobile/src/shared/domain/__fixtures__/paymentSummary.json', import.meta.url), 'utf8'))
for (const { name, event, transactions, expected } of cases) {
  test(name, () => {
    const rows = transactionsForEvent(transactions, event._id)
    const actual = paymentSummary(rows, event)
    for (const [field, value] of Object.entries(expected)) assert.equal(actual[field], value, field)
    if (event.status === 'draft' && event.waitDeposit) {
      assert.equal(isWaitingForDeposit(event, rows), true)
      const confirmed = { ...event, status: 'active' }
      assert.equal(isWaitingForDeposit(confirmed, rows), false)
      assert.deepEqual(paymentSummary(rows, confirmed), actual)
    }
    const input = {
      selectedYear: 2026,
      filteredEvents: [event],
      filteredTransactions: rows,
      eventsMap: new Map([[event._id, event]]),
      eventFinanceMap: eventPayments([event], rows),
      monthKey: '2026-12',
    }
    const { summary } = getStatisticsMonthDetails(input)
    for (const date of ['2026-01-01', '2027-01-01']) {
      const [month] = buildStatisticsChartData({ ...input, currentDate: new Date(date) })
      assert.equal(month.monthKey, '2026-12')
      assert.equal(month.received, expected.paid)
      assert.equal(summary.depositPaid, expected.paid)
      for (const result of [month, summary]) {
        assert.equal(result.profit, expected.profit)
        assert.equal(result.paymentLeft, expected.remaining)
        assert.equal(result.forecast, expected.forecast)
      }
    }
  })
}

