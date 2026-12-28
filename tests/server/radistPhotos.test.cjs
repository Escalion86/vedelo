const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID, randomBytes } = require('node:crypto')
const { EventEmitter } = require('node:events')
const { Readable } = require('node:stream')
const mongoose = require('mongoose')
const { startTestMongo } = require('./startTestMongo.cjs')
const { createLoader } = require('./loadWithAliases.cjs')

const id = () => String(new mongoose.Types.ObjectId())
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jR88AAAAASUVORK5CYII=', 'base64')
const sourceUrl = 'https://radist2.cdn.radist.online/user_uploads/synthetic/photo.png?signature=private-test-value'
const bucketUrl = 'https://ams3.digitaloceanspaces.com/radist2/user_uploads/synthetic/recovered.png'
const photoRoute = 'app/api/clients/[id]/messenger/photos/[messageId]/route.js'

// Настоящие обработчики и MongoDB; только синтетические данные и подменённый транспорт.
test('Радист: фото клиента, восстановление и границы доступа', { skip: !process.env.MESSENGER_TEST_MONGOD, timeout: 60000 }, async (t) => {
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const tenantId = id(), foreign = id(), companyId = 82, connectionId = 13, chatId = 24
  const clientId = id(), otherClientId = id(), threadId = id(), peer = 'peer-24'
  const owner = { _id: tenantId, tenantId, role: 'dev' }
  let actor = owner, tariff = true, chatChange = {}, history = [], requests = [], downloads = []
  let dnsRecords = [{ address: '93.184.215.14', family: 4 }], file, beforeEnd
  const extraChats = new Map()
  const access = async () => ({ user: actor, allowAvitoIntegration: tariff, allowTelegramIntegration: true, allowVkIntegration: true })
  const secret = randomBytes(32).toString('base64url'), key = randomBytes(32).toString('hex')
  process.env.RADIST_ENCRYPTION_KEY = randomBytes(32).toString('base64')
  const mockGet = (url, opts, callback) => {
    const request = new EventEmitter()
    downloads.push({ url: String(url), opts })
    assert.equal(opts.headers['X-Api-Key'], undefined)
    assert.equal(opts.headers.Cookie, undefined)
    assert.equal(opts.family, 4)
    opts.lookup(url.hostname, { all: true }, (error, records) => {
      if (error) return request.emit('error', error)
      assert.deepEqual(records, dnsRecords)
      const result = typeof file === 'function' ? file(url) : file
      const response = Readable.from((async function* () {
        yield* (result?.chunks || [png])
        await beforeEnd?.()
      })())
      response.statusCode = result?.status || 200
      response.headers = { 'content-type': 'image/png', 'set-cookie': 'never-forward', ...result?.headers }
      callback(response)
    })
    return request
  }
  const { load } = await createLoader({
    '@server/getTenantContext': async () => ({ tenantId: actor?.tenantId, user: actor, session: { user: actor } }),
    '@server/getUserTariffAccess': access,
    '@server/dbConnect': async () => {},
    '@server/integrationAccess': { hasIntegrationAccess: () => false },
    '@server/telegramBusiness': {},
    '@server/avito': {},
    '@server/vkGroup': {},
    '@server/telegramConversationReply': {},
    '@models/SiteSettings': {},
    '@models/Calls': {},
    '@server/pushNotifications': { sendPushToTenant: async () => assert.fail('Неожиданное уведомление') },
    'node:https': { get: mockGet },
    'node:dns/promises': { lookup: async () => dnsRecords },
  })
  const { configs, seal, hookDigest } = load('server/radistApi.js')
  const { threadKey, syncRecent } = load('server/radistMessages.js')
  const webhook = load('app/api/integrations/radist/webhook/route.js').POST
  const messenger = load('app/api/clients/[id]/messenger/route.js')
  const Clients = load('models/Clients.js').default
  const Threads = load('models/RadistConversations.js').default
  const Messages = load('models/RadistMessages.js').default
  const kind = 'max_personal'
  const cfg = { _id: tenantId, companyId, sources: [{ id: connectionId, kind, active: true, digest: hookDigest(secret), rules: { history: true } }] }
  cfg.credentials = seal(cfg, key)
  await configs().insertOne(cfg)
  await Clients.insertMany([clientId, otherClientId].map((_id) => ({ tenantId, _id, firstName: 'Тест' })))
  const thread = (await Threads.create({ tenantId, clientId, _id: threadId, companyId, connectionId, kind, chatId, sourceChatId: peer,
    threadKey: threadKey(companyId, connectionId, chatId), status: 'open', allowReply: true })).toObject()
  const sentAt = () => new Date().toISOString()
  const message = (direction = 'inbound', url = sourceUrl, caption = 'Подпись') => ({
    message_type: 'image', image: { url, caption, mime_type: 'image/png', size: png.length },
    message_id: randomUUID(), chat_id: peer, created_at: sentAt(), direction,
  })
  const hook = async (m, source = connectionId, chat = chatId, token = secret) => assert.equal((await webhook(new Request('https://cabinet.test/webhook', {
    method: 'POST', headers: { 'X-Radist-Webhook-Secret': token }, body: JSON.stringify({
      company_id: companyId, event_type: 'messages.create', event: { connection_id: source, chat_id: chat, message: m },
    }),
  }))).status, 200)
  const historyData = async (response, status) => {
    assert.equal(response.status, status)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    const { data } = await response.json()
    for (const value of [sourceUrl, bucketUrl, key, secret, 'private-test-value']) assert.ok(!JSON.stringify(data).includes(value))
    return data
  }
  const paramsFor = (id) => ({ params: Promise.resolve({ id }) })
  const messengerUrl = (id) => `https://cabinet.test/api/clients/${id}/messenger`
  const local = async () => (await historyData(
    await messenger.GET(new Request(`${messengerUrl(clientId)}?provider=radist`), paramsFor(clientId)), 200
  )).messages
  const reply = (text, client = clientId) => messenger.POST(new Request(messengerUrl(client), {
    method: 'POST', body: JSON.stringify({ provider: 'radist', conversationId: threadId, text }),
  }), paramsFor(client))
  const expectedPhoto = (row) => `/api/clients/${clientId}/messenger/photos/${row._id}`
  const saved = (external) => Messages.findOne({ tenantId, conversationId: threadId, messageId: external.message_id }).lean()
  const photo = (messageId, client = clientId) => load(photoRoute).GET(new Request('https://cabinet.test/api/?url=http://127.0.0.1/'), {
    params: Promise.resolve({ id: client, messageId }),
  })
  const verifyPng = async (r) => {
    assert.equal(r.status, 200)
    assert.equal(r.headers.get('content-type'), 'image/png')
    assert.equal(r.headers.get('cache-control'), 'private, no-store')
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(r.headers.get('cross-origin-resource-policy'), 'same-origin')
    assert.equal(r.headers.get('set-cookie'), null)
    assert.deepEqual(Buffer.from(await r.arrayBuffer()), png)
  }
  t.mock.method(global, 'fetch', async (value, opt) => {
    const url = new URL(value)
    const path = url.pathname.replace(`/v2/companies/${companyId}/`, '')
    assert.equal(url.origin, 'https://api.radist.online')
    assert.equal(opt.headers['X-Api-Key'], key)
    if (path === 'messaging/messages/' && opt.method === 'POST') {
      const { chat_id, message_type, text } = JSON.parse(opt.body)
      assert.equal(chat_id, chatId)
      assert.equal(message_type, 'text')
      return Response.json({ chat: { id: chatId, is_group: false }, message: { ...message('outbound'), message_type, image: null, text } })
    }
    assert.equal(opt.method, 'GET')
    requests.push({ path, params: url.searchParams })
    if (path === `messaging/chats/${chatId}`) return Response.json({ chat_id: chatId, connection_id: connectionId, source_chat_id: peer, is_group: false, ...chatChange })
    if (extraChats.has(path)) return Response.json(extraChats.get(path))
    if (path === 'messaging/messages/') {
      assert.equal(url.searchParams.get('chat_id'), String(chatId))
      assert.equal(url.searchParams.get('limit'), '20')
      return Response.json(history)
    }
    assert.fail(`Неожиданный маршрут: ${path}`)
  })
  const seedOld = async (m) => (await Messages.create({ tenantId, conversationId: threadId, kind, messageId: m.message_id,
    sentAt: m.created_at, text: '[Фото]', direction: m.direction === 'outbound' ? 'outgoing' : 'incoming', unread: false, status: 'read' })).toObject()

  const incoming = message()
  const outgoing = { ...message('outbound', sourceUrl, ''), created_at: new Date(Date.parse(incoming.created_at) + 1).toISOString() }
  await t.test('Вебхук: фото в обе стороны, прочтение после ответа, идемпотентность и локальный адрес', async () => {
    await hook(incoming)
    assert.equal((await Threads.findOne({ tenantId, _id: threadId }).lean()).unreadCount, 1)
    await hook(outgoing)
    await hook(incoming)
    requests = []
    const dto = await local()
    assert.equal(dto.length, 2)
    const got = dto.find((m) => m.direction === 'incoming'), sent = dto.find((m) => m.direction === 'outgoing')
    assert.equal(got.text, 'Подпись')
    assert.equal(got.unread, false)
    assert.deepEqual(got.attachments, [{ photoUrl: expectedPhoto(got) }])
    assert.deepEqual(sent.attachments, [{ photoUrl: expectedPhoto(sent) }])
    assert.deepEqual(requests, [])
    assert.equal((await saved(incoming)).photoSource, undefined)
    await verifyPng(await photo(got._id))
    await verifyPng(await photo(sent._id))
    assert.equal(requests.filter(({ path }) => path === 'messaging/messages/').length, 0)
    assert.equal((await Threads.findOne({ tenantId, _id: threadId }).lean()).unreadCount, 0)
  })

  await t.test('После текстового ответа POST сохраняет фотографии и подписи из GET только для разработчика', async () => {
    const before = await local()
    const text = 'Текстовый ответ из кабинета'
    const after = await historyData(await reply(text), 201)
    assert.equal(after.messages.find((m) => m._id === after.sentMessageId)?.text, text)
    for (const row of before) {
      const updated = after.messages.find((m) => m._id === row._id)
      assert.deepEqual(updated?.attachments, [{ photoUrl: expectedPhoto(row) }])
      assert.equal(updated.text, row.text)
      assert.equal(updated.isPhoto, true)
    }
    assert.equal((await reply(text, otherClientId)).status, 404)

    actor = { ...owner, role: 'admin' }
    try {
      const restricted = await reply('Ответ владельца без доступа к фото')
      assert.equal(restricted.status, 403)
      const body = await restricted.text()
      for (const row of before) {
        assert.ok(!body.includes(expectedPhoto(row)))
        assert.ok(!body.includes(row._id))
      }
      assert.ok(!body.includes(sourceUrl))
    } finally { actor = owner }
  })

  await t.test('Клиентский флаг не открывает фото и не сохраняет ссылки из истории', async () => {
    process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS = '1'
    actor = { ...owner, role: 'user' }
    try {
      const image = message('outbound', bucketUrl, 'Только разработчику')
      history = [image]
      await syncRecent(cfg, cfg.sources[0], thread)
      const row = await Messages.findOne({ tenantId, conversationId: threadId, messageId: image.message_id }).select('+photoSource').lean()
      assert.equal((await photo(String(row._id))).status, 403)
      assert.equal(row.photoCaption, undefined)
      assert.equal(row.photoSource, undefined)
    } finally {
      actor = owner
      delete process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS
      history = []
    }
  })

  await t.test('Повторная история дополняет ровно совпавшую старую запись, не меняет прочтение', async () => {
    const old = message('outbound', bucketUrl, 'Из истории')
    const row = await seedOld(old)
    assert.deepEqual((await local()).find((m) => m._id === String(row._id)).attachments, [{ photoUrl: expectedPhoto(row) }])
    history = [{ ...old, direction: 'inbound' }, { ...old, chat_id: 'another-peer' }, { ...old, created_at: new Date(+row.sentAt + 1).toISOString() }, old]
    let changed
    await syncRecent(cfg, cfg.sources[0], thread, { commitVerified: async (write) => { changed = await write(cfg.sources[0], thread) } })
    assert.deepEqual(changed, { hasMore: false, added: 0, changed: true })
    const dto = (await local()).find((m) => m._id === String(row._id))
    assert.equal(dto.text, 'Из истории')
    assert.equal(dto.status, 'read')
    assert.equal(dto.unread, false)
    await verifyPng(await photo(dto._id))
  })

  await t.test('Запрос старого фото: окно по дате, точный ID, без создания/импорта соседних сообщений', async () => {
    const old = message('inbound', bucketUrl, 'Восстановлено'), row = await seedOld(old)
    const count = await Messages.countDocuments({ tenantId })
    requests = []
    history = [message(), { ...old, chat_id: 'other' }, { ...old, direction: 'outbound' }, { ...old, created_at: new Date(+row.sentAt + 1).toISOString() }, old]
    await verifyPng(await photo(String(row._id)))
    const lookups = requests.filter(({ path }) => path === 'messaging/messages/')
    assert.equal(lookups.length, 1)
    assert.ok(Date.parse(lookups[0].params.get('since')) <= +row.sentAt)
    assert.ok(Date.parse(lookups[0].params.get('until')) > +row.sentAt)
    assert.ok(Date.parse(lookups[0].params.get('until')) - Date.parse(lookups[0].params.get('since')) <= 2000)
    assert.equal((await local()).find((m) => m._id === String(row._id)).text, 'Восстановлено')
    assert.equal(await Messages.countDocuments({ tenantId }), count)
    assert.equal(await Threads.countDocuments({ tenantId }), 1)
    const missing = message(), absent = await seedOld(missing)
    history = [{ ...missing, message_id: randomUUID(), source_message_id: missing.message_id }, { ...missing, chat_id: 'other' }]
    requests = []
    assert.equal((await photo(String(absent._id))).status, 404)
    assert.equal((await photo(String(absent._id))).status, 404)
    assert.equal(requests.filter(({ path }) => path === 'messaging/messages/').length, 1)
  })

  await t.test('Просроченная ссылка обновляется, а обычный текст «[Фото]» не загружает историю', async () => {
    const stale = message()
    const plainMessages = ['[Фото]', '[Фото] инструкция'].map((text) => ({ ...message(), message_type: 'text', image: null, text: { text } }))
    await hook(stale)
    for (const plain of plainMessages) await hook(plain)
    const staleRow = await saved(stale)
    file = (url) => url.search ? { status: 403 } : undefined
    history = [{ ...stale, image: { ...stale.image, url: bucketUrl } }]
    requests = []; downloads = []
    await verifyPng(await photo(String(staleRow._id)))
    assert.deepEqual(downloads.map(({ url }) => url), [sourceUrl, bucketUrl])
    assert.equal(requests.filter(({ path }) => path === 'messaging/messages/').length, 1)
    file = undefined
    requests = []; downloads = []
    const rows = await local()
    for (const plain of plainMessages) {
      const { _id } = await saved(plain)
      const { text, isPhoto, attachments } = rows.find((m) => m._id === String(_id))
      assert.equal(text, plain.text.text)
      assert.equal(isPhoto, false)
      assert.deepEqual(attachments, [])
      assert.equal((await photo(String(_id))).status, 404)
    }
    assert.deepEqual(requests, [])
    assert.deepEqual(downloads, [])
  })

  await t.test('Растровое содержимое, лимит потока и документированные HTTPS-адреса', async () => {
    const { downloadRadistPhoto, maxRadistPhotoBytes } = load('server/radistPhotoTransport.js')
    for (const url of [
      'http://radist2.cdn.radist.online/photo.png', 'https://127.0.0.1/photo.png',
      'https://radist2.cdn.radist.online.example.test/photo.png', 'https://example.test/photo.png',
      'https://key@radist2.cdn.radist.online/photo.png', 'https://radist2.cdn.radist.online:444/photo.png',
      'https://ams3.digitaloceanspaces.com/another-bucket/photo.png', 'https://ams3.digitaloceanspaces.com/radist2/%2f..%2fother.png',
    ]) {
      downloads = []
      assert.equal(await downloadRadistPhoto(url), null)
      assert.equal(downloads.length, 0)
    }
    for (const address of ['127.0.0.1', '169.254.169.254', '10.0.0.1', '100.64.1.1']) {
      dnsRecords = [{ address, family: 4 }]
      assert.equal(await downloadRadistPhoto(sourceUrl), null)
    }
    dnsRecords = [{ address: '93.184.215.14', family: 4 }]
    for (const response of [
      { status: 302, headers: { location: 'https://example.test/photo.png' } },
      { headers: { 'content-type': 'image/svg+xml' }, chunks: [Buffer.from('<svg/>')] },
      { chunks: [Buffer.from('<html>подмена</html>')] },
      { headers: { 'content-type': 'text/html' } },
      { headers: { 'content-type': 'image/jpeg' } },
      { headers: { 'content-encoding': 'gzip' } },
      { headers: { 'content-length': String(maxRadistPhotoBytes + 1) } },
      { chunks: [png, Buffer.alloc(maxRadistPhotoBytes)] },
    ]) {
      file = response
      downloads = []
      assert.equal(await downloadRadistPhoto(sourceUrl), null)
      assert.equal(downloads.length, 1)
    }
    file = undefined
  })

  await t.test('Нет обхода доступа: кабинет, клиент, роль, тариф, пауза, приватность, смена источника', async () => {
    const row = await saved(incoming), messageId = String(row._id)
    requests = []; downloads = []
    assert.equal((await photo(messageId, otherClientId)).status, 404)
    assert.equal((await photo(id())).status, 404)
    actor = null
    assert.equal((await photo(messageId)).status, 401)
    actor = { _id: foreign, tenantId: foreign, role: 'dev' }
    assert.equal((await photo(messageId)).status, 404)
    actor = { ...owner, role: 'admin' }
    assert.equal((await photo(messageId)).status, 403)
    const denied = await messenger.GET(new Request(`${messengerUrl(clientId)}?provider=radist`), paramsFor(clientId))
    assert.equal(denied.status, 403)
    assert.doesNotMatch(await denied.text(), /attachments|photoUrl|Подпись/)
    actor = { ...owner, impersonation: { active: true } }
    assert.equal((await photo(messageId)).status, 403)
    actor = owner; tariff = false
    assert.equal((await photo(messageId)).status, 403)
    tariff = true
    for (const patch of [{ status: 'private' }, { status: 'paused' }, { companyId: 99 }, { connectionId: 99 }, { historySince: new Date(+row.sentAt + 1) }]) {
      await Threads.updateOne({ tenantId, _id: threadId }, { $set: patch })
      assert.equal((await photo(messageId)).status, 404)
      await Threads.updateOne({ tenantId, _id: threadId }, { $set: { status: 'open', companyId, connectionId }, $unset: { historySince: 1 } })
    }
    await Clients.updateOne({ tenantId, _id: clientId }, { $set: { archive: true } })
    assert.equal((await photo(messageId)).status, 404)
    await Clients.updateOne({ tenantId, _id: clientId }, { $set: { archive: false } })
    assert.deepEqual(requests, [])
    for (const patch of [{ connection_id: 44 }, { source_chat_id: 'other' }, { is_group: true }, { blacklist_item_id: 1 }]) {
      chatChange = patch
      assert.equal((await photo(messageId)).status, 404)
    }
    chatChange = {}
    assert.deepEqual(downloads, [])
    beforeEnd = async () => { await Threads.updateOne({ tenantId, _id: threadId }, { $set: { status: 'private' } }) }
    assert.equal((await photo(messageId)).status, 404)
    beforeEnd = undefined
    await Threads.updateOne({ tenantId, _id: threadId }, { $set: { status: 'open' } })
  })

  await t.test('При выключенной истории новое фото доступно, старое не запрашивается', async () => {
    const old = message(), row = await seedOld(old)
    const existing = await saved(incoming)
    await configs().updateOne({ _id: tenantId }, { $set: { 'sources.0.rules.history': false } })
    requests = []
    assert.equal((await photo(String(row._id))).status, 404)
    await verifyPng(await photo(String(existing._id)))
    assert.equal(requests.filter(({ path }) => path === 'messaging/messages/').length, 0)
  })

  await t.test('Тот же контракт работает для другого поддерживаемого канала', async () => {
    const connection = 14, chat = 25, otherKind = 'vk_direct', otherPeer = 'peer-25'
    const token = randomBytes(32).toString('base64url')
    extraChats.set(`messaging/chats/${chat}`, { chat_id: chat, connection_id: connection, source_chat_id: otherPeer, is_group: false })
    await configs().updateOne({ _id: tenantId }, { $push: { sources: { id: connection, kind: otherKind, active: true, digest: hookDigest(token), rules: { history: true } } } })
    const otherThread = await Threads.create({ tenantId, clientId, companyId, connectionId: connection, kind: otherKind,
      chatId: chat, sourceChatId: otherPeer, threadKey: threadKey(companyId, connection, chat), status: 'open' })
    const image = { ...message('outbound', sourceUrl, 'Фото из ВК'), chat_id: otherPeer }
    await hook(image, connection, chat, token)
    const row = await Messages.findOne({ tenantId, conversationId: otherThread._id, messageId: image.message_id }).lean()
    const dto = (await local()).find((m) => m._id === String(row._id))
    assert.equal(dto.text, 'Фото из ВК')
    await verifyPng(await photo(dto._id))
  })
})
