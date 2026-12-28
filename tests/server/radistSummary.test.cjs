const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { startTestMongo } = require('./startTestMongo.cjs')
const { createLoader } = require('./loadWithAliases.cjs')

const id = () => String(new mongoose.Types.ObjectId())

test('Сводка и переписка Авито после переключения на Радист', { timeout: 60000 }, async (t) => {
  assert.ok(process.env.MESSENGER_TEST_MONGOD, 'Не задан путь к тестовому mongod')
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const tenantId = id()
  const foreignTenant = id()
  const owner = { _id: tenantId, role: 'dev', tenantId }
  let actor = owner
  const context = async () => ({ tenantId, user: actor, session: { user: actor } })
  const delivered = []
  let radistMessages
  const { load } = await createLoader({
    '@server/getRequestContext': context,
    '@server/getTenantContext': context,
    '@server/dbConnect': async () => {},
    '@server/getUserTariffAccess': async () => ({ user: owner, allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true }),
    '@server/integrationAccess': {
      hasIntegrationAccess: (_, provider) => provider === 'avito',
      getIntegrationAccessError: () => 'Закрыто',
    },
    '@server/telegramBusiness': {},
    '@server/avito': {},
    '@server/vkGroup': {},
    '@server/telegramConversationReply': {},
    '@models/Calls': {},
    '@models/SiteSettings': {},
    '@server/radistMessages': {
      // Подменена только граница доставки; выбор ветки и запись статуса — реальные.
      sendRadist: async (thread, text) => {
        delivered.push(String(thread._id))
        return radistMessages.create({ tenantId: thread.tenantId, conversationId: thread._id,
          messageId: id(), direction: 'outgoing', text, sentAt: new Date() })
      },
    },
  })
  const summary = load('app/api/clients/messenger-summary/route.js')
  const messenger = load('app/api/clients/[id]/messenger/route.js')
  const Clients = load('models/Clients.js').default
  const radistThreads = load('models/RadistConversations.js').default
  radistMessages = load('models/RadistMessages.js').default
  const avitoThreads = load('models/AvitoConversations.js').default
  const avitoMessages = load('models/AvitoMessages.js').default
  const client = await Clients.create({ tenantId, firstName: 'Клиент' })
  const anotherClient = await Clients.create({ tenantId, firstName: 'Другой клиент' })
  const clientId = String(client._id)
  const eventId = id(), otherEventId = id()
  const now = new Date(), companyId = 90, connectionId = 10
  await mongoose.connection.db.collection('radistIntegrations').insertOne({
    _id: tenantId, companyId,
    sources: [
      { id: connectionId, kind: 'avito', active: true, accountId: '51', switchedAt: now },
      { id: 11, kind: 'whatsapp', active: true },
      { id: 12, kind: 'avito', active: false, accountId: '53' },
    ],
  })
  const radist = (fields = {}) => radistThreads.create({
    tenantId, clientId, eventId, companyId, connectionId, kind: 'avito',
    accountId: '51', threadKey: id(), chatId: 7, sourceChatId: id(), status: 'open',
    allowReply: true, unreadCount: 1, lastMessageAt: now, ...fields,
  })
  const direct = (fields = {}) => avitoThreads.create({
    tenantId, clientId, eventId, avitoChatId: id(), avitoAccountId: '51',
    status: 'open', unreadCount: 7, lastMessageAt: now, readStateReady: true, ...fields,
  })
  const [target, neighbor, otherKind, paused, privateThread, foreign, inactive, wrongCompany,
    nonAvitoClient, archive, legacyArchive, stillDirect] = await Promise.all([
    radist(), radist({ eventId: otherEventId, unreadCount: 2 }),
    radist({ kind: 'whatsapp', connectionId: 11, unreadCount: 3 }),
    radist({ status: 'paused', unreadCount: 9 }), radist({ status: 'private', unreadCount: 10 }),
    radist({ tenantId: foreignTenant, unreadCount: 11 }),
    radist({ connectionId: 12, accountId: '53', unreadCount: 12 }),
    radist({ companyId: 92, unreadCount: 13 }),
    radist({ clientId: anotherClient._id, kind: 'whatsapp', connectionId: 11, eventId: null }),
    direct(),
    direct({ avitoAccountId: '', raw: { payload: { value: { user_id: 51 } } } }),
    direct({ avitoAccountId: '52', eventId: otherEventId, unreadCount: 4 }),
  ])
  const incoming = (thread, text) => radistMessages.create({
    tenantId: thread.tenantId, conversationId: thread._id, messageId: id(),
    direction: 'incoming', unread: true, text, sentAt: now,
  })
  const [received, neighborMessage, otherMessage, pausedMessage, privateMessage, foreignMessage, archivedMessage] =
    await Promise.all([
      incoming(target, 'Новая история'), incoming(neighbor, 'Другая заявка'),
      incoming(otherKind, 'Другой канал'), incoming(paused, 'Пауза'),
      incoming(privateThread, 'Личное'), incoming(foreign, 'Чужой чат'),
      avitoMessages.create({ tenantId, clientId, eventId, conversationId: archive._id,
        avitoChatId: archive.avitoChatId, direction: 'incoming', unread: true, text: 'Прямая история', sentAt: now }),
    ])
  const query = `?provider=avito&eventId=${eventId}`
  const call = (method, body, suffix = query) => messenger[method](
    new Request(`http://localhost/api/clients/${clientId}/messenger${suffix}`, {
      method, ...(body ? { body: JSON.stringify(body) } : {}),
    }), { params: Promise.resolve({ id: clientId }) }
  )
  const data = async (result, status = 200) => {
    const response = await result
    const payload = await response.json()
    assert.equal(response.status, status, JSON.stringify(payload))
    assert.equal(payload.success, true)
    return payload.data
  }
  const summaryData = () => data(summary.GET(new Request('http://localhost/api/clients/messenger-summary')))

  await t.test('Непрочитанные распределены по заявкам; архив не удваивает счётчик', async () => {
    const { byClientId, unreadItems } = await summaryData()
    assert.deepEqual(byClientId[clientId].avitoUnreadByEventId, { [eventId]: 1, [otherEventId]: 6 })
    assert.equal(byClientId[clientId].hasAvito, true)
    assert.equal(byClientId[String(nonAvitoClient.clientId)].hasAvito, undefined)
    assert.equal(byClientId[clientId].unreadCount, 10)
    assert.equal(unreadItems.find((item) => item.clientId === clientId).unreadCount, 10)
    const visibleHistory = [target, neighbor, otherKind, paused, inactive, wrongCompany,
      archive, legacyArchive, stillDirect]
    assert.equal(byClientId[clientId].conversationCount, visibleHistory.length)
  })

  await t.test('Список отдаёт названия мессенджеров, не меняя технические providers', async () => {
    const { unreadItems } = await summaryData()
    const item = unreadItems.find((row) => row.clientId === clientId)
    assert.deepEqual([...item.providers].sort(), ['avito', 'radist'])
    assert.deepEqual([...item.providerLabels.radist].sort(), ['WhatsApp', 'Авито'])
  })

  await t.test('Без доступа видна вся прямая переписка, но не Радист', async () => {
    actor = { ...owner, role: 'admin' }
    try {
      const { byClientId, unreadItems } = await summaryData()
      assert.deepEqual(byClientId[clientId].avitoUnreadByEventId, { [eventId]: 14, [otherEventId]: 4 })
      const direct = await data(call('GET'))
      assert.ok(direct.conversations.every((row) => row.provider === 'avito' && !row.archived))
      assert.deepEqual(direct.messages.map((row) => row.text), ['Прямая история'])
      assert.equal((await call('PATCH', { provider: 'radist', conversationId: String(target._id), messageIds: [String(received._id)] })).status, 403)
      assert.deepEqual(unreadItems.find((item) => item.clientId === clientId).providers, ['avito'])
      assert.equal((await call('POST', { provider: 'radist', conversationId: String(target._id), text: 'Ответ' })).status, 403)
    } finally {
      actor = owner
    }
  })

  await t.test('POST отвергает чужие ветки и возвращает ту же историю, что GET', async () => {
    for (const thread of [neighbor, otherKind, privateThread, foreign]) {
      assert.equal((await call('POST', { provider: 'radist', conversationId: String(thread._id), text: 'Ответ' })).status, 404)
    }
    assert.deepEqual(delivered, [])
    const sent = await data(call('POST', { provider: 'radist', conversationId: String(target._id), text: 'Ответ в Авито' }), 201)
    assert.deepEqual(delivered, [String(target._id)])
    const get = await data(call('GET'))
    assert.deepEqual(sent.messages, get.messages)
    assert.deepEqual(sent.conversations, get.conversations)
    assert.deepEqual(sent.messages.map((row) => row.text).sort(), ['Новая история', 'Ответ в Авито', 'Прямая история'])
    assert.equal(get.conversations.find((row) => row._id === String(legacyArchive._id)).archived, true)
    assert.ok(sent.messages.some((row) => row._id === sent.sentMessageId))
  })

  await t.test('PATCH подтверждает только нужное объявление, пустой PATCH остаётся чтением', async () => {
    const receipt = (conversationId, message, provider = 'radist') => ({
      provider, conversationId: String(conversationId), messageIds: [String(message._id)],
    })
    for (const [thread, message] of [[neighbor, neighborMessage], [otherKind, otherMessage],
      [paused, pausedMessage], [privateThread, privateMessage], [foreign, foreignMessage]]) {
      assert.equal((await call('PATCH', receipt(thread._id, message))).status, 404)
      assert.equal((await radistMessages.findById(message._id).lean()).unread, true)
    }
    assert.equal((await call('PATCH', receipt(archive._id, archivedMessage, 'avito'))).status, 409)
    assert.equal((await avitoMessages.findById(archivedMessage._id).lean()).unread, true)
    const ordinary = await data(call('PATCH', null, ''))
    assert.ok(ordinary.messages.some((row) => row._id === String(otherMessage._id)))
    assert.equal((await radistMessages.findById(received._id).lean()).unread, true)
    assert.equal((await data(call('PATCH', receipt(target._id, received)))).unreadCount, 0)
    assert.equal((await radistMessages.findById(received._id).lean()).unread, false)
    assert.equal((await summaryData()).byClientId[clientId].avitoUnreadByEventId[eventId], undefined)
  })

})
