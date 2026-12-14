const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const payment = {
  _id: 'payment',
  eventId: null,
  clientId: 'client',
  type: 'income',
  paymentMethod: 'transfer',
  date: '2026-12-10',
  amount: 50000,
  category: 'other',
  allocations: [
    { eventId: 'a', amount: 25000, category: 'final_payment' },
    { eventId: 'b', amount: 15000, category: 'deposit' },
    { eventId: 'c', amount: 10000, category: 'deposit' },
  ],
}
const events = payment.allocations.map(({ eventId }, index) => ({
  _id: eventId,
  title: 'Заказ ' + eventId,
  status: 'active',
  contractSum: 25000,
  waitDeposit: true,
  eventDate: index === 0 ? '2026-12-20' : '2027-01-05',
}))

test('one payment counts once, with separate amounts for closing, reminders and mobile reports', async () => {
  const { load } = await createLoader()
  const { transactionsForEvent, expandTransactions, transactionDeletePrompt } =
    load('helpers/transactionAllocations.mjs')
  const { getEventCloseSuggestionState } = load('helpers/eventCloseSuggestion.js')
  const { isWaitingForDeposit } = load('helpers/additionalEvents.js')
  const { sanitizeMobileStatisticsPayload } = load('server/mobile/statistics.js')
  const original = structuredClone(payment)
  const rows = expandTransactions([payment])
  assert.equal(rows.reduce((sum, item) => sum + item.amount, 0), 50000)
  assert.deepEqual(expandTransactions(rows), rows)
  assert.deepEqual(transactionsForEvent([payment], 'other'), [])
  assert.deepEqual(transactionsForEvent([payment], null), [])
  const mobile = sanitizeMobileStatisticsPayload({ data: { transactions: [payment] } })
  assert.deepEqual(mobile.data.transactions.map((row) => row.amount), [25000, 15000, 10000])
  for (const [index, event] of events.entries()) {
    const parts = transactionsForEvent([payment], event._id)
    assert.deepEqual(parts, [rows[index]])
    assert.equal(getEventCloseSuggestionState(event, parts).canClose, index === 0)
    assert.equal(isWaitingForDeposit(event, [payment]), index === 0)
    assert.equal(isWaitingForDeposit(event, rows), index === 0)
  }
  assert.match(transactionDeletePrompt(payment), /весь платёж на 50\s000 ₽/)
  assert.deepEqual(payment, original)
})

test('a change of shares is visible in history even if the total did not change', async () => {
  const { buildHistoryChanges } = await import('../../server/activityHistoryCore.mjs')
  const after = structuredClone(payment)
  after.allocations[0].amount -= 500
  after.allocations[1].amount += 500
  const changes = buildHistoryChanges({ entityType: 'transaction', operation: 'update', before: payment, after })
  assert.deepEqual(changes.map((item) => item.field), ['allocations'])
  assert.match(changes[0].newValue[1].title, /Задаток · 15\s500 ₽/)
})

test('a previous receipt and an allocated part can close an order to the kopeck', async () => {
  const { getEventCloseBlockedReason } = await import('../../helpers/eventCloseSuggestion.js')
  const rows = [0.1, 0.7].map((amount) => ({ amount, type: 'income' }))
  assert.equal(getEventCloseBlockedReason({ contractSum: 0.8 }, rows), '')
  assert.match(getEventCloseBlockedReason({ contractSum: 0.81 }, rows), /сумма поступлений/)
})

test('event routes block closing an underpaid share, reassigning the client and deleting a related order', async () => {
  const context = { tenantId: 'mine', user: { _id: 'owner' } }
  const filter = { tenantId: 'mine', $or: [{ eventId: 'b' }, { 'allocations.eventId': 'b' }] }
  const { load } = await createLoader({
    '@server/getRequestContext': async () => context,
    '@server/getTenantContext': async () => context,
    '@server/dbConnect': async () => {},
    '@server/tenantTerminology': { getTenantWorkItemTerminology: async () => ({ accusative: 'заказ' }) },
    '@server/getUserTariffAccess': async () => ({ hasTariff: true }),
    '@server/googleCalendarSyncQueue': {},
    '@server/taskPushNotifications': {},
    '@server/acquisitionFunnel': {},
    '@server/activityHistory': {},
    '@server/mobile/sync': {},
    '@models/Events': {
      findOne: (query) => {
        assert.deepEqual(query, { _id: 'b', tenantId: 'mine' })
        return { lean: async () => ({ ...events[1], clientId: 'client' }) }
      },
    },
    '@models/Transactions': {
      find: (query) => {
        assert.deepEqual(query, filter)
        return { select: () => ({ lean: async () => [payment] }) }
      },
      exists: async (query) => {
        assert.deepEqual(query, { tenantId: 'mine', 'allocations.eventId': 'b' })
        return true
      },
      countDocuments: async (query) => {
        assert.deepEqual(query, filter)
        return 1
      },
    },
  })
  const route = load('app/api/events/[id]/route.js')
  const params = { params: Promise.resolve({ id: 'b' }) }
  const update = (body) => route.PUT({ json: async () => body }, params)
  const blocked = await update({ status: 'closed' })
  assert.equal(blocked.status, 409)
  assert.match((await blocked.json()).error, /сумма поступлений/)
  assert.equal((await update({ clientId: null })).status, 409)
  assert.equal((await route.DELETE({}, params)).status, 409)
})

test('statistics filters use the year of each order, CSV preserves the single payment', async () => {
  const reads = []
  const model = (data) => ({
    find: (filter) => {
      reads.push(filter)
      return { sort: () => ({ lean: async () => data }) }
    },
  })
  let year
  const { load } = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async () => ({ tenantId: 'mine', user: { _id: 'me' } }),
    '@server/getUserTariffAccess': async () => ({ allowStatistics: true }),
    '@models/Clients': model([]),
    '@models/Services': model([]),
    '@models/Events': {
      find: (filter) => model(events.filter((event) => !year || event.eventDate.startsWith(year))).find(filter),
    },
    '@models/Transactions': model([payment]),
  })
  const { GET } = load('app/api/statistics/route.js')
  const report = async (value) => {
    year = value
    const response = await GET(new Request('http://localhost/api/statistics?tenantId=foreign&year=' + (year || '')))
    assert.equal(response.status, 200)
    const query = reads.at(-1)
    assert.equal(query.tenantId, 'mine')
    assert.equal(query.$or.find((row) => 'allocations.0' in row)['allocations.0'].$exists, false)
    const { data } = await response.json()
    assert.deepEqual(query.$or.find((row) => row['allocations.eventId'])['allocations.eventId'].$in,
      data.events.map((event) => event._id))
    return data
  }
  const thisYear = await report('2026')
  const nextYear = await report('2027')
  assert.deepEqual(thisYear.transactions.map((item) => item.amount), [25000])
  assert.deepEqual(nextYear.transactions.map((item) => item.amount), [15000, 10000])
  assert.equal('allocations' in nextYear.transactions[0], false)
  const all = await report()
  assert.deepEqual(all.transactions, [payment])
  const { buildExportDatasets } = load('helpers/csvExport.js')
  const exported = buildExportDatasets(all)
  assert.deepEqual(exported.events.rows.map((row) => row.Доход), [25000, 15000, 10000])
  assert.equal(exported.transactions.rows.length, 1)
  const [row] = exported.transactions.rows
  assert.equal(row.Сумма, 50000)
  assert.match(row.Мероприятие, /Заказ a.*25000 ₽.*Заказ b.*15000 ₽.*Заказ c.*10000 ₽/)
})
