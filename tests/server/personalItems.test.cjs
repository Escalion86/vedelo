const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const objectId = () => String(new mongoose.Types.ObjectId())
const tenantId = objectId()
const userId = objectId()
const owner = { tenantId, user: { _id: userId, tenantId } }
const coworker = { tenantId, user: { _id: objectId(), tenantId } }
const foreign = { tenantId: objectId(), user: { _id: userId } }
const example = { title: 'Проверить договор', requestId: 'mobile:office-1' }
const startAt = '2027-01-03T11:00:00+07:00'
const remindAt = '2027-01-03T10:30:00+07:00'
const blankModel = {
  find() { return this }, sort() { return this }, limit() { return this }, lean: async () => [],
}
let collection, single, pull, Items
let session = owner
const Clients = mongoose.model(
  'PersonalItemsTestClients',
  new mongoose.Schema({ tenantId: mongoose.Schema.Types.ObjectId })
)
test.before(async () => {
  const { load } = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/callCoachAccess': { hasCallCoachAccess: async () => false },
    '@server/personalCalendarSync': {
      personalCalendarJob: async () => null,
      schedulePersonalCalendarSync: () => {},
    },
    '@server/getTenantContext': async () => session,
    '@server/mobile/auth': { getMobileUser: async () => ({ user: session.user }) },
    '@models/Clients': Clients,
    '@models/Events': blankModel,
    '@models/Transactions': blankModel,
    '@models/ServiceGroups': blankModel,
    '@models/Services': blankModel,
    '@models/MobileSyncTombstones': blankModel,
  })
  collection = load('app/api/personal-items/route.js')
  single = load('app/api/personal-items/[id]/route.js')
  Items = load('models/PersonalItems.js').default
  pull = load('app/api/mobile/v1/sync/pull/route.js').GET
})

const request = async (method, body, id, query = '', mobile = false) => {
  const req = new Request('http://localhost/api/personal-items' + (id ? '/' + id : '') + query, {
    method,
    headers: mobile ? { authorization: 'Bearer fixture' } : {},
    body: JSON.stringify(body),
  })
  const response = id
    ? await single[method](req, { params: Promise.resolve({ id }) })
    : await collection[method](req)
  assert.equal(response.headers.get('cache-control'), 'private, no-store')
  return { status: response.status, ...(await response.json()) }
}

test('нужны и пользователь, и организация, в том числе для чтения и удаления', async () => {
  for (const context of [{}, { tenantId }, { user: { _id: userId } }]) {
    session = context
    for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
      const id = ['PUT', 'DELETE'].includes(method) ? objectId() : undefined
      assert.equal((await request(method, undefined, id)).status, 401)
    }
  }
  session = owner
})

test('проверяет даты, типы, строки и версию до обращения к базе', async () => {
  for (const extra of [
    { title: '' }, { title: 'a'.repeat(201) }, { title: { $ne: null } },
    { description: 'a'.repeat(5001) }, { kind: 'appointment' }, { kind: 'event' },
    { startAt: '2027-02-31T12:00Z' }, { startAt: '2027-01-01T10:00' },
    { kind: 'event', startAt, endAt: startAt }, { startAt, endAt: startAt },
    { timeZone: 'Unknown/Zone' }, { clientId: { $gt: 1 } }, { status: 'pending' },
    { requestId: '$neq' }, { requestId: undefined }, { remindAt: 123 },
  ]) {
    assert.equal((await request('POST', { ...example, ...extra })).status, 400)
  }
  assert.equal((await request('GET', undefined, 'invalid')).status, 404)
  assert.equal((await request('DELETE', {}, objectId())).status, 400)
  assert.equal((await request('PUT', { syncVersion: { $ne: 0 } }, objectId())).status, 400)
})

const sync = async (query = '?personalItems=1') => {
  const res = await pull(new Request('http://localhost/api/mobile/v1/sync/pull' + query, {
    headers: { authorization: 'Bearer fixture' },
  }))
  assert.equal(res.status, 200)
  return (await res.json()).data
}

test('личные задачи и события в MongoDB', {
  skip: !process.env.PERSONAL_ITEMS_TEST_MONGOD, timeout: 90000,
}, async t => {
  await startTestMongo(t, process.env.PERSONAL_ITEMS_TEST_MONGOD)
  await Items.init()
  const client = await Clients.create({ tenantId })
  const otherClient = await Clients.create({ tenantId: foreign.tenantId })
  const clientId = String(client._id)
  const post = {
    ...example, clientId, remindAt, timeZone: 'Asia/Krasnoyarsk',
    tenantId: foreign.tenantId, ownerUserId: coworker.user._id,
    $set: { status: 'completed' }, syncVersion: 999, deletedAt: startAt,
    completedAt: startAt, reminderVersion: 19, reminderSentAt: startAt,
  }
  const [created, retry] = await Promise.all([
    request('POST', post), request('POST', post, undefined, '', true),
  ])
  assert.equal(created.status, 200)
  assert.deepEqual(retry.data, created.data)
  const id = created.data._id
  const filter = { tenantId, ownerUserId: userId, _id: id }

  await t.test('создание идемпотентно, служебные поля задаёт только сервер', async () => {
    const item = created.data
    assert.equal(item.tenantId, tenantId)
    assert.equal(item.ownerUserId, userId)
    assert.equal(item.status, 'open')
    assert.equal(item.startAt, null)
    assert.equal(item.remindAt, '2027-01-03T03:30:00.000Z')
    assert.equal(item.deletedAt, null)
    assert.equal(item.completedAt, null)
    assert.equal(item.syncVersion, 1)
    assert.equal(item.clientId, clientId)
    assert.equal((await request('GET')).data.length, 1)
    assert.deepEqual((await request('GET', undefined, id)).data, item)
    assert.equal((await request('POST', { ...post, title: 'Другая запись' })).status, 409)
    assert.equal((await Items.findOne(filter)).reminderVersion, 1)
    for (const key of ['reminderVersion', 'reminderSentAt', 'creationFingerprint', '__v'])
      assert.equal(Object.hasOwn(item, key), false)
  })

  await t.test('изолирует организации и сотрудников, проверяет клиента', async () => {
    const wrong = { clientId: String(otherClient._id) }
    assert.equal((await request('POST', { ...post, ...wrong, requestId: '2' })).status, 400)
    assert.equal((await request('PUT', { ...wrong, syncVersion: 1 }, id)).status, 400)
    for (const context of [coworker, foreign]) {
      session = context
      const override = '?includeDeleted=1&tenantId=' + tenantId + '&ownerUserId=' + userId
      assert.deepEqual((await request('GET', undefined, undefined, override)).data, [])
      for (const method of ['GET', 'PUT', 'DELETE']) {
        const body = method === 'GET' ? undefined : { syncVersion: 1, title: 'Чужая' }
        assert.equal((await request(method, body, id)).status, 404)
      }
      const own = await request('POST', example)
      assert.equal(own.status, 200)
      assert.notEqual(own.data._id, id)
    }
    session = owner
    assert.deepEqual((await sync()).entities.personalItems, [created.data])
    assert.equal(Object.hasOwn((await sync('')).entities, 'personalItems'), false)
  })

  await t.test('версия защищает от перезаписи, повтор PUT не дублирует завершение', async () => {
    const done = { status: 'completed', syncVersion: 1, completedAt: startAt }
    const first = await request('PUT', done, id)
    assert.equal(first.data.syncVersion, 2)
    assert.ok(first.data.completedAt)
    assert.notEqual(first.data.completedAt, new Date(startAt).toISOString())
    assert.deepEqual((await request('PUT', done, id)).data, first.data)
    assert.deepEqual((await request('POST', post)).data, first.data)
    assert.equal((await request('DELETE', { syncVersion: 1 }, id)).status, 409)
    await Items.updateOne(filter, { $set: { reminderSentAt: new Date(), reminderLeaseUntil: new Date() } })
    const results = await Promise.all(['Первая', 'Вторая'].map(title =>
      request('PUT', { title, syncVersion: 2, status: 'open', startAt, remindAt: startAt }, id)
    ))
    assert.deepEqual(results.map(r => r.status).sort(), [200, 409])
    assert.deepEqual(results[0].data, results[1].data)
    const saved = await Items.findOne(filter).lean()
    assert.equal(saved.completedAt, null)
    assert.equal(saved.reminderVersion, 2)
    assert.equal(saved.reminderSentAt, null)
    assert.equal(saved.reminderLeaseUntil, null)
    assert.equal(saved.syncVersion, 3)
  })

  await t.test('удаление сохраняет только техническую запись для повторов и личной синхронизации', async () => {
    const deleted = await request('DELETE', { syncVersion: 3 }, id)
    assert.equal(deleted.data.syncVersion, 4)
    assert.ok(deleted.data.deletedAt)
    assert.equal((await Items.findOne(filter).lean()).title, undefined)
    assert.equal((await request('GET', undefined, id)).status, 404)
    assert.deepEqual((await request('GET')).data, [])
    assert.deepEqual((await request('GET', undefined, undefined, '?includeDeleted=1')).data, [deleted.data])
    assert.deepEqual((await request('POST', post)).data, deleted.data)
    assert.deepEqual((await request('DELETE', { syncVersion: 3 }, id)).data, deleted.data)
    assert.equal((await request('PUT', { ...post, syncVersion: 4 }, id)).status, 409)
    const changes = await sync()
    assert.deepEqual(changes.entities.personalItems, [])
    assert.deepEqual(changes.tombstones, [{
      entityType: 'personalItems', entityId: id, version: 4, deletedAt: deleted.data.deletedAt,
    }])
    session = coworker
    assert.deepEqual((await sync()).tombstones, [])
    session = owner
  })

  await t.test('личное событие сохраняет интервал и может быть завершено ещё офлайн', async () => {
    const event = await request('POST', {
      ...example, requestId: 'offline_2', kind: 'event', startAt,
      endAt: '2027-01-03T11:30:00+07:00', status: 'completed',
    })
    assert.equal(event.data.endAt, '2027-01-03T04:30:00.000Z')
    assert.ok(event.data.completedAt)
    assert.deepEqual((await sync()).entities.personalItems, [event.data])
  })

  await t.test('курсор Android не пропускает записи и удаления с одинаковым временем', async () => {
    const ownerUserId = objectId()
    session = { tenantId, user: { tenantId, _id: ownerUserId } }
    const updatedAt = new Date(Date.now() - 5000)
    const rows = Array.from({ length: 2002 }, (_, index) => ({
      _id: new mongoose.Types.ObjectId(),
      tenantId: new mongoose.Types.ObjectId(tenantId),
      ownerUserId: new mongoose.Types.ObjectId(ownerUserId),
      requestId: 'offline_' + index,
      kind: 'task', title: 'Встреча ' + index, status: 'open', syncVersion: 1,
      updatedAt, deletedAt: index === 1999 || index === 2000 ? updatedAt : null,
    }))
    await Items.collection.insertMany(rows)
    const first = await sync()
    assert.equal(first.hasMore, true)
    assert.equal(first.entities.personalItems.length, 1999)
    assert.equal(first.tombstones[0].entityId, String(rows[1999]._id))
    const second = await sync('?personalItems=1&cursor=' + encodeURIComponent(first.cursor))
    assert.equal(second.hasMore, false)
    assert.equal(second.entities.personalItems.length, 1)
    assert.equal(second.tombstones[0].entityId, String(rows[2000]._id))
    assert.equal(second.entities.personalItems[0]._id, String(rows[2001]._id))
    const final = await sync('?personalItems=1&cursor=' + encodeURIComponent(second.cursor))
    assert.deepEqual(final.entities.personalItems, [])
    assert.deepEqual(final.tombstones, [])
    session = owner
  })
})
