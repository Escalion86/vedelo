const assert = require('node:assert/strict')
const test = require('node:test')
const { performance } = require('node:perf_hooks')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('статистика: исходный и оптимизированный запрос совпадают на одной Mongo', { timeout: 90000 }, async (t) => {
  assert.ok(process.env.MONGOD_BINARY)
  await startTestMongo(t, process.env.MONGOD_BINARY)
  const { ObjectId } = mongoose.Types
  const mine = new ObjectId(), other = new ObjectId(), denied = new ObjectId(), empty = new ObjectId()
  const allowedTariff = new ObjectId(), deniedTariff = new ObjectId()
  let actor = mine, baseline = false, eventReads = 0, eventBytes = 0
  const { load } = await createLoader({
    '@server/dbConnect': async () => {}, './dbConnect': async () => {},
    'next-auth': { getServerSession: async () => actor ? { user: { _id: String(actor) } } : null },
    '../app/api/auth/[...nextauth]/_options': {},
    '@server/mobile/auth': { getMobileUser: async () => null },
  })
  const Events = load('models/Events.js').default
  const Users = load('models/Users.js').default
  const Tariffs = load('models/Tariffs.js').default
  const Transactions = load('models/Transactions.js').default
  await Users.collection.insertMany([{ _id: mine, tenantId: mine, tariffId: allowedTariff }, { _id: other, tenantId: other, tariffId: allowedTariff }, { _id: denied, tenantId: denied, tariffId: deniedTariff }, { _id: empty, tenantId: empty, tariffId: allowedTariff }])
  await Tariffs.collection.insertMany([{ _id: allowedTariff, allowStatistics: true }, { _id: deniedTariff, allowStatistics: false }])
  const statuses = ['draft', 'closed', 'canceled', 'active', undefined]
  const rows = Array.from({ length: 1500 }, (_, i) => ({
    _id: new ObjectId(), tenantId: mine, ...(statuses[i % 5] ? { status: statuses[i % 5] } : {}),
    eventDate: new Date(i % 2 ? '2026-01-01T00:30:00Z' : '2025-12-31T23:30:00Z'),
    dateEnd: new Date('2026-02-01T00:00:00Z'), address: { town: i % 3 ? 'Красноярск' : 'Омск' },
    contractSum: 1000 + i, description: 'синтетика '.repeat(30),
  }))
  rows.push({ _id: new ObjectId(), tenantId: other, status: 'draft', eventDate: new Date('2026-01-01T00:30:00Z') })
  await Events.collection.insertMany(rows)
  await Transactions.collection.insertMany([{ tenantId: mine, eventId: rows[0]._id, amount: 1250, date: new Date('2026-01-01T00:30:00Z'), type: 'income' }, { tenantId: mine, amount: 250, date: new Date('2026-01-01T00:30:00Z'), type: 'income' }, { tenantId: other, eventId: rows.at(-1)._id, amount: 99999, date: new Date('2026-01-01T00:30:00Z'), type: 'income' }])
  const original = Events.find
  Events.find = function (filter, ...rest) {
    if (baseline && filter.$and) filter = { ...filter, $and: filter.$and.filter((part) => !['draft', 'closed', 'canceled'].includes(part.status)) }
    const query = original.call(this, filter, ...rest)
    const lean = query.lean
    query.lean = function (...args) {
      lean.apply(this, args)
      return this.then((docs) => { eventReads += docs.length; eventBytes += Buffer.byteLength(JSON.stringify(docs)); return docs })
    }
    return query
  }
  t.after(() => { Events.find = original })
  const { GET } = load('app/api/statistics/route.js')
  const get = async (query) => {
    const start = performance.now()
    const response = await GET(new Request('http://localhost/api/statistics?' + query))
    const data = await response.json()
    return { status: response.status, data, ms: performance.now() - start }
  }
  for (const query of ['status=draft', 'status=closed&year=2026', 'status=canceled&town=Омск', 'status=active', 'status=finished', 'status=all&year=2026', 'status=draft&town=нет']) {
    baseline = true; const before = await get(query)
    baseline = false; const after = await get(query)
    assert.equal(before.status, 200); assert.equal(after.status, 200)
    assert.deepEqual(after.data, before.data, query)
  }
  eventReads = 0; eventBytes = 0; baseline = true; const before = await get('status=draft')
  const beforeMetric = { documents: eventReads, bytes: eventBytes, ms: before.ms }
  eventReads = 0; eventBytes = 0; baseline = false; const after = await get('status=draft')
  const afterMetric = { documents: eventReads, bytes: eventBytes, ms: after.ms }
  assert.deepEqual(after.data, before.data)
  const { paymentSummary } = load('helpers/paymentSummary.mjs')
  assert.equal(after.data.data.transactions.reduce((sum, item) => sum + item.amount, 0), 1500)
  assert.equal(paymentSummary(after.data.data.transactions).income, 1500)
  assert.equal(paymentSummary(before.data.data.transactions).income, 1500)
  assert.equal(beforeMetric.documents, 1500); assert.equal(afterMetric.documents, 300)
  console.log('Сравнение Mongo', JSON.stringify({ timezone: process.env.TZ, before: beforeMetric, after: afterMetric }))
  actor = empty
  const emptyResult = await get('status=draft')
  assert.equal(emptyResult.status, 200)
  assert.deepEqual(emptyResult.data.data.events, [])
  assert.deepEqual(emptyResult.data.data.transactions, [])
  actor = denied; assert.equal((await get('')).status, 403)
  actor = null; assert.equal((await get('tenantId=' + mine)).status, 401)
  actor = other; const foreign = await get('status=draft&tenantId=' + mine)
  assert.equal(foreign.status, 200); assert.equal(foreign.data.data.events.length, 1)
  assert.equal(foreign.data.data.events[0].tenantId, String(other))
  actor = mine
  const orphanEvent = new ObjectId()
  const orphanTransaction = new ObjectId()
  const splitTransaction = new ObjectId()
  await Transactions.collection.insertOne({ _id: orphanTransaction, tenantId: mine, eventId: orphanEvent, amount: 777, date: new Date('2026-01-01T00:30:00Z'), type: 'income' })
  await Transactions.collection.insertOne({ _id: splitTransaction, tenantId: mine, amount: 875, date: new Date('2026-01-01T00:30:00Z'), type: 'income', allocations: [{ eventId: rows[0]._id, amount: 400 }, { eventId: rows[1]._id, amount: 475 }] })
  const journal = load('app/api/transactions/route.js').GET
  const getJournal = async (query = '') => {
    const response = await journal(new Request('http://localhost/api/transactions?' + query))
    return { status: response.status, data: await response.json() }
  }
  baseline = true; const fullBefore = await get('status=all')
  baseline = false; const fullAfter = await get('status=all')
  assert.deepEqual(fullAfter.data, fullBefore.data)
  assert.equal(await Transactions.collection.countDocuments({ tenantId: mine, _id: orphanTransaction }), 1)
  assert.equal(fullAfter.data.data.transactions.some(row => row._id === String(orphanTransaction)), false, 'Существующий API не возвращает платежи с отсутствующей связанной работой')
  const ledger = await getJournal('tenantId=' + other)
  assert.equal(ledger.status, 200)
  const ids = ledger.data.data.map(row => row._id)
  const expected = await Transactions.collection.find({ tenantId: mine }).toArray()
  assert.deepEqual(new Set(ids), new Set(expected.map(row => String(row._id))))
  assert.equal(ids.filter(id => id === String(orphanTransaction)).length, 1)
  assert.equal(ids.filter(id => id === String(splitTransaction)).length, 1)
  assert.equal(ledger.data.data.find(row => row._id === String(splitTransaction)).allocations.length, 2)
  actor = other
  const foreignLedger = await getJournal('tenantId=' + mine)
  assert.equal(foreignLedger.data.data.length, 1)
  assert.equal(foreignLedger.data.data[0].tenantId, String(other))
  actor = denied
  assert.equal((await get('')).status, 403)
  assert.equal((await getJournal()).status, 200, 'Журнал сам по себе не подтверждает право статистики')
  actor = null
  assert.equal((await getJournal('tenantId=' + mine)).status, 401)
  actor = mine
  Events.find = () => { throw new Error('test failure') }
  assert.equal((await get('')).status, 500)
})
