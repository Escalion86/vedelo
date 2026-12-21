const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const phone = '+79001234567'
const otherPhone = '+79007654321'
const cfg = { _id: '000000000000000000000001', companyId: 7 }
const owner = { _id: cfg._id, role: 'dev' }
const context = { tenantId: cfg._id, user: owner, session: { user: owner } }
const source = (kind, id = 1) => ({ kind, id, active: true, rules: { history: true } })
const chat = (fields = {}) => ({ chat_id: 21, source_chat_id: '12345', phone, ...fields })

async function loadIdentity(mocks = {}) {
  return createLoader({
    '@helpers/constants': { DEFAULT_USERS_NOTIFICATIONS: {} },
    '@server/getUserTariffAccess': async () => ({ user: owner, allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true }),
    './radistApi': {}, './radistMessages': {}, './radistRouting': {},
    '@server/messengerState': {},
    ...mocks,
  })
}

test('Поиск истории повторяется для нового поля канала, даже если общий номер уже был', async () => {
  const { load } = await loadIdentity()
  const { newRadistPhones } = load('server/radistClientHistory.js')
  const before = { phone: 79001234567 }
  for (const change of [{ telegramPhone: 89001234567 }, { whatsapp: 9001234567 }, { max: '8 (900) 123-45-67' }]) {
    const after = { ...before, ...change }
    assert.deepEqual(newRadistPhones(after, before), [phone])
    assert.deepEqual(newRadistPhones({ ...after, firstName: 'Другое имя' }, after), [])
  }
  assert.deepEqual(newRadistPhones({ ...before, max: 'https://max.ru/id79001234567' }, before), [])
  assert.deepEqual(newRadistPhones({ ...before, telegramPhone: 79001234567, telegramPhoneUnavailable: true }, before), [])
})

test('Радист: точный поиск и проверка конфликтов на отдельной MongoDB', { skip: !process.env.MESSENGER_TEST_MONGOD, timeout: 60000 }, async (t) => {
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const telegram = source('telegram')
  const whatsapp = source('whatsapp', 2)
  const sources = [telegram, whatsapp]
  const suggestions = [chat({ connection_id: 1, phone: undefined }), chat({ connection_id: 2, chat_id: 22 })]
  const imported = []
  const { load } = await loadIdentity({
    '@server/messengerState': { withThread: async (_tenant, _provider, _key, fn) => fn() },
    './radistApi': {
      configs: () => ({ findOne: async () => ({ ...cfg, sources }), updateOne: async () => ({ modifiedCount: 1 }) }),
      api: async (_cfg, path) => {
        assert.equal(path, `contacts/?${new URLSearchParams({ phone })}`)
        return { count: 1, total_count: 1, items: [{ phones: [{ value: phone }], chats: suggestions.map((row) => ({ ...row, phone })) }] }
      },
      sourceFor: (config, id) => config.sources.find((s) => s.id === id),
      positive: (value) => Number.isInteger(value) && value > 0,
      verifyChat: async (_cfg, _source, id) => suggestions.find((row) => row.chat_id === id),
    },
    './radistMessages': {
      syncRecent: async (_cfg, _source, _thread, { commitVerified }) => commitVerified(async (_currentSource, thread) => {
        imported.push(thread.chatId)
        return { hasMore: false, added: 0, changed: false }
      }),
      threadKey: (...args) => args.join(':'),
    },
    './radistRouting': { directConflict: () => false, directSettings: async () => ({}) },
  })
  const Clients = load('models/Clients.js').default
  const Threads = load('models/RadistConversations.js').default
  const { resolveRadistPeer } = load('server/radistContacts.js')
  const { discoverRadistClientHistory } = load('server/radistClientHistory.js')
  const add = (data) => Clients.create({ tenantId: cfg._id, firstName: 'Одинаковое имя', ...data })
  const reset = async () => { await Clients.deleteMany({}); await Threads.deleteMany({}) }
  const check = (kind, fields) => resolveRadistPeer(cfg, source(kind), chat(fields))
  const checkClient = (peer, client) => assert.equal(String(peer.clientId), String(client._id))

  await t.test('МАКС: канонический и российские варианты, не ссылка и не соседний номер', async () => {
    const client = await add({ max: phone, phone: 79007654321 })
    await add({ max: 'https://max.ru/id79001234567' })
    for (const max of [phone, '79001234567', '8 (900) 123-45-67', '900 123-45-67']) {
      await Clients.updateOne({ _id: client._id }, { max })
      checkClient(await check('max_personal'), client)
    }
    const peer = await check('max_personal', { phone: '+79001234568' })
    assert.equal(peer.clientId, undefined)
    assert.equal(peer.conflict, undefined)
  })

  await t.test('Чужое пространство, архив и недоступный номер не совпадают; каналы разделены', async () => {
    await reset()
    await add({ tenantId: '000000000000000000000002', phone: 79001234567 })
    await add({ archive: true, phone: 79001234567 })
    const client = await add({ whatsapp: 89001234567, telegramPhone: 79001234567, telegramPhoneUnavailable: true })
    checkClient(await check('whatsapp'), client)
    for (const kind of ['telegram', 'max_personal', 'vk_direct', 'avito']) {
      assert.equal((await check(kind)).clientId, undefined)
    }
    await Clients.updateOne({ _id: client._id }, { phone: 9001234567, telegramPhone: 79007654321, telegramPhoneUnavailable: false })
    for (const kind of ['telegram', 'max_personal', 'vk_direct', 'avito', 'whatsapp']) checkClient(await check(kind), client)
    checkClient(await check('telegram', { phone: otherPhone }), client)
    await Clients.updateOne({ _id: client._id }, { telegramPhoneUnavailable: true })
    assert.equal((await check('telegram')).clientId, undefined)
    checkClient(await check('whatsapp'), client)
    await add({ whatsapp: 79001234567 })
    assert.equal((await check('whatsapp')).conflict, true)
  })

  await t.test('Противоречащие номер, идентификатор и имя пользователя не связывают; явная привязка остаётся', async () => {
    await reset()
    const byId = await add({ telegramUserId: '12345', telegram: 'test_user', phone: 79007654321 })
    assert.equal((await check('telegram')).conflict, true)
    const byPhone = await add({ phone: 79001234567, telegramUserId: '54321' })
    assert.equal((await check('telegram')).conflict, true)
    assert.equal((await check('telegram', { source_chat_id: '99999' })).conflict, true)
    assert.equal((await check('telegram', { phone: otherPhone, username: 'other_user' })).conflict, true)
    checkClient(await check('telegram', { phone: otherPhone, username: 'TEST_USER' }), byId)
    await Threads.create({ tenantId: cfg._id, companyId: cfg.companyId, connectionId: 1, threadKey: 'explicit', kind: 'telegram', chatId: 21, sourceChatId: '12345', clientId: byPhone._id, status: 'open' })
    checkClient(await check('telegram'), byPhone)
    await Threads.updateOne({ threadKey: 'explicit' }, { status: 'private' })
    assert.equal((await check('telegram')).excluded, true)
  })

  await t.test('История: конфликт идентификатора запрещает импорт, чужой канал не блокирует верный', async () => {
    await reset()
    const client = await add({ telegramPhone: 79001234567 })
    const conflict = await add({ telegramUserId: '12345' })
    await add({ whatsapp: 79001234567 })
    await discoverRadistClientHistory(context, client._id, [phone])
    assert.deepEqual(imported, [])
    assert.equal(await Threads.countDocuments({}), 0)
    await Clients.deleteOne({ _id: conflict._id })
    await discoverRadistClientHistory(context, client._id, [phone])
    assert.deepEqual(imported, [21])
    const threads = await Threads.find({}).lean()
    assert.equal(threads.length, 1)
    checkClient(threads[0], client)
  })
})
