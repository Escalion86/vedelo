const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID, randomBytes } = require('node:crypto')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const oid = () => String(new mongoose.Types.ObjectId())

test('Радист: маршруты первого сообщения, разбора и переключения', { skip: !process.env.MESSENGER_TEST_MONGOD, timeout: 60000 }, async (t) => {
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const tenantId = oid(), owner = { tenantId, _id: tenantId, role: 'dev' }
  let actor = owner
  const context = async () => ({ tenantId: actor.tenantId, user: actor, session: { user: actor } })
  const notifications = [], scheduled = [], requests = [], hooks = new Map()
  process.env.RADIST_ENCRYPTION_KEY = randomBytes(32).toString('base64')
  process.env.RADIST_PUBLIC_ORIGIN = 'https://cabinet.test'
  const { load } = await createLoader({
    'next/server': { ...require('next/server'), after: (fn) => scheduled.push(fn) },
    '@server/getRequestContext': context,
    '@server/getTenantContext': context,
    '@server/integrationAccess': { hasIntegrationAccess: (_, p) => p === 'avito' || p === 'telegram', getIntegrationAccessError: () => 'Закрыто' },
    '@server/dbConnect': async () => {},
    './dbConnect': async () => {},
    '@server/activityHistory': { recordActivityHistory: async () => {} },
    '@server/pushNotifications': { sendPushToTenant: async (item) => notifications.push(item) },
    '@server/messengerPush': { notifyIncomingClientMessage: async () => {} },
    '@server/telegramBusiness': { isTelegramReplyWindowOpen: () => true },
    '@server/telegramConversationReply': { sendTelegramConversationReply: () => assert.fail('Прямой ответ вызван') },
    '@helpers/constants': { DEFAULT_USERS_NOTIFICATIONS: {}, DEFAULT_GOOGLE_CALENDAR_REMINDERS: { overrides: [] } },
    '@models/Calls': {},
  })
  const routes = load('app/api/integrations/radist/route.js')
  const hookRoute = load('app/api/integrations/radist/webhook/route.js')
  const messenger = load('app/api/clients/[id]/messenger/route.js')
  const summary = load('app/api/clients/messenger-summary/route.js')
  const clientsApi = load('app/api/clients/route.js')
  const { createOrUpdateAvitoLead } = load('server/avito.js')
  const Clients = load('models/Clients.js').default
  const Events = load('models/Events.js').default
  const Conversations = load('models/RadistConversations.js').default
  const Messages = load('models/RadistMessages.js').default
  const Users = load('models/Users.js').default
  const Tariffs = load('models/Tariffs.js').default
  const tariff = await Tariffs.create({ title: 'Тестовый тариф', allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true })
  await Users.create({ ...owner, tariffId: tariff._id })
  const { discoverRadistClientHistory } = load('server/radistClientHistory.js')
  const { configs } = load('server/radistApi.js')
  const Avito = load('models/AvitoConversations.js').default
  const SiteSettings = load('models/SiteSettings.js').default
  const site = await SiteSettings.create({ tenantId, custom: { avitoEnabled: true, avitoUserId: '701' } })
  const request = (body, headers = {}, query = '') => new Request('https://cabinet.test/api/' + query,
    body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) })
  const call = (action, input = {}) => routes.POST(request({ action, ...input }))
  const ok = async (result) => {
    const response = await result
    const output = await response.json()
    assert.equal(response.ok, true, JSON.stringify(output))
    return output.data
  }
  const phone = '+79000000011', secondPhone = '+79000000022'
  const privateChat = (connection_id, chat_id, source_chat_id, more = {}) => ({ connection_id, chat_id, source_chat_id, is_group: false, name: 'Тестовый контакт', ...more })
  const chats = new Map([
    [31, privateChat(11, 31, '31000', { phone })],
    [32, privateChat(11, 32, '32000')],
    [33, privateChat(11, 33, '33000', { phone: secondPhone })],
    [34, privateChat(13, 34, 'avito-peer')],
  ])
  const sources = [
    { connection_id: 11, type: 'max_personal', name: 'Личный', create_chat: { with_phone: true, with_username: true, with_chat_id: true } },
    { connection_id: 12, type: 'max_personal', name: 'Рабочий' },
    { connection_id: 13, type: 'avito', name: 'Магазин', create_chat: { with_phone: true } },
    { connection_id: 14, type: 'avito', name: 'Второе подключение' },
    { connection_id: 15, type: 'telegram', name: 'Личный' },
    { connection_id: 16, type: 'telegram', name: 'Второе подключение' },
    { connection_id: 17, type: 'avito', name: 'Дубликат магазина' },
    { connection_id: 18, type: 'whatsapp', name: 'Тестовый' },
    { connection_id: 19, type: 'vk_direct', name: 'Тестовый' },
  ]
  const history = new Map()
  const contactLookup = new Map()
  const idLookup = new Map()
  let historyGate, contactGate, chatGate
  const msg = (chatId, { direction = 'inbound', offset = 0 } = {}) => ({
    chat_id: chats.get(chatId).source_chat_id, message_id: randomUUID(),
    direction, message_type: 'text', text: { text: 'Тестовый текст' }, created_at: new Date(Date.now() + offset).toISOString(),
  })
  let moveChat = false, loseSend = false, avitoAccount = 701, failHook = false
  const oldFetch = global.fetch
  t.after(() => { global.fetch = oldFetch })
  global.fetch = async (url, { method, body }) => {
    const uri = new URL(url)
    assert.equal(uri.origin, 'https://api.radist.online')
    const path = uri.pathname.replace('/v2/companies/7/', '')
    const payload = body && JSON.parse(body)
    requests.push({ path, method, payload, query: Object.fromEntries(uri.searchParams) })
    if (path === '/v2/companies/7') return Response.json({ id: 7, is_partner: false })
    if (path === '/v2/users/me') return Response.json({ companies: [7] })
    if (path === 'messaging/chats/sources/') return Response.json(sources)
    if (path === 'connections/13') return Response.json({ id: 13, type: 'avito', params: { user_id: avitoAccount } })
    if (['connections/14', 'connections/17'].includes(path)) return Response.json({ id: Number(path.split('/').at(-1)), type: 'avito', params: { user_id: 702 } })
    if (['connections/15', 'connections/16'].includes(path)) return Response.json({ id: Number(path.split('/').at(-1)), type: 'telegram', params: { user_id: 702 } })
    if (path === 'webhooks/' && method === 'POST') {
      const row = { ...payload, id: randomUUID() }
      hooks.set(row.connection_id, row)
      return Response.json({ ...row, secret: undefined })
    }
    if (path === 'webhooks/') return Response.json([...hooks.values()].map((h) => ({ ...h, secret: undefined, has_secret: !failHook })))
    if (path.startsWith('webhooks/') && method === 'DELETE') {
      for (const [source, hook] of hooks) if (path.endsWith(hook.id)) hooks.delete(source)
      return new Response(null, { status: 204 })
    }
    if (path === 'messaging/chats/' && method === 'POST') {
      assert.deepEqual(payload, { connection_id: 11, phone })
      return Response.json({ created_chat: false, created_contact: false, chat_id: 31, contact_id: 55 })
    }
    if (path === 'messaging/chats/by_source/') {
      assert.equal(method, 'GET')
      const source = Number(uri.searchParams.get('connection_id'))
      const peer = uri.searchParams.get('source_chat_id')
      const chat = idLookup.get(`${source}:${peer}`) || [...chats.values()].find((row) => row.connection_id === source && row.source_chat_id === peer)
      return Response.json(chat || {}, { status: chat ? 200 : 404 })
    }
    if (path.startsWith('messaging/chats/')) {
      const chat = chats.get(Number(path.split('/').at(-1)))
      if (await chatGate?.(chat?.chat_id) === false) return Response.json({}, { status: 502 })
      return Response.json(moveChat && chat?.chat_id === 31 ? { ...chat, connection_id: 12 } : chat || {}, { status: chat ? 200 : 404 })
    }
    if (path === 'contacts/') {
      const lookupPhone = uri.searchParams.get('phone')
      await contactGate?.(lookupPhone)
      if (contactLookup.has(lookupPhone)) {
        const found = contactLookup.get(lookupPhone)
        return Response.json(Array.isArray(found) ? { count: found.length, total_count: found.length, items: found } : {
          count: 1, total_count: 1, items: [{ phones: [{ value: lookupPhone }], chats: [found] }],
        })
      }
      assert.deepEqual(Object.fromEntries(uri.searchParams), { phone: secondPhone })
      return Response.json({ count: 1, total_count: 1, items: [{ phones: [{ value: secondPhone }], chats: [chats.get(33)] }] })
    }
    if (path === 'messaging/messages/' && method === 'GET') {
      const until = uri.searchParams.get('until')
      assert.equal(uri.searchParams.get('limit'), '20')
      const chatId = Number(uri.searchParams.get('chat_id'))
      if (await historyGate?.(chatId) === false) return Response.json({}, { status: 502 })
      return Response.json((history.get(chatId) || [])
        .filter((row) => !until || row.created_at < until).slice(0, 20))
    }
    if (path === 'messaging/messages/' && method === 'POST') {
      if (loseSend) throw Error('Имитация обрыва')
      return Response.json({ chat: { id: payload.chat_id, is_group: false }, message: msg(payload.chat_id, { direction: 'outbound' }) })
    }
    assert.fail(`Непредусмотренный маршрут ${method} ${path}`)
  }
  const deliver = (source, chatId, message) => hookRoute.POST(request({ company_id: 7, event_type: 'messages.create',
    event: { connection_id: source, chat_id: chatId, message } }, { 'X-Radist-Webhook-Secret': hooks.get(source).secret }))
  const card = (clientId) => messenger.GET(request(), { params: { id: String(clientId) } })
  const sends = () => requests.filter((r) => r.path === 'messaging/messages/' && r.method === 'POST').length
  await ok(call('connect', { apiKey: randomBytes(24).toString('hex') }))
  await ok(call('enable', { source: 11, rules: { preset: 'personal', autoLead: true, notify: 'unknown' } }))
  await ok(call('enable', { source: 12, rules: { preset: 'work' } }))

  await t.test('Отзыв каждого права закрывает API и приём без изменения прямых каналов', async () => {
    await SiteSettings.updateOne({ _id: site._id }, { $set: { 'custom.avitoEnabled': false, 'custom.telegramBusinessEnabled': false } })
    const before = await SiteSettings.findById(site._id).lean()
    const count = await Messages.countDocuments({ tenantId })
    const pushCount = notifications.length
    await Users.updateOne({ _id: tenantId }, { $set: { role: 'user' } })
    actor = { ...owner, role: 'user' }
    try {
      assert.equal((await routes.GET()).status, 403)
      assert.equal((await call('inbox')).status, 403)
      await deliver(11, 31, msg(31))
      assert.equal(await Messages.countDocuments({ tenantId }), count)
      assert.equal(notifications.length, pushCount)
    } finally {
      actor = owner
      await Users.updateOne({ _id: tenantId }, { $set: { role: 'dev' } })
    }
    for (const permission of ['allowAvitoIntegration', 'allowTelegramIntegration', 'allowVkIntegration']) {
      await Tariffs.updateOne({ _id: tariff._id }, { $set: { [permission]: false } })
      assert.equal((await routes.GET()).status, 403)
      assert.equal((await call('inbox')).status, 403)
      await deliver(11, 31, msg(31))
      assert.equal(await Messages.countDocuments({ tenantId }), count)
      assert.equal(notifications.length, pushCount)
      await Tariffs.updateOne({ _id: tariff._id }, { $set: { [permission]: true } })
      await ok(routes.GET())
      assert.deepEqual(await SiteSettings.findById(site._id).lean(), before)
    }
    await SiteSettings.updateOne({ _id: site._id }, { $set: { 'custom.avitoEnabled': true } })
  })

  await t.test('Серверные цели, запись намерения, отказ при изменении источника и неизвестном результате', async () => {
    const client = await Clients.create({ tenantId, firstName: 'Клиент', phone: Number(phone.slice(1)) })
    const clientId = String(client._id)
    const n = requests.length
    const dto = await ok(card(clientId))
    assert.equal(requests.length, n)
    const [max, other] = dto.radistSources
    assert.equal(max.label, 'МАКС · Личный')
    assert.deepEqual(other.targets, [])
    const args = { source: 11, clientId, text: 'Первое', requestId: randomUUID(), target: max.targets[0].key }
    assert.equal((await call('start', { ...args, target: phone })).status, 409)
    moveChat = true
    assert.equal((await call('start', { ...args, requestId: randomUUID() })).status, 409)
    assert.equal(sends(), 0)
    moveChat = false
    const results = await Promise.all([ok(call('start', args)), ok(call('start', args))])
    assert.equal(results[0].threadId, results[1].threadId)
    assert.equal(sends(), 1)
    loseSend = true
    const attempt = { ...args, requestId: randomUUID() }
    assert.equal((await call('start', attempt)).status, 409)
    loseSend = false
    assert.equal((await call('start', attempt)).status, 409)
    assert.equal(sends(), 2)
    await Clients.updateOne({ tenantId, _id: clientId }, { $set: { phone: 79000000099 } })
    assert.equal((await call('start', { ...args, requestId: randomUUID() })).status, 409)
  })

  await t.test('Автозаявка без карточки, повтор, получатель уведомления, привязка и личное исключение', async () => {
    const text = msg(32)
    assert.deepEqual((await Promise.all([deliver(11, 32, text), deliver(11, 32, text)])).map((r) => r.status), [200, 200])
    const inbox = await ok(call('inbox'))
    assert.equal(inbox.threads.length, 1)
    const thread = inbox.threads[0]
    assert.equal(thread.unreadCount, 1)
    assert.equal((await ok(summary.GET(request()))).radistUnassignedCount, 1)
    assert.equal(await Events.countDocuments({ tenantId, clientId: null, status: 'draft' }), 1)
    assert.equal(notifications.length, 1)
    assert.equal(String(notifications[0].userId), tenantId)
    assert.ok(!JSON.stringify(notifications).includes(text.text.text))
    actor = { ...owner, role: 'admin' }
    assert.equal((await call('inbox')).status, 403)
    assert.equal((await ok(summary.GET(request()))).radistUnassignedCount, 0)
    actor = owner
    const unrelated = await Clients.create({ tenantId: oid(), firstName: 'Другая организация' })
    assert.equal((await call('bind', { id: thread.id, clientId: String(unrelated._id) })).status, 400)
    const bound = await ok(call('bind', { id: thread.id, createClient: true }))
    assert.equal(await Events.countDocuments({ tenantId, clientId: bound.clientId, status: 'draft' }), 1)
    assert.equal((await ok(card(bound.clientId))).messages.length, 1)
    await ok(call('private', { id: thread.id }))
    assert.equal((await ok(card(bound.clientId))).messages.length, 0)
    await deliver(11, 32, msg(32))
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread.id }), 1)
    assert.equal(notifications.length, 1)
  })

  await t.test('Точный поиск после сохранения и более ранняя история без непрочитанных', async () => {
    history.set(33, Array.from({ length: 25 }, (_, i) => msg(33, { offset: -(i + 1) * 1000 })))
    const saved = await ok(clientsApi.POST(request({ firstName: 'Новый', phone: Number(secondPhone.slice(1)) })))
    assert.equal(scheduled.length, 1)
    assert.equal((await ok(card(saved._id))).messages.length, 0)
    await scheduled.shift()()
    const dto = await ok(card(saved._id))
    assert.equal(dto.messages.length, 20)
    assert.equal(dto.conversations[0].canLoadMore, true)
    const id = dto.conversations[0]._id
    assert.deepEqual(await ok(call('older', { id })), { hasMore: false, added: 5 })
    assert.deepEqual(await ok(call('older', { id })), { hasMore: false, added: 0 })
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: id, unread: true }), 0)
    assert.equal((await ok(card(saved._id))).messages.length, 25)
  })

  await t.test('Переключается только подтверждённый аккаунт Авито; старый чат доступен по заявке', async () => {
    const client = await Clients.create({ tenantId, firstName: 'Покупатель' })
    const eventId = oid()
    const direct = await Avito.create({ tenantId, clientId: client._id, eventId, avitoChatId: 'avito-peer', avitoAccountId: '701' })
    assert.equal((await call('enable', { source: 13, rules: { preset: 'personal' } })).status, 409)
    failHook = true
    assert.equal((await call('enable', { source: 13, rules: { preset: 'personal' }, switchDirect: true })).status, 409)
    assert.equal((await ok(card(client._id))).conversations[0].archived, undefined)
    failHook = false
    const state = await ok(call('enable', { source: 13, rules: { preset: 'personal' }, switchDirect: true }))
    assert.equal(state.sources.find((s) => s.id === 13).switched, true)
    const snapshot = await ok(card(client._id))
    assert.equal(snapshot.conversations[0].archived, true)
    assert.equal(snapshot.conversations[0].canReply, false)
    assert.deepEqual(snapshot.radistSources.find((s) => s.id === 13).targets, [])
    const body = { payload: { type: 'message', value: { chat_id: 'avito-peer', id: 'm-direct', user_id: 701, author_id: 50, type: 'text', content: { text: 'История' } } } }
    assert.deepEqual(await createOrUpdateAvitoLead({ tenantId, siteSettings: site, body }), { ok: true, created: false, normalized: {} })
    assert.equal((await messenger.POST(request({ provider: 'avito', conversationId: String(direct._id), text: 'Ответ' }), { params: { id: String(client._id) } })).status, 409)
    await deliver(13, 34, msg(34))
    const forEvent = await ok(messenger.GET(request(undefined, {}, `?provider=avito&eventId=${eventId}`), { params: { id: String(client._id) } }))
    assert.deepEqual(new Set(forEvent.conversations.map((c) => c.provider)), new Set(['avito', 'radist']))
    assert.equal(await Conversations.countDocuments({ tenantId, eventId, kind: 'avito' }), 1)
    avitoAccount = 702
    await ok(call('refresh'))
    assert.equal((await ok(card(client._id))).conversations.find((c) => c.provider === 'avito').archived, undefined)
    assert.equal((await call('enable', { source: 13, switchDirect: true })).status, 409)
  })

  const addChat = (id) => chats.set(id, privateChat(12, id, `peer-${id}`))
  const threadFor = (chatId) => Conversations.findOne({ tenantId, connectionId: 12, chatId }).lean()
  const draftsFor = (threadId) => Events.find({ tenantId, 'clientData.lead.radistThread': String(threadId) }).lean()
  const receive = async (id, message = msg(id)) => assert.equal((await deliver(12, id, message)).status, 200)
  const failOnce = async (model, method, matches, run) => {
    const original = model[method]
    let failed = false
    model[method] = function (...args) {
      if (!failed && matches(...args)) {
        failed = true
        throw Error('Имитация сбоя записи')
      }
      return original.apply(this, args)
    }
    try { await run() } finally { model[method] = original }
    assert.equal(failed, true)
  }

  await t.test('Позднее входящее сохраняется, даже если его отправили раньше первого полученного', async () => {
    addChat(41)
    const first = msg(41), later = msg(41, { offset: 5000 })
    await receive(41, later)
    const thread = await threadFor(41)
    await receive(41, first)
    await receive(41, first)
    const rows = await Messages.find({ tenantId, conversationId: thread._id }).lean()
    assert.deepEqual(new Set(rows.map((row) => row.messageId)), new Set([first.message_id, later.message_id]))
    assert.equal((await threadFor(41)).lastMessageAt.toISOString(), later.created_at)
  })

  await t.test('Переподключение не открывает новый чат по входящему из паузы', async () => {
    addChat(42)
    await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $set: { 'sources.$.rulesSince': new Date(Date.now() - 60000) } })
    await ok(call('disable', { source: 12 }))
    const paused = msg(42, { offset: -2000 })
    await ok(call('enable', { source: 12 }))
    await receive(42, paused)
    assert.equal(await threadFor(42), null)
    await receive(42)
    assert.ok(await threadFor(42))
  })

  await t.test('Автокарточка переживает сбой записи ветки и повтор не затирает правки', async () => {
    addChat(43)
    await ok(call('rules', { source: 12, rules: { preset: 'work', autoClient: true, notify: 'none' } }))
    const incoming = msg(43), before = await Clients.distinct('_id', { tenantId })
    await failOnce(Conversations, 'create', (row) => row.chatId === 43, async () => {
      assert.equal((await deliver(12, 43, incoming)).status, 503)
    })
    const client = await Clients.findOne({ tenantId, _id: { $nin: before } }).lean()
    assert.ok(client)
    assert.equal(await Clients.countDocuments({ tenantId }), before.length + 1)
    await Clients.updateOne({ tenantId, _id: client._id }, { $set: { firstName: 'Имя после ручной правки' } })
    await receive(43, incoming)
    await receive(43, incoming)
    assert.equal(await Clients.countDocuments({ tenantId }), before.length + 1)
    assert.equal(String((await threadFor(43)).clientId), String(client._id))
    assert.equal((await Clients.findOne({ tenantId, _id: client._id }).lean()).firstName, 'Имя после ручной правки')
  })

  await t.test('Ручное подключение повторно использует карточку после сбоя записи ветки', async () => {
    addChat(48)
    const before = await Clients.distinct('_id', { tenantId })
    const input = { source: 12, chatId: 48, createClient: true }
    await failOnce(Conversations, 'create', (row) => row.chatId === 48, async () => {
      assert.equal((await call('attach', input)).status, 500)
    })
    const client = await Clients.findOne({ tenantId, _id: { $nin: before } }).lean()
    assert.ok(client)
    await ok(call('attach', input))
    assert.equal(String((await threadFor(48)).clientId), String(client._id))
    assert.equal(await Clients.countDocuments({ tenantId }), before.length + 1)
  })

  await ok(call('rules', { source: 12, rules: { preset: 'work', autoLead: true, notify: 'none' } }))
  for (const createClient of [false, true]) {
    await t.test(`Частичная привязка к ${createClient ? 'созданной' : 'выбранной'} карточке восстанавливается`, async () => {
      const client = await Clients.create({ tenantId, firstName: 'Выбранный' })
      const chatId = createClient ? 45 : 44
      addChat(chatId)
      await receive(chatId)
      const thread = await threadFor(chatId), id = String(thread._id)
      const input = { id, ...(createClient ? { createClient } : { clientId: String(client._id) }) }
      const count = await Clients.countDocuments({ tenantId })
      await failOnce(Events, 'updateOne', (scope) => String(scope._id) === String(thread.eventId), async () => {
        assert.equal((await call('bind', input)).status, 500)
      })
      const partial = await threadFor(chatId)
      assert.ok(partial.clientId)
      assert.equal((await draftsFor(id))[0].clientId, null)
      const different = await Clients.create({ tenantId, firstName: 'Другой' })
      assert.equal((await call('bind', { id, clientId: String(different._id) })).status, 409)
      assert.deepEqual(await ok(call('bind', input)), { clientId: String(partial.clientId), threadId: id })
      const [draft] = await draftsFor(id)
      assert.equal(String(draft.clientId), String(partial.clientId))
      await ok(call('bind', input))
      assert.equal((await draftsFor(id))[0].syncVersion, draft.syncVersion)
      assert.equal(await Clients.countDocuments({ tenantId }), count + 1 + Number(createClient))
      await Events.updateOne({ tenantId, _id: draft._id }, { $set: { clientId: null, description: 'Ручная правка' }, $inc: { syncVersion: 1 } })
      await ok(call('bind', input))
      const [edited] = await draftsFor(id)
      assert.equal(edited.clientId, null)
      assert.equal(edited.description, 'Ручная правка')
      assert.equal(edited.syncVersion, draft.syncVersion + 1)
    })
  }

  await t.test('Повтор после сбоя привязки созданного черновика не создаёт второй', async () => {
    addChat(46)
    const incoming = msg(46)
    await failOnce(Conversations, 'updateOne', (_, update) => Boolean(update.$set?.eventId), async () => {
      assert.equal((await deliver(12, 46, incoming)).status, 503)
    })
    const thread = await threadFor(46)
    const [draft] = await draftsFor(thread._id)
    assert.ok(draft)
    assert.equal(thread.eventId, null)
    await receive(46, incoming)
    assert.equal(String((await threadFor(46)).eventId), String(draft._id))
    assert.equal((await draftsFor(thread._id)).length, 1)
  })

  await t.test('Ручная привязка находит черновик, записанный перед сбоем сохранения ссылки', async () => {
    addChat(49)
    const incoming = msg(49)
    await failOnce(Conversations, 'updateOne', (_, update) => Boolean(update.$set?.eventId), async () => {
      assert.equal((await deliver(12, 49, incoming)).status, 503)
    })
    const thread = await threadFor(49), id = String(thread._id)
    assert.equal(thread.eventId, null)
    const bound = await ok(call('bind', { id, createClient: true }))
    const [draft] = await draftsFor(id)
    assert.equal(String(draft.clientId), bound.clientId)
    await receive(49, incoming)
    assert.equal(String((await threadFor(49)).eventId), String(draft._id))
    assert.equal((await draftsFor(id)).length, 1)
  })

  await t.test('Ручная автозаявка действует только для следующего нового входящего после включения', async () => {
    addChat(47)
    await ok(call('rules', { source: 12, rules: { preset: 'work', autoLead: false, notify: 'none' } }))
    const client = await Clients.create({ tenantId, firstName: 'Ручная привязка' })
    await ok(call('attach', { source: 12, chatId: 47, clientId: String(client._id) }))
    const id = String((await threadFor(47))._id)
    const stale = msg(47, { offset: -2000 })
    const alreadySeen = msg(47)
    await receive(47, alreadySeen)
    await ok(call('update', { id, autoLead: true }))
    await receive(47, stale)
    await receive(47, alreadySeen)
    await receive(47, msg(47, { direction: 'outbound' }))
    assert.equal((await draftsFor(id)).length, 0)
    await ok(call('pause', { id }))
    const duringPause = msg(47)
    await receive(47, duringPause)
    await ok(call('update', { id, autoLead: true }))
    await receive(47, duringPause)
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: id, messageId: duringPause.message_id }), 0)
    assert.equal((await draftsFor(id)).length, 0)
    await receive(47)
    assert.equal((await draftsFor(id)).length, 1)
  })

  for (const [label, first, second] of [['Авито', 14, 17], ['Телеграм', 15, 16]]) {
    await t.test(`${label}: дубликат аккаунта запрещён и без прямого маршрута`, async () => {
      const enabled = await ok(call('enable', { source: first, rules: { preset: 'personal' } }))
      assert.equal(enabled.sources.find((source) => source.id === first).switched, false)
      assert.equal((await call('enable', { source: second, rules: { preset: 'personal' } })).status, 409)
      assert.equal(hooks.has(second), false)
    })
  }

  const collisionPhone = '+' + String(79000000151)
  const collisionRules = (extra = {}) => call('rules', { source: 15,
    rules: { preset: 'work', keepUnknown: true, autoClient: true, autoLead: true, notify: 'none', ...extra } })
  const telegramThread = (chatId) => Conversations.findOne({ tenantId, connectionId: 15, chatId }).lean()
  const receiveTelegram = async (id, message = msg(id)) => assert.equal((await deliver(15, id, message)).status, 200)
  const collisionChat = (id, extra = {}) => privateChat(15, id, '150051', { phone: collisionPhone, ...extra })

  await t.test('Коллизия телефона и ID: только новые входящие без привязки до ручного выбора', async () => {
    await ok(collisionRules())
    const byId = await Clients.create({ tenantId, firstName: 'По ID', telegramUserId: '150051' })
    const byPhone = await Clients.create({ tenantId, firstName: 'По номеру', phone: Number(collisionPhone.slice(1)) })
    const count = await Clients.countDocuments({ tenantId }), sent = sends()
    const chat = collisionChat(51)
    chats.set(51, chat)
    await receiveTelegram(51, msg(51, { direction: 'outbound' }))
    assert.equal(await telegramThread(51), null)

    const incoming = msg(51)
    await receiveTelegram(51, incoming)
    const thread = await telegramThread(51)
    assert.ok(thread, 'Рабочее входящее при коллизии попадает в Неразобранные')
    const id = String(thread._id)
    assert.ok((await ok(call('inbox'))).threads.some((row) => row.id === id))
    assert.equal(thread.clientId, null)
    assert.equal((await draftsFor(id)).length, 0)
    await receiveTelegram(51, incoming)
    await receiveTelegram(51)
    await receiveTelegram(51, msg(51, { direction: 'outbound' }))

    // Устранение одного совпадения не заменяет явный выбор пользователя.
    await Clients.updateOne({ tenantId, _id: byId._id }, { $unset: { telegramUserId: '' } })
    contactLookup.set(collisionPhone, chat)
    history.set(51, [msg(51)])
    const historyReads = () => requests.filter((r) => r.path === 'messaging/messages/' && r.method === 'GET').length
    const beforeHistory = historyReads()
    const beforeLookup = requests.length
    await discoverRadistClientHistory(await context(), byPhone._id, [collisionPhone])
    assert.ok(requests.slice(beforeLookup).some((r) => r.path === 'contacts/' && r.query.phone === collisionPhone))
    assert.equal(historyReads(), beforeHistory)
    await receiveTelegram(51)
    assert.equal((await telegramThread(51)).clientId, null)
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: id, direction: 'incoming', unread: true }), 3)
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: id }), 3)
    assert.equal((await draftsFor(id)).length, 0)
    assert.equal(await Clients.countDocuments({ tenantId }), count)
    assert.equal(sends(), sent)

    const foreign = await Clients.create({ tenantId: oid(), firstName: 'Чужой клиент' })
    assert.equal((await call('bind', { id, clientId: String(foreign._id) })).status, 400)
    await ok(call('bind', { id, clientId: String(byPhone._id) }))
    await receiveTelegram(51)
    assert.deepEqual((await draftsFor(id)).map((row) => String(row.clientId)), [String(byPhone._id)])
    await Clients.updateOne({ tenantId, _id: byId._id }, { $set: { telegramUserId: '150051' } })
  })

  await t.test('Неразобранные не обходят личный режим, исключения и технические коллизии', async () => {
    const count = await Clients.countDocuments({ tenantId }), drafts = await Events.countDocuments({ tenantId })
    const messages = await Messages.countDocuments({ tenantId })
    chats.set(52, collisionChat(52))
    await ok(collisionRules({ keepUnknown: false }))
    await receiveTelegram(52)
    assert.equal(await telegramThread(52), null)
    await ok(collisionRules({ preset: 'personal' }))
    await receiveTelegram(52)
    assert.equal(await telegramThread(52), null)

    await ok(collisionRules())
    // Тот же внешний собеседник уже относится к другой ветке Радиста.
    await receiveTelegram(52)
    assert.equal(await telegramThread(52), null)
    chats.set(53, collisionChat(53, { connection_id: 16 }))
    await receiveTelegram(53)
    assert.equal(await telegramThread(53), null)
    const original = chats.get(51)
    chats.set(51, { ...original, source_chat_id: '150052' })
    await receiveTelegram(51)
    chats.set(51, original)
    const id = String((await telegramThread(51))._id)
    await ok(call('pause', { id }))
    await receiveTelegram(51)
    await ok(call('private', { id }))
    await receiveTelegram(51)
    assert.equal(await Messages.countDocuments({ tenantId }), messages)
    assert.equal(await Events.countDocuments({ tenantId }), drafts)
    assert.equal(await Clients.countDocuments({ tenantId }), count)
  })

  await t.test('Коллизия в уже неразобранной ветке блокирует новую автозаявку', async () => {
    const chatId = 54, peerId = '150054'
    const number = 79000000154
    chats.set(chatId, privateChat(15, chatId, peerId))
    await ok(collisionRules({ autoClient: false, autoLead: false }))
    await receiveTelegram(chatId)
    const thread = await telegramThread(chatId)
    assert.ok(thread)
    assert.equal(thread.clientId, null)
    await Clients.create({ tenantId, firstName: 'По ID', telegramUserId: peerId })
    await Clients.create({ tenantId, firstName: 'По номеру', phone: number })
    chats.set(chatId, { ...chats.get(chatId), phone: '+' + String(number) })
    await ok(collisionRules())
    await receiveTelegram(chatId)
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id }), 2)
    assert.equal((await telegramThread(chatId)).clientId, null)
    assert.equal((await draftsFor(thread._id)).length, 0)
  })

  const discover = (clientId) => call('discover', { clientId: String(clientId) })
  const addHistoryChat = (source, id, fields = {}) => {
    const row = privateChat(source, id, String(70000 + id), fields)
    chats.set(id, row)
    history.set(id, [msg(id, { direction: 'outbound' }), msg(id, { offset: -1000 })])
    return row
  }
  const historyReads = (id) => requests.filter((r) => r.path === 'messaging/messages/' && r.method === 'GET' && r.query.chat_id === String(id)).length

  await t.test('Открытие обычного диалога находит историю по телефону без вебхука и только один раз проверяет чат', async () => {
    const number = 79000000601, exactPhone = '+' + number
    const client = await Clients.create({ tenantId, phone: number })
    await ok(call('rules', { source: 11, rules: { preset: 'work', allowReply: false, autoClient: true, autoLead: true, notify: 'all' } }))
    const chat = addHistoryChat(11, 61, { phone: exactPhone })
    contactLookup.set(exactPhone, chat)
    const snapshot = async () => [await Clients.countDocuments({ tenantId }), await Events.countDocuments({ tenantId }), notifications.length, scheduled.length, sends()]
    const counts = await snapshot(), start = requests.length
    const dto = await ok(card(client._id))
    assert.equal(dto.messages.length, 0)
    assert.equal(requests.length, start)
    assert.deepEqual(await ok(discover(client._id)), { changed: true })
    assert.equal(dto.radistSources.find((s) => s.id === 11).history, true)
    assert.deepEqual(dto.radistSources.find((s) => s.id === 11).targets, [])
    const saved = await ok(card(client._id))
    assert.equal(saved.conversations.length, 1)
    assert.equal(saved.conversations[0].unreadCount, 0)
    assert.deepEqual(saved.messages.map((m) => [m.direction, m.unread]), [['incoming', false], ['outgoing', false]])
    assert.equal(requests.slice(start).filter((r) => r.path === 'messaging/chats/61').length, 1)
    assert.equal(historyReads(61), 1)
    assert.ok(requests.slice(start).some((r) => r.path === 'contacts/' && r.query.phone === exactPhone))
    // При повторе тот же чат найден одновременно в CRM и в контактах по номеру.
    await Clients.updateOne({ tenantId, _id: client._id }, { $set: { max: 'https://max.ru/id' + chat.source_chat_id } })
    assert.deepEqual(await ok(discover(client._id)), { changed: false })
    assert.equal(historyReads(61), 2)
    assert.equal((await ok(card(client._id))).messages.length, 2)
    assert.ok(requests.slice(start).every((r) => r.method === 'GET'))
    assert.deepEqual(await snapshot(), counts)
    const selected = await Conversations.findOne({ tenantId, connectionId: 11, chatId: 61 }).lean()
    chats.set(61, { ...chat, blacklist_item_id: 9 })
    history.get(61).push(msg(61))
    assert.deepEqual(await ok(discover(client._id)), { changed: false })
    assert.equal(historyReads(61), 2)
    assert.equal((await ok(card(client._id))).messages.length, 2)
    const blocked = await Conversations.findOne({ tenantId, connectionId: 11, chatId: 61 }).lean()
    assert.deepEqual([blocked.clientId, blocked.selectedAt, blocked.allowReply], [selected.clientId, selected.selectedAt, selected.allowReply])
  })

  await t.test('Скрытые телефоны МАКС и Телеграма, ручная привязка без номера и частичный сбой', async () => {
    await ok(call('rules', { source: 12, rules: { preset: 'personal', allowReply: false } }))
    const max = addHistoryChat(12, 62), telegram = addHistoryChat(15, 63)
    const bound = addHistoryChat(12, 64, { phone: '+' + 79000000604 })
    const client = await Clients.create({ tenantId, max: `https://max.ru/id${max.source_chat_id}`, telegramUserId: telegram.source_chat_id })
    await ok(call('attach', { source: 12, chatId: bound.chat_id, clientId: String(client._id) }))
    historyGate = (id) => id !== 63
    try { assert.deepEqual(await ok(discover(client._id)), { changed: true }) } finally { historyGate = undefined }
    assert.equal(historyReads(62), 1)
    assert.equal(historyReads(63), 1)
    assert.equal(historyReads(64), 1)
    const saved = await ok(card(client._id))
    assert.equal(saved.messages.length, 4)
    assert.equal(saved.messages.filter((m) => m.unread).length, 0)
    assert.ok(requests.some((r) => r.path === 'messaging/chats/by_source/' && r.query.connection_id === '12' && r.query.source_chat_id === max.source_chat_id))
    assert.deepEqual(await ok(discover(client._id)), { changed: true })
    assert.equal((await ok(card(client._id))).messages.length, 6)
  })

  await t.test('Поиск не связывает личное, паузу, группу, чужую карточку, отключённую историю и прямой конфликт', async () => {
    const number = 79000000667, exactPhone = '+' + number
    const client = await Clients.create({ tenantId, phone: number })
    const other = await Clients.create({ tenantId })
    const foreign = await Clients.create({ tenantId: oid() })
    const archived = await Clients.create({ tenantId, archive: true })
    assert.equal((await discover(foreign._id)).status, 404)
    assert.equal((await discover(archived._id)).status, 404)
    assert.equal((await call('discover', { clientId: { $ne: null } })).status, 400)
    actor = { ...owner, impersonation: { active: true } }
    try { assert.equal((await discover(client._id)).status, 403) } finally { actor = owner }
    const items = [
      addHistoryChat(11, 65, { phone: exactPhone }), addHistoryChat(11, 66, { phone: exactPhone }),
      addHistoryChat(11, 67, { phone: exactPhone, is_group: true }), addHistoryChat(12, 68, { phone: exactPhone }),
      addHistoryChat(15, 69, { phone: exactPhone }), addHistoryChat(11, 70, { phone: exactPhone }),
    ]
    for (const [id, action] of [[65, 'private'], [66, 'pause'], [70, null]]) {
      await ok(call('attach', { source: 11, chatId: id, clientId: String(action ? client._id : other._id) }))
      const thread = await Conversations.findOne({ tenantId, chatId: id }).lean()
      if (action) await ok(call(action, { id: String(thread._id) }))
    }
    await ok(call('rules', { source: 12, rules: { preset: 'work', history: false } }))
    const directSettings = { 'custom.telegramBusinessEnabled': true, 'custom.telegramBusinessConnectionId': 'test', 'custom.telegramBusinessAccountUserId': '702' }
    await SiteSettings.updateOne({ tenantId }, { $set: directSettings })
    contactLookup.set(exactPhone, [{ phones: [{ value: exactPhone }], chats: items }])
    const start = requests.length
    try {
      assert.deepEqual(await ok(discover(client._id)), { changed: false })
      assert.equal((await ok(card(client._id))).messages.length, 0)
      assert.equal(Object.hasOwn((await ok(card(client._id))).radistSources.find((s) => s.id === 12), 'history'), false)
      for (const row of items) assert.equal(historyReads(row.chat_id), 0)
      assert.equal(requests.slice(start).some((r) => r.path === 'messaging/chats/69'), false)
    } finally { await SiteSettings.updateOne({ tenantId }, { $unset: directSettings }) }
  })

  await t.test('Открытия объединяются, не блокируют другой диалог, и поздняя история не отменяет паузу', async () => {
    await ok(call('rules', { source: 12, rules: { preset: 'personal' } }))
    const row = addHistoryChat(12, 71)
    const client = await Clients.create({ tenantId })
    await ok(call('attach', { source: 12, chatId: row.chat_id, clientId: String(client._id) }))
    const thread = await threadFor(71)
    const entered = Promise.withResolvers(), release = Promise.withResolvers()
    historyGate = async (id) => {
      if (id !== 71) return
      entered.resolve()
      await release.promise
    }
    const first = ok(discover(client._id))
    const second = ok(discover(client._id))
    const openings = Promise.allSettled([first, second])
    try {
      await Promise.race([entered.promise, first.then(() => assert.fail('Поиск не запросил историю'))])
      assert.equal(historyReads(71), 1)
      assert.deepEqual(await ok(discover((await Clients.create({ tenantId }))._id)), { changed: false })
      await ok(call('pause', { id: String(thread._id) }))
    } finally { release.resolve(); historyGate = undefined; await openings }
    assert.deepEqual(await Promise.all([first, second]), [{ changed: false }, { changed: false }])
    assert.equal(historyReads(71), 1)
    assert.equal((await threadFor(71)).status, 'paused')
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id }), 0)
  })

  await t.test('Телефоны каналов не смешиваются; имя, дубли карточек и несколько контактов не дают привязку', async () => {
    for (const source of [18, 19]) await ok(call('enable', { source, rules: { preset: 'personal', allowReply: false } }))
    const common = 79000000772, whatsapp = 79000000773
    const client = await Clients.create({ tenantId, firstName: 'Тестовый контакт', phone: common, whatsapp: Number('8' + String(whatsapp).slice(1)), telegramPhoneUnavailable: true })
    const wa = addHistoryChat(18, 72, { phone: `+${whatsapp}` })
    const vk = addHistoryChat(19, 73, { phone: `+${common}` })
    const tg = addHistoryChat(15, 74, { phone: `+${common}` })
    const wrongVk = addHistoryChat(19, 75, { phone: `+${whatsapp}` })
    const sameName = addHistoryChat(19, 76)
    const avito = addHistoryChat(14, 77, { phone: `+${common}` })
    const mismatchedVk = addHistoryChat(19, 78, { phone: `+${whatsapp}` })
    const contact = (number, ...chats) => ({ phones: [{ value: `+${number}` }], chats })
    contactLookup.set(`+${whatsapp}`, [contact(whatsapp, wa)])
    contactLookup.set(`+${common}`, [contact(common, vk), contact(common, avito)])
    assert.deepEqual(await ok(discover(client._id)), { changed: true })
    assert.equal((await ok(card(client._id))).messages.length, 2)
    assert.equal(historyReads(73) + historyReads(77), 0)
    const duplicate = await Clients.create({ tenantId, phone: common })
    contactLookup.set(`+${common}`, [contact(common, vk, tg, avito, sameName, { ...mismatchedVk, phone: `+${common}` })])
    contactLookup.set(`+${whatsapp}`, [contact(whatsapp, wa, wrongVk)])
    assert.deepEqual(await ok(discover(client._id)), { changed: false })
    assert.equal(historyReads(73) + historyReads(77), 0)
    await Clients.deleteOne({ tenantId, _id: duplicate._id })
    // Для выбора среди двух профилей неизвестного номера недостаточно: сосед доказанно другой.
    sameName.phone = '+79000009999'
    assert.deepEqual(await ok(discover(client._id)), { changed: true })
    assert.equal((await ok(card(client._id))).messages.length, 6)
    assert.deepEqual([73, 77].map(historyReads), [1, 1])
    assert.deepEqual([74, 75, 76, 78].map(historyReads), [0, 0, 0, 0])
    assert.ok([74, 75].every((id) => !requests.some((r) => r.path === `messaging/chats/${id}`)))
  })

  await t.test('Пустая история сигнализирует о новой привязке; граница и объём догрузки сохраняются', async () => {
    const row = addHistoryChat(12, 79)
    const client = await Clients.create({ tenantId, max: `https://max.ru/id${row.source_chat_id}` })
    history.set(79, [])
    assert.deepEqual(await ok(discover(client._id)), { changed: true })
    assert.equal(String((await threadFor(79)).clientId), String(client._id))
    assert.deepEqual(await ok(discover(client._id)), { changed: false })
    const since = new Date(Date.now() - 15000)
    await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $set: { 'sources.$.historySince': since } })
    try {
      history.set(79, Array.from({ length: 25 }, (_, i) => msg(79, { offset: -(i + 1) * 1000 })))
      const expected = history.get(79).filter((m) => Date.parse(m.created_at) >= since.getTime()).length
      assert.ok(expected > 0 && expected < 20)
      assert.deepEqual(await ok(discover(client._id)), { changed: true })
      assert.equal((await ok(card(client._id))).messages.length, expected)
      assert.deepEqual(await ok(discover(client._id)), { changed: false })
    } finally {
      await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $unset: { 'sources.$.historySince': '' } })
    }
  })

  await t.test('После медленного чтения поиск заново проверяет права владельца и идентификатор карточки', async () => {
    for (const revoke of [true, false]) {
      const id = revoke ? 80 : 81
      const row = addHistoryChat(12, id)
      const client = await Clients.create({ tenantId, max: `https://max.ru/id${row.source_chat_id}` })
      historyGate = async (chatId) => {
        if (chatId !== id) return
        if (revoke) await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowVkIntegration: false } })
        else await Clients.updateOne({ _id: client._id, tenantId }, { $unset: { max: '' } })
      }
      try {
        const response = await discover(client._id)
        if (revoke) assert.equal(response.status, 403)
        else assert.deepEqual(await ok(response), { changed: false })
        assert.equal(await threadFor(id), null)
        assert.equal(historyReads(id), 1)
        assert.equal((await ok(card(client._id))).messages.length, 0)
      } finally {
        historyGate = undefined
        if (revoke) await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowVkIntegration: true } })
      }
    }
  })

  await t.test('Чёрный список в контакте, индексе по ID и проверенной карточке запрещает автопривязку', async (sub) => {
    let id = 100
    for (const saved of [false, true]) for (const [evidence, label] of [
      ['contact', 'контакт'], ['item', 'чат в контакте'], ['verified', 'проверенная карточка по телефону'],
      ['id', 'индекс по идентификатору'], ['verified-id', 'проверенная карточка по идентификатору'],
    ]) {
      if (saved && evidence.endsWith('id')) continue
      await sub.test(`${saved ? 'Сохранение номера' : 'Открытие диалога'}: ${label}`, async () => {
        const chatId = id++, number = 79000001000 + chatId, phone = '+' + number
        const byId = evidence.endsWith('id')
        const row = addHistoryChat(12, chatId, byId ? {} : { phone })
        const client = await Clients.create({ tenantId, ...(byId ? { max: `https://max.ru/id${row.source_chat_id}` } : { phone: number }) })
        const blocked = { ...row, blacklist_item_id: 7 }
        contactLookup.set(phone, [{ phones: [{ value: phone }], chats: [evidence === 'item' ? blocked : row],
          ...(evidence === 'contact' ? { blacklist_item_id: 7 } : {}),
        }])
        if (evidence.startsWith('verified')) chats.set(chatId, blocked)
        if (evidence === 'id') idLookup.set(`12:${row.source_chat_id}`, blocked)
        if (saved) await discoverRadistClientHistory(await context(), client._id, [phone])
        else assert.deepEqual(await ok(discover(client._id)), { changed: false })
        assert.equal(await threadFor(chatId), null)
        assert.equal(historyReads(chatId), 0)
      })
    }
  })

  await t.test('Вебхук во время чтения требует перечитать ленту даже без новых вставок истории', async (sub) => {
    for (const existed of [false, true]) await sub.test(existed ? 'Обновление существующей ветки' : 'Создание новой ветки', async () => {
      const id = existed ? 112 : 111
      const row = addHistoryChat(12, id)
      const client = await Clients.create({ tenantId, max: `https://max.ru/id${row.source_chat_id}` })
      if (existed) assert.deepEqual(await ok(discover(client._id)), { changed: true })
      const incoming = msg(id, { direction: existed ? 'inbound' : 'outbound', offset: 1000 })
      if (!existed) history.set(id, [incoming])
      historyGate = async (chatId) => {
        if (chatId !== id) return
        historyGate = undefined
        assert.equal(await mongoose.connection.db.collection('messengerThreadLocks').countDocuments({
          _id: JSON.stringify([tenantId, 'radist-admin', 'config']),
        }), 0, 'Внешняя история читается вне общей блокировки')
        await receive(id, incoming)
      }
      try { assert.deepEqual(await ok(discover(client._id)), { changed: true }) } finally { historyGate = undefined }
      const thread = await threadFor(id)
      assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id, messageId: incoming.message_id }), 1)
      assert.deepEqual(await ok(discover(client._id)), { changed: false })
    })
  })

  await t.test('Ошибка истории не скрывает вебхук, а изменение только статуса замечается без новых записей', async (sub) => {
    for (const variant of ['new-error', 'existing-error', 'status', 'status-error']) await sub.test({
      'new-error': 'Новая ветка при отказе истории', 'existing-error': 'Новая запись в существующей ветке при отказе истории',
      status: 'Только статус исходящего', 'status-error': 'Только статус исходящего при отказе истории',
    }[variant], async () => {
      const id = 180 + ['new-error', 'existing-error', 'status', 'status-error'].indexOf(variant)
      const row = addHistoryChat(12, id)
      const client = await Clients.create({ tenantId, max: `https://max.ru/id${row.source_chat_id}` })
      const outgoing = msg(id, { direction: 'outbound' })
      history.set(id, [outgoing])
      if (variant !== 'new-error') assert.deepEqual(await ok(discover(client._id)), { changed: true })
      const before = await threadFor(id)
      historyGate = async (chatId) => {
        if (chatId !== id) return
        historyGate = undefined
        if (variant.startsWith('status')) {
          const response = await hookRoute.POST(request({ company_id: 7, event_type: 'messages.delivery.read',
            event: { connection_id: 12, chat_id: id, message_id: outgoing.message_id },
          }, { 'X-Radist-Webhook-Secret': hooks.get(12).secret }))
          assert.equal(response.status, 200)
        } else await receive(id, variant === 'existing-error' ? msg(id, { direction: 'outbound', offset: 1000 }) : outgoing)
        if (variant.endsWith('error')) return false
      }
      try { assert.deepEqual(await ok(discover(client._id)), { changed: true }) } finally { historyGate = undefined }
      const thread = await threadFor(id)
      assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id }), variant === 'existing-error' ? 2 : 1)
      if (variant.startsWith('status')) {
        assert.equal((await Messages.findOne({ tenantId, conversationId: thread._id }).lean()).status, 'read')
        assert.deepEqual([thread.lastMessageText, thread.lastMessageAt], [before.lastMessageText, before.lastMessageAt])
      }
      assert.deepEqual(await ok(discover(client._id)), { changed: false })
    })
  })

  await t.test('Отказ проверки чата не скрывает локальную смену статуса только своей разрешённой ветки', async (sub) => {
    const variants = ['status', 'unchanged', 'paused', 'selection', 'client', 'tenant', 'source', 'group', 'blacklist', 'foreign']
    const labels = ['Смена статуса', 'Без изменений', 'Пауза', 'Ручной выбор', 'Другой клиент', 'Другая организация',
      'История отключена', 'Группа', 'Чёрный список', 'Чужое подключение']
    for (const [index, variant] of variants.entries()) await sub.test(labels[index], async () => {
      const id = 190 + index
      const row = addHistoryChat(12, id)
      const client = await Clients.create({ tenantId })
      await ok(call('attach', { source: 12, chatId: id, clientId: String(client._id) }))
      const outgoing = msg(id, { direction: 'outbound' })
      await receive(id, outgoing)
      const before = await threadFor(id)
      assert.equal((await Messages.findOne({ tenantId, conversationId: before._id }).lean()).status, 'sent')
      history.set(id, [msg(id, { offset: 1000 })])
      const reads = historyReads(id)
      const source = (await configs().findOne({ _id: tenantId })).sources.find((s) => s.id === 12)
      let checked = 0
      chatGate = async (chatId) => {
        if (chatId !== id) return
        checked++
        if (variant !== 'unchanged') {
          const response = await hookRoute.POST(request({ company_id: 7, event_type: 'messages.delivery.read',
            event: { connection_id: 12, chat_id: id, message_id: outgoing.message_id },
          }, { 'X-Radist-Webhook-Secret': hooks.get(12).secret }))
          assert.equal(response.status, 200)
        }
        if (variant === 'paused') await ok(call('pause', { id: String(before._id) }))
        if (variant === 'selection') await Conversations.updateOne({ tenantId, _id: before._id }, { $set: { selectedAt: new Date(Number(before.selectedAt) + 1) } })
        if (variant === 'client') await Conversations.updateOne({ tenantId, _id: before._id }, { $set: { clientId: (await Clients.create({ tenantId }))._id } })
        if (variant === 'tenant') await Conversations.updateOne({ tenantId, _id: before._id }, { $set: { tenantId: oid() } })
        if (variant === 'source') await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $set: { 'sources.$.rules.history': false } })
        if (variant === 'group') { row.is_group = true; return }
        if (variant === 'blacklist') { row.blacklist_item_id = 7; return }
        if (variant === 'foreign') { row.connection_id = 11; return }
        return false
      }
      try {
        const result = await ok(discover(client._id))
        assert.equal(checked, 1)
        assert.equal(historyReads(id), reads)
        const after = await Conversations.findById(before._id).lean()
        assert.equal(await Messages.countDocuments({ tenantId, conversationId: before._id }), 1)
        assert.equal((await Messages.findOne({ tenantId, conversationId: before._id }).lean()).status, variant === 'unchanged' ? 'sent' : 'read')
        assert.deepEqual([after.lastMessageText, after.lastMessageAt], [before.lastMessageText, before.lastMessageAt])
        if (variant !== 'client') assert.equal(String(after.clientId), String(before.clientId))
        if (variant !== 'selection') assert.equal(Number(after.selectedAt), Number(before.selectedAt))
        assert.deepEqual(result, { changed: variant === 'status' })
        if (variant === 'status') assert.deepEqual(await ok(discover(client._id)), { changed: false })
      } finally {
        chatGate = undefined
        await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $set: { 'sources.$': source } })
      }
    })
  })

  await t.test('Автоматическая граница не теряет запоздавший вебхук, возникший во время чтения', async (sub) => {
    for (const saved of [false, true]) await sub.test(saved ? 'Сохранение номера' : 'Открытие диалога', async () => {
      const id = saved ? 114 : 113, number = 79000001000 + id, phone = '+' + number
      const row = addHistoryChat(12, id, saved ? { phone } : {})
      const client = await Clients.create({ tenantId, ...(saved ? { phone: number } : { max: `https://max.ru/id${row.source_chat_id}` }) })
      if (saved) contactLookup.set(phone, row)
      let delayed
      historyGate = async (chatId) => {
        if (chatId !== id) return
        delayed = msg(id)
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      try {
        if (saved) await discoverRadistClientHistory(await context(), client._id, [phone])
        else assert.deepEqual(await ok(discover(client._id)), { changed: true })
      } finally { historyGate = undefined }
      const thread = await threadFor(id)
      const cfg = await configs().findOne({ _id: tenantId })
      const source = cfg.sources.find((s) => s.id === 12)
      assert.equal(Number(thread.selectedAt), Math.max(0, ...[source.receivingSince, source.historySince, source.switchedAt, source.rulesSince].filter(Boolean).map(Number)))
      await receive(id, delayed)
      assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id, messageId: delayed.message_id, unread: true }), 1)
    })
  })

  await t.test('Финальная запись ждёт блокировку настроек и видит отключённую историю', async (sub) => {
    const { withThread } = load('server/messengerState.js')
    for (const saved of [false, true]) await sub.test(saved ? 'Сохранение номера' : 'Открытие диалога', async () => {
      const id = saved ? 116 : 115, number = 79000001000 + id, phone = '+' + number
      const row = addHistoryChat(12, id, saved ? { phone } : {})
      const client = await Clients.create({ tenantId, ...(saved ? { phone: number } : { max: `https://max.ru/id${row.source_chat_id}` }) })
      if (saved) contactLookup.set(phone, row)
      const entered = Promise.withResolvers()
      historyGate = (chatId) => { if (chatId === id) entered.resolve() }
      let pending
      try {
        await withThread(tenantId, 'radist-admin', 'config', async () => {
          pending = saved ? discoverRadistClientHistory(await context(), client._id, [phone]) : ok(discover(client._id))
          await Promise.race([entered.promise, pending.then(() => assert.fail('История должна читаться до общей блокировки'))])
          await Promise.race([pending, new Promise((resolve) => setTimeout(resolve, 150))])
          await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $set: { 'sources.$.rules.history': false } })
        })
        const result = await pending
        if (!saved) assert.deepEqual(result, { changed: false })
        assert.equal(await threadFor(id), null)
        assert.equal(await Messages.countDocuments({ tenantId, messageId: history.get(id)[0].message_id }), 0)
      } finally {
        historyGate = undefined
        await pending
        await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $set: { 'sources.$.rules.history': true } })
      }
    })
  })

  await t.test('Двадцать существующих веток не вытесняют новые; на ветку читается не больше двадцати сообщений', async () => {
    const row = addHistoryChat(12, 141)
    const client = await Clients.create({ tenantId, max: `https://max.ru/id${row.source_chat_id}` })
    for (let id = 120; id < 140; id++) {
      addHistoryChat(12, id)
      history.set(id, [])
      await ok(call('attach', { source: 12, chatId: id, clientId: String(client._id) }))
    }
    history.set(141, Array.from({ length: 25 }, (_, i) => msg(141, { offset: -i * 1000 })))
    assert.deepEqual(await ok(discover(client._id)), { changed: true })
    const thread = await threadFor(141)
    assert.ok(thread)
    assert.equal(historyReads(141), 1)
    assert.equal(await Conversations.countDocuments({ tenantId, clientId: client._id }), 21)
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id }), 20)
  })

  await t.test('Появившаяся во время чтения ручная привязка не превращается в автоматическую', async (sub) => {
    for (const saved of [false, true]) await sub.test(saved ? 'Сохранение номера' : 'Открытие диалога', async () => {
      const id = saved ? 143 : 142, number = 79000001000 + id, phone = '+' + number
      const row = addHistoryChat(12, id, saved ? { phone } : {})
      const client = await Clients.create({ tenantId, ...(saved ? { phone: number } : { max: `https://max.ru/id${row.source_chat_id}` }) })
      if (saved) contactLookup.set(phone, row)
      historyGate = async (chatId) => {
        if (chatId !== id) return
        historyGate = undefined
        await ok(call('attach', { source: 12, chatId: id, clientId: String(client._id) }))
      }
      try {
        if (saved) await discoverRadistClientHistory(await context(), client._id, [phone])
        else assert.deepEqual(await ok(discover(client._id)), { changed: false })
      } finally { historyGate = undefined }
      const thread = await threadFor(id)
      assert.ok(thread)
      assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id }), 0)
    })
  })

  await t.test('Вебхук во время поиска контакта меняет результат открытия, повтор остаётся тихим', async (sub) => {
    for (const variant of ['new', 'recent', 'delayed']) await sub.test({ new: 'Новая ветка', recent: 'Существующая ветка', delayed: 'Запоздавшее исходящее без изменения превью' }[variant], async () => {
      const existed = variant !== 'new'
      const id = variant === 'delayed' ? 162 : existed ? 151 : 150, number = 79000001000 + id, phone = '+' + number
      const row = addHistoryChat(12, id, { phone })
      const client = await Clients.create({ tenantId, phone: number })
      contactLookup.set(phone, row)
      if (existed) assert.deepEqual(await ok(discover(client._id)), { changed: true })
      const incoming = msg(id, { direction: 'outbound', offset: variant === 'delayed' ? -10000 : 1000 })
      history.set(id, [incoming])
      contactGate = async (value) => {
        if (value !== phone) return
        contactGate = undefined
        assert.equal(await mongoose.connection.db.collection('messengerThreadLocks').countDocuments({
          _id: JSON.stringify([tenantId, 'radist-admin', 'config']),
        }), 0)
        await receive(id, incoming)
      }
      try { assert.deepEqual(await ok(discover(client._id)), { changed: true }) } finally { contactGate = undefined }
      const thread = await threadFor(id)
      assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id, messageId: incoming.message_id }), 1)
      assert.deepEqual(await ok(discover(client._id)), { changed: false })
    })
  })

  await t.test('Ручной выбор во время поиска контакта не разрешает автоматическую загрузку', async (sub) => {
    for (const saved of [false, true]) for (const existing of [false, true]) await sub.test(`${saved ? 'Сохранение' : 'Открытие'}: ${existing ? 'привязка неразобранной ветки' : 'новое подключение'}`, async () => {
      const id = 152 + Number(saved) * 2 + Number(existing), number = 79000001000 + id, phone = '+' + number
      const row = addHistoryChat(12, id, { phone })
      if (existing) {
        chats.set(id, { ...row, phone: undefined })
        await ok(call('rules', { source: 12, rules: { preset: 'work', keepUnknown: true, autoLead: false, autoClient: false, notify: 'none' } }))
        await receive(id)
        chats.set(id, row)
      }
      const client = await Clients.create({ tenantId, phone: number })
      contactLookup.set(phone, row)
      contactGate = async (value) => {
        if (value !== phone) return
        contactGate = undefined
        if (existing) await ok(call('bind', { id: String((await threadFor(id))._id), clientId: String(client._id) }))
        else await ok(call('attach', { source: 12, chatId: id, clientId: String(client._id) }))
      }
      try {
        if (saved) await discoverRadistClientHistory(await context(), client._id, [phone])
        else assert.deepEqual(await ok(discover(client._id)), { changed: false })
      } finally { contactGate = undefined }
      assert.equal(historyReads(id), 0)
      assert.equal(await Messages.countDocuments({ tenantId, conversationId: (await threadFor(id))._id }), Number(existing))
    })
    await ok(call('rules', { source: 12, rules: { preset: 'personal', notify: 'none' } }))
  })

  await t.test('Один номер у разных подтверждённых профилей одного подключения требует ручного выбора', async (sub) => {
    for (const saved of [false, true]) await sub.test(saved ? 'Сохранение номера' : 'Открытие диалога', async () => {
      const id = saved ? 158 : 156, number = 79000001000 + id, phone = '+' + number
      const client = await Clients.create({ tenantId, phone: number })
      const rows = [addHistoryChat(12, id, { phone }), addHistoryChat(12, id + 1, { phone })]
      contactLookup.set(phone, [{ phones: [{ value: phone }], chats: rows }])
      if (saved) await discoverRadistClientHistory(await context(), client._id, [phone])
      else assert.deepEqual(await ok(discover(client._id)), { changed: false })
      assert.equal(await Conversations.countDocuments({ tenantId, clientId: client._id }), 0)
      assert.deepEqual(rows.map((r) => historyReads(r.chat_id)), [0, 0])
      // Тот же неоднозначный номер не отменяет устойчивый ID либо ранее выбранный чат.
      if (!saved) await Clients.updateOne({ tenantId, _id: client._id }, { $set: { max: `https://max.ru/id${rows[0].source_chat_id}` } })
      else await ok(call('attach', { source: 12, chatId: id, clientId: String(client._id) }))
      assert.deepEqual(await ok(discover(client._id)), { changed: true })
      assert.equal((await ok(card(client._id))).messages.length, 2)
      assert.equal(historyReads(id + 1), 0)
    })
  })

  await t.test('Один номер в независимых аккаунтах не конфликтует', async () => {
    const number = 79000001160, phone = '+' + number
    const client = await Clients.create({ tenantId, phone: number })
    const rows = [addHistoryChat(11, 160, { phone }), addHistoryChat(12, 161, { phone })]
    contactLookup.set(phone, [{ phones: [{ value: phone }], chats: rows }])
    assert.deepEqual(await ok(discover(client._id)), { changed: true })
    assert.equal((await ok(card(client._id))).messages.length, 4)
    assert.deepEqual(await ok(discover(client._id)), { changed: false })
  })

  await t.test('Непроверенный сосед и усечённый контакт не доказывают однозначность номера', async (sub) => {
    for (const variant of ['error', 'oversized', 'unknown']) await sub.test({ error: 'Ошибка проверки соседнего профиля', oversized: 'Больше допустимого числа чатов', unknown: 'У соседнего профиля неизвестен номер' }[variant], async () => {
      const oversized = variant === 'oversized'
      const id = variant === 'unknown' ? 184 : oversized ? 165 : 163, number = 79000001000 + id, phone = '+' + number
      const client = await Clients.create({ tenantId, phone: number })
      const rows = [addHistoryChat(12, id, { phone }), addHistoryChat(12, id + 1, { phone })]
      if (oversized) rows.push(...Array.from({ length: 24 }, () => rows[0]))
      else if (variant === 'error') chats.delete(id + 1)
      else { delete rows[1].phone; chats.set(id + 1, rows[1]) }
      contactLookup.set(phone, [{ phones: [{ value: phone }], chats: rows }])
      const start = requests.length
      assert.deepEqual(await ok(discover(client._id)), { changed: false })
      assert.equal(await Conversations.countDocuments({ tenantId, clientId: client._id }), 0)
      assert.equal(historyReads(id) + historyReads(id + 1), 0)
      assert.equal(requests.slice(start).filter((r) => r.path === `messaging/chats/${id}`).length, Number(!oversized))
    })
  })

  await t.test('Смена ручного выбора существующей ветки во время поиска останавливает историю', async () => {
    const id = 167, number = 79000001000 + id, phone = '+' + number
    const row = addHistoryChat(12, id, { phone })
    const client = await Clients.create({ tenantId, phone: number })
    contactLookup.set(phone, row)
    await ok(call('attach', { source: 12, chatId: id, clientId: String(client._id) }))
    const thread = await threadFor(id)
    contactGate = async (value) => {
      if (value !== phone) return
      contactGate = undefined
      await Conversations.updateOne({ tenantId, _id: thread._id }, { $set: { selectedAt: new Date(Number(thread.selectedAt) + 1) } })
    }
    try { assert.deepEqual(await ok(discover(client._id)), { changed: false }) } finally { contactGate = undefined }
    assert.equal(historyReads(id), 0)
    assert.equal(await Messages.countDocuments({ tenantId, conversationId: thread._id }), 0)
  })

  await t.test('Сохранение номера заново проверяет источник, права и принадлежность карточки после чтения', async (sub) => {
    let id = 144
    for (const [revoke, label] of [['source', 'Источник'], ['account', 'Аккаунт'], ['tariff', 'Права'], ['tenant', 'Организация'], ['phone', 'Номер']]) await sub.test(label, async () => {
      const chatId = id++, number = 79000001000 + chatId, phone = '+' + number
      const row = addHistoryChat(12, chatId, { phone })
      const client = await Clients.create({ tenantId, phone: number }), otherTenant = oid()
      contactLookup.set(phone, row)
      const cfg = await configs().findOne({ _id: tenantId }), source = cfg.sources.find((s) => s.id === 12)
      historyGate = async (current) => {
        if (current !== chatId) return
        if (revoke === 'source') await ok(call('rules', { source: 12, rules: { ...source.rules, history: false } }))
        else if (revoke === 'account') await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $set: { 'sources.$.accountId': 'other-account' } })
        else if (revoke === 'tariff') await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowVkIntegration: false } })
        else await Clients.updateOne({ _id: client._id, tenantId }, { $set: revoke === 'tenant' ? { tenantId: otherTenant } : { phone: number + 1000 } })
      }
      try {
        await discoverRadistClientHistory(await context(), client._id, [phone])
        assert.equal(historyReads(chatId), 1)
        assert.equal(await threadFor(chatId), null)
        assert.equal(await Messages.countDocuments({ tenantId, messageId: history.get(chatId)[0].message_id }), 0)
      } finally {
        historyGate = undefined
        await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowVkIntegration: true } })
        await configs().updateOne({ _id: tenantId, 'sources.id': 12 }, { $set: { 'sources.$': source } })
      }
    })
  })
})
