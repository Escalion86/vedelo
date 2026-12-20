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
    '@server/getUserTariffAccess': async (tenant) => ({ user: tenant === tenantId ? owner : actor }),
    '@server/integrationAccess': { hasIntegrationAccess: (_, p) => p === 'avito' || p === 'telegram', getIntegrationAccessError: () => 'Закрыто' },
    '@server/dbConnect': async () => {},
    '@server/activityHistory': { recordActivityHistory: async () => {} },
    '@server/pushNotifications': { sendPushToTenant: async (item) => notifications.push(item) },
    '@server/messengerPush': { notifyIncomingClientMessage: async () => {} },
    '@server/telegramBusiness': { isTelegramReplyWindowOpen: () => true },
    '@server/telegramConversationReply': { sendTelegramConversationReply: () => assert.fail('Прямой ответ вызван') },
    '@helpers/constants': { DEFAULT_USERS_NOTIFICATIONS: {} },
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
  ]
  const history = new Map()
  const contactLookup = new Map()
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
    if (path.startsWith('messaging/chats/')) {
      const chat = chats.get(Number(path.split('/').at(-1)))
      return Response.json(moveChat && chat?.chat_id === 31 ? { ...chat, connection_id: 12 } : chat || {}, { status: chat ? 200 : 404 })
    }
    if (path === 'contacts/') {
      const lookupPhone = uri.searchParams.get('phone')
      if (contactLookup.has(lookupPhone)) return Response.json({ count: 1, total_count: 1,
        items: [{ phones: [{ value: lookupPhone }], chats: [contactLookup.get(lookupPhone)] }] })
      assert.deepEqual(Object.fromEntries(uri.searchParams), { phone: secondPhone })
      return Response.json({ count: 1, total_count: 1, items: [{ phones: [{ value: secondPhone }], chats: [chats.get(33)] }] })
    }
    if (path === 'messaging/messages/' && method === 'GET') {
      const until = uri.searchParams.get('until')
      assert.equal(uri.searchParams.get('limit'), '20')
      return Response.json((history.get(Number(uri.searchParams.get('chat_id'))) || [])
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
    actor = { ...owner, role: 'user' }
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
})
