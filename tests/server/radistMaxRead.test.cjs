const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const test = require('node:test')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const origin = 'https://cabinet.test'
const companyId = 7
const time = (second) => new Date(Date.UTC(2026, 0, 2, 0, 0, second)).toISOString()
const secret = () => randomBytes(32).toString('base64url')
const id = () => String(new mongoose.Types.ObjectId())

test('МАКС: локальное прочтение после подтверждённого ответа', { timeout: 60000 }, async (t) => {
  assert.ok(process.env.MESSENGER_TEST_MONGOD, 'Нужен исполняемый файл временной MongoDB')
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  process.env.RADIST_ENCRYPTION_KEY = randomBytes(32).toString('base64')
  const owners = new Map(), revoked = new Set(), chats = new Map(), pushes = [], requests = []
  let owner, history, sendResult
  const context = async () => ({ tenantId: owner._id, user: owner, session: { user: owner } })
  const { load } = await createLoader({
    '@server/getRequestContext': context,
    '@server/getTenantContext': context,
    '@server/getUserTariffAccess': async (tenantId) => ({
      user: owners.get(String(tenantId)), allowAvitoIntegration: true,
      allowTelegramIntegration: !revoked.has(String(tenantId)), allowVkIntegration: true,
    }),
    '@server/integrationAccess': { hasIntegrationAccess: () => false },
    '@server/dbConnect': async () => assert.equal(mongoose.connection.readyState, 1),
    '@server/pushNotifications': { sendPushToTenant: async (item) => pushes.push(item) },
    '@models/Calls': {},
  })
  const { POST: webhook } = load('app/api/integrations/radist/webhook/route.js')
  const messenger = load('app/api/clients/[id]/messenger/route.js')
  const summary = load('app/api/clients/messenger-summary/route.js')
  const { configs, hookDigest, seal } = load('server/radistApi.js')
  const { threadKey, syncRecent } = load('server/radistMessages.js')
  const { withThread } = load('server/messengerState.js')
  const { startRadist } = load('server/radistStart.js')
  const { targetsFor } = load('server/radistContacts.js')
  const [Clients, Threads, Messages] = ['Clients', 'RadistConversations', 'RadistMessages'].map((name) => load(`models/${name}.js`).default)
  await Promise.all([Clients, Threads, Messages].map((model) => model.init()))
  t.mock.method(global, 'fetch', async (url, { method, body }) => {
    const uri = new URL(url)
    assert.equal(uri.origin, 'https://api.radist.online')
    const path = uri.pathname.replace(`/v2/companies/${companyId}/`, '')
    if (method === 'GET' && path === 'messaging/chats/sources/') {
      return Response.json([{ connection_id: 11, type: 'max_personal', create_chat: { with_chat_id: true } }])
    }
    if (method === 'POST' && path === 'messaging/chats/') return Response.json({ chat_id: 21 })
    if (method === 'GET' && path.startsWith('messaging/chats/')) {
      const chat = chats.get(Number(path.split('/').at(-1)))
      return Response.json(chat || {}, { status: chat ? 200 : 404 })
    }
    if (method === 'GET' && path === 'messaging/messages/') return Response.json(history)
    if (method === 'POST' && path === 'messaging/messages/') {
      const input = JSON.parse(body)
      requests.push(input)
      return sendResult(input)
    }
    assert.fail(`Неожиданный вызов Радиста: ${method} ${path}`)
  })
  const source = (connectionId, kind = 'max_personal', token = secret()) => ({
    token, data: { id: connectionId, kind, active: true, digest: hookDigest(token), receivingSince: new Date(time(0)),
      rules: { preset: 'work', history: true, allowReply: true, keepUnknown: true, notify: 'all' } },
  })
  const setup = async (sources = [source(11)]) => {
    owner = { _id: id(), role: 'dev' }
    owners.set(owner._id, owner)
    const cfg = { _id: owner._id, companyId, sources: sources.map((entry) => entry.data) }
    cfg.credentials = seal(cfg, randomUUID())
    await configs().insertOne(cfg)
    const client = await Clients.create({ tenantId: owner._id, firstName: 'Клиент' })
    return { cfg, client, sources }
  }
  const open = async ({ cfg, client }, entry, chatId = 21, sourceChatId = '12345') => {
    const connectionId = entry.data.id
    chats.set(chatId, { chat_id: chatId, connection_id: connectionId, source_chat_id: sourceChatId, is_group: false })
    const thread = await Threads.create({ tenantId: cfg._id, companyId, connectionId, kind: entry.data.kind,
      chatId, sourceChatId, threadKey: threadKey(companyId, connectionId, chatId), clientId: client._id,
      allowReply: true, status: 'open', selectedAt: new Date(time(0)) })
    return { cfg, client, entry, thread }
  }
  const unknown = ({ cfg, sources: [entry] }, chatId = 21, sourceChatId = '12345') => {
    chats.set(chatId, { chat_id: chatId, connection_id: entry.data.id, source_chat_id: sourceChatId, is_group: false })
    return { entry, thread: { tenantId: cfg._id, chatId, sourceChatId, threadKey: threadKey(companyId, entry.data.id, chatId) } }
  }
  const findThread = ({ thread: { tenantId, threadKey } }) => Threads.findOne({ tenantId, threadKey }).lean()
  const message = ({ thread }, direction, at, fields = {}) => ({
    chat_id: thread.sourceChatId, message_id: randomUUID(), direction, message_type: 'text',
    text: { text: 'Тестовое сообщение' }, author: null, created_at: time(at), ...fields,
  })
  const hook = async ({ entry, thread }, item, { token = entry.token, type = 'messages.create',
    company = companyId, event = {}, status = 200 } = {}) => {
    const response = await webhook(new Request(`${origin}/api/integrations/radist/webhook`, {
      method: 'POST', headers: { 'X-Radist-Webhook-Secret': token }, body: JSON.stringify({
        company_id: company, event_type: type,
        event: { connection_id: entry.data.id, chat_id: thread.chatId, message_id: item.message_id, message: item, ...event },
      }),
    }))
    assert.equal(response.status, status)
  }
  const saved = ({ thread }, item) => Messages.findOne({ tenantId: thread.tenantId,
    conversationId: thread._id, messageId: item.message_id }).lean()
  const unread = async (chat) => (await Threads.findOne({ tenantId: chat.thread.tenantId, _id: chat.thread._id }).lean()).unreadCount
  const data = async (response, expected = 200) => {
    const result = await response
    const body = await result.json()
    assert.equal(result.status, expected, JSON.stringify(body))
    return body.data
  }
  const summaryData = () => data(summary.GET(new Request(`${origin}/api/clients/messenger-summary`)))
  const reply = (chat, requestId = randomUUID(), conversationId = chat.thread._id) => messenger.POST(new Request(
    `${origin}/api/clients/${chat.client._id}/messenger`, {
      method: 'POST', headers: { 'Idempotency-Key': requestId },
      body: JSON.stringify({ provider: 'radist', conversationId, text: 'Ответ из Ведело' }),
    }), { params: Promise.resolve({ id: String(chat.client._id) }) })
  const sync = (chat, rows) => {
    const { cfg, entry, thread } = chat
    history = rows
    return withThread(cfg._id, 'radist', thread.threadKey, () => syncRecent(cfg, entry.data, thread))
  }

  await t.test('Ответ из МАКСа убирает непрочитанное из карточки и «Важного», эхо не возвращает его', async () => {
    const workspace = await setup()
    const chat = await open(workspace, workspace.sources[0])
    const incoming = message(chat, 'inbound', 1)
    await hook(chat, incoming)
    const clientId = String(chat.client._id)
    assert.equal((await summaryData()).unreadItems.find((item) => item.clientId === clientId).unreadCount, 1)
    const pushCount = pushes.length
    const answer = message(chat, 'outbound', 5)
    await hook(chat, answer)
    await Promise.all([hook(chat, incoming), hook(chat, answer), hook(chat, answer)])
    const received = await saved(chat, incoming)
    assert.equal(received.unread, false)
    assert.equal(received.status, 'received')
    assert.equal(received.liveReceived, true)
    assert.equal((await saved(chat, answer)).status, 'sent')
    assert.equal(await unread(chat), 0)
    const { byClientId, unreadItems } = await summaryData()
    assert.equal(byClientId[clientId].unreadCount, 0)
    assert.equal(unreadItems.some((item) => item.clientId === clientId), false)
    assert.equal(pushes.length, pushCount)
  })

  await t.test('Время отправки: задержки, дубли и одинаковая дата не прячут новые входящие', async () => {
    const workspace = await setup()
    const chat = await open(workspace, workspace.sources[0])
    const newer = message(chat, 'inbound', 9), equal = message(chat, 'inbound', 5)
    const older = message(chat, 'inbound', 1), late = message(chat, 'inbound', 4)
    const imported = message(chat, 'inbound', 2)
    await sync(chat, [imported])
    for (const item of [newer, equal, older]) await hook(chat, item)
    await hook(chat, message(chat, 'outbound', 5, { message_type: 'image' }))
    await hook(chat, message(chat, 'outbound', 3))
    const pushCount = pushes.length
    await Promise.all([hook(chat, late), hook(chat, imported), hook(chat, late)])
    assert.equal(pushes.length, pushCount)
    assert.equal(await unread(chat), 2)
    for (const item of [older, late, imported, equal, newer]) {
      const row = await saved(chat, item)
      assert.equal(row.unread, [equal, newer].includes(item))
      assert.equal(row.liveReceived, true)
    }
  })

  await t.test('Первый ответ неизвестному не создаёт ветку и подавляет пуш только для более ранних входящих', async () => {
    const workspace = await setup()
    const chat = unknown(workspace)
    const { tenantId } = chat.thread
    const Events = load('models/Events.js').default
    const answer = message(chat, 'outbound', 5)
    const pushCount = pushes.length
    await hook(chat, answer)
    await hook(chat, message(chat, 'outbound', 3))
    assert.equal(await findThread(chat), null)
    assert.equal(await Messages.countDocuments({ tenantId }), 0)
    assert.equal(await Clients.countDocuments({ tenantId }), 1)
    assert.equal(await Events.countDocuments({ tenantId }), 0)
    assert.equal(pushes.length, pushCount)
    const old = message(chat, 'inbound', 1), late = message(chat, 'inbound', 4)
    const equal = message(chat, 'inbound', 5), newer = message(chat, 'inbound', 6)
    await hook(chat, old)
    chat.thread = await findThread(chat)
    assert.equal(chat.thread.clientId, null)
    assert.equal((await saved(chat, old)).unread, false)
    assert.equal(await unread(chat), 0)
    assert.equal(pushes.length, pushCount)
    for (const item of [late, equal, newer, old]) await hook(chat, item)
    assert.equal(await unread(chat), 2)
    assert.equal(pushes.length, pushCount + 2)
    assert.equal(await saved(chat, answer), null)
    assert.equal((await saved(chat, late)).unread, false)
    assert.equal((await saved(chat, equal)).unread, true)
    assert.equal((await saved(chat, newer)).unread, true)
  })

  await t.test('Метка неизвестного не переносится на другого собеседника и в новую эпоху подключения', async () => {
    const workspace = await setup()
    const peerChanged = unknown(workspace, 21)
    const restarted = unknown(workspace, 22)
    for (const chat of [peerChanged, restarted]) await hook(chat, message(chat, 'outbound', 5))
    const assertUnread = async (chat) => {
      const pushCount = pushes.length
      const incoming = message(chat, 'inbound', 2)
      await hook(chat, incoming)
      chat.thread = await findThread(chat)
      assert.equal((await saved(chat, incoming)).unread, true)
      assert.equal(await unread(chat), 1)
      assert.equal(pushes.length, pushCount + 1)
    }
    await assertUnread(unknown(workspace, 21, '55443'))
    await configs().updateOne({ _id: workspace.cfg._id }, { $set: { 'sources.0.active': false } })
    await configs().updateOne({ _id: workspace.cfg._id }, { $set: {
      'sources.0.active': true, 'sources.0.receivingSince': new Date(time(1)),
    } })
    await assertUnread(restarted)
  })

  await t.test('Просроченная временная метка не подавляет пуш до очистки MongoDB', async (t) => {
    const workspace = await setup()
    const chat = unknown(workspace)
    const Marks = load('models/RadistMaxReplyMarks.js').default
    await Marks.init()
    assert.ok((await Marks.listIndexes()).some((index) => index.key.expiresAt === 1 && index.expireAfterSeconds === 0))
    await hook(chat, message(chat, 'outbound', 5))
    // Оставляем запись видимой до фонового удаления, но делаем просроченной по времени приложения.
    const now = Date.now()
    const { modifiedCount } = await Marks.updateOne({ tenantId: workspace.cfg._id }, { $set: { expiresAt: new Date(now + 60000) } })
    assert.equal(modifiedCount, 1)
    const incoming = message(chat, 'inbound', 1)
    const pushCount = pushes.length
    t.mock.timers.enable({ apis: ['Date'], now: now + 60001 })
    try {
      await hook(chat, incoming)
    } finally {
      t.mock.timers.reset()
    }
    chat.thread = await findThread(chat)
    assert.equal((await saved(chat, incoming)).unread, true)
    assert.equal(pushes.length, pushCount + 1)
  })

  await t.test('Эхо, запрет истории и исключённый собеседник не оставляют метку неизвестного', async () => {
    const workspace = await setup()
    const [echo, noHistory, excluded] = [21, 22, 23].map((chatId, i) => unknown(workspace, chatId, `5555${i}`))
    await hook(echo, message(echo, 'outbound', 5, { author: { actor: { type: 'integration' } } }))
    await configs().updateOne({ _id: workspace.cfg._id }, { $set: { 'sources.0.rules.history': false } })
    await hook(noHistory, message(noHistory, 'outbound', 5))
    await configs().updateOne({ _id: workspace.cfg._id }, { $set: { 'sources.0.rules.history': true } })
    chats.get(excluded.thread.chatId).blacklist_item_id = 1
    await hook(excluded, message(excluded, 'outbound', 5))
    delete chats.get(excluded.thread.chatId).blacklist_item_id
    for (const chat of [echo, noHistory, excluded]) {
      const incoming = message(chat, 'inbound', 1)
      const pushCount = pushes.length
      await hook(chat, incoming)
      chat.thread = await findThread(chat)
      assert.equal((await saved(chat, incoming)).unread, true)
      assert.equal(pushes.length, pushCount + 1)
    }
  })

  await t.test('История, квитанция, сбой, служебное сообщение и неподтверждённый вебхук не снимают непрочитанное', async () => {
    const workspace = await setup()
    const chat = await open(workspace, workspace.sources[0])
    const first = message(chat, 'inbound', 1)
    await hook(chat, first)
    const historical = message(chat, 'outbound', 9)
    await sync(chat, [historical])
    await hook(chat, historical, { type: 'messages.delivery.read' })
    assert.equal((await saved(chat, historical)).status, 'read')
    for (const [fields, options] of [
      [{ error_at: time(10) }, {}], [{ error_type: 'rejected' }, {}],
      [{ message_type: 'system' }, {}], [{ author: { actor: { type: 'integration' } } }, {}],
      [{ created_at: 'не дата' }, {}], [{ chat_id: 'другой' }, {}],
      [{}, { company: 99 }], [{}, { token: secret(), status: 401 }],
      [{}, { event: { message_id: randomUUID() } }], [{}, { event: { chat: { is_group: true } } }],
    ]) await hook(chat, message(chat, 'outbound', 9, fields), options)
    revoked.add(workspace.cfg._id)
    await hook(chat, message(chat, 'outbound', 9))
    revoked.delete(workspace.cfg._id)
    const second = message(chat, 'inbound', 2)
    await hook(chat, second)
    assert.equal(await unread(chat), 2)
    assert.equal((await saved(chat, first)).unread, true)
    assert.equal((await saved(chat, second)).unread, true)
    // Живое событие того же ID после тихого импорта — подтверждение, в отличие от квитанции.
    await hook(chat, historical)
    assert.equal(await unread(chat), 0)
  })

  await t.test('Успешная отправка из Ведело: ответ API, сводка, задержанное входящее и повтор запроса', async () => {
    const workspace = await setup()
    const chat = await open(workspace, workspace.sources[0])
    const first = message(chat, 'inbound', 1), newer = message(chat, 'inbound', 8)
    await hook(chat, first)
    await hook(chat, newer)
    const outgoing = message(chat, 'outbound', 5, { author: { actor: { type: 'integration' } } })
    sendResult = (input) => Response.json({ chat: { id: input.chat_id, is_group: false }, message: outgoing })
    const key = randomUUID(), sendCount = requests.length
    const response = await data(reply(chat, key), 201)
    assert.equal(response.conversations.find((row) => row._id === String(chat.thread._id)).unreadCount, 1)
    assert.equal(response.messages.find((row) => row.sentAt === time(1)).unread, false)
    const pushCount = pushes.length
    await hook(chat, message(chat, 'inbound', 4))
    await hook(chat, outgoing)
    const later = message(chat, 'inbound', 6)
    await hook(chat, later)
    await data(reply(chat, key), 201)
    assert.equal(requests.length, sendCount + 1)
    assert.equal(pushes.length, pushCount + 1)
    const clientId = String(chat.client._id)
    const unreadItem = (await summaryData()).unreadItems.find((item) => item.clientId === clientId)
    assert.equal(unreadItem.unreadCount, 2)
    assert.equal((await saved(chat, newer)).unread, true)
    assert.equal((await saved(chat, later)).unread, true)
  })

  for (const recovery of ['эхо', 'повтор запроса']) {
    await t.test(`После сбоя снятия непрочитанного помогает ${recovery} без второй отправки`, async (t) => {
      const workspace = await setup()
      const chat = await open(workspace, workspace.sources[0])
      const old = message(chat, 'inbound', 1), equal = message(chat, 'inbound', 5), newer = message(chat, 'inbound', 6)
      for (const item of [old, equal, newer]) await hook(chat, item)
      const outgoing = message(chat, 'outbound', 5, { author: { actor: { type: 'integration' } } })
      sendResult = (input) => Response.json({ chat: { id: input.chat_id, is_group: false }, message: outgoing })
      const key = randomUUID(), sendCount = requests.length, pushCount = pushes.length
      const failure = t.mock.method(Messages, 'updateMany', () => { throw new Error('Временный сбой MongoDB') }, { times: 1 })
      await data(reply(chat, key), 409)
      assert.equal(failure.mock.callCount(), 1)
      assert.equal((await findThread(chat)).maxAnsweredAt.toISOString(), time(5))
      assert.equal((await saved(chat, old)).unread, true)
      assert.equal(await unread(chat), 3)
      assert.equal(requests.length, sendCount + 1)
      if (recovery === 'эхо') {
        await hook(chat, message(chat, 'outbound', 9, { author: outgoing.author }))
        await hook(chat, { ...outgoing, created_at: time(9) })
        assert.equal(await unread(chat), 3)
        await hook(chat, outgoing)
        assert.equal(await unread(chat), 2)
      }
      const result = await data(reply(chat, key), 201)
      assert.equal(result.sentMessageId, String((await saved(chat, outgoing))._id))
      assert.equal((await saved(chat, old)).unread, false)
      assert.equal((await saved(chat, equal)).unread, true)
      assert.equal((await saved(chat, newer)).unread, true)
      assert.equal(await unread(chat), 2)
      assert.equal((await summaryData()).unreadItems.find((item) => item.clientId === String(chat.client._id)).unreadCount, 2)
      assert.equal(pushes.length, pushCount)
      assert.equal(requests.length, sendCount + 1)
    })
  }

  await t.test('Эхо, повтор и сохранённая граница ответа не переносятся через паузу', async (t) => {
    const workspace = await setup()
    const chat = await open(workspace, workspace.sources[0])
    const old = message(chat, 'inbound', 1)
    await hook(chat, old)
    const outgoing = message(chat, 'outbound', 5, { author: { actor: { type: 'integration' } } })
    sendResult = (input) => Response.json({ chat: { id: input.chat_id, is_group: false }, message: outgoing })
    const key = randomUUID(), sendCount = requests.length
    t.mock.method(Messages, 'updateMany', () => { throw new Error('Временный сбой MongoDB') }, { times: 1 })
    await data(reply(chat, key), 409)
    const scope = { tenantId: chat.thread.tenantId, _id: chat.thread._id }
    await Threads.updateOne(scope, { $set: { status: 'paused', allowReply: false } })
    await hook(chat, outgoing)
    await data(reply(chat, key), 403)
    await Threads.updateOne(scope, { $set: { status: 'open', allowReply: true, selectedAt: new Date(time(2)) } })
    await hook(chat, outgoing)
    await data(reply(chat, key), 409)
    const later = message(chat, 'inbound', 3)
    await hook(chat, later)
    assert.equal((await saved(chat, old)).unread, true)
    assert.equal((await saved(chat, later)).unread, true)
    assert.equal(await unread(chat), 2)
    assert.equal(requests.length, sendCount + 1)
  })

  await t.test('Повтор восстанавливает отправку, даже если исходящее ещё не записалось', async (t) => {
    const workspace = await setup()
    const chat = await open(workspace, workspace.sources[0])
    const incoming = message(chat, 'inbound', 1)
    await hook(chat, incoming)
    const outgoing = message(chat, 'outbound', 5, { author: { actor: { type: 'integration' } } })
    sendResult = (input) => Response.json({ chat: { id: input.chat_id, is_group: false }, message: outgoing })
    const key = randomUUID(), sendCount = requests.length
    t.mock.method(Messages, 'findOneAndUpdate', () => { throw new Error('Временный сбой MongoDB') }, { times: 1 })
    await data(reply(chat, key), 409)
    assert.equal(await saved(chat, outgoing), null)
    const result = await data(reply(chat, key), 201)
    const row = await saved(chat, outgoing)
    assert.equal(result.sentMessageId, String(row._id))
    assert.equal(row.sentAt.toISOString(), time(5))
    assert.equal(row.text, 'Ответ из Ведело')
    assert.equal((await saved(chat, incoming)).unread, false)
    assert.equal(await unread(chat), 0)
    assert.equal(requests.length, sendCount + 1)
  })

  await t.test('Первое сообщение по контакту: повтор восстанавливает непрочитанное без ещё одной отправки', async (t) => {
    const entry = source(11)
    entry.data.capabilities = { chat_id: true }
    const workspace = await setup([entry])
    const chat = await open(workspace, entry)
    chat.client.max = `https://max.ru/id${chat.thread.sourceChatId}`
    await chat.client.save()
    const incoming = message(chat, 'inbound', 1)
    await hook(chat, incoming)
    const outgoing = message(chat, 'outbound', 5, { author: { actor: { type: 'integration' } } })
    sendResult = (input) => Response.json({ chat: { id: input.chat_id, is_group: false }, message: outgoing })
    const input = { clientId: String(chat.client._id), requestId: randomUUID(), text: 'Ответ из Ведело',
      target: targetsFor(entry.data, chat.client)[0].key }
    const sendCount = requests.length
    const start = () => withThread(workspace.cfg._id, 'radist-admin', 'config', () => startRadist(workspace.cfg, entry.data, input))
    t.mock.method(Messages, 'updateMany', () => { throw new Error('Временный сбой MongoDB') }, { times: 1 })
    await assert.rejects(start(), { status: 409 })
    assert.equal(await unread(chat), 1)
    assert.deepEqual(await start(), { threadId: String(chat.thread._id) })
    assert.equal((await saved(chat, incoming)).unread, false)
    assert.equal(await unread(chat), 0)
    assert.equal(requests.length, sendCount + 1)
  })

  await t.test('Сбой транспорта, отказ Радиста и несовпадающий чат ответа не помечают сообщения', async () => {
    const workspace = await setup()
    const chat = await open(workspace, workspace.sources[0])
    const incoming = message(chat, 'inbound', 1)
    await hook(chat, incoming)
    for (const result of [
      () => Response.json({}, { status: 502 }),
      () => Response.json({ chat: { id: 99 }, message: message(chat, 'outbound', 9) }),
      () => Response.json({ chat: { id: 21 }, message: message(chat, 'outbound', 9, { error_at: time(10) }) }),
      () => Response.json({ chat: { id: 21 }, message: message(chat, 'outbound', 9, { created_at: 'не дата' }) }),
    ]) {
      sendResult = result
      await data(reply(chat), 409)
      assert.equal(await unread(chat), 1)
      assert.equal((await saved(chat, incoming)).unread, true)
    }
  })

  await t.test('Не затрагивает соседний чат, другой аккаунт, кабинет и канал', async () => {
    const workspace = await setup([source(11), source(12), source(13, 'vk_direct')])
    const [max, otherAccount, vk] = workspace.sources
    const foreign = await setup()
    const foreignChat = await open(foreign, foreign.sources[0])
    owner = owners.get(workspace.cfg._id)
    const target = await open(workspace, max)
    const neighbors = [await open(workspace, max, 22, '12346'), await open(workspace, otherAccount, 23),
      await open(workspace, vk, 24), foreignChat]
    const incoming = message(target, 'inbound', 1)
    for (const chat of [target, ...neighbors]) await hook(chat, { ...incoming, chat_id: chat.thread.sourceChatId })
    await data(reply(target, randomUUID(), foreignChat.thread._id), 404)
    await hook(neighbors[2], message(neighbors[2], 'outbound', 5))
    await hook(target, message(target, 'outbound', 5), { token: otherAccount.token })
    assert.equal(await unread(target), 1)
    await hook(target, message(target, 'outbound', 5))
    assert.equal(await unread(target), 0)
    for (const chat of neighbors) {
      assert.equal(await unread(chat), 1)
      assert.equal((await saved(chat, incoming)).unread, true)
    }
  })
})
