const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('Действующая компания Радиста: обращение не даёт прав на номер', async (t) => {
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const db = mongoose.connection.db
  const regs = db.collection('radistRegistrations')
  const owners = db.collection('radistCompanyOwners')
  const configs = db.collection('radistIntegrations')
  const account = (role) => ({ _id: String(new mongoose.Types.ObjectId()), role })
  const operator = account('dev'), first = account('user'), second = account('user')
  Object.assign(process.env, {
    MONGODB_URI: `mongodb://127.0.0.1:${mongoose.connection.port}/vedelo_test`,
    MONGODB_DBNAME: 'vedelo_test', RADIST_ENCRYPTION_KEY: randomUUID(),
    RADIST_PARTNER_API_KEY: randomUUID(), RADIST_PARTNER_COMPANY_ID: '99',
    RADIST_OPERATOR_TENANT_ID: operator._id,
  })
  let actor = first, calls = 0, wrong = false
  const pushes = []
  const { load } = await createLoader({
    'next-auth': { getServerSession: async () => ({ user: actor }) },
    '../app/api/auth/[...nextauth]/_options': {},
    '@server/multiChannelPush': { sendMultiChannelPushToTenant: async (item) => pushes.push(item) },
  })
  const Users = load('models/Users.js').default
  const Tariffs = load('models/Tariffs.js').default
  const tariff = await Tariffs.create({ title: 'Тест', allowAvitoIntegration: true,
    allowTelegramIntegration: true, allowVkIntegration: true })
  for (const [i, user] of [operator, first, second].entries())
    await Users.create({ ...user, phone: `7999000010${i}`, tariffId: tariff._id })
  const api = load('app/api/integrations/radist/route.js')
  const admin = load('app/api/admin/radist-requests/route.js')
  const key = randomUUID()
  const original = global.fetch
  t.after(() => { global.fetch = original })
  global.fetch = async (url, opts) => {
    calls++
    const path = url.split('/v2/')[1]
    if (path === 'companies/82/telegram/init' && opts.method === 'POST')
      return Response.json({ session_id: randomUUID(), status: 'waiting_for_password' })
    assert.equal(opts.method, 'GET')
    if (path === 'users/me') return Response.json({ companies: wrong ? [82, 83] : [82] })
    if (path === 'companies/82') return Response.json({ id: 82, is_partner: false })
    if (path === 'companies/82/connections/') return Response.json({ connections: [], count: 0 })
    if (['companies/82/messaging/chats/sources/', 'companies/82/webhooks/'].includes(path)) return Response.json([])
    throw Error('Лишний вызов')
  }
  async function call(route, body, status = 200) {
    const req = new Request('https://cabinet.test/api/' + (route === api ? 'integrations/radist' : 'admin/radist-requests'), {
      method: body ? 'POST' : 'GET', headers: { origin: 'https://cabinet.test', 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
    })
    const res = await (body ? route.POST(req) : route.GET(req))
    assert.match(res.headers.get('cache-control'), /no-store/)
    const out = await res.json()
    assert.ok(!JSON.stringify(out).includes(key))
    if (status === 'race') return res.status
    assert.equal(res.status, status, out.error?.message || 'Неожиданный успех запроса')
    return out.data
  }
  const own = (...args) => call(api, ...args)
  const queue = (...args) => call(admin, ...args)
  const preview = { action: 'previewExisting', kind: 'telegram', companyId: 82 }
  const partner = { fullName: 'Тестовым Партнёром', partnerName: 'Тест', promoCode: 'TEST-1' }
  const save = { action: 'savePartner', ...partner }
  delete process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS
  await own(preview, 403)
  process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS = '1'
  assert.equal((await own()).wizard.canLinkExisting, false)
  await queue(save, 403)
  actor = operator
  assert.equal((await queue()).partner, null)
  Object.assign(process.env, { RADIST_PARTNER_FULL_NAME: partner.fullName,
    RADIST_PARTNER_NAME: partner.partnerName, RADIST_PARTNER_PROMO_CODE: partner.promoCode })
  assert.deepEqual((await queue()).partner, partner)
  for (const patch of [{ fullName: 'Имя\nТекст' }, { partnerName: '<тег>' }, { promoCode: 'а'.repeat(500) }, { tenantId: first._id }])
    await queue({ ...save, ...patch }, 400)
  actor = first
  for (const companyId of [99, -1, 0, '82', 1.5, Number.MAX_SAFE_INTEGER + 1, { $ne: 1 }])
    await own({ ...preview, companyId }, 400)
  const link = (reference) => ({ ...preview, action: 'linkExisting', consent: true, reference })
  await t.test('Предпросмотр и отправка соблюдают верхнюю границу номера', async () => {
    const { reference } = await own({ ...preview, companyId: 2147483647 })
    await own({ ...preview, companyId: 2147483648 }, 400)
    await own({ ...link(reference), companyId: 2147483648 }, 400)
  })
  const { claimCompany } = load('server/radistOwnership.js')
  await t.test('Нельзя резервировать номер за пределами диапазона', async (sub) => {
    sub.after(() => owners.deleteOne({ _id: 2147483648, tenantId: first._id }))
    await assert.rejects(claimCompany(first._id, 2147483648), { status: 403 })
  })
  const old = await own(preview)
  assert.ok((await own()).wizard.canLinkExisting)
  assert.ok(!JSON.stringify(await own()).includes(old.reference))
  actor = operator
  const changed = { ...partner, promoCode: 'TEST-2' }
  assert.deepEqual(await queue({ ...save, ...changed }), { saved: true })
  assert.deepEqual((await queue()).partner, changed)
  actor = first
  await own(link(old.reference), 409)
  const { message, reference } = await own(preview)
  assert.ok(/^[a-f0-9]{12}$/.test(reference))
  assert.ok(message.includes(`ID 82.\n\nПодтверждаю`) && message.includes(`Промокод: TEST-2\nКод заявки: ${reference}`))
  assert.equal(await regs.countDocuments(), 0)
  assert.equal(await db.collection('radistRequests').countDocuments(), 0)
  actor = second
  await own(link(reference), 409)
  actor = first
  await own({ ...link(reference), companyId: 83 }, 409)
  await own({ ...link(reference), kind: 'whatsapp' }, 409)
  await own({ ...link(reference), consent: false }, 400)
  await own({ ...link(reference), tenantId: second._id }, 400)
  await Promise.all([own(link(reference)), own(link(reference))])
  assert.equal(pushes.length, 1)
  assert.equal((await own()).wizard.state, 'linking')
  assert.equal((await regs.findOne({ _id: first._id })).companyId, undefined)
  const again = { action: 'requestAccess', kind: 'telegram', consent: true }
  await own(again, 409)
  await own({ action: 'register', kind: 'telegram', consent: true, name: 'Пробный Клиент',
    companyName: 'Тест', phone: '+79990000001', email: 'pilot@example.test' }, 409)
  actor = operator
  const [row] = (await queue()).requests
  assert.equal(row.existing, true)
  assert.equal(row.companyId, 82)
  const activate = { id: row.id, apiKey: key }
  await queue(activate, 409)
  const review = { action: 'decision', id: row.id, from: 'linking', state: 'review' }
  assert.deepEqual(await queue(review), { updated: true })
  await queue(review, 409)
  const wait = { ...review, from: 'review', state: 'waiting' }
  await queue(wait, 400)
  await queue({ ...wait, reference: old.reference }, 422)
  const reject = { ...wait, state: 'rejected', reason: 'ownership' }
  await queue({ ...reject, reason: 'иное' }, 400)
  await queue(reject)
  assert.equal((await queue()).completed[0].reason, 'ownership')
  actor = first
  const rejected = (await own()).wizard
  assert.equal(rejected.reason, 'ownership')
  assert.equal(rejected.canLinkExisting, true)
  await own(link(reference), 409)
  const fresh = await own(preview)
  await own(link(fresh.reference))
  actor = second
  const next = await own(preview)
  await own(link(next.reference))
  actor = operator
  await queue(review, 409)
  const list = await queue()
  assert.equal(list.completed.length, 0)
  assert.equal(list.requests.length, 2)
  for (const secret of [reference, fresh.reference, next.reference, first._id, second._id])
    assert.ok(!JSON.stringify([list, pushes]).includes(secret))
  const idFor = async (user) => (await regs.findOne({ _id: user._id })).requestId
  const id = await idFor(first), other = await idFor(second)
  const approve = { ...wait, id, from: 'linking', reference: fresh.reference }
  await queue({ ...approve, id: other }, 422)
  await queue(approve)
  await queue({ ...approve, id: other, reference: next.reference })
  assert.equal(calls, 0)
  await t.test('Активация отсекает завышенный номер до запроса к Радисту', async () => {
    const scope = { _id: first._id, requestId: id }
    await regs.updateOne(scope, { $set: { proposedId: 2147483648 } })
    try { await queue({ ...activate, id }, 409) }
    finally {
      await regs.updateOne(scope, { $set: { proposedId: 82 } })
      assert.equal(calls, 0)
    }
  })
  process.env.RADIST_CLIENT_COMPANY_ID = '82'
  process.env.RADIST_CLIENT_TENANT_ID = second._id
  process.env.RADIST_CLIENT_API_KEY = randomUUID()
  await assert.rejects(claimCompany(first._id, 82), { status: 403 })
  const beforeDenied = calls
  await queue({ ...activate, id }, 422)
  assert.equal(calls, beforeDenied)
  delete process.env.RADIST_CLIENT_COMPANY_ID
  delete process.env.RADIST_CLIENT_TENANT_ID
  delete process.env.RADIST_CLIENT_API_KEY
  wrong = true
  await queue({ ...activate, id }, 422)
  wrong = false
  assert.equal(await owners.countDocuments(), 0)
  // Потеря ответа Mongo после фактического резерва, до записи подключения.
  const proto = Object.getPrototypeOf(owners)
  const update = proto.updateOne
  proto.updateOne = async function (...args) {
    const result = await update.apply(this, args)
    if (this.collectionName === 'radistCompanyOwners') throw Error('Обрыв')
    return result
  }
  try { await queue({ ...activate, id }, 500) } finally { proto.updateOne = update }
  assert.ok(await owners.findOne({ _id: 82, tenantId: first._id }))
  assert.equal(await configs.countDocuments(), 0)
  await queue({ ...reject, id, from: 'waiting' }, 409)
  await queue({ ...activate, id: other }, 409)
  const race = await Promise.all([1, 2].map(() => queue({ ...activate, id }, 'race')))
  assert.deepEqual(race.sort(), [200, 409])
  assert.equal((await queue()).completed[0].state, 'active')
  await queue({ ...reject, id: other, from: 'waiting' })
  actor = first
  assert.equal((await own()).wizard.state, 'ready')
  process.env.RADIST_CLIENT_COMPANY_ID = '82'
  process.env.RADIST_CLIENT_TENANT_ID = second._id
  process.env.RADIST_CLIENT_API_KEY = randomUUID()
  const resume = async () => {
    const start = await own({ action: 'qrStart', kind: 'telegram', confirmed: true })
    assert.ok(start.wizard.session?.id)
    assert.ok((await own({ action: 'qrResume' })).wizard.session?.id === start.wizard.session.id)
  }
  await t.test('Смена назначения не блокирует возобновление входа владельца', resume)
  assert.equal((await own({ action: 'disconnect' })).wizard.state, 'disconnected')
  assert.equal(await configs.countDocuments({ _id: first._id }), 0)
  await assert.rejects(claimCompany(second._id, 82), { status: 403 })
  assert.ok(await owners.findOne({ _id: 82, tenantId: first._id }))
  await own(preview, 409)
  await own(again)
  actor = operator
  const after = await queue()
  assert.equal(after.completed.length, 1)
  assert.equal(after.completed[0].state, 'rejected')
  const [retry] = after.requests
  assert.equal(retry.existing, undefined)
  await queue({ ...reject, id: retry.id, from: 'waiting' }, 409)
  await queue({ ...activate, id: retry.id }, 422)
  await queue({ id: retry.id, apiKey: process.env.RADIST_CLIENT_API_KEY }, 422)
  const retryKey = randomUUID()
  const reconnect = { id: retry.id, apiKey: retryKey }
  const insert = proto.insertOne
  proto.insertOne = async function (...args) {
    const result = await insert.apply(this, args)
    if (this.collectionName === 'radistIntegrations') throw Error('Ответ потерян')
    return result
  }
  try { await queue(reconnect, 500) } finally { proto.insertOne = insert }
  await queue(reconnect, 409)
  const final = await queue()
  assert.equal(final.requests.length, 0)
  assert.equal(final.completed.find((r) => r.id === retry.id).state, 'active')
  assert.ok(!JSON.stringify(final).includes(retryKey))
  actor = first
  assert.equal((await own()).wizard.state, 'ready')
  actor = second
  assert.equal((await own()).wizard.state, 'rejected')
  assert.equal(await configs.countDocuments({ _id: second._id }), 0)
  actor = first
  await resume()
  await t.test('Отключение старого подключения создаёт несменяемый резерв', async () => {
    const scope = { _id: first._id }
    await configs.updateOne(scope, { $unset: { requestId: '', fingerprint: '' } })
    await regs.replaceOne(scope, { ...scope, companyId: 82 })
    await owners.deleteOne({ _id: 82, tenantId: first._id })
    assert.equal((await own({ action: 'disconnect' })).wizard.state, 'disconnected')
    assert.equal(await configs.countDocuments(scope), 0)
    assert.ok(await owners.findOne({ _id: 82, tenantId: first._id }))
    await assert.rejects(claimCompany(second._id, 82), { status: 403 })
    assert.equal((await own(again)).wizard.state, 'waiting')
  })
})
