const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { performance } = require('node:perf_hooks')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('шаблоны КП: сравнение полной и ограниченной выборки в Mongo', { timeout: 90000 }, async t => {
  await startTestMongo(t, process.env.MONGOD_BINARY)
  const { ObjectId } = mongoose.Types
  const own = new ObjectId(), foreign = new ObjectId(), a = new ObjectId(), b = new ObjectId(), c = new ObjectId(), alien = new ObjectId()
  let baseline = false, calls = 0, count = 0, bytes = 0
  const { load } = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/proposalRequestContext': async () => ({ tenantId: own, user: { _id: own } }),
    '@server/getUserTariffAccess': async () => ({ allowProposals: true }),
    '@server/idempotentResourceCreation': { withCreationErrors: fn => fn },
  })
  const Services = load('models/Services.js').default
  const Templates = load('models/ProposalTemplates.js').default
  await Services.collection.insertMany([
    { _id: a, tenantId: own, title: 'Первая', price: 100 },
    { _id: b, tenantId: own, title: 'Вторая', price: 200 },
    { _id: c, tenantId: own, title: 'Ненужная', description: 'лишнее'.repeat(1000), price: 300 },
    { _id: alien, tenantId: foreign, title: 'Чужая', price: 999 },
  ])
  await Templates.collection.insertMany([
    { tenantId: own, name: 'Старый', updatedAt: new Date('2026-01-02'), defaults: { servicesIds: [String(b), String(a), String(alien)] } },
    { tenantId: own, name: 'Новый', updatedAt: new Date('2026-01-01'), defaults: { packages: [{ id: 'p', title: 'Пакет', lines: [] }] } },
  ])
  const original = Services.find
  Services.find = function (filter) {
    calls++
    const query = original.call(this, baseline ? { tenantId: filter.tenantId } : filter)
    if (baseline) query.select = () => query
    const lean = query.lean
    query.lean = function () { lean.call(this); return this.then(docs => { count += docs.length; bytes += Buffer.byteLength(JSON.stringify(docs)); return docs }) }
    return query
  }
  t.after(() => { Services.find = original })
  const { GET } = load('app/api/proposal-templates/route.js')
  const get = async () => { const start = performance.now(); const response = await GET(new Request('http://localhost/api/proposal-templates')); return { status: response.status, body: await response.json(), ms: performance.now() - start } }
  baseline = true; const before = await get(); const old = { calls, count, bytes, ms: before.ms }
  baseline = false; calls = 0; count = 0; bytes = 0; const after = await get(); const current = { calls, count, bytes, ms: after.ms }
  assert.equal(after.status, 200)
  assert.deepEqual(after.body, before.body)
  assert.deepEqual(after.body.data.map(x => x.name), ['Старый', 'Новый'])
  assert.deepEqual(after.body.data[0].defaults.packages[0].lines.map(x => x.serviceId), [String(b), String(a)])
  assert.equal(after.body.data[0].defaults.packages[0].total, 300)
  assert.equal(old.count, 3); assert.equal(current.count, 2)
  console.log('КП Mongo', JSON.stringify({ before: old, after: current }))
  await Templates.collection.deleteMany({ name: 'Старый' })
  calls = 0; count = 0
  const onlyNew = await get()
  assert.equal(onlyNew.body.data.length, 1)
  assert.equal(calls, 0)
})
