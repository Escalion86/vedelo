const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')

const objectId = () => new mongoose.Types.ObjectId()
const tenantId = objectId()
const otherTenantId = objectId()
const clientId = objectId()
const first = objectId()
const second = objectId()
const third = objectId()
const payment = {
  amount: 0.3,
  clientId: String(clientId),
  type: 'income',
  paymentMethod: 'transfer',
  allocations: [
    { eventId: String(first), amount: 0.1, category: 'deposit' },
    { eventId: String(second), amount: 0.2, category: 'final_payment' },
  ],
}
const [deposit, balance] = payment.allocations
const fixture = async () => {
  const history = []
  const tombstones = []
  const { load } = await createLoader({
    '@server/getRequestContext': async (req) => ({
      tenantId: req.headers.get('x-test-tenant'),
      user: { _id: req.headers.get('x-test-tenant') },
    }),
    '@server/dbConnect': async () => {},
    '@server/activityHistory': {
      recordActivityHistory: async (entry) => history.push(entry),
    },
    '@server/mobile/sync': {
      recordSyncTombstone: async (entry) => tombstones.push(entry),
    },
  })
  const handlers = {
    ...load('app/api/transactions/route.js'),
    ...load('app/api/transactions/[id]/route.js'),
  }
  const request = async (
    method,
    { body, id, tenant = tenantId, query = '' } = {}
  ) => {
    const url = `http://localhost/api/transactions${id ? '/' + id : ''}${query}`
    const req = new Request(url, {
      method,
      body: JSON.stringify(body),
      headers: tenant ? { 'x-test-tenant': String(tenant) } : {},
    })
    const response = await handlers[method](req, {
      params: Promise.resolve({ id }),
    })
    return { status: response.status, ...(await response.json()) }
  }
  return { request, load, history, tombstones }
}

test('allocation input requires a real payment and exact positive, distinct shares', async () => {
  const { request } = await fixture()
  for (const changes of [
    { requestId: 'not-a-uuid' },
    { type: 'expense' },
    { paymentMethod: 'obligation' },
    { paymentMethod: 'unknown' },
    { amount: 0.31 },
    { amount: 0.301 },
    { eventId: String(first) },
    { clientId: { $ne: null } },
    { allocations: [] },
    { allocations: [deposit], amount: 0.1 },
    {
      allocations: [
        deposit,
        { ...balance, eventId: String(first).toUpperCase() },
      ],
    },
    { allocations: [deposit, { ...balance, eventId: { $ne: null } }] },
    { allocations: [deposit, { ...balance, category: 'tips' }] },
    { allocations: [deposit, { ...balance, amount: 0 }], amount: 0.1 },
    { allocations: [deposit, { ...balance, amount: -0.01 }], amount: 0.09 },
    { allocations: [deposit, { ...balance, amount: 0.201 }] },
    { allocations: [deposit, null] },
  ]) {
    const result = await request('POST', { body: { ...payment, ...changes } })
    assert.equal(result.status, 400, JSON.stringify(changes))
  }
  for (const method of ['GET', 'POST', 'PUT', 'DELETE']) {
    assert.equal((await request(method, { tenant: null })).status, 401)
  }
})

const mongod = process.env.TRANSACTIONS_TEST_MONGOD
test(
  'transaction routes with isolated MongoDB',
  { skip: !mongod, timeout: 90000 },
  async (t) => {
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'vedelo-allocations-'))
    const probe = net.createServer()
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const port = probe.address().port
    await new Promise((resolve) => probe.close(resolve))
    const child = spawn(
      mongod,
      [
        '--dbpath',
        temp,
        '--bind_ip',
        '127.0.0.1',
        '--port',
        String(port),
        '--quiet',
      ],
      { stdio: 'ignore', windowsHide: true }
    )
    const exited = once(child, 'exit')
    t.after(async () => {
      await mongoose.disconnect()
      child.kill()
      await exited
      assert.equal(path.dirname(path.resolve(temp)), path.resolve(os.tmpdir()))
      assert.ok(path.basename(temp).startsWith('vedelo-allocations-'))
      fs.rmSync(temp, { recursive: true, force: true })
    })
    await mongoose.connect(`mongodb://127.0.0.1:${port}/transactions_test`, {
      serverSelectionTimeoutMS: 30000,
    })
    const { request, load, history, tombstones } = await fixture()
    const Transactions = load('models/Transactions.js').default
    const Events = load('models/Events.js').default
    const Clients = load('models/Clients.js').default
    await Transactions.init()
    const anotherClient = objectId()
    const foreignClient = objectId()
    const foreign = objectId()
    const different = objectId()
    await Clients.collection.insertMany([
      { _id: clientId, tenantId },
      { _id: anotherClient, tenantId },
      { _id: foreignClient, tenantId: otherTenantId },
    ])
    await Events.collection.insertMany([
      ...[first, second, third].map((_id) => ({
        _id,
        tenantId,
        status: 'active',
        clientId,
      })),
      { _id: foreign, tenantId: otherTenantId, status: 'active', clientId },
      { _id: different, tenantId, status: 'active', clientId: anotherClient },
    ])
    const withSecond = (eventId) => ({
      ...payment,
      allocations: [deposit, { ...balance, eventId: String(eventId) }],
    })
    await t.test(
      'rejects foreign tenants, mismatched clients and inactive orders',
      async () => {
        for (const [body, status] of [
          [withSecond(foreign), 404],
          [withSecond(different), 400],
        ]) {
          assert.equal((await request('POST', { body })).status, status)
        }
        for (const status of ['draft', 'closed', 'canceled']) {
          await Events.updateOne({ _id: second, tenantId }, { status })
          assert.equal((await request('POST', { body: payment })).status, 409)
        }
        await Events.updateMany(
          { tenantId, _id: { $in: [first, second] } },
          { status: 'active', clientId: foreignClient }
        )
        const body = { ...payment, clientId: String(foreignClient) }
        assert.equal((await request('POST', { body })).status, 404)
        await Events.updateMany(
          { tenantId, _id: { $in: [first, second] } },
          { clientId }
        )
        assert.equal(await Transactions.countDocuments({ tenantId }), 0)
      }
    )

    const created = await request('POST', {
      body: {
        ...payment,
        tenantId: otherTenantId,
        syncVersion: 999,
        category: 'tips',
      },
    })
    assert.equal(created.status, 201)
    const { _id: id } = created.data
    const put = (changes = {}) =>
      request('PUT', { id, body: { ...payment, syncVersion: 1, ...changes } })
    const remove = (version) =>
      request('DELETE', { id, query: `?syncVersion=${version}` })
    await t.test(
      'one full payment for the client and any selection of linked orders',
      async () => {
        assert.equal(created.data.tenantId, String(tenantId))
        assert.equal(created.data.syncVersion, 1)
        assert.equal(created.data.eventId, null)
        assert.equal(created.data.category, 'other')
        assert.equal(created.data.amount, 0.3)
        assert.deepEqual(created.data.allocations, payment.allocations)
        for (const query of [
          '',
          `?eventIds=${first}`,
          `?eventIds=${second},${first}`,
          `?clientId=${clientId}`,
        ]) {
          assert.deepEqual((await request('GET', { query })).data, [
            created.data,
          ])
        }
        assert.deepEqual(
          (await request('GET', { tenant: otherTenantId })).data,
          []
        )
        for (const method of ['PUT', 'DELETE'])
          assert.equal(
            (
              await request(method, {
                id,
                tenant: otherTenantId,
                body: method === 'PUT' ? payment : undefined,
              })
            ).status,
            404
          )
        assert.equal((await put(withSecond(foreign))).status, 404)
        assert.equal((await put({ allocations: undefined })).status, 409)
        assert.equal((await request('DELETE', { id })).status, 409)
      }
    )
    await t.test(
      'cannot drop a closed order or break a receipt link',
      async () => {
        const filter = { tenantId, _id: second }
        await Events.updateOne(filter, { status: 'closed' })
        assert.equal((await put(withSecond(third))).status, 409)
        assert.equal((await remove(1)).status, 409)
        await Events.updateOne(filter, {
          status: 'active',
          documents: [{ type: 'receipt', transactionId: id }],
        })
        assert.equal((await put(withSecond(third))).status, 409)
        assert.equal((await put({ paymentMethod: 'barter' })).status, 409)
        assert.equal((await remove(1)).status, 409)
        await Events.updateOne(filter, { documents: [] })
      }
    )
    await t.test(
      'concurrent edits commit once and stale deletes leave the payment intact',
      async () => {
        const changes = withSecond(third)
        const result = await Promise.all([put(changes), put(changes)])
        assert.deepEqual(result.map((res) => res.status).sort(), [200, 409])
        assert.equal((await remove(1)).status, 409)
        assert.equal((await put()).status, 409)
        assert.deepEqual(
          (await request('GET', { query: `?eventIds=${second}` })).data,
          []
        )
        assert.equal((await remove(2)).status, 200)
        assert.equal(await Transactions.countDocuments({ tenantId }), 0)
        assert.deepEqual(
          history.map((entry) => entry.operation),
          ['create', 'update', 'delete']
        )
        assert.deepEqual(
          tombstones.map((item) => item.entityId),
          [id]
        )
      }
    )
    await t.test(
      'ordinary transactions remain single and require an explicit conversion',
      async () => {
        const ordinary = {
          ...payment,
          allocations: undefined,
          eventId: String(first),
          category: 'deposit',
        }
        const single = await request('POST', { body: ordinary })
        assert.equal(single.status, 201)
        assert.equal('allocations' in single.data, false)
        const id = single.data._id
        const edit = (body) => request('PUT', { id, body })
        assert.equal((await edit(payment)).status, 409)
        const split = await edit({ ...payment, syncVersion: 1 })
        assert.equal(split.status, 200)
        assert.equal(split.data.eventId, null)
        assert.equal((await edit(ordinary)).status, 409)
        const restored = await edit({
          ...ordinary,
          allocations: [],
          syncVersion: 2,
        })
        assert.equal(restored.status, 200)
        assert.equal('allocations' in restored.data, false)
        assert.equal(restored.data.eventId, ordinary.eventId)
        assert.equal(
          (await request('DELETE', { id, query: '?syncVersion=2' })).status,
          409
        )
        const orders = load('models/OzonPayOrders.js').default
        await orders.collection.insertOne({
          tenantId,
          _id: new mongoose.Types.ObjectId(id),
        })
        assert.equal((await edit({ ...payment, syncVersion: 3 })).status, 409)
      }
    )
    await t.test(
      'single-payment requests cannot inject allocations or service fields',
      async () => {
        const injected = {
          tenantId: otherTenantId,
          'allocations.0': balance,
          $set: { allocations: payment.allocations },
          $push: { allocations: deposit },
          aiEditPaymentFingerprint: 'should-not-persist',
          creationRequest: { requestId: randomUUID() },
          creationDeletedAt: new Date().toISOString(),
        }
        const ordinary = {
          ...payment,
          allocations: undefined,
          eventId: String(first),
        }
        const single = await request('POST', {
          body: { ...ordinary, ...injected, syncVersion: 91 },
        })
        assert.equal(single.status, 201)
        const id = single.data._id
        const edit = (body) => request('PUT', { id, body })
        assert.equal(
          (await edit({ ...injected, eventId: String(first) })).status,
          200
        )
        assert.equal(
          (await edit({ ...payment, eventId: String(first), syncVersion: 2 }))
            .status,
          400
        )
        assert.equal((await edit({ ...ordinary, syncVersion: 1 })).status, 409)
        const stored = await Transactions.findOne({ tenantId, _id: id })
          .select('+aiEditPaymentFingerprint +creationRequest +creationDeletedAt')
          .lean()
        assert.equal(stored.syncVersion, 2)
        assert.equal(String(stored.eventId), String(first))
        assert.equal('allocations' in stored, false)
        assert.equal('aiEditPaymentFingerprint' in stored, false)
        assert.equal('creationRequest' in stored, false)
        assert.equal('creationDeletedAt' in stored, false)
      }
    )
    await t.test(
      'payment retries share one insert and history entry, even after a lost response',
      async () => {
        const body = { ...payment, requestId: randomUUID(), comment: 'Первый' }
        const send = () => request('POST', { body })
        const results = await Promise.all([send(), send(), send()])
        assert.deepEqual(results.map((res) => res.status).sort(), [200, 200, 201])
        const { _id: id } = results[0].data
        const entries = () => history.filter((row) => String(row.entityId) === id)
        assert.equal(entries().length, 1)
        assert.equal(entries()[0].after.creationRequest, undefined)
        assert.ok(results.every((res) => res.data._id === id && !res.data.creationRequest))
        assert.equal((await send()).data._id, id)
        const foreign = await request('POST', { body, tenant: otherTenantId })
        assert.equal(foreign.status, 404)
        const conflict = await request('POST', { body: { ...body, comment: 'Другой' } })
        assert.equal(conflict.status, 409)
        assert.equal(conflict.error.code, 'creation_request_changed')
        const update = await request('PUT', {
          id,
          body: { ...withSecond(third), syncVersion: 1, comment: 'Исправлено' },
        })
        assert.equal(update.status, 200)
        await Events.updateOne({ tenantId, _id: second }, { status: 'closed' })
        const recovered = await send()
        assert.deepEqual(recovered.data, update.data)
        await Events.updateOne({ tenantId, _id: second }, { status: 'active' })
        assert.equal((await request('DELETE', { id, query: '?syncVersion=1' })).status, 409)
        const deleted = await request('DELETE', { id, query: '?syncVersion=2' })
        assert.equal(deleted.status, 200)
        assert.equal((await send()).status, 410)
        const filter = { tenantId, _id: new mongoose.Types.ObjectId(id) }
        assert.equal(await Transactions.countDocuments(filter), 0)
        assert.ok((await request('GET')).data.every((row) => row._id !== id))
        const marker = await Transactions.collection.findOne(filter)
        assert.deepEqual(Object.keys(marker).sort(), [
          '_id', 'creationDeletedAt', 'creationRequest', 'tenantId',
        ])
        assert.equal((await request('PUT', { id, body: payment })).status, 404)
        assert.deepEqual(entries().map((row) => row.operation), ['create', 'update', 'delete'])
        assert.equal(entries()[2].before.comment, 'Исправлено')
        assert.equal(tombstones.at(-1).version, 2)
      }
    )
    await t.test('distinct simultaneous distributed payments both save with per-work slots', async () => {
      const tenant = objectId(), client = objectId(), left = objectId(), right = objectId()
      await Clients.collection.insertOne({ _id: client, tenantId: tenant })
      await Events.collection.insertMany([left, right].map(_id => ({ _id, tenantId: tenant, status: 'active', clientId: client })))
      const send = body => request('POST', { tenant, body })
      assert.equal((await send({ eventId: String(left), amount: 1, type: 'income', category: 'deposit' })).status, 201)
      const body = { ...payment, clientId: String(client), allocations: [
        { ...deposit, eventId: String(left) }, { ...balance, eventId: String(right) },
      ] }
      const bodies = [0, 1].map(() => ({ ...body, requestId: randomUUID() }))
      const create = Transactions.create
      let waiting = 0, release, fail
      const barrier = new Promise((resolve, reject) => { release = resolve; fail = reject })
      const timeout = setTimeout(() => fail(new Error('Both payments must reach the insert')), 5000)
      Transactions.create = async function (doc, ...args) {
        if (String(doc.tenantId) === String(tenant) && doc.allocations && waiting < 2) {
          if (++waiting === 2) release()
          await barrier
        }
        return create.call(this, doc, ...args)
      }
      let results
      try {
        results = await Promise.all(bodies.map(send))
      } finally {
        clearTimeout(timeout)
        Transactions.create = create
      }
      assert.equal(waiting, 2)
      assert.deepEqual(results.map(result => result.status), [201, 201])
      assert.ok(results.every(result => !Object.hasOwn(result.data, 'aiEditRemainder')))
      const rows = await Transactions.collection.find({ tenantId: tenant, 'allocations.0': { $exists: true } }).toArray()
      assert.deepEqual(rows.map(row => row.aiEditRemainder.map(slot => [String(slot.eventId), slot.sequence]))
        .sort((a, b) => a[0][1] - b[0][1]), [
        [[String(left), 2], [String(right), 1]], [[String(left), 3], [String(right), 2]],
      ])
      const repeats = await Promise.all(bodies.map(send))
      assert.deepEqual(repeats.map(result => result.status), [200, 200])
      assert.deepEqual(repeats.map(result => result.data), results.map(result => result.data))
      const historyRows = history.filter(entry => String(entry.context.tenantId) === String(tenant))
      assert.equal(historyRows.length, 3)
      assert.ok(historyRows.every(entry => !Object.hasOwn(entry.after, 'aiEditRemainder')))
    })
    await t.test('deleting after conversion still blocks a delayed retry', async () => {
      const body = { ...payment, requestId: randomUUID() }
      const created = await request('POST', { body })
      assert.equal(created.status, 201)
      const id = created.data._id
      const single = await request('PUT', {
        id,
        body: {
          ...payment, allocations: [], eventId: String(first),
          category: 'deposit', syncVersion: 1,
        },
      })
      assert.equal(single.status, 200)
      assert.equal((await request('DELETE', { id })).status, 200)
      assert.equal((await request('POST', { body })).status, 410)
    })
    await t.test('контакт платежа связан с работой и доступен только в том же кабинете', async () => {
      const eventId = objectId()
      await Events.collection.insertOne({
        _id: eventId, tenantId, status: 'active', clientId,
        otherContacts: [{ clientId: anotherClient }, { clientId: foreignClient }],
      })
      const body = {
        eventId: String(eventId), partyClientId: String(anotherClient),
        type: 'income', amount: 1250, category: 'other', customPurpose: 'Аренда',
        comment: 'Зал', paymentMethod: 'cash',
      }
      const rejected = await request('POST', { body: { ...body, partyClientId: String(foreignClient) } })
      assert.equal(rejected.status, 400)
      assert.equal((await request('POST', { body, tenant: otherTenantId })).status, 404)
      assert.equal(await Transactions.countDocuments({ tenantId, eventId }), 0)
      const saved = await request('POST', { body })
      assert.equal(saved.status, 201)
      assert.equal(saved.data.clientId, String(clientId))
      assert.equal(saved.data.partyClientId, String(anotherClient))
      const id = saved.data._id
      assert.equal((await request('PUT', { id, body: { partyClientId: String(foreignClient) } })).status, 400)
      const edited = await request('PUT', { id, body: { amount: 1200 } })
      assert.equal(edited.data.partyClientId, String(anotherClient))
      assert.equal(edited.data.customPurpose, 'Аренда')
      assert.equal(edited.data.comment, 'Зал')
      const unlinked = await request('PUT', { id, body: { eventId: null, category: 'deposit' } })
      assert.equal(unlinked.data.partyClientId, null)
      assert.equal(unlinked.data.customPurpose, '')
      assert.equal((await request('DELETE', { id })).status, 200)
    })
    await t.test('closing after an allocated payment', testPaymentClosures)
  }
)

async function testPaymentClosures(t) {
  const history = []
  const scheduled = []
  let canWrite = true
  let beforeWrite
  const { load } = await createLoader({
    '@server/getRequestContext': async (req) => {
      const tenantId = req.headers.get('x-test-tenant')
      return { tenantId, user: tenantId && { _id: tenantId } }
    },
    '@server/dbConnect': async () => {},
    '@server/getUserTariffAccess': async () => ({ hasTariff: canWrite, allowCalendarSync: true }),
    '@server/tenantTerminology': { getTenantWorkItemTerminology: async () => ({ labelCapitalized: 'Заказ' }) },
    '@server/activityHistory': { recordActivityHistory: async (entry) => history.push(entry) },
    '@server/acquisitionFunnel': { recordCrmItemCreated: async () => {} },
    '@server/taskPushNotifications': {},
    '@server/googleCalendarSyncQueue': {
      getGoogleCalendarSyncAccount: async () => beforeWrite?.(),
      getGoogleCalendarSyncUpdate: () => ({ $set: { calendarSyncStatus: 'pending' } }),
      scheduleGoogleCalendarSync: (tenant, eventId) => scheduled.push([tenant, String(eventId)]),
    },
  })
  const Events = load('models/Events.js').default
  const Transactions = load('models/Transactions.js').default
  const Services = load('models/Services.js').default
  const service = objectId()
  const foreignService = objectId()
  await Services.collection.insertMany([
    { _id: service, tenantId, title: 'Услуга' },
    { _id: foreignService, tenantId: otherTenantId, title: 'Чужая услуга' },
  ])
  const past = new Date('2020-02-02T10:00:00Z')
  const future = new Date('2100-01-02T10:00:00Z')
  const row = (extra = {}) => ({
    _id: objectId(), tenantId, clientId, syncVersion: 4, status: 'active',
    eventDate: past, contractSum: 0.7, ...extra,
  })
  const first = row({ eventType: 'Банкет', contractSum: 0.8, servicesIds: [service, foreignService] })
  const second = row({ isByContract: true, additionalEvents: [{ done: true }] })
  const missingTax = row({ isByContract: true })
  const obligation = row()
  const blocked = [
    missingTax, obligation, row({ contractSum: 0.71 }),
    row({ additionalEvents: [{ done: false }] }), row({ dateEnd: future }),
    row({ status: 'draft' }), row({ status: 'closed' }), row({ status: 'canceled' }),
    row({ eventDate: null }), row({ clientId: objectId() }),
  ]
  const foreign = row({ tenantId: otherTenantId })
  const outside = row({ contractSum: 0 })
  const allocated = [first, second, ...blocked, foreign]
  await Events.collection.insertMany([...allocated, outside])
  const source = await Transactions.create({
    tenantId, clientId, syncVersion: 2, type: 'income', amount: allocated.length * 70 / 100,
    allocations: allocated.map((item) => ({
      eventId: item._id, category: 'final_payment', amount: 0.7,
    })),
  })
  const prior = await Transactions.create({
    tenantId, eventId: first._id, type: 'income', category: 'deposit', amount: 0.1,
  })
  await Transactions.create([
    { tenantId, eventId: second._id, type: 'expense', category: 'taxes', amount: 0.01 },
    { tenantId: otherTenantId, eventId: missingTax._id, type: 'expense', category: 'taxes', amount: 0.01 },
    { tenantId, eventId: obligation._id, type: 'expense', paymentMethod: 'obligation', amount: 0.01 },
  ])
  const paymentId = String(source._id)
  const guard = { paymentId, paymentSyncVersion: 2, eventSyncVersion: 4 }
  const closeBody = { status: 'closed', afterPayment: guard }
  const call = async ({ event, body = closeBody, tenant = tenantId, mobile = false, version = 2, id = paymentId } = {}) => {
    const root = mobile ? 'app/api/mobile/v1' : 'app/api'
    const path = event ? 'events/[id]' : 'transactions/[id]/close-candidates'
    const method = event ? 'PUT' : 'GET'
    const handler = load(`${root}/${path}/route.js`)[method]
    const req = new Request(`http://localhost/api/test?syncVersion=${version}`, {
      method,
      headers: tenant ? { 'x-test-tenant': String(tenant) } : {},
      body: event ? JSON.stringify(body) : undefined,
    })
    const response = await handler(req, {
      params: Promise.resolve({ id: event ? String(event._id) : id }),
    })
    return { status: response.status, ...(await response.json()) }
  }
  await t.test('same minimal candidates in Web and Android, only finished and paid work', async () => {
    const list = await call()
    assert.equal(list.status, 200)
    assert.deepEqual(list, await call({ mobile: true }))
    assert.deepEqual(list.data.map((item) => item._id), [String(first._id), String(second._id)])
    assert.deepEqual(list.data[0], {
      _id: String(first._id), title: 'Банкет • Услуга',
      eventDate: past.toISOString(), dateEnd: null, syncVersion: 4,
    })
    for (const event of [...blocked, outside])
      assert.equal((await call({ event })).status, 409)
    assert.equal(history.length, 0)
  })
  await t.test('tenant, access, version and strict status-only checks', async () => {
    for (const event of [undefined, first]) {
      assert.equal((await call({ event, tenant: null })).status, 401)
      assert.equal((await call({ event, tenant: otherTenantId })).status, 404)
      canWrite = false
      assert.equal((await call({ event })).status, 403)
      canWrite = true
    }
    assert.equal((await call({ event: foreign })).status, 404)
    assert.equal((await call({ event: foreign, tenant: otherTenantId })).status, 409)
    assert.equal((await call({ version: 1 })).status, 409)
    assert.equal((await call({ version: '2bad' })).status, 400)
    assert.equal((await call({ id: String(prior._id), version: 1 })).status, 409)
    for (const changes of [
      { contractSum: 0 }, { additionalEvents: [] }, { status: 'active' }, { _id: String(second._id) },
      { afterPayment: null }, { afterPayment: { ...guard, paymentId: { $ne: null } } },
      { afterPayment: { ...guard, eventSyncVersion: '4' } },
    ]) {
      const res = await call({ event: first, body: { ...closeBody, ...changes } })
      assert.equal(res.status, 400)
    }
    for (const changes of [
      { eventSyncVersion: 3 }, { paymentSyncVersion: 1 }, { paymentId: String(prior._id), paymentSyncVersion: 1 },
    ]) {
      const body = { ...closeBody, afterPayment: { ...guard, ...changes } }
      assert.equal((await call({ event: first, body })).status, 409)
    }
    assert.equal(history.length, 0)
  })
  await t.test('live financial checks, concurrent changes and partial success', async () => {
    const race = await Promise.all([
      call({ event: first, mobile: true }),
      call({ event: first, body: { ...closeBody, _id: String(first._id) } }),
    ])
    assert.deepEqual(race.map((result) => result.status).sort(), [200, 409])
    assert.equal(race.find((result) => result.success).data.syncVersion, 5)
    assert.deepEqual(history.map((entry) => entry.after.status), ['closed'])
    assert.deepEqual(scheduled, [[String(tenantId), String(first._id)]])
    assert.deepEqual((await call()).data.map((item) => item._id), [String(second._id)])
    beforeWrite = () => Transactions.deleteOne({ tenantId, eventId: second._id, category: 'taxes' })
    assert.equal((await call({ event: second })).status, 409)
    await Transactions.create({ tenantId, eventId: second._id, type: 'expense', category: 'taxes', amount: 1 })
    const filter = { tenantId, _id: second._id }
    beforeWrite = () => Events.updateOne(filter, { $set: { dateEnd: future } })
    assert.equal((await call({ event: second })).status, 409)
    await Events.updateOne(filter, { $set: { dateEnd: past } })
    beforeWrite = null
    const closed = await call({ event: second, mobile: true })
    assert.equal(closed.status, 200)
    assert.equal(closed.data.status, 'closed')
    assert.deepEqual((await call()).data, [])
    assert.equal(history.length, 2)
    assert.equal(scheduled.length, 2)
    assert.equal((await Transactions.findOne({ tenantId, _id: source._id }).lean()).syncVersion, 2)
    // Вне режима afterPayment ручное закрытие будущей записи остаётся доступным.
    const ordinary = await call({ event: blocked[4], body: { status: 'closed' } })
    assert.equal(ordinary.status, 200)
  })
}
