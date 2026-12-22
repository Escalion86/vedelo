const test = require('node:test')
const assert = require('node:assert/strict')
const { performance } = require('node:perf_hooks')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('SSR статистики: чтения на неизменном наборе Mongo до и после', { timeout: 90000 }, async t => {
  await startTestMongo(t, process.env.MONGOD_BINARY)
  const { ObjectId } = mongoose.Types
  const tenant = new ObjectId(), other = new ObjectId(), user = { _id: String(tenant), tenantId: String(tenant), role: 'user' }
  const { load } = await createLoader({
    './dbConnect': async () => ({}),
    '@server/dbConnect': async () => ({}),
    '@server/aiIncludedEstimate': { withAiIncludedEstimates: async x => x },
    '@server/userMutationActivity': { withUserMutationActivity: async x => x },
    '@server/telegramBusiness': { sanitizeTelegramSiteSettings: x => x },
    '@server/getRequestContext': async () => ({ tenantId: tenant, user }),
    '@server/getUserTariffAccess': async () => ({ allowStatistics: true }),
  })
  const Users = load('models/Users.js').default
  const models = Object.fromEntries(['Events', 'Clients', 'Transactions', 'Services'].map(name => [name, load('models/' + name + '.js').default]))
  await Users.collection.insertOne({ _id: tenant, tenantId: tenant, role: 'user' })
  for (const [name, model] of Object.entries(models)) {
    const docs = Array.from({ length: 400 }, (_, i) => ({ tenantId: tenant, title: name + i, description: 'синтетика '.repeat(20), eventDate: new Date('2026-01-01'), date: new Date('2026-01-01'), amount: i }))
    docs.push({ tenantId: other, title: 'чужая запись' })
    await model.collection.insertMany(docs)
  }
  let metrics = { queries: 0, documents: 0, bytes: 0 }
  for (const model of Object.values(models)) {
    const original = model.find
    model.find = function (...args) {
      metrics.queries++
      const query = original.apply(this, args), lean = query.lean
      query.lean = function (...values) { lean.apply(this, values); return this.then(docs => { metrics.documents += docs.length; metrics.bytes += Buffer.byteLength(JSON.stringify(docs)); return docs }) }
      return query
    }
    t.after(() => { model.find = original })
  }
  const after = load('server/fetchProps.js').default
  const measure = async fn => { metrics = { queries: 0, documents: 0, bytes: 0 }; const start = performance.now(); const payload = await fn(user, 'statistics'); return { payload, ...metrics, ms: performance.now() - start } }
  // The baseline is optional and supplied explicitly, never a sibling checkout assumption.
  const old = process.env.BASELINE_FETCH_PROPS ? await measure(load(process.env.BASELINE_FETCH_PROPS).default) : null
  const current = await measure(after)
  if (old) {
    assert.equal(old.payload.error, undefined)
    assert.equal(old.queries, 4); assert.equal(old.documents, 1600)
  }
  assert.equal(current.payload.error, undefined)
  assert.equal(current.queries, 0); assert.equal(current.documents, 0)
  assert.equal(current.payload.eventsLoaded, false); assert.equal(current.payload.transactionsComplete, false)
  const summary = ({ queries, documents, bytes, ms }) => ({ queries, documents, bytes, ms })
  console.log('SSR Mongo', JSON.stringify({ before: old && summary(old), after: summary(current) }))
  const { GET } = load('app/api/statistics/route.js')
  metrics = { queries: 0, documents: 0, bytes: 0 }
  const start = performance.now()
  const response = await GET(new Request('http://localhost/api/statistics?status=all'))
  const body = await response.json()
  assert.equal(response.status, 200)
  assert.equal(body.data.events.length, 400)
  assert.equal(body.data.clients.length, 400)
  assert.equal(body.data.services.length, 400)
  assert.equal(body.data.transactions.length, 400)
  const subsequent = { ...metrics, ms: performance.now() - start }
  console.log('SSR плюс необходимый GET, четыре коллекции', JSON.stringify({ before: old && summary(old), after: { queries: current.queries + subsequent.queries, documents: current.documents + subsequent.documents, bytes: current.bytes + subsequent.bytes, ms: current.ms + subsequent.ms }, subsequent }))
})
