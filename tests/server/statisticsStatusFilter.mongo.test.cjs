const assert = require('node:assert/strict')
const test = require('node:test')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

// Настоящие модели и маршрут; авторизация подменена только для изоляции базы.
test('статистика отбирает фиксированный статус в Mongo, не меняя результат', { timeout: 60000 }, async (t) => {
  const binary = process.env.MONGOD_BINARY
  assert.ok(binary, 'Укажите MONGOD_BINARY')
  await startTestMongo(t, binary)
  const mine = new mongoose.Types.ObjectId()
  const other = new mongoose.Types.ObjectId()
  let captured
  const { load } = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async () => ({ tenantId: mine, user: { _id: mine } }),
    '@server/getUserTariffAccess': async () => ({ allowStatistics: true }),
  })
  const Events = load('models/Events.js').default
  const originalFind = Events.find
  Events.find = function (query, ...args) { captured = query; return originalFind.call(this, query, ...args) }
  t.after(() => { Events.find = originalFind })
  const rows = Array.from({ length: 1000 }, (_, index) => ({
    tenantId: mine, status: index % 20 === 0 ? 'draft' : 'active',
    eventDate: new Date('2026-06-01T00:00:00Z'), eventType: 'Тест ' + index,
  }))
  rows.push({ tenantId: other, status: 'draft', eventDate: new Date('2026-06-01T00:00:00Z') })
  await Events.collection.insertMany(rows)
  const { GET } = load('app/api/statistics/route.js')
  const response = await GET(new Request('http://localhost/api/statistics?status=draft&tenantId=' + other))
  assert.equal(response.status, 200)
  const payload = await response.json()
  assert.equal(payload.data.events.length, 50)
  assert.ok(payload.data.events.every((row) => row.status === 'draft' && row.tenantId === String(mine)))
  const returnedByMongo = await Events.countDocuments(captured)
  assert.equal(returnedByMongo, 50, 'В процесс должны попадать только подходящие записи')
})
