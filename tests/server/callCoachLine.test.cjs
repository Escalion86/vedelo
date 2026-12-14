const test = require('node:test')
const assert = require('node:assert/strict')
const { ObjectId } = require('mongoose').Types
const { createLoader } = require('./loadWithAliases.cjs')

const a = 'a'.repeat(24)
const b = 'b'.repeat(24)
const owner = (id) => ({
  tenantId: id,
  user: { _id: new ObjectId(id), role: 'user' },
})
const empty = {
  enabled: false,
  did: '',
  mobile: '',
  callerId: '',
  displayMode: 'company',
}
const line = {
  enabled: true,
  did: '74951111111',
  mobile: '79992222222',
  callerId: '74951111111',
  displayMode: 'company',
}

async function fixture(options = {}) {
  const rows = new Map()
  const revoked = []
  const query = (value) => ({
    select() {
      return this
    },
    lean: async () => value,
  })
  const checkScope = ({ tenantId, userId }) => {
    assert.equal(tenantId, (options.context ?? owner(a)).tenantId)
    assert.equal(userId, tenantId)
  }
  const write = (value) => {
    checkScope(value)
    for (const row of rows.values()) {
      if (
        row.tenantId !== value.tenantId &&
        row.enabled &&
        value.enabled &&
        row.did === value.did
      )
        throw Object.assign(new Error('private data'), { code: 11000 })
    }
    rows.set(value.tenantId, value)
    return { ...value }
  }
  const { load } = await createLoader({
    '@server/getRequestContext': async () => options.context ?? owner(a),
    '@server/dbConnect': async () => {},
    '@models/Users': {
      findById: (id) => query({ ...owner(id).user, ...options.dbUser }),
    },
    '@models/SiteSettings': {
      findOne: () => query({ custom: options.custom }),
    },
    '@server/getUserTariffAccess': async (id) => ({
      user: { ...owner(id).user, ...options.dbUser },
      allowCallCoach: true,
      ...options.access,
    }),
    '@server/callCoachPbx': { revokePbx: (...pair) => revoked.push(pair) },
    '@models/CallCoachLines': {
      async init() {
        if (options.indexError) throw new Error('private data')
      },
      findOne(filter) {
        checkScope(filter)
        return query(
          rows.has(filter.tenantId) ? { ...rows.get(filter.tenantId) } : null
        )
      },
      create: async (value) => write(value),
      findOneAndUpdate(filter, update, config) {
        checkScope(filter)
        assert.deepEqual(config, {
          returnDocument: 'after',
          runValidators: true,
        })
        const row = rows.get(filter.tenantId)
        if (options.stale || row?.lineKey !== filter.lineKey) return query(null)
        return query(write({ ...row, ...update.$set }))
      },
    },
  })
  const api = load('app/api/calls/coach/line/route.js')
  const request = async (
    input,
    status = 200,
    header = options.context?.tenantId ?? a,
    search = ''
  ) => {
    const method = input === undefined ? 'GET' : 'PUT'
    const res = await api[method](
      new Request('https://vedelo.test/api/calls/coach/line' + search, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(header && { 'X-Coach-Owner': header }),
        },
        body: JSON.stringify(input),
      })
    )
    const body = await res.json()
    assert.equal(res.headers.get('cache-control'), 'no-store')
    assert.equal(res.status, status)
    assert.equal(body.success, status === 200)
    assert.doesNotMatch(
      JSON.stringify(body),
      /lineKey|approvedKey|tenantId|userId|private data/
    )
    if (status !== 200) {
      assert.deepEqual(Object.keys(body).sort(), ['error', 'success'])
      assert.match(body.error, /[а-я]/i)
    }
    return body.line
  }
  return { request, rows, revoked, ...load('server/callCoachLine.js') }
}

test('Линия зарегистрирована отдельно с уникальными индексами и скрытыми ключами', async () => {
  const { load } = await createLoader()
  const Model = load('models/CallCoachLines.js').default
  assert.equal(Model.collection.name, 'callcoachlines')
  const indexes = Model.schema.indexes().filter(([, opts]) => opts.unique)
  assert.deepEqual(
    indexes.map(([keys]) => keys),
    [{ tenantId: 1, userId: 1 }, { lineKey: 1 }, { did: 1 }]
  )
  assert.deepEqual(indexes[2][1].partialFilterExpression, { enabled: true })
  const row = new Model({
    ...line,
    tenantId: a,
    userId: a,
    lineKey: 'c'.repeat(32),
  })
  await row.validate()
  assert.ok(row.tenantId instanceof ObjectId && row.userId instanceof ObjectId)
  assert.deepEqual(row.toJSON(), line)
})

test('Подтверждение действует ровно до изменения настроек. Отключение сохраняет номера', async () => {
  const options = {}
  const { request, rows, revoked, getCoachLine } = await fixture(options)
  assert.deepEqual(await request(), { ...empty, status: 'off' })
  assert.deepEqual(await request({ enabled: false }), {
    ...empty,
    status: 'off',
  })
  assert.deepEqual(revoked, [])
  assert.deepEqual(
    await request({
      ...line,
      did: '8 (495) 111-11-11',
      mobile: '9992222222',
      callerId: '+7 495 1111111',
    }),
    { ...line, status: 'pending' }
  )
  const first = await getCoachLine(new ObjectId(a), a)
  assert.match(first.lineKey, /^[a-f0-9]{32}$/)
  assert.equal(first.approvedKey, '')
  rows.get(a).approvedKey = first.lineKey
  assert.deepEqual(await request(), { ...line, status: 'ready' })
  assert.deepEqual(await request(line), { ...line, status: 'ready' })
  assert.deepEqual(revoked, [[a, a]])
  const changed = { ...line, displayMode: 'caller' }
  assert.deepEqual(await request(changed), { ...changed, status: 'pending' })
  const second = rows.get(a)
  assert.notEqual(second.lineKey, first.lineKey)
  assert.equal(second.approvedKey, '')
  second.approvedKey = second.lineKey
  options.custom = { aiIntegrationEnabled: false }
  assert.deepEqual(await request({ enabled: false }), {
    ...changed,
    enabled: false,
    status: 'off',
  })
  assert.notEqual(rows.get(a).lineKey, second.lineKey)
  assert.equal(rows.get(a).approvedKey, '')
  await request(changed, 403)
  assert.equal(revoked.length, 3)
})

test('Второй владелец не видит чужую линию и не может забрать включённый DID', async () => {
  const options = {}
  const { request, rows, revoked, getCoachLine } = await fixture(options)
  await request(line)
  options.context = owner(b)
  assert.equal(await getCoachLine(a, b), null)
  assert.deepEqual(await request(), { ...empty, status: 'off' })
  await request({ ...line, did: '84951111111' }, 409)
  assert.equal(rows.has(b), false)
  assert.deepEqual(revoked, [[a, a]])
  await request({ ...line, enabled: false })
  await request(line, 409)
  assert.equal(rows.get(b).enabled, false)
  assert.equal(rows.get(a).enabled, true)
  options.context = owner(a)
  await request({ enabled: false })
  options.context = owner(b)
  assert.equal((await request(line)).status, 'pending')
  assert.equal(rows.get(a).enabled, false)
  assert.deepEqual(revoked, [
    [a, a],
    [b, b],
    [a, a],
    [b, b],
  ])
})

test('GET и PUT требуют функцию тарифа, своё пространство и заголовок владельца', async () => {
  const options = {}
  const { request, revoked, rows } = await fixture(options)
  for (const input of [undefined, line]) {
    options.context = {}
    await request(input, 401)
    options.context = { ...owner(a), tenantId: b }
    await request(input, 403)
    for (const override of [
      { tenantId: b },
      { archive: true },
      { registrationType: 'demo' },
      { impersonation: { active: true } },
    ]) {
      options.context = owner(a)
      Object.assign(options.context.user, override)
      await request(input, 403)
    }
    options.context = owner(a)
    for (const dbUser of [{ tenantId: b }, { _id: b }, { archive: true }, { registrationType: 'demo' }]) {
      options.dbUser = dbUser
      await request(input, 403)
    }
    options.dbUser = {}
    options.context.user.role = 'dev'
    options.dbUser.role = 'dev'
    options.access = { allowCallCoach: false, allowAi: true, allowTelephony: true }
    await request(input, 403)
    options.access = {}
    await request(input, 403, null)
    await request(input, 403, b)
    await request(input, 400, a, '?tenantId=' + b)
  }
  assert.equal(rows.size, 0)
  assert.deepEqual(revoked, [])
})

test('Отзыв и возврат опции не переписывают подтверждённую личную линию', async () => {
  const options = {}
  const { request, rows, revoked } = await fixture(options)
  await request(line)
  const row = rows.get(a)
  row.approvedKey = row.lineKey
  const before = { ...row }
  options.access = { allowCallCoach: false }
  await request(undefined, 403)
  await request({ enabled: false }, 403)
  assert.deepEqual(rows.get(a), before)
  options.access.allowCallCoach = true
  assert.equal((await request()).status, 'ready')
  assert.deepEqual(revoked, [[a, a]])
})

test('Нельзя выставить статус или служебный ключ, подменить владельца, создать петлю или передать Mongo-оператор', async () => {
  const { request, rows, revoked } = await fixture()
  for (const overrides of [
    { enabled: 'true' },
    { tenantId: b },
    { userId: b },
    { approvedKey: 'f'.repeat(32) },
    { lineKey: 'f'.repeat(32) },
    { status: 'ready' },
    { $set: { enabled: true } },
    { did: { $ne: null } },
    { did: '' },
    { mobile: '84951111111' },
    { callerId: '89992222222' },
    { displayMode: 'unknown' },
    { mobile: '12345' },
    { did: '123456789@pbx' },
    { callerId: null },
  ])
    await request({ ...line, ...overrides }, 400)
  await request({ enabled: true }, 400)
  await request(null, 400)
  await request({ ...line, did: '1'.repeat(2048) }, 413)
  assert.equal(rows.size, 0)
  assert.deepEqual(revoked, [])
})

test('Неисправный индекс или конфликт параллельной записи закрывает доступ без лишнего отзыва сессии', async () => {
  const options = { indexError: true }
  const { request, revoked, rows } = await fixture(options)
  await request(line, 503)
  options.indexError = false
  await request(line)
  options.stale = true
  await request({ enabled: false }, 409)
  assert.deepEqual(revoked, [[a, a]])
  assert.equal(rows.get(a).enabled, true)
})
