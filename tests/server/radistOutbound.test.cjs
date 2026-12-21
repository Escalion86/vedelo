const assert = require('node:assert/strict')
const { randomBytes, randomUUID } = require('node:crypto')
const test = require('node:test')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const origin = 'https://cabinet.test'
const companyId = 7
const start = new Date('2026-01-02T00:00:00Z')
const phone = 79000000101
const id = () => String(new mongoose.Types.ObjectId())

function request(path, body, secret) {
  return new Request(origin + path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Radist-Webhook-Secret': secret },
    body: JSON.stringify(body),
  })
}

test('Радист: первое исходящее из мессенджера', { timeout: 60000 }, async (t) => {
  assert.ok(process.env.MESSENGER_TEST_MONGOD, 'Нужен исполняемый файл временной MongoDB')
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  process.env.RADIST_ENCRYPTION_KEY = randomBytes(32).toString('base64')
  const owners = new Map(), revoked = new Set(), pushes = [], unexpected = []
  let owner, source, chat, providerAccount, historyRows, historyRead
  let contactResult, contactRead, contactFailure, extraChats, contactCalls
  const context = async () => ({ tenantId: owner._id, user: owner, session: { user: owner } })
  const { load } = await createLoader({
    '@server/getRequestContext': context,
    '@server/getTenantContext': context,
    '@server/getUserTariffAccess': async (tenantId) => ({
      user: owners.get(String(tenantId)), allowAvitoIntegration: true,
      allowTelegramIntegration: !revoked.has(String(tenantId)), allowVkIntegration: true,
    }),
    '@server/dbConnect': async () => assert.equal(mongoose.connection.readyState, 1),
    '@server/activityHistory': { recordActivityHistory: async () => {} },
    '@server/pushNotifications': { sendPushToTenant: async (item) => pushes.push(item) },
    '@models/Calls': {},
  })
  const { POST: webhook } = load('app/api/integrations/radist/webhook/route.js')
  const { GET: messenger } = load('app/api/clients/[id]/messenger/route.js')
  const { configs, hookDigest, seal } = load('server/radistApi.js')
  const { threadKey, syncRecent } = load('server/radistMessages.js')
  const { acknowledge, withThread } = load('server/messengerState.js')
  const [Clients, Threads, Messages, Events, Settings] =
    ['Clients', 'RadistConversations', 'RadistMessages', 'Events', 'SiteSettings'].map((name) => load(`models/${name}.js`).default)
  await Promise.all([Clients, Threads, Messages, Events, Settings].map((model) => model.init()))
  t.mock.method(global, 'fetch', async (url, { method }) => {
    const path = `https://api.radist.online/v2/companies/${companyId}/`
    if (method === 'GET' && url === `${path}messaging/chats/${chat.chat_id}`) return Response.json(chat)
    if (method === 'GET' && extraChats.has(url)) return Response.json(extraChats.get(url))
    if (method === 'GET' && url === `${path}contacts/?${new URLSearchParams({ phone: chat.phone })}`) {
      contactCalls += 1
      if (contactRead) await contactRead()
      if (contactFailure) return Response.json({}, { status: 502 })
      return Response.json(contactResult)
    }
    if (method === 'GET' && url.startsWith(`${path}messaging/messages/?`)) {
      const rows = structuredClone(historyRows)
      if (historyRead) await historyRead()
      return Response.json(rows)
    }
    if (method === 'GET' && url === `${path}connections/${source.id}`)
      return Response.json({ id: source.id, type: source.kind, params: { user_id: providerAccount } })
    unexpected.push(method)
    throw new Error('В тесте разрешена только проверка существующего чата и аккаунта')
  })
  t.after(() => assert.deepEqual(unexpected, []))
  let tenantId, secret
  const setup = async ({ kind = 'max_personal', rules = {}, chatFields = {}, sourceFields = {} } = {}) => {
    tenantId = id()
    owner = { _id: tenantId, role: 'dev' }
    owners.set(tenantId, owner)
    secret = randomBytes(32).toString('base64url')
    providerAccount = '701'
    source = {
      id: 11, kind, active: true, digest: hookDigest(secret), receivingSince: start, rulesSince: start,
      ...(kind === 'avito' || kind === 'telegram' ? { accountId: providerAccount } : {}),
      rules: { preset: 'work', history: true, allowReply: false, autoClient: true, autoLead: true, keepUnknown: true, notify: 'all', ...rules },
      ...sourceFields,
    }
    chat = { connection_id: source.id, chat_id: 21, source_chat_id: '12345', is_group: false, phone: `+${phone}`, name: 'Тестовый контакт', ...chatFields }
    const cfg = { _id: tenantId, companyId, sources: [source] }
    await configs().insertOne({ ...cfg, credentials: seal(cfg, randomUUID()) })
    pushes.length = 0
    historyRows = []
    historyRead = null
    contactResult = { count: 1, total_count: 1, items: [{ phones: [{ value: chat.phone }], chats: [structuredClone(chat)] }] }
    contactRead = null
    contactFailure = false
    extraChats = new Map()
    contactCalls = 0
  }
  const add = (fields = {}) => Clients.create({ tenantId, firstName: chat.name, ...fields })
  const thread = (fields = {}) => Threads.create({
    tenantId, companyId, connectionId: source.id, kind: source.kind, chatId: chat.chat_id,
    sourceChatId: chat.source_chat_id, threadKey: threadKey(companyId, source.id, chat.chat_id), status: 'open', ...fields,
  })
  const message = (fields = {}) => ({
    chat_id: chat.source_chat_id, message_id: randomUUID(), source_message_id: 'внешний-номер',
    direction: 'outbound', message_type: 'text', text: { text: 'Тестовое сообщение' }, author: null,
    created_at: '2026-01-02T00:00:01Z', ...fields,
  })
  const deliver = async (m = message(), { company = companyId, hookSecret = secret, eventFields = {}, status = 200 } = {}) => {
    const result = await webhook(request('/api/integrations/radist/webhook', {
      company_id: company, event_type: 'messages.create',
      event: { connection_id: source.id, chat_id: chat.chat_id, chat: { id: chat.chat_id, is_group: false }, message: m, ...eventFields },
    }, hookSecret))
    assert.equal(result.status, status)
    assert.deepEqual(await result.json(), { ok: status === 200 })
  }
  const card = async (client) => {
    const response = await messenger(request('/api/clients/messenger'), { params: Promise.resolve({ id: String(client._id) }) })
    assert.equal(response.status, 200)
    return (await response.json()).data
  }
  const counts = async () => Promise.all([Threads, Messages, Clients, Events].map((model) => model.countDocuments({ tenantId })))
  const sync = async (linked, rows) => {
    historyRows = rows
    const cfg = await configs().findOne({ _id: tenantId })
    return syncRecent(cfg, source, linked, { commitVerified: (write) =>
      withThread(tenantId, 'radist', linked.threadKey, async () => write(source,
        await Threads.findOne({ tenantId, _id: linked._id }).lean())),
    })
  }
  const read = (linked) => acknowledge({ provider: 'radist', Conversations: Threads, Messages,
    scope: { tenantId, _id: linked._id }, all: true })

  await t.test('Чёрный список запрещает оба направления, не удаляя прежние сообщения', async () => {
    for (const direction of ['inbound', 'outbound']) for (const bound of [false, true]) {
      await setup()
      const client = await add({ phone })
      if (bound) {
        await thread({ clientId: client._id })
        await deliver(message())
      }
      const before = await counts()
      chat.blacklist_item_id = 8
      await deliver(message({ direction }))
      assert.deepEqual(await counts(), before)
      assert.equal(pushes.length, 0)
      assert.equal(contactCalls, 0)
    }
  })

  await t.test('Два профиля номера и неизвестный номер соседа: ни клиента, ни заявки, ни уведомления', async () => {
    for (const direction of ['inbound', 'outbound']) for (const neighbourPhone of [null, `+${phone}`]) {
      for (const known of [false, true]) {
        await setup()
        if (known) await add({ phone })
        const neighbour = { ...chat, chat_id: 22, source_chat_id: '54321', phone: neighbourPhone }
        contactResult.items[0].chats.push(neighbour)
        extraChats.set(`https://api.radist.online/v2/companies/${companyId}/messaging/chats/22`, neighbour)
        await deliver(message({ direction }))
        assert.deepEqual(await counts(), [0, 0, known ? 1 : 0, 0])
        assert.equal(pushes.length, 0)
      }
    }
  })

  for (const kind of ['max_personal', 'telegram', 'vk_direct', 'whatsapp', 'avito']) {
    await t.test(`Первое исходящее ${kind}: разные профили номера требуют ручного выбора`, async () => {
      for (const neighbourPhone of [null, `+${phone}`]) {
        await setup({ kind })
        await add({ phone })
        const firstChat = structuredClone(chat)
        const neighbour = { ...chat, chat_id: 22, source_chat_id: '54321', phone: neighbourPhone }
        contactResult.items[0].chats.push(neighbour)
        extraChats.set(`https://api.radist.online/v2/companies/${companyId}/messaging/chats/22`, neighbour)
        await deliver()
        assert.deepEqual(await counts(), [0, 0, 1, 0])
        chat = neighbour
        extraChats.set(`https://api.radist.online/v2/companies/${companyId}/messaging/chats/21`, firstChat)
        await deliver()
        assert.deepEqual(await counts(), [0, 0, 1, 0])
        assert.equal(pushes.length, 0)
        assert.equal(contactCalls, neighbourPhone ? 2 : 1)
      }
    })
  }

  await t.test('Однозначный номер, ещё не индексированный чат, другой аккаунт и доказанный другой номер', async () => {
    for (const kind of ['max_personal', 'telegram', 'vk_direct', 'whatsapp', 'avito'])
    for (const direction of kind === 'max_personal' ? ['inbound', 'outbound'] : ['outbound'])
    for (const mode of ['empty', 'unindexed', 'account', 'otherPhone']) {
      await setup({ kind })
      await add({ phone })
      if (mode === 'empty') contactResult = { count: 0, total_count: 0, items: [] }
      else if (mode === 'unindexed') contactResult.items[0].chats = []
      else {
        const neighbour = { ...chat, chat_id: 22, source_chat_id: '54321',
          ...(mode === 'account' ? { connection_id: 12 } : { phone: '+79000000999' }) }
        contactResult.items[0].chats.push(neighbour)
        extraChats.set(`https://api.radist.online/v2/companies/${companyId}/messaging/chats/22`, neighbour)
      }
      await deliver(message({ direction }))
      assert.deepEqual(await counts(), [1, 1, 1, direction === 'inbound' ? 1 : 0])
      assert.equal(pushes.length, direction === 'inbound' ? 1 : 0)
      assert.equal(contactCalls, 1)
    }
  })

  await t.test('Ошибка транспорта и усечённый список не разрешают новую привязку', async () => {
    for (const kind of ['max_personal', 'telegram', 'vk_direct', 'whatsapp', 'avito'])
    for (const direction of kind === 'max_personal' ? ['inbound', 'outbound'] : ['outbound'])
    for (const failure of ['transport', 'partial', 'neighbour']) {
      await setup({ kind })
      await add({ phone })
      if (failure === 'transport') contactFailure = true
      else if (failure === 'partial') contactResult.total_count = 2
      else {
        contactResult.items[0].chats.push({ ...chat, chat_id: 22, source_chat_id: '54321' })
        extraChats.set(`https://api.radist.online/v2/companies/${companyId}/messaging/chats/22`, {})
      }
      await deliver(message({ direction }), { status: failure === 'partial' ? 200 : 503 })
      assert.deepEqual(await counts(), [0, 0, 1, 0])
      assert.equal(pushes.length, 0)
    }
  })

  await t.test('Проверенная ручная привязка и устойчивый идентификатор обходят только поиск номера', async () => {
    for (const kind of ['max_personal', 'telegram', 'vk_direct', 'whatsapp', 'avito'])
    for (const direction of kind === 'max_personal' ? ['inbound', 'outbound'] : ['outbound'])
    for (const stable of ['max_personal', 'telegram'].includes(kind) ? [false, true] : [false]) {
      await setup({ kind })
      const client = await add(stable ? (kind === 'telegram' ? { telegramUserId: '12345' } : { max: 'https://max.ru/id12345' }) : { phone })
      if (!stable) await thread({ clientId: client._id })
      contactFailure = true
      await deliver(message({ direction }))
      assert.deepEqual(await counts(), [1, 1, 1, direction === 'inbound' ? 1 : 0])
      assert.equal(contactCalls, 0)
    }
  })

  await t.test('Событие внутри поиска номера не ждёт блокировку внешнего события', async () => {
    for (const kind of ['max_personal', 'telegram', 'vk_direct', 'whatsapp', 'avito']) {
      await setup({ kind })
      await add({ phone })
      const outgoing = message()
      contactRead = async () => { contactRead = null; await deliver(outgoing) }
      await deliver(outgoing)
      assert.deepEqual(await counts(), [1, 1, 1, 0])
      assert.equal(pushes.length, 0)
      assert.equal(contactCalls, 2)
    }
  })

  await t.test('Повторная сверка после внешнего поиска отклоняет сменившиеся номер, профиль и права', async () => {
    for (const kind of ['max_personal', 'telegram', 'vk_direct', 'whatsapp', 'avito'])
    for (const changed of ['phone', 'peer', 'archive', 'tariff', 'pause']) {
      await setup({ kind })
      await add({ phone })
      contactRead = async () => {
        if (changed === 'phone') chat.phone = '+78005553535'
        else if (changed === 'peer') chat.source_chat_id = '54321'
        else if (changed === 'archive') owners.set(tenantId, { ...owner, archive: true })
        else if (changed === 'tariff') revoked.add(tenantId)
        else await configs().updateOne({ _id: tenantId, 'sources.id': source.id }, { $set: { 'sources.$.active': false } })
      }
      await deliver()
      assert.deepEqual(await counts(), [0, 0, 1, 0])
      assert.equal(pushes.length, 0)
      assert.equal(contactCalls, 1)
    }
  })

  await t.test('Прямая однозначная привязка Авито не запускает поиск номера первого исходящего', async () => {
    for (const neighbourPhone of [null, `+${phone}`]) {
      await setup({ kind: 'avito' })
      const client = await add({ phone })
      const Direct = load('models/AvitoConversations.js').default
      await Direct.create({ tenantId, clientId: client._id, avitoAccountId: providerAccount, avitoChatId: chat.source_chat_id })
      const neighbour = { ...chat, chat_id: 22, source_chat_id: '54321', phone: neighbourPhone }
      contactResult.items[0].chats.push(neighbour)
      extraChats.set(`https://api.radist.online/v2/companies/${companyId}/messaging/chats/22`, neighbour)
      contactFailure = true
      await deliver()
      assert.deepEqual(await counts(), [1, 1, 1, 0])
      assert.equal(String((await Threads.findOne({ tenantId }).lean()).clientId), String(client._id))
      assert.equal(contactCalls, 0)
      assert.equal(pushes.length, 0)
    }
  })

  await t.test('Другие входящие, Авито и доставка не запускают новый поиск номера', async () => {
    for (const kind of ['telegram', 'vk_direct', 'whatsapp', 'avito']) {
      for (const bound of [false, true]) {
        await setup({ kind })
        const client = await add({ phone })
        if (bound) await thread({ clientId: client._id })
        contactFailure = true
        await deliver(message({ direction: 'inbound' }))
        assert.equal(contactCalls, 0)
        const saved = await Threads.findOne({ tenantId }).lean()
        assert.ok(saved)
        const outgoing = message()
        await deliver(outgoing)
        assert.equal(contactCalls, 0)
        const result = await webhook(request('/api/integrations/radist/webhook', {
          company_id: companyId, event_type: 'messages.delivery.read',
          event: { connection_id: source.id, chat_id: chat.chat_id, message_id: outgoing.message_id },
        }, secret))
        assert.equal(result.status, 200)
        assert.equal((await Messages.findOne({ tenantId, messageId: outgoing.message_id }).lean()).status, 'read')
        assert.equal(contactCalls, 0)
      }
    }
  })

  await t.test('История до живого входящего: тишина импорта и ровно одна обработка после него', async () => {
    await setup()
    const client = await add({ phone })
    const linked = await thread({ clientId: client._id, selectedAt: start })
    const incoming = message({ direction: 'inbound' })
    await sync(linked, [incoming])
    const imported = await Messages.findOne({ tenantId, messageId: incoming.message_id }).lean()
    assert.equal(imported.unread, false)
    assert.equal(imported.liveReceived, false)
    assert.equal((await Threads.findById(linked._id).lean()).unreadCount, 0)
    assert.deepEqual(await counts(), [1, 1, 1, 0])
    assert.equal(pushes.length, 0)
    await Promise.all([deliver(incoming), deliver(incoming)])
    const received = await Messages.findOne({ tenantId, messageId: incoming.message_id }).lean()
    assert.equal(String(received._id), String(imported._id))
    assert.equal(received.unread, true)
    assert.equal(received.liveReceived, true)
    assert.equal((await Threads.findById(linked._id).lean()).unreadCount, 1)
    assert.deepEqual(await counts(), [1, 1, 1, 1])
    assert.equal(pushes.length, 1)
    await read(linked)
    await sync(linked, [incoming])
    await deliver(incoming)
    assert.equal((await Messages.findById(imported._id).lean()).unread, false)
    assert.equal((await Threads.findById(linked._id).lean()).unreadCount, 0)
    assert.equal(pushes.length, 1)
    assert.equal(await Events.countDocuments({ tenantId }), 1)
  })

  await t.test('Живое входящее во время получения истории не обрабатывается повторно после прочтения', async () => {
    await setup()
    const client = await add({ phone })
    const linked = await thread({ clientId: client._id, selectedAt: start })
    const incoming = message({ direction: 'inbound' })
    historyRead = async () => { await deliver(incoming); await read(linked) }
    await sync(linked, [incoming])
    await deliver(incoming)
    assert.deepEqual(await counts(), [1, 1, 1, 1])
    assert.equal((await Messages.findOne({ tenantId, messageId: incoming.message_id }).lean()).unread, false)
    assert.equal((await Threads.findById(linked._id).lean()).unreadCount, 0)
    assert.equal(pushes.length, 1)
  })

  await t.test('Первое живое событие после истории соблюдает аудиторию и отключение уведомлений', async () => {
    for (const [notify, muted, expected] of [['none', false, 0], ['unknown', false, 0], ['clients', false, 1], ['all', true, 0]]) {
      await setup({ rules: { notify } })
      const client = await add({ phone, messengerPushMuted: muted })
      const linked = await thread({ clientId: client._id, selectedAt: start })
      const incoming = message({ direction: 'inbound' })
      await sync(linked, [incoming])
      await deliver(incoming)
      assert.equal((await Messages.findOne({ tenantId, messageId: incoming.message_id }).lean()).unread, true)
      assert.equal(await Events.countDocuments({ tenantId }), 1)
      assert.equal(pushes.length, expected)
    }
  })

  await t.test('История не обходит ограничения тарифа, архив, паузу, личное исключение и границы приёма', async () => {
    for (const blocked of ['archive', 'tariff', 'paused', 'private', 'receivingSince', 'historySince', 'switchedAt', 'selectedAt']) {
      await setup()
      const client = await add({ phone })
      const linked = await thread({ clientId: client._id, selectedAt: start })
      const incoming = message({ direction: 'inbound' })
      await sync(linked, [incoming])
      const later = new Date('2026-01-02T00:00:02Z')
      if (blocked === 'archive') owners.set(tenantId, { ...owner, archive: true })
      else if (blocked === 'tariff') revoked.add(tenantId)
      else if (['paused', 'private'].includes(blocked))
        await Threads.updateOne({ tenantId, _id: linked._id }, { $set: { status: blocked } })
      else if (blocked === 'selectedAt')
        await Threads.updateOne({ tenantId, _id: linked._id }, { $set: { selectedAt: later } })
      else await configs().updateOne({ _id: tenantId, 'sources.id': source.id }, { $set: { [`sources.$.${blocked}`]: later } })
      await deliver(incoming)
      assert.equal((await Messages.findOne({ tenantId, messageId: incoming.message_id }).lean()).unread, false)
      assert.equal(await Events.countDocuments({ tenantId }), 0)
      assert.equal(pushes.length, 0)
    }
  })

  await t.test('Старые записи без метки, несовпадение ID, направления и времени не становятся новыми', async () => {
    for (const invalid of ['legacy', 'envelope', 'direction', 'time', 'chat']) {
      await setup()
      const client = await add({ phone })
      const linked = await thread({ clientId: client._id, selectedAt: start })
      const incoming = message({ direction: 'inbound' })
      await sync(linked, [{ ...incoming, ...(invalid === 'direction' ? { direction: 'outbound' } : {}) }])
      if (invalid === 'legacy') await Messages.collection.updateOne({ tenantId: linked.tenantId, messageId: incoming.message_id }, { $unset: { liveReceived: '' } })
      await deliver({ ...incoming, ...(invalid === 'time' ? { created_at: '2026-01-02T00:00:02Z' } : {}),
        ...(invalid === 'chat' ? { chat_id: 'другой-чат' } : {}) },
      invalid === 'envelope' ? { eventFields: { message_id: randomUUID() } } : {})
      assert.equal((await Messages.findOne({ tenantId, messageId: incoming.message_id }).lean()).unread, false)
      assert.equal(await Events.countDocuments({ tenantId }), 0)
      assert.equal(pushes.length, 0)
    }
  })

  await t.test('Метка живого события и уникальность сообщения изолированы по тенанту', async () => {
    const incomingId = randomUUID()
    for (let index = 0; index < 2; index += 1) {
      await setup()
      const client = await add({ phone })
      const linked = await thread({ clientId: client._id, selectedAt: start })
      const incoming = message({ direction: 'inbound', message_id: incomingId })
      await sync(linked, [incoming])
      await deliver(incoming)
      assert.deepEqual(await counts(), [1, 1, 1, 1])
      assert.equal(pushes.length, 1)
      assert.equal(pushes[0].tenantId, tenantId)
    }
  })

  await t.test('Неизвестный собеседник после тихого импорта: аудитория unknown без автосоздания клиента', async () => {
    await setup({ rules: { autoClient: false, notify: 'unknown' } })
    const linked = await thread({ selectedAt: start })
    const incoming = message({ direction: 'inbound' })
    await sync(linked, [incoming])
    assert.deepEqual(await counts(), [1, 1, 0, 0])
    await Promise.all([deliver(incoming), deliver(incoming)])
    assert.deepEqual(await counts(), [1, 1, 0, 1])
    assert.equal((await Threads.findById(linked._id).lean()).unreadCount, 1)
    assert.equal(pushes.length, 1)
  })

  await t.test('Автозаявка после истории соблюдает отдельную границу включения правила чата', async () => {
    await setup({ rules: { autoLead: false } })
    const client = await add({ phone })
    const linked = await thread({ clientId: client._id, selectedAt: start,
      autoLead: true, leadSince: new Date('2026-01-02T00:00:02Z') })
    const earlier = message({ direction: 'inbound' })
    const later = message({ direction: 'inbound', created_at: '2026-01-02T00:00:02Z' })
    await sync(linked, [later, earlier])
    await deliver(earlier)
    assert.equal(await Events.countDocuments({ tenantId }), 0)
    await deliver(later)
    await deliver(later)
    assert.deepEqual(await counts(), [1, 2, 1, 1])
    assert.equal(pushes.length, 2)
  })

  await t.test('Повтор после сбоя привязки автозаявки завершает то же живое событие из истории', async () => {
    await setup()
    const client = await add({ phone })
    const linked = await thread({ clientId: client._id, selectedAt: start })
    const incoming = message({ direction: 'inbound' })
    await sync(linked, [incoming])
    const update = Threads.updateOne
    let failed = false
    Threads.updateOne = function (scope, changes, ...rest) {
      if (!failed && changes.$set?.eventId) {
        failed = true
        throw new Error('Имитация сбоя привязки заявки')
      }
      return update.call(this, scope, changes, ...rest)
    }
    try { await deliver(incoming, { status: 503 }) } finally { Threads.updateOne = update }
    assert.equal(failed, true)
    const draft = await Events.findOne({ tenantId }).lean()
    assert.ok(draft)
    assert.equal((await Messages.findOne({ tenantId, messageId: incoming.message_id }).lean()).liveReceived, false)
    assert.equal(pushes.length, 0)
    await sync(linked, [incoming])
    await deliver(incoming)
    await deliver(incoming)
    assert.deepEqual(await counts(), [1, 1, 1, 1])
    assert.equal(String((await Threads.findById(linked._id).lean()).eventId), String(draft._id))
    assert.equal((await Messages.findOne({ tenantId, messageId: incoming.message_id }).lean()).unread, true)
    assert.equal(pushes.length, 1)
  })

  await t.test('Синхронизация сообщает только фактическое добавление или повышение статуса исходящего', async () => {
    await setup()
    const client = await add({ phone })
    const linked = await thread({ clientId: client._id, selectedAt: start })
    const outgoing = message()
    const first = await sync(linked, [outgoing])
    assert.equal(first.added, 1)
    assert.equal(first.hasMore, false)
    assert.equal(first.changed, true)
    assert.equal((await sync(linked, [outgoing])).changed, false)
    const delivered = { ...outgoing, delivered_at: '2026-01-02T00:00:02Z' }
    const advanced = await sync(linked, [delivered])
    assert.equal(advanced.added, 0)
    assert.equal(advanced.changed, true)
    assert.equal((await Messages.findOne({ tenantId, messageId: outgoing.message_id }).lean()).status, 'delivered')
    assert.equal((await sync(linked, [delivered])).changed, false)
    assert.equal((await sync(linked, [outgoing])).changed, false)
    const readMessage = { ...delivered, read_at: '2026-01-02T00:00:03Z' }
    assert.equal((await sync(linked, [readMessage])).changed, true)
    assert.equal((await sync(linked, [readMessage])).changed, false)
    assert.equal((await sync(linked, [{ ...readMessage, direction: 'inbound' }])).changed, false)
    assert.equal((await sync(linked, [{ ...readMessage, chat_id: 'чужой' }])).changed, false)
    assert.equal((await sync(linked, [{ ...readMessage, created_at: '2026-01-02T00:00:04Z' }])).changed, false)
    assert.equal((await Messages.findOne({ tenantId, messageId: outgoing.message_id }).lean()).status, 'read')
    const cfg = await configs().findOne({ _id: tenantId })
    const manual = await syncRecent(cfg, source, linked)
    assert.deepEqual(manual, { hasMore: false, added: 0 })
    assert.equal(pushes.length, 0)
    assert.equal(await Events.countDocuments({ tenantId }), 0)
  })

  await t.test('МАКС: сообщение в карточке, параллельный повтор, затем обычное входящее', async () => {
    await setup()
    const client = await add({ phone })
    const outbound = message()
    await Promise.all([deliver(outbound), deliver(outbound)])
    const { conversations, messages } = await card(client)
    assert.deepEqual(messages.map((m) => [m.text, m.direction, m.unread]), [[outbound.text.text, 'outgoing', false]])
    assert.equal(conversations.length, 1)
    assert.equal(conversations[0].unreadCount, 0)
    assert.equal(conversations[0].canReply, false)
    assert.deepEqual(await counts(), [1, 1, 1, 0])
    assert.equal(pushes.length, 0)
    const incoming = message({ direction: 'inbound', created_at: '2026-01-02T00:00:02Z' })
    await deliver(incoming)
    await deliver(incoming)
    const updated = await card(client)
    assert.equal(updated.conversations[0]._id, conversations[0]._id)
    assert.equal(updated.conversations[0].unreadCount, 1)
    assert.deepEqual(updated.messages.map((m) => [m.direction, m.unread]), [['outgoing', false], ['incoming', true]])
    assert.deepEqual(await counts(), [1, 2, 1, 1])
    assert.equal(pushes.length, 1)
  })

  await t.test('Все источники пилота, в том числе проверенный идентификатор без номера', async () => {
    for (const [kind, fields] of [
      ['max_personal', { max: 'https://max.ru/id12345' }], ['telegram', { telegramUserId: '12345' }],
      ['vk_direct', { phone }], ['whatsapp', { whatsapp: phone }], ['avito', { phone }],
    ]) {
      await setup({ kind, ...(!fields.phone && !fields.whatsapp ? { chatFields: { phone: null } } : {}) })
      const client = await add(fields)
      await deliver(message({ chat_id: String(chat.chat_id) }))
      assert.deepEqual((await card(client)).conversations.map((c) => c.kind), [kind])
      assert.deepEqual(await counts(), [1, 1, 1, 0])
      assert.equal(pushes.length, 0)
    }
  })

  await t.test('Неоднозначные и чужие контакты не попадают в карточки или неразобранные', async () => {
    for (const candidates of [[], [{ tenantId: id(), phone }], [{ archive: true, phone }],
      [{ phone }, { max: `+${phone}` }], [{ phone }, { max: 'https://max.ru/id12345' }]]) {
      await setup()
      for (const candidate of candidates) await add(candidate)
      const before = await counts()
      await deliver()
      assert.deepEqual(await counts(), before)
      assert.equal(pushes.length, 0)
    }
  })

  await t.test('Фильтры вебхука, источника и чата выполняются до создания ветки', async () => {
    for (const [options, fields, envelope] of [
      [{ rules: { history: false } }], [{ sourceFields: { rules: undefined } }],
      [{ sourceFields: { active: false } }], [{ kind: 'max_bot' }],
      [{ chatFields: { is_group: true } }], [{ chatFields: { connection_id: 12 } }],
      [{ chatFields: { blacklist_item_id: 4 } }], [{}, { chat_id: 'соседний-чат' }],
      [{}, { created_at: '2026-01-01T23:59:59Z' }], [{}, { created_at: 'не дата' }],
      [{}, { author: { actor: { type: 'integration' } } }],
      [{}, {}, { company: 8 }], [{}, {}, { hookSecret: 'a'.repeat(43), status: 401 }],
    ]) {
      await setup(options)
      await add({ phone })
      await deliver(message(fields), envelope)
      assert.deepEqual(await counts(), [0, 0, 1, 0])
      assert.equal(pushes.length, 0)
    }
  })

  await t.test('Личное исключение, пауза или другой номер ветки того же собеседника блокируют новую ветку', async () => {
    for (const status of ['private', 'paused', 'open']) {
      await setup()
      const client = await add({ phone })
      await thread({ clientId: client._id, status, chatId: 20, threadKey: threadKey(companyId, source.id, 20) })
      await deliver()
      assert.deepEqual(await counts(), [1, 0, 1, 0])
    }
  })

  await t.test('Авито и Телеграм: сменившийся аккаунт или неподтверждённый переход с прямого канала', async () => {
    for (const kind of ['avito', 'telegram']) {
      for (const changed of [true, false]) {
        await setup({ kind })
        await add({ phone })
        if (changed) providerAccount = '702'
        else await Settings.create({ tenantId, custom: kind === 'avito' ? { avitoEnabled: true, avitoUserId: providerAccount } : {
          telegramBusinessEnabled: true, telegramBusinessConnectionId: 'direct', telegramBusinessAccountUserId: providerAccount,
        } })
        await deliver()
        assert.deepEqual(await counts(), [0, 0, 1, 0])
        assert.equal(pushes.length, 0)
      }
    }
  })

  await t.test('Привязанная ветка принимает исходящие и без истории либо без правил', async () => {
    for (const options of [{ rules: { history: false } }, { sourceFields: { rules: undefined } }]) {
      await setup(options)
      const client = await add({ phone })
      const linked = await thread({ clientId: client._id })
      const outgoing = message()
      await deliver(outgoing)
      await deliver(outgoing)
      const saved = await Messages.findOne({ tenantId, messageId: outgoing.message_id }).lean()
      assert.equal(String(saved.conversationId), String(linked._id))
      assert.equal(saved.unread, false)
      assert.deepEqual(await counts(), [1, 1, 1, 0])
      assert.equal(pushes.length, 0)
    }
  })
})
