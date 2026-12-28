const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const sharp = require('sharp')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('Встроенный мастер Радиста', async (t) => {
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const db = mongoose.connection.db
  const configs = db.collection('radistIntegrations')
  const tenantId = String(new mongoose.Types.ObjectId())
  const owner = { _id: tenantId, role: 'dev', tenantId }
  let actor = owner
  const partner = randomUUID(), sid = randomUUID()
  let key = randomUUID()
  Object.assign(process.env, {
    MONGODB_URI: `mongodb://127.0.0.1:${mongoose.connection.port}/vedelo_test`,
    MONGODB_DBNAME: 'vedelo_test',
    RADIST_ENCRYPTION_KEY: randomUUID(),
    RADIST_PARTNER_API_KEY: partner,
    RADIST_PARTNER_COMPANY_ID: '99',
    RADIST_OPERATOR_TENANT_ID: tenantId,
    RADIST_CLIENT_TENANT_ID: tenantId,
    RADIST_CLIENT_COMPANY_ID: '82',
    RADIST_CLIENT_API_KEY: key,
  })
  const { load } = await createLoader({
    'next-auth': { getServerSession: async () => ({ user: actor }) },
    '../app/api/auth/[...nextauth]/_options': {},
  })
  const route = load('app/api/integrations/radist/route.js')
  const Users = load('models/Users.js').default
  const Tariffs = load('models/Tariffs.js').default
  const tariff = await Tariffs.create({
    title: 'Тест',
    allowAvitoIntegration: true,
    allowTelegramIntegration: true,
    allowVkIntegration: true,
  })
  await Users.create({ ...owner, tariffId: tariff._id })
  const role = (role) => Users.updateOne({ _id: tenantId }, { $set: { role } })
  const activate = async () => {
    const admin = load('app/api/admin/radist-requests/route.js')
    const url = 'https://cabinet.test/api/admin/radist-requests'
    const [{ id }] = (await (await admin.GET(new Request(url))).json()).data.requests
    mode = 'single'
    const response = await admin.POST(new Request(url, {
      method: 'POST', headers: { origin: 'https://cabinet.test', 'content-type': 'application/json' },
      body: JSON.stringify({ id, apiKey: key }),
    }))
    mode = ''
    assert.equal(response.status, 200)
  }
  const png =
    'data:image/png;base64,' +
    (
      await sharp({ create: { width: 32, height: 32, channels: 3, background: 'white' } })
        .png()
        .toBuffer()
    ).toString('base64')
  const updated =
    'data:image/png;base64,' +
    (
      await sharp({ create: { width: 32, height: 32, channels: 3, background: 'black' } })
        .png()
        .toBuffer()
    ).toString('base64')
  const contacts = {
    kind: 'telegram',
    name: 'Тест Мастера',
    companyName: 'Компания мастера',
    email: 'pilot@example.test',
    phone: '+79990000001',
    consent: true,
  }
  const secret = randomUUID()
  const safe = (data) => {
    for (const value of [
      partner,
      key,
      sid,
      secret,
      contacts.email,
      contacts.phone,
      contacts.name,
      contacts.companyName,
      'private.invalid',
    ])
      assert.ok(!JSON.stringify(data).includes(value))
  }
  const call = async (action, input = {}, status = 200, headers = {}) => {
    const response = action
      ? await route.POST(
          new Request('https://cabinet.test/api/integrations/radist', {
            method: 'POST',
            headers: { 'content-type': 'application/json', ...headers },
            body: JSON.stringify({ action, ...input }),
          })
        )
      : await route.GET()
    assert.match(response.headers.get('cache-control'), /no-store/)
    const out = await response.json()
    safe(out)
    if (Array.isArray(status)) {
      assert.ok(status.includes(response.status))
      return response.status
    }
    assert.equal(response.status, status, out.error?.message || `Неожиданный успех: ${action}`)
    return out.data || out.error
  }
  let registrations = 0,
    mode = '',
    login,
    visible = true,
    wa = 'loading',
    answers = 0
  const created = [],
    calls = [],
    failures = []
  const original = global.fetch
  t.after(() => {
    global.fetch = original
  })
  const qr = () => ({
    qr_code: png,
    expires: new Date(Date.now() + 60000).toISOString(),
    url: 'https://private.invalid',
  })
  global.fetch = async (url, opts) => {
    const path = url.replace('https://api.radist.online/v2/', '')
    calls.push(path)
    const body = opts.body && JSON.parse(opts.body)
    const check = (condition) => {
      if (!condition) failures.push(calls.length)
    }
    check(
      opts.cache === 'no-store' &&
        opts.redirect === 'error' &&
        !url.includes(sid) &&
        !url.includes(secret)
    )
    check(
      opts.headers['X-Api-Key'] === (path === 'companies/99/partners/clients/' ? partner : key)
    )
    check(opts.method === (body ? 'POST' : 'GET'))
    if (path === 'companies/99/partners/clients/') {
      registrations++
      check(
        body.name === contacts.name &&
          body.company_name === contacts.companyName &&
          body.phone === contacts.phone &&
          body.email === contacts.email &&
          Object.keys(body).length === 4
      )
      if (mode === 'lost') throw Error(secret)
      if (mode === 'exists')
        return Response.json({ detail: 'Email already exists' }, { status: 400 })
      return Response.json({ id: 82, name: contacts.companyName })
    }
    if (path === 'users/me')
      return Response.json({ companies: mode === 'wrong' ? [83] : mode === 'single' ? [82] : [82, 83, 99, 208055] })
    if (path === 'companies/82') return Response.json({ id: 82, is_partner: mode === 'partner' })
    if (path === 'companies/82/webhooks/') return Response.json([])
    const endpoint = path.replace(/^companies\/82\//, '')
    if (endpoint === 'connections/2')
      return Response.json({ id: 2, type: 'telegram', params: { user_id: '777' } })
    if (endpoint === 'messaging/chats/sources/')
      return Response.json(
        visible ? created.map(({ id, type, name }) => ({ connection_id: id, type, name })) : []
      )
    if (endpoint === 'connections/' && !body)
      return Response.json({ count: created.length, connections: created })
    if (endpoint === 'connections/') {
      check(body.type === 'whatsapp' ? !body.params : body.params?.session_id === sid)
      const row = { id: created.length + 1, type: body.type, name: body.name }
      created.push(row)
      if (mode === 'timeout') throw Error(secret)
      return Response.json(row)
    }
    if (endpoint === `whatsapp/${created.length}/login`) {
      check(body.auth_type === 'qr')
      return Response.json({ status: 'qr', qr_code: png, expires_at: qr().expires })
    }
    if (endpoint === `whatsapp/${created.length}/status`) return Response.json({ status: wa })
    if (/^(telegram|max_personal|vk_direct)\/init$/.test(endpoint)) {
      if (mode === 'demote') await role('user')
      check(endpoint === 'telegram/init' ? body.auth_type === 'qr' : !Object.keys(body).length)
      return Response.json({
        session_id: sid,
        status: endpoint === 'telegram/init' ? 'waiting_for_qr' : 'waiting_for_qr_scan',
        qr_login: mode === 'bad' ? { ...qr(), qr_code: 'https://private.invalid' } : qr(),
      })
    }
    if (/^(telegram|max_personal|vk_direct)\/login$/.test(endpoint)) {
      check(body.session_id === sid)
      if (mode === 'revoke') await role('user')
      if (body.password || body.validation_code) {
        answers++
        check(
          endpoint === 'vk_direct/login'
            ? body.validation_code === '123456'
            : body.password === secret
        )
      }
      return Response.json({
        session_id: sid,
        status: login,
        ...(mode === 'repeat' ? { qr_login: qr() } : {}),
        ...(mode === 'update' ? { qr_login: { ...qr(), qr_code: updated } } : {}),
      })
    }
    check(false)
    throw Error(secret)
  }
  const start = (kind, status) => call('qrStart', { kind, confirmed: true }, status)
  const poll = (session, status) => call('qrPoll', { id: session.id }, status)
  await t.test('Владелец, согласие, конфликт адреса и гонка регистрации', async (group) => {
    actor = { ...owner, role: 'user' }
    await call('register', contacts, 403)
    actor = {
      ...owner,
      tenantId: String(new mongoose.Types.ObjectId()),
      impersonation: { active: true },
    }
    await call('register', contacts, 403)
    actor = owner
    await call('register', contacts, 403, { origin: 'https://other.test' })
    for (const input of [
      { consent: false },
      { name: '<>' },
      { phone: '123' },
      { email: '@' },
      { companyName: ' ' },
    ])
      await call('register', { ...contacts, ...input }, 400)
    await call('connect', { apiKey: partner, companyId: 82 }, 403)
    assert.equal(calls.length, 0)
    const legacy = { _id: randomUUID(), companyId: 82 }
    await configs.insertOne(legacy)
    await group.test('Старое подключение без резерва не перехватить', async () => {
      await call('connect', { apiKey: key, companyId: 82 }, 403)
      assert.equal(await db.collection('radistCompanyOwners').countDocuments({}), 0)
      assert.deepEqual(await configs.findOne(legacy), legacy)
    })
    await configs.deleteOne(legacy)
    if ((await call()).configured) await call('disconnect')
    mode = 'partner'
    await group.test('Привязка требует непартнёрскую компанию', () => call('bindServer', {}, 403))
    if ((await call()).configured) await call('disconnect')
    mode = 'wrong'
    await call('bindServer', {}, 403)
    mode = ''
    assert.equal((await call('bindServer')).configured, true)
    await call('disconnect')
    mode = 'exists'
    assert.equal((await call('register', contacts, 409)).code, 'email_exists')
    mode = ''
    const both = await Promise.all([call('register', contacts), call('register', contacts)])
    assert.equal(registrations, 2)
    for (const item of both) assert.equal(item.wizard.companyId, 82)
  })
  await t.test(
    'Точная привязка пустого кабинета, без партнёрского ключа после неё',
    async () => {
      await call('connect', { apiKey: key, companyId: 83 }, 403)
      process.env.RADIST_CLIENT_TENANT_ID = 'other'
      await call('bindServer', {}, 403)
      process.env.RADIST_CLIENT_TENANT_ID = tenantId
      mode = 'wrong'
      await call('bindServer', {}, 403)
      mode = ''
      await call('connect', { apiKey: key }, 403)
      await activate()
      assert.equal((await call()).sources.length, 0)
      assert.equal((await call('disconnect')).wizard.state, 'disconnected')
      await call('bindServer', {}, 403)
      await call('requestAccess', { kind: 'telegram', consent: true })
      key = randomUUID()
      await activate()
      assert.equal((await call()).configured, true)
      delete process.env.RADIST_PARTNER_API_KEY
      await call('qrStart', { kind: 'telegram' }, 400)
      await start('vk_group', 400)
      mode = 'bad'
      await start('telegram', 502)
      mode = ''
      const first = (await start('max_personal')).wizard.session
      login = 'need_refresh_qr'
      assert.equal((await poll(first, 409)).code, 'refresh_qr')
      assert.equal((await call()).wizard.hasSession, false)
    }
  )
  await t.test('Смена роли во время входа при разрешённом клиентском доступе', async () => {
    process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS = '1'
    mode = 'demote'
    try {
      await call('qrStart', { kind: 'telegram', confirmed: true, role: 'user' }, 403)
      assert.equal((await configs.findOne({ _id: tenantId })).wizardSession, null)
    } finally {
      await role('dev')
      delete process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS
      mode = ''
      const current = (await call('qrResume')).wizard.session
      if (current) await call('qrCancel', { id: current.id })
    }
  })
  const temporary = db.collection('radistWizardQr')
  const first = (await start('telegram')).wizard.session
  login = 'waiting_for_qr'
  await t.test('В постоянной сессии нет изображения даже после расшифровки', async () => {
    const { unseal, hookDigest } = load('server/radistApi.js')
    const cfg = await configs.findOne({ _id: tenantId })
    const plain = unseal({ _id: `${tenantId}:login:${hookDigest(cfg.credentials)}`,
      companyId: 82, credentials: cfg.wizardSession.box })
    assert.ok(!plain.includes(png.slice(24)))
  })
  await t.test('Возобновление и опрос не продлевают тот же QR', async () => {
    const initial = await temporary.findOne({ tenantId })
    const fresh = await createLoader()
    const status = await fresh.load('server/radistWizard.js').wizardStatus(tenantId, await configs.findOne({ _id: tenantId }), true)
    assert.deepEqual(status.session, first)
    assert.deepEqual((await call('qrResume')).wizard.session, first)
    assert.deepEqual((await poll(first)).wizard.session, first)
    mode = 'repeat'
    assert.deepEqual((await poll(first)).wizard.session, first)
    assert.deepEqual(await temporary.findOne({ tenantId }), initial)
  })
  mode = ''
  await t.test('Зашифрованный QR истекает до фонового удаления', async () => {
    const scope = { tenantId, attemptId: first.id }
    const row = await temporary.findOne(scope)
    assert.ok(row?.box && !JSON.stringify(row).includes(png.slice(24)))
    assert.equal(row.expiresAt.getTime(), first.qrUntil)
    assert.ok((await temporary.indexes()).some(i => i.key.expiresAt === 1 && i.expireAfterSeconds === 0))
    await temporary.updateOne(scope, { $set: { expiresAt: new Date(0) } })
    assert.equal((await call('qrResume')).wizard.session.qr, undefined)
  })
  await call('qrCancel', { id: first.id })
  assert.equal(await temporary.countDocuments({ tenantId }), 0)
  for (const kind of ['vk_direct', 'telegram', 'max_personal'])
    await t.test(kind, async () => {
      const vk = kind === 'vk_direct'
      let session = (await start(kind)).wizard.session
      assert.equal(session.qr, png)
      const stored = await configs.findOne({ _id: tenantId })
      safe(stored)
      assert.ok(!JSON.stringify(stored).includes(png.slice(24)))
      assert.equal((await call()).wizard.session, null)
      assert.equal((await call('qrResume')).wizard.session.id, session.id)
      await call('qrPoll', { id: session.id, session_id: 'other' }, 409)
      await poll({ id: randomUUID() }, 409)
      await call('qrSubmit', { id: session.id, password: secret }, 409)
      await start(kind, 409)
      login = kind === 'telegram' ? 'waiting_for_qr' : 'waiting_for_qr_scan'
      assert.equal((await poll(session)).wizard.session.qr, png)
      mode = 'update'
      assert.equal((await poll(session)).wizard.session.qr, updated)
      assert.equal((await call('qrResume')).wizard.session.qr, updated)
      assert.equal(await temporary.countDocuments({ tenantId }), 1)
      mode = ''
      assert.equal((await poll(session)).wizard.session.qr, updated)
      login = vk ? 'need_validation_code' : 'waiting_for_password'
      session = (await poll(session)).wizard.session
      assert.equal(session.step, vk ? 'code' : 'password')
      assert.equal(await temporary.countDocuments({ tenantId }), 0)
      const answer = { id: session.id, ...(vk ? { code: '123456' } : { password: secret }) }
      if (vk) {
        login = 'authenticated'
        mode = 'revoke'
        await call('qrSubmit', answer, 403)
        assert.equal(created.length, 0)
        await role('dev')
        mode = ''
        await call('qrCancel', { id: (await call('qrResume')).wizard.session.id })
        session = (await start(kind)).wizard.session
        login = 'need_validation_code'
        answer.id = (await poll(session)).wizard.session.id
      }
      const before = created.length
      login = kind === 'max_personal' ? 'waiting_for_password' : 'authenticated'
      visible = false
      if (kind === 'telegram') mode = 'timeout'
      let result = await call('qrSubmit', answer)
      await call('qrSubmit', answer, 409)
      if (kind === 'max_personal') {
        login = 'authenticated'
        result = await poll(result.wizard.session)
      }
      assert.equal(
        result.wizard.pending.find((p) => p.kind === kind).state,
        kind === 'telegram' ? 'unknown' : 'sources'
      )
      mode = ''
      visible = true
      assert.equal(created.length, before + 1)
      const done = await call('qrCheck', { kind })
      assert.equal(done.sources.find((s) => s.kind === kind).active, false)
      await start(kind, 409)
      assert.equal(created.length, before + 1)
    })
  await t.test('Отмена и истечение WhatsApp не дублируют создание', async () => {
    const race = () => start('whatsapp', [200, 409])
    const concurrent = await Promise.all([race(), race()])
    assert.deepEqual(concurrent.sort(), [200, 409])
    const session = (await call('qrResume')).wizard.session
    assert.equal((await poll(session)).wizard.session.qr, png)
    await call('qrCancel', { id: session.id })
    assert.equal(await temporary.countDocuments({ tenantId }), 0)
    await poll(session, 409)
    const next = (await start('whatsapp')).wizard.session
    await configs.updateOne({ _id: tenantId }, { $set: { 'wizardSession.until': 0 } })
    await poll(next, 409)
    const last = (await start('whatsapp')).wizard.session
    assert.equal(await temporary.countDocuments({ tenantId, attemptId: next.id }), 0)
    wa = 'ok'
    const done = await poll(last)
    assert.equal(done.wizard.session, null)
    assert.equal(done.sources.length, 4)
    assert.ok(done.sources.every((s) => !s.active && !s.pending))
    assert.equal(created.length, 4)
  })
  await t.test('Старое подключение видно, но мастер в компании партнёра запрещён', async () => {
    const saved = await configs.findOne({ _id: tenantId })
    const { seal } = load('server/radistApi.js')
    const count = calls.length
    for (const companyId of [208055, 99]) {
      const historical = { ...saved, companyId }
      historical.credentials = seal(historical, key)
      await configs.replaceOne({ _id: tenantId }, historical)
      const state = await call()
      assert.equal(state.wizard.canStart, false)
      assert.equal(state.sources.length, 4)
      await start('whatsapp', 403)
    }
    await configs.replaceOne({ _id: tenantId }, saved)
    process.env.RADIST_PARTNER_API_KEY = key
    await call('refresh', {}, 403)
    delete process.env.RADIST_PARTNER_API_KEY
    assert.equal(calls.length, count)
  })
  await t.test('Перепривязка и потеря ответа регистрации', async () => {
    await call('disconnect')
    process.env.RADIST_PARTNER_API_KEY = partner
    await call('requestAccess', { kind: 'whatsapp', consent: true })
    key = randomUUID()
    await activate()
    await start('whatsapp', 409)
    await call('disconnect')
    const other = String(new mongoose.Types.ObjectId())
    actor = { _id: other, tenantId: other, role: 'dev' }
    await Users.create({ ...actor, phone: '79990000002', tariffId: tariff._id })
    process.env.RADIST_CLIENT_API_KEY = key
    await call('connect', { apiKey: key, companyId: 83 }, 403)
    delete process.env.RADIST_CLIENT_API_KEY
    for (const companyId of [82, 99, 208055])
      await call('connect', { apiKey: key, companyId }, 403)
    process.env.RADIST_PARTNER_API_KEY = partner
    mode = 'lost'
    await call('register', contacts, 409)
    await call('register', contacts, 409)
    assert.equal(registrations, 3)
    assert.equal(answers, 4)
    assert.deepEqual(failures, [])
    for (const { name } of await db.listCollections().toArray())
      if (name.startsWith('radist')) safe(await db.collection(name).find().toArray())
  })
})
