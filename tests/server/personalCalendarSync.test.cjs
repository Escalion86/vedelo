const assert = require('node:assert/strict')
const test = require('node:test')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const objectId = () => String(new mongoose.Types.ObjectId())
const tenantId = objectId()
const ownerUserId = objectId()
const owner = { tenantId, ownerUserId }
const startAt = '2027-01-03T11:00:00+07:00'
const task = { title: 'Отправить смету', description: 'Не отправлять в Google', startAt, timeZone: 'Asia/Krasnoyarsk' }
const error = (code) => Object.assign(new Error('provider'), { code })

test('Google import, order sync and export skip owner-only items even on another page', async () => {
  const { load } = await createLoader({ googleapis: { google: {} } })
  const { listCalendarEvents } = load('server/googleCalendarClient.js')
  const calendar = { events: { list: async ({ pageToken }) => ({ data: pageToken ? {
    items: [{ id: 'vedelopi' + '1'.repeat(64) }, { id: 'another' }], nextSyncToken: 'ok',
  } : {
    items: [{ id: 'order' }, { extendedProperties: { private: { vedeloSource: 'personalItem' } } }],
    nextPageToken: 'next',
  } }) } }
  const result = await listCalendarEvents(calendar, { calendarId: 'primary' })
  assert.deepEqual(result.items.map(item => item.id), ['order', 'another'])
  assert.equal(result.nextSyncToken, 'ok')
})

test('personal calendar jobs on isolated MongoDB', {
  timeout: 90000, skip: !process.env.PERSONAL_ITEMS_TEST_MONGOD,
}, async t => {
  await startTestMongo(t, process.env.PERSONAL_ITEMS_TEST_MONGOD)
  const Users = mongoose.model('CalendarOwners', new mongoose.Schema({
    tenantId: mongoose.Schema.Types.ObjectId, googleCalendar: mongoose.Schema.Types.Mixed, archive: Boolean,
  }))
  const initial = { enabled: true, calendarId: 'selected', refreshToken: 'test', syncPersonalItems: false }
  await Users.create({ _id: ownerUserId, tenantId, googleCalendar: initial })
  const filter = { tenantId, _id: ownerUserId }
  const settings = async patch => Users.findOneAndUpdate(filter, {
    $set: Object.fromEntries(Object.entries(patch).map(([field, value]) => ['googleCalendar.' + field, value])),
  }, { returnDocument: 'after' }).lean()
  const current = async () => ({ ...owner, user: await Users.findOne(filter).lean() })
  const pending = []
  const remote = new Map()
  const calls = []
  let allowCalendarSync = true
  let afterInsert
  let afterRead
  const events = {
    async get({ calendarId, eventId }) {
      calls.push(['get', calendarId, eventId])
      const data = remote.get(calendarId + eventId)
      if (!data) throw error(404)
      if (afterRead) await afterRead()
      return { data }
    },
    async insert({ calendarId, resource }) {
      calls.push(['insert', calendarId, resource.id])
      if (remote.has(calendarId + resource.id)) throw error(409)
      remote.set(calendarId + resource.id, resource)
      if (afterInsert) await afterInsert()
      return { data: resource }
    },
    async patch({ calendarId, eventId, resource }) {
      calls.push(['patch', calendarId, eventId])
      assert.ok(remote.has(calendarId + eventId))
      remote.set(calendarId + eventId, { ...resource, id: eventId })
    },
    async delete({ calendarId, eventId }) {
      calls.push(['delete', calendarId, eventId])
      assert.equal(remote.delete(calendarId + eventId), true)
    },
  }
  const mocks = {
    'next/server': { after: fn => pending.push(fn) },
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': async () => ({ user: { _id: ownerUserId }, tenantId }),
    '@server/mobile/auth': { getMobileUser: async () => ({ user: { _id: ownerUserId, tenantId } }) },
    '@models/Users': Users,
    '@models/Clients': { exists: async () => true },
    '@server/getUserTariffAccess': async id => {
      assert.equal(String(id), ownerUserId)
      return { allowCalendarSync }
    },
    '@helpers/constants': { DEFAULT_GOOGLE_CALENDAR_REMINDERS: {} },
    googleapis: { google: {} },
  }
  const { load } = await createLoader(mocks)
  mocks['@server/googleUserCalendarClient'] = {
    ...load('server/googleUserCalendarClient.js'),
    getUserCalendarClient: () => ({ events }),
  }
  const sync = load('server/personalCalendarSync.js')
  const collection = load('app/api/personal-items/route.js')
  const single = load('app/api/personal-items/[id]/route.js')
  const Items = load('models/PersonalItems.js').default
  await Items.init()
  const flush = async () => {
    while (pending.length) await pending.shift()()
  }
  const save = async (method, body, id, mobile = false) => {
    const req = new Request('http://localhost/api/personal-items', {
      method, body: JSON.stringify(body), headers: mobile ? { authorization: 'Bearer fixture' } : {},
    })
    const response = id
      ? await single[method](req, { params: Promise.resolve({ id }) })
      : await collection[method](req)
    const result = await response.json()
    assert.equal(response.status, 200, result.error)
    assert.doesNotMatch(JSON.stringify(result), /calendarJob|calendarLinks|calendarLease|vedelopi/)
    return result.data
  }
  const create = (fields, mobile) => save('POST', { ...task, requestId: objectId(), ...fields }, null, mobile)
  const edit = (item, fields) => save('PUT', { syncVersion: item.syncVersion, ...fields }, item._id)
  const remove = (item) => save('DELETE', { syncVersion: item.syncVersion }, item._id, true)
  const backfill = async () => sync.queuePersonalCalendarBackfill(await current())
  const counts = async () => sync.getPersonalCalendarCounts(await current())
  const record = () => Array.from(remote.values())[0]
  const scope = (item) => ({ ...owner, _id: item._id })

  await t.test('opt-in backfill scopes both owner and tenant, keeps timestamps, skips undated and completed', async () => {
    const first = await create({ remindAt: '2027-01-03T10:45:00+07:00' })
    await create({ startAt: null, remindAt: startAt })
    await create({ status: 'completed' })
    await flush()
    assert.equal(calls.length, 0)
    for (const foreign of [{ tenantId: objectId() }, { ownerUserId: objectId() }]) {
      await Items.create({ ...owner, ...foreign, ...task, kind: 'task', requestId: objectId(), creationFingerprint: 'x' })
    }
    await settings({ syncPersonalItems: true })
    await backfill()
    assert.deepEqual(await counts(), { pending: 1, failed: 0 })
    assert.equal(await sync.runPersonalCalendarSync({ ...scope(first), tenantId: objectId() }), 'busy')
    assert.equal(await sync.runPersonalCalendarSync({ ...scope(first), ownerUserId: objectId() }), 'busy')
    await flush()
    assert.equal(remote.size, 1)
    assert.equal(record().summary, 'Задача: ' + task.title)
    assert.deepEqual(record().start, { dateTime: '2027-01-03T04:00:00.000Z', timeZone: task.timeZone })
    assert.equal(record().end.dateTime, '2027-01-03T04:30:00.000Z')
    assert.deepEqual(record().reminders.overrides, [{ method: 'popup', minutes: 15 }])
    assert.equal(record().visibility, 'private')
    assert.ok(!JSON.stringify(record()).includes(task.description))
    const saved = await Items.findOne(scope(first)).lean()
    assert.equal(saved.updatedAt.toISOString(), first.updatedAt)
    assert.equal(saved.syncVersion, first.syncVersion)
    assert.equal(saved.calendarLinks, undefined)
    await edit(first, { startAt: null })
    await flush()
    assert.equal(remote.size, 0)
  })

  await t.test('mobile creation, replay, move, completion, reopening and deletion target the same calendar', async () => {
    const body = { ...task, requestId: 'mobile:1', kind: 'event', endAt: '2027-01-03T05:10:00Z',
      calendarLinks: { fake: 'x' }, calendarJob: { connectionKey: 'x' } }
    let item = await save('POST', body, null, true)
    await save('POST', body)
    assert.equal(pending.length, 1)
    await flush()
    const id = record().id
    assert.equal(record().end.dateTime, '2027-01-03T05:10:00.000Z')
    assert.match(record().summary, /^Событие/)
    item = await edit(item, { title: 'Встреча', startAt: '2027-01-03T04:15:00Z' })
    await flush()
    assert.equal(remote.size, 1)
    assert.equal(record().id, id)
    assert.equal(record().start.dateTime, '2027-01-03T04:15:00.000Z')
    item = await edit(item, { status: 'completed' })
    await flush()
    assert.equal(remote.size, 0)
    item = await edit(item, { status: 'open' })
    await flush()
    assert.notEqual(record().id, id)
    await remove(item)
    await flush()
    assert.equal(remote.size, 0)
    assert.deepEqual(await counts(), { pending: 0, failed: 0 })
  })

  await t.test('a lost insert response and a worker retry reconcile a single event', async () => {
    afterInsert = () => { throw error(503) }
    const item = await create()
    await flush()
    afterInsert = null
    assert.equal(remote.size, 1)
    const id = record().id
    assert.equal((await counts()).pending, 1)
    await Items.updateOne(scope(item), { $set: { 'calendarJob.nextAttemptAt': new Date(0) } }, { timestamps: false })
    await sync.runDuePersonalCalendarJobs()
    assert.equal(remote.size, 1)
    assert.equal(record().id, id)
    assert.equal((await counts()).pending, 0)
    await remove(item)
    await flush()
  })

  await t.test('deletion racing a running insert keeps the reservation and removes the remote copy', async () => {
    const item = await create()
    afterInsert = async () => {
      await remove(item)
      assert.equal(await sync.runPersonalCalendarSync(scope(item)), 'busy')
    }
    await flush()
    afterInsert = null
    assert.equal(remote.size, 0)
    assert.equal((await counts()).pending, 0)
  })

  await t.test('after a timeout, a late Google insert is removed even if the first lookup missed it', async () => {
    let late
    afterInsert = () => {
      late = record()
      remote.clear()
      throw error(503)
    }
    const item = await create()
    await flush()
    afterInsert = null
    await remove(item)
    await flush()
    assert.equal((await counts()).pending, 1)
    remote.set('selected' + late.id, late)
    await Items.updateOne(scope(item), { $set: { 'calendarJob.nextAttemptAt': new Date(0) } }, { timestamps: false })
    await sync.runDuePersonalCalendarJobs()
    assert.equal(remote.size, 0)
    assert.equal((await counts()).pending, 0)
  })

  await t.test('a save overlapping opt-in rechecks the setting after commit', async () => {
    await settings({ syncPersonalItems: false })
    const item = await create()
    await settings({ syncPersonalItems: true })
    await flush()
    assert.equal(remote.size, 1)
    await remove(item)
    await flush()
    assert.equal(remote.size, 0)
  })

  await t.test('tariff, account switch, opt-out and ownership are rechecked before a write', async () => {
    for (const patch of [{ syncPersonalItems: false }, { calendarId: 'other' }, { refreshToken: 'other' }]) {
      const item = await create()
      await settings(patch)
      await flush()
      assert.equal(remote.size, 0)
      await remove(item)
      await flush()
      await settings({ ...initial, syncPersonalItems: true })
    }
    const item = await create()
    allowCalendarSync = false
    await flush()
    assert.equal(remote.size, 0)
    allowCalendarSync = true
    await backfill()
    await flush()
    assert.equal(remote.size, 1)
    afterRead = () => settings({ syncPersonalItems: false })
    const next = await edit(item, { title: 'Не отправлять' })
    await flush()
    afterRead = null
    assert.equal(record().summary, 'Задача: ' + task.title)
    await settings({ syncPersonalItems: true })
    const marker = record().extendedProperties.private
    marker.vedeloKey = 'foreign'
    await remove(next)
    await flush()
    assert.equal(remote.size, 1)
    assert.deepEqual(await counts(), { pending: 0, failed: 1 })
    marker.vedeloKey = record().id
    await backfill()
    await flush()
    assert.equal(remote.size, 0)
    assert.deepEqual(await counts(), { pending: 0, failed: 0 })
    assert.ok(calls.every(([, id]) => id === 'selected'))
  })

  await t.test('selecting the primary calendar by its listed ID reuses the original remote item', async () => {
    await settings({ calendarId: 'primary' })
    const item = await create()
    await flush()
    const original = record()
    // Both names point at the same calendar on the provider.
    remote.clear()
    remote.set('listed-id' + original.id, original)
    await settings({ calendarId: 'listed-id', calendarIsPrimary: true })
    await backfill()
    await flush()
    assert.equal(remote.size, 1)
    assert.equal(record().id, original.id)
    assert.equal(calls.at(-1)[0], 'patch')
    await remove(item)
    await flush()
    assert.equal(remote.size, 0)
  })
})
