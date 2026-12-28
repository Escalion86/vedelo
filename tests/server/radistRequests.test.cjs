const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('Заявки Радиста: разделение кабинетов и подтверждение доступа', async (t) => {
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const db = mongoose.connection.db
  const configs = db.collection('radistIntegrations')
  const owner = (role) => ({ _id: String(new mongoose.Types.ObjectId()), role })
  const client = owner('user'), operator = owner('dev'), other = owner('dev')
  const partner = randomUUID(), key = randomUUID(), replacement = randomUUID()
  Object.assign(process.env, {
    MONGODB_URI: `mongodb://127.0.0.1:${mongoose.connection.port}/vedelo_test`,
    MONGODB_DBNAME: 'vedelo_test', RADIST_ENCRYPTION_KEY: randomUUID(),
    RADIST_PARTNER_API_KEY: partner, RADIST_PARTNER_COMPANY_ID: '99',
  })
  let actor = client, mode = '', sent = 0
  const pushes = [], paths = [], bodies = []
  const { load } = await createLoader({
    'next-auth': { getServerSession: async () => ({ user: actor }) },
    '../app/api/auth/[...nextauth]/_options': {},
    '@server/multiChannelPush': { sendMultiChannelPushToTenant: async (item) => {
      pushes.push(item)
      throw Error('Нет транспорта')
    } },
  })
  const Users = load('models/Users.js').default
  const Tariffs = load('models/Tariffs.js').default
  const rights = { allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true }
  const tariff = await Tariffs.create({ title: 'Тест', ...rights })
  await Users.create({ ...client, tariffId: tariff._id })
  await Users.create({ ...operator, phone: '79990000002' })
  await Users.create({ ...other, phone: '79990000003', tariffId: tariff._id })
  const update = (user, fields) => Users.updateOne({ _id: user._id }, { $set: fields })
  const api = load('app/api/integrations/radist/route.js')
  const register = { action: 'register', kind: 'telegram', consent: true, name: 'Пробный Клиент',
    companyName: 'Тестовая компания', phone: '+79990000001', email: 'pilot@example.test' }
  const again = { action: 'requestAccess', kind: 'whatsapp', consent: true }
  const original = global.fetch
  t.after(() => { global.fetch = original })
  global.fetch = async (url, opts) => {
    const path = url.split('/v2/')[1]
    paths.push([path, opts.method])
    if (path === 'companies/99/partners/clients/') {
      sent++
      bodies.push(JSON.parse(opts.body))
      if (mode === 'lost') throw Error(key)
      return Response.json({ id: 82 })
    }
    if (path === 'users/me' && mode === 'unauthorized') return Response.json({ detail: key }, { status: 401 })
    if (path === 'users/me') return Response.json({ companies: mode === 'wrong' ? [83] : mode === 'many' ? [82, 99] : [82] })
    if (path === 'companies/82') return Response.json({ id: mode === 'mismatch' ? 83 : 82,
      ...(mode === 'missing' ? {} : { is_partner: mode === 'partner' }) })
    if (mode === 'identity' && path === 'companies/82/messaging/chats/sources/')
      return Response.json([{ connection_id: 7, type: 'telegram' }])
    if (mode === 'identity' && path === 'companies/82/connections/7')
      return Response.json({ detail: key }, { status: 403 })
    if (path === 'companies/82/messaging/chats/sources/') return Response.json([], { status: mode === 'sources' ? 403 : 200 })
    if (path === 'companies/82/connections/') return Response.json({ connections: [], count: 0 }, { status: mode === 'connections' ? 403 : 200 })
    if (path === 'companies/82/webhooks/') {
      if (mode === 'changed') await db.collection('radistRegistrations').updateOne({ _id: client._id }, { $set: { kind: 'vk_direct' } })
      if (mode === 'withdraw') await update(client, { archive: true })
      if (mode === 'demote') await update(operator, { role: 'user' })
      if (mode === 'impersonate') actor = { ...operator, impersonation: { active: true } }
      if (mode === 'tariff') await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowVkIntegration: false } })
      if (mode === 'hooks') return Response.json({}, { status: 403 })
      return Response.json([])
    }
    throw Error('Неожиданный вызов')
  }
  const clean = (data) => {
    for (const value of [partner, key, replacement, register.name, register.companyName, register.email, register.phone])
      assert.ok(!JSON.stringify(data).includes(value))
  }
  const call = async (route, body, status = 200, headers = {}) => {
    const req = new Request('https://cabinet.test/api/' + (route === api ? 'integrations/radist' : 'admin/radist-requests'), {
      method: body ? 'POST' : 'GET', headers: { origin: 'https://cabinet.test', 'content-type': 'application/json', ...headers },
      body: body ? JSON.stringify(body) : undefined,
    })
    const res = await (body ? route.POST(req) : route.GET(req))
    assert.match(res.headers.get('cache-control'), /no-store/)
    const out = await res.json()
    clean(out)
    assert.equal(res.status, status, out.error?.message || `Неожиданный успех: ${mode}`)
    assert.equal(out.success, status === 200)
    if (!out.success) assert.ok(out.error.message)
    return out.data
  }
  const own = (...args) => call(api, ...args)
  await own(register, 403)
  process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS = 'true'
  await own(register, 403)
  process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS = '1'
  const context = { session: { user: client }, user: client, tenantId: client._id }
  const { canUseRadist } = load('helpers/radistAccess.js')
  const access = { user: client, ...rights }
  assert.equal(canUseRadist(context, access), true)
  assert.equal(load('server/radistPhotos.js').canUseRadistPhotos(context, access), false)
  for (const field of Object.keys(rights)) assert.equal(canUseRadist(context, { ...access, [field]: undefined }), false)
  assert.equal(canUseRadist(context, { ...access, user: { ...client, role: 'dev' } }), false)
  actor = { ...client, role: 'dev' }
  await own(register, 403)
  actor = client
  assert.equal((await own()).wizard.canRegister, false)
  await own(register, 503)
  process.env.RADIST_OPERATOR_TENANT_ID = client._id
  await own(register, 503)
  process.env.RADIST_OPERATOR_TENANT_ID = operator._id
  delete process.env.RADIST_PARTNER_API_KEY
  await own(register, 503)
  process.env.RADIST_PARTNER_API_KEY = partner
  for (const patch of [{ consent: false }, { kind: 'avito' }, { kind: null }, { tenantId: other._id }, { companyId: 82 }])
    await own({ ...register, ...patch }, 400)
  await own({ action: 'connect', apiKey: key }, 403)
  await own({ action: 'bindServer' }, 403)
  await t.test('До регистрации обязательны все три права', async () => {
    for (const field of Object.keys(rights)) {
      await Tariffs.updateOne({ _id: tariff._id }, { $set: { [field]: false } })
      await own(register, 403)
      await Tariffs.updateOne({ _id: tariff._id }, { $set: rights })
    }
    assert.equal(await db.collection('radistRegistrations').countDocuments({}), 0)
  })
  assert.equal(paths.length, 0)
  const results = await Promise.all([own(register), own(register)])
  assert.equal(sent, 1)
  assert.deepEqual(bodies, [{ name: register.name, company_name: register.companyName, phone: register.phone, email: register.email }])
  for (const { wizard } of results) {
    assert.equal(wizard.state, 'waiting')
    assert.equal(wizard.requestedKind, 'telegram')
    assert.equal(wizard.canBind, false)
  }
  const admin = load('app/api/admin/radist-requests/route.js')
  const queue = (...args) => call(admin, ...args)
  for (actor of [client, other, { ...operator, impersonation: { active: true } }, { ...operator, role: 'user' }])
    await queue(null, 403)
  actor = operator
  await update(operator, { archive: true })
  await queue(null, 403)
  await update(operator, { archive: false })
  await queue(null, 403, { origin: 'https://other.test' })
  process.env.RADIST_OPERATOR_TENANT_ID = other._id
  actor = other
  assert.deepEqual((await queue()).requests, [])
  process.env.RADIST_OPERATOR_TENANT_ID = operator._id
  actor = operator
  const [row] = (await queue()).requests
  assert.deepEqual(Object.keys(row).sort(), ['companyId', 'createdAt', 'id', 'kind', 'state'])
  assert.notEqual(row.id, client._id)
  assert.equal(row.companyId, 82)
  assert.equal(row.state, 'waiting')
  const activate = { id: row.id, apiKey: key }
  process.env.DOMAIN = 'https://public.test'
  for (const [name, invoke, body] of [['оператор', queue, activate], ['кабинет', own, register]]) {
    actor = invoke === queue ? operator : client
    await t.test(`Публичный адрес за прокси: ${name}`, async () => {
      await invoke(invoke === queue ? {} : body, invoke === queue ? 400 : 200, { origin: process.env.DOMAIN })
    })
    await t.test(`Заголовки не задают адрес: ${name}`, async () => {
      await invoke(body, 403, { origin: 'https://evil.test', host: 'evil.test', 'x-forwarded-host': 'evil.test' })
      await invoke(invoke === queue ? {} : body, 403)
    })
  }
  delete process.env.DOMAIN
  actor = operator
  await queue(activate, 403, { 'content-type': 'text/plain' })
  await queue(activate, 403, { origin: 'https://other.test' })
  await queue({ ...activate, tenantId: other._id }, 400)
  await queue({ ...activate, companyId: 82 }, 400)
  await t.test('Ключ партнёра', () => queue({ ...activate, apiKey: partner }, 422))
  assert.equal(paths.length, 1)
  for (mode of ['wrong', 'many', 'unauthorized', 'sources', 'connections', 'hooks']) {
    await t.test(`Отказ ключа: ${mode}`, () => queue(activate, 422))
  }
  for (mode of ['withdraw', 'demote', 'tariff', 'impersonate']) {
    await queue(activate, 403)
    actor = operator
    assert.equal(await configs.countDocuments({}), 0)
    await update(client, { archive: false })
    await update(operator, { role: 'dev' })
    await Tariffs.updateOne({ _id: tariff._id }, { $set: rights })
  }
  mode = 'changed'
  await queue(activate, 409)
  await db.collection('radistRegistrations').updateOne({ _id: client._id }, { $set: { kind: register.kind } })
  mode = ''
  for (mode of ['partner', 'mismatch', 'missing']) {
    await t.test(`Повторная проверка компании: ${mode}`, () => queue(activate, 422))
  }
  mode = ''
  const before = paths.length
  assert.deepEqual(await queue(activate), { activated: true })
  assert.deepEqual(paths.slice(before).sort(), ['users/me', 'companies/82', 'companies/82/messaging/chats/sources/', 'companies/82/connections/', 'companies/82/webhooks/'].map(p => [p, 'GET']).sort())
  const scope = { _id: client._id }
  const cfg = await configs.findOne(scope)
  assert.equal(load('server/radistApi.js').unseal(cfg), key)
  clean(cfg)
  await queue(activate, 409)
  assert.deepEqual(await configs.findOne(scope), cfg)
  assert.deepEqual((await queue()).requests, [])
  assert.deepEqual(pushes.map(p => [p.tenantId, p.payload.data.url]), [[operator._id, '/cabinet/radist-requests'], [client._id, '/cabinet/integrations']])
  actor = client
  const { wizard } = await own()
  assert.equal(wizard.state, 'ready')
  assert.equal(wizard.requestedKind, 'telegram')
  assert.equal(wizard.canStart, true)
  assert.equal(wizard.hasSession, false)
  assert.equal((await own({ action: 'disconnect' })).wizard.state, 'disconnected')
  await own(register, 409)
  await own({ ...again, consent: false }, 400)
  actor = operator
  assert.deepEqual((await queue()).requests, [])
  actor = client
  await Promise.all([own(again), own(again)])
  assert.equal(sent, 1)
  actor = operator
  const [next] = (await queue()).requests
  assert.notEqual(next.id, row.id)
  assert.equal(next.kind, 'whatsapp')
  await queue(activate, 409)
  await t.test('Отозванный ключ не отправляется повторно', async () => {
    const count = paths.length
    await queue({ ...activate, id: next.id }, 422)
    assert.equal(paths.length, count)
  })
  const concurrent = await Promise.all([1, 2].map(() => admin.POST(new Request('https://cabinet.test/api/admin/radist-requests', {
    method: 'POST', headers: { origin: 'https://cabinet.test', 'content-type': 'application/json' },
    body: JSON.stringify({ id: next.id, apiKey: replacement }),
  }))))
  assert.deepEqual(concurrent.map((r) => r.status).sort(), [200, 409])
  assert.equal(pushes.length, 4)
  clean(pushes)
  // Старый пилот: до введения очереди регистрация содержала только номер компании.
  const owners = db.collection('radistCompanyOwners')
  const regs = db.collection('radistRegistrations')
  const refs = db.collection('radistRequests')
  const company = { _id: 82, tenantId: client._id }
  const saved = { ...scope, companyId: 82 }
  await owners.deleteOne(company)
  await configs.updateOne(scope, { $unset: { requestId: 1, fingerprint: 1, requestedKind: 1 } })
  await db.collection('radistRegistrations').replaceOne(scope, { ...scope, companyId: 82 })
  actor = client
  assert.equal((await own({ action: 'forget', confirmed: true })).wizard.state, 'disconnected')
  await t.test('Забыть старую привязку без потери резерва', async () => {
    assert.ok(await owners.findOne(company))
  })
  await own(again)
  actor = operator
  const [legacy] = (await queue()).requests
  assert.equal(legacy.companyId, 82)
  await queue({ id: legacy.id, apiKey: replacement }, 422)
  mode = 'identity'
  await t.test('Отказ провайдера при проверке аккаунта также отклоняет ключ', async () => {
    await queue({ id: legacy.id, apiKey: randomUUID() }, 422)
    assert.equal(await configs.countDocuments(scope), 0)
  })
  mode = ''
  await queue({ id: legacy.id, apiKey: randomUUID() })
  assert.equal(sent, 1)
  const oldConfig = { ...cfg, sources: [] }
  delete oldConfig.requestId
  delete oldConfig.fingerprint
  delete oldConfig.requestedKind
  await regs.deleteOne(scope)
  for (const companyId of [82, 99]) {
    await configs.replaceOne(scope, { ...oldConfig, companyId }, { upsert: true })
    await owners.deleteOne(company)
    actor = client
    await t.test(`Отключение без регистрации: компания ${companyId}`, async () => {
      await own({ action: 'disconnect' })
      assert.equal(await configs.countDocuments(scope), 0)
      assert.equal(await regs.countDocuments(scope), 0)
      assert.equal(await owners.countDocuments({ _id: companyId }), companyId === 82 ? 1 : 0)
      if (companyId === 82) {
        actor = other
        await own({ action: 'connect', apiKey: randomUUID(), companyId }, 403)
      }
    })
  }
  await regs.insertOne(saved)
  actor = other
  await t.test('Служебное подключение не перехватывает старую регистрацию до резерва', async () => {
    await own({ action: 'connect', apiKey: randomUUID(), companyId: 82 }, 403)
  })
  await configs.deleteOne({ _id: other._id })
  await owners.deleteOne({ _id: 82 })
  actor = client
  const beforeRecovery = paths.length
  await t.test('Только точный формат прежней регистрации разрешает восстановление', async () => {
    for (const fields of [{ companyId: 99 }, { companyId: '82' }, { companyId: -1 },
      { tenantId: other._id }, { requestId: null }, { consent: true }, { kind: 'telegram' },
      { operatorId: operator._id }, { role: 'user' }, { disconnected: false }]) {
      await regs.replaceOne(scope, { ...saved, ...fields })
      assert.equal((await own()).wizard.canRequestAccess, false)
      await own(again)
      assert.equal(await refs.countDocuments({ target: client._id }), 0)
    }
  })
  await regs.replaceOne(scope, saved)
  await t.test('Старое ожидание: чтение без записи, новое согласие и одна заявка', async () => {
    const status = (await own()).wizard
    assert.equal(status.state, 'disconnected')
    assert.equal(status.canRequestAccess, true)
    assert.equal(status.canRegister, false)
    await own({ ...again, consent: false }, 400)
    await own({ ...again, companyId: 83 }, 400)
    await own({ ...again, kind: 'other' }, 400)
    await own(register, 409)
    assert.deepEqual(await regs.findOne(scope), saved)
    assert.equal(await owners.countDocuments({ _id: 82 }), 0)
    assert.equal(await refs.countDocuments({ target: client._id }), 0)
    await owners.insertOne({ _id: 82, tenantId: other._id })
    const conflict = (await own()).wizard
    assert.equal(conflict.canRequestAccess, false)
    assert.equal(conflict.canRegister, false)
    assert.equal(conflict.state, 'unknown')
    assert.deepEqual(await regs.findOne(scope), saved)
    await own(again, 403)
    assert.equal(await refs.countDocuments({ target: client._id }), 0)
    await owners.deleteOne({ _id: 82 })
    await Promise.all([own(again), own(again)])
    assert.equal((await own()).wizard.state, 'waiting')
    assert.equal(paths.length, beforeRecovery)
    assert.ok(await owners.findOne(company))
    assert.equal(await refs.countDocuments({ target: client._id }), 1)
    actor = operator
    const rows = (await queue()).requests
    assert.equal(rows.length, 1)
    assert.equal(rows[0].companyId, 82)
    assert.equal(rows[0].kind, again.kind)
    await queue({ id: rows[0].id, apiKey: randomUUID() })
  })
  actor = other
  mode = 'lost'
  await own(register, 409)
  await own(register, 409)
  await own(again, 409)
  await own({ action: 'connect', apiKey: key }, 403)
  await own({ action: 'bindServer' }, 403)
  assert.equal(sent, 2)
  actor = operator
  const [unknown] = (await queue()).requests
  assert.equal(unknown.state, 'unknown')
  assert.equal(unknown.companyId, null)
  assert.equal(pushes.at(-1).tenantId, operator._id)
  for (const item of pushes) {
    clean(item.payload)
    for (const user of [client, operator, other]) assert.ok(!JSON.stringify(item.payload).includes(user._id))
  }
  await queue({ id: unknown.id, apiKey: key }, 409)
  for (const { name } of await db.listCollections().toArray())
    if (name.startsWith('radist')) clean(await db.collection(name).find().toArray())
})
