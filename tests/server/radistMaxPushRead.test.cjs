const test = require('node:test')
const assert = require('node:assert/strict')
const { runInNewContext } = require('node:vm')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const oid = () => String(new mongoose.Types.ObjectId())
const header = 'X-Vedelo-Radist-Max-Push-Ids'
const marker = 'vedelo_radist_max_message'
const path = '/api/clients/messenger-summary'
const url = 'http://localhost' + path

function browser(t, notifications) {
  const state = { visibilityState: 'visible', getNotifications: async () => notifications }
  const navigator = { serviceWorker: { getRegistration: async () => ({ getNotifications: state.getNotifications }) } }
  for (const [name, value] of Object.entries({ document: state, navigator })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor)
      else delete globalThis[name]
    })
  }
  return { state, navigator }
}

const notice = (id, closed, type = marker) => ({
  data: { type, radistMessageId: id },
  close() { closed.push(id) },
})

test('Веб-push МАКС через Радист закрывается только по точному подтверждению', { timeout: 60000 }, async (t) => {
  assert.ok(process.env.MESSENGER_TEST_MONGOD, 'Не задан путь к тестовому mongod')
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const tenantId = oid(), foreignTenantId = oid(), companyId = 41
  const owner = { tenantId, _id: tenantId, role: 'user' }
  let context = { tenantId, user: owner, session: { user: owner } }
  const sent = []
  const radistApi = (await createLoader()).load('server/radistApi.js')
  const { load } = await createLoader({
    '@server/getRequestContext': async () => context,
    '@server/dbConnect': async () => {},
    './dbConnect': async () => {},
    '@server/integrationAccess': { hasIntegrationAccess: () => false },
    '@models/SiteSettings': {},
    '@models/Calls': {},
    '@server/publicLeadService': {},
    '@server/pushNotifications': { sendPushToTenant: async (item) => sent.push(item) },
    './radistApi': {
      ...radistApi,
      verifyChat: async (_cfg, _source, chatId) => ({ chat_id: chatId, source_chat_id: `peer-${chatId}`, is_group: false }),
    },
  })
  const { GET } = load('app/api/clients/messenger-summary/route.js')
  const { fetchMessengerSummary, useMessengerSummaryQuery } = load('helpers/useMessengerSummary.js')
  const { receiveRadist } = load('server/radistMessages.js')
  const Messages = load('models/RadistMessages.js').default
  const Conversations = load('models/RadistConversations.js').default
  const Clients = load('models/Clients.js').default
  const Users = load('models/Users.js').default
  const Tariffs = load('models/Tariffs.js').default
  const tariff = await Tariffs.create({ title: 'Тестовый',
    allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true })
  await Users.create({ ...owner, tariffId: tariff._id })
  const setTariffAllowed = (allowed) => Tariffs.updateOne({ _id: tariff._id }, { $set: { allowAvitoIntegration: allowed } })
  const [client, archived, foreignClient] = await Clients.create([
    { tenantId, firstName: 'Клиент' }, { tenantId, firstName: 'Архив', archive: true },
    { tenantId: foreignTenantId, firstName: 'Другой кабинет' },
  ])
  const now = new Date(), since = new Date(+now - 10000)
  const secret = 'тестовый вебхук', digest = radistApi.hookDigest(secret)
  await radistApi.configs().insertOne({ _id: tenantId, companyId, sources: [
    { id: 11, kind: 'max_personal', active: true, receivingSince: since, digest, rules: { notify: 'all' } },
    { id: 12, kind: 'max_personal', active: false, receivingSince: since },
    { id: 13, kind: 'vk_direct', active: true, digest, rules: { notify: 'all' } },
  ] })
  let nextChat = 100
  const thread = (fields = {}) => {
    const row = { tenantId, clientId: client._id, companyId, connectionId: 11, kind: 'max_personal',
      status: 'open', chatId: nextChat++, selectedAt: since, ...fields }
    return Conversations.create({ ...row, sourceChatId: `peer-${row.chatId}`,
      threadKey: JSON.stringify([row.companyId, row.connectionId, row.chatId]) })
  }
  const [active, unassigned, paused, privateChat, inactive, wrongCompany, wrongKind,
    wrongSourceKind, wrongAccount, missingClient, archivedClient, otherCabinetClient, foreignThread] = await Promise.all([
    thread(), thread({ clientId: null }), thread({ status: 'paused' }), thread({ status: 'private' }),
    thread({ connectionId: 12 }), thread({ companyId: 42 }), thread({ connectionId: 13, kind: 'vk_direct' }),
    thread({ connectionId: 13 }), thread({ accountId: 'прошлый аккаунт' }), thread({ clientId: oid() }),
    thread({ clientId: archived._id }), thread({ clientId: foreignClient._id }), thread({ tenantId: foreignTenantId }),
  ])
  const row = (chat, fields = {}) => ({
    tenantId: chat.tenantId, conversationId: chat._id, kind: chat.kind, direction: 'incoming',
    unread: false, liveReceived: true, messageId: `external-${oid()}`, sentAt: now, ...fields,
  })
  const [target, newer, unknownClient, ...ineligible] = await Messages.create([
    row(active, { unread: true }), row(active, { unread: true, sentAt: new Date(+now + 1) }), row(unassigned),
    ...[paused, privateChat, inactive, wrongCompany, wrongKind, wrongSourceKind, wrongAccount, missingClient,
      archivedClient, otherCabinetClient, foreignThread].map((chat) => row(chat)),
    row(foreignThread, { tenantId }), row(active, { tenantId: foreignTenantId }),
    row(active, { kind: 'vk_direct' }), row(active, { direction: 'outgoing' }),
    row(active, { liveReceived: false }), row(active, { sentAt: new Date(+since - 1) }),
  ])
  const missingUnreadRow = row(active)
  delete missingUnreadRow.unread
  const missingUnread = await Messages.collection.insertOne(missingUnreadRow)
  const targetId = String(target._id), newerId = String(newer._id), unknownId = String(unknownClient._id)
  const excludedIds = [...ineligible.map((item) => String(item._id)), String(missingUnread.insertedId)]
  const readSummary = async (value) => {
    const response = await GET(new Request(url, { headers: value ? { [header]: value } : {} }))
    return { response, body: await response.json() }
  }

  await t.test('Только новый входящий МАКС несёт метку и внутренний ключ до показа в браузере', async () => {
    for (const chat of [active, wrongKind]) {
      await receiveRadist(secret, { company_id: companyId, event_type: 'messages.create', event: {
        connection_id: chat.connectionId, chat_id: chat.chatId,
        message: { message_id: `live-${chat.chatId}`, direction: 'inbound', created_at: now.toISOString(),
          text: { text: 'Текст входящего' } },
      } })
    }
    assert.equal(sent.length, 2)
    const saved = await Messages.findOne({ tenantId, messageId: `live-${active.chatId}` }).lean()
    assert.ok(saved)
    assert.equal(saved.unread, true)
    const data = { type: marker, radistMessageId: String(saved._id), url: `/cabinet/clients?openMessenger=${client._id}` }
    assert.deepEqual(sent[0].payload.data, data)
    assert.deepEqual(sent[1].payload.data, { url: data.url })
    const { SERVICE_WORKER_SCRIPT } = load('server/serviceWorkerScript.js')
    for (const host of ['vedelo.ru', 'artistcrm.ru']) {
      let onPush, shown, pending
      runInNewContext(SERVICE_WORKER_SCRIPT, { self: {
        location: new URL(`https://${host}`),
        addEventListener(name, fn) { if (name === 'push') onPush = fn },
        registration: { async showNotification(_title, options) { shown = options } },
      } })
      onPush({ data: { json: () => sent[0].payload }, waitUntil(promise) { pending = promise } })
      await pending
      assert.deepEqual(shown.data, data)
    }
  })

  await t.test('Сводка с Mongo и браузером оставляет новое и чужое; закрывает только сверенное сообщение', async (t) => {
    const closed = [], requests = []
    const foreignId = String(ineligible.find((item) => String(item.tenantId) === foreignTenantId)._id)
    browser(t, [notice(targetId, closed), notice(newerId, closed), notice(foreignId, closed),
      notice(targetId, closed, 'incoming_messenger_message'), notice(target.messageId, closed)])
    t.mock.method(globalThis, 'fetch', async (input, init) => {
      assert.equal(input, path)
      const request = new Request(url, init)
      requests.push(request.headers.get(header))
      return GET(request)
    })
    const before = await fetchMessengerSummary()
    assert.deepEqual(closed, [])
    assert.equal(requests[0], [targetId, newerId, foreignId].join(','))
    // Другой обработчик подтверждает прочтение именно этого входящего.
    await Messages.updateOne({ tenantId, _id: targetId, unread: true }, { $set: { unread: false } })
    const after = await fetchMessengerSummary()
    assert.deepEqual(closed, [targetId])
    assert.deepEqual(after, before)
    assert.equal((await Messages.findOne({ tenantId, _id: newerId }).lean()).unread, true)
    const ids = [targetId, newerId, unknownId, oid(), ...excludedIds]
    const { response, body } = await readSummary(ids.join(','))
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'private, no-store')
    assert.deepEqual([...body.readRadistMaxPushIds].sort(), [targetId, unknownId].sort())
    assert.deepEqual(body.data, before)
  })

  await t.test('Сводка не раскрывает статус без явного ограниченного запроса и действующих прав', async () => {
    for (const value of [undefined, '{"$ne":null}', `${unknownId},invalid`, Array(33).fill(unknownId).join(',')]) {
      assert.equal((await readSummary(value)).body.readRadistMaxPushIds, undefined)
    }
    assert.deepEqual((await readSummary(`${unknownId},${unknownId}`)).body.readRadistMaxPushIds, [unknownId])
    try {
      await setTariffAllowed(false)
      assert.equal((await readSummary(unknownId)).body.readRadistMaxPushIds, undefined)
      await setTariffAllowed(true)
      for (const change of [{ session: null }, { session: { user: { ...owner, role: 'dev' } } },
        { user: { ...owner, impersonation: { active: true } } }, { user: { ...owner, _id: oid() } }]) {
        context = { tenantId, session: { user: owner }, user: owner, ...change }
        assert.equal((await readSummary(unknownId)).body.readRadistMaxPushIds, undefined)
      }
      context = { tenantId: null }
      assert.equal((await readSummary(unknownId)).response.status, 401)
    } finally {
      await setTariffAllowed(true)
      context = { tenantId, user: owner, session: { user: owner } }
    }
  })

  await t.test('Повторное включение того же подключения не подтверждает старое уведомление', async () => {
    const filter = { _id: tenantId, 'sources.id': 11 }
    await radistApi.configs().updateOne(filter, { $set: { 'sources.$.receivingSince': new Date(+now + 1) } })
    try {
      assert.equal((await readSummary(unknownId)).body.readRadistMaxPushIds, undefined)
    } finally {
      await radistApi.configs().updateOne(filter, { $set: { 'sources.$.receivingSince': since } })
    }
  })

  for (const [name, change, restore, expectedIds] of [
    ['перевод чата в private',
      () => Conversations.updateOne({ tenantId, _id: active._id }, { $set: { status: 'private' } }),
      () => Conversations.updateOne({ tenantId, _id: active._id }, { $set: { status: 'open' } }), [unknownId]],
    ['отключение источника',
      () => radistApi.configs().updateOne({ _id: tenantId, 'sources.id': 11 }, { $set: { 'sources.$.active': false } }),
      () => radistApi.configs().updateOne({ _id: tenantId, 'sources.id': 11 }, { $set: { 'sources.$.active': true } })],
    ['перепривязка чата к архивному клиенту',
      () => Conversations.updateOne({ tenantId, _id: active._id }, { $set: { clientId: archived._id } }),
      () => Conversations.updateOne({ tenantId, _id: active._id }, { $set: { clientId: client._id } }), [unknownId]],
    ['отзыв права по тарифу', () => setTariffAllowed(false), () => setTariffAllowed(true)],
  ]) {
    await t.test(`Сверка не выдаёт лишние идентификаторы: ${name} во время запроса`, async (t) => {
      const { promise: entered, resolve: enter } = Promise.withResolvers()
      const { promise: released, resolve: release } = Promise.withResolvers()
      const wait = () => { enter(); return released }
      // Задерживаем запрос перед чтением клиента: отдельно в старой схеме,
      // вместе с остальными данными в итоговом снимке.
      const distinct = Clients.distinct
      t.mock.method(Clients, 'distinct', async function (field, filter) {
        if (filter?.archive) await wait()
        return distinct.call(this, field, filter)
      })
      const aggregate = Users.aggregate
      t.mock.method(Users, 'aggregate', function (...args) {
        const query = aggregate.apply(this, args)
        const exec = query.exec.bind(query)
        query.exec = async () => { await wait(); return exec() }
        return query
      })
      const ids = `${targetId},${unknownId}`
      const pending = readSummary(ids)
      try {
        await Promise.race([entered, pending.then(() => assert.fail('Сверка завершилась до контрольной точки'))])
        await change()
        release()
        const { response, body } = await pending
        assert.equal(response.status, 200)
        assert.equal(body.success, true)
        assert.ok(body.data.byClientId)
        assert.deepEqual(body.readRadistMaxPushIds, expectedIds)
      } finally {
        release()
        await pending.catch(() => {})
        await restore()
      }
      assert.deepEqual((await readSummary(ids)).body.readRadistMaxPushIds, [targetId, unknownId])
    })
  }

  await t.test('При сбое сверки обычная сводка возвращается без подтверждений', async (t) => {
    const healthy = await readSummary()
    const aggregate = t.mock.method(Users, 'aggregate', () => { throw new Error('Сверка недоступна') })
    assert.deepEqual((await readSummary()).body, healthy.body)
    assert.equal(aggregate.mock.callCount(), 0)
    const { response, body } = await readSummary(unknownId)
    assert.equal(aggregate.mock.callCount(), 1)
    assert.equal(response.status, 200)
    assert.deepEqual(body, healthy.body)
  })

  await t.test('При сворачивании, отказе API браузера или ошибке сервера ничего не закрывается', async (t) => {
    const closed = [], requests = []
    const { state, navigator } = browser(t, [notice(targetId, closed)])
    let good = true, duringFetch
    t.mock.method(globalThis, 'fetch', async (_input, init) => {
      requests.push(new Headers(init?.headers).get(header))
      duringFetch?.()
      return Response.json({ success: good, data: { ok: true }, readRadistMaxPushIds: [targetId] }, { status: good ? 200 : 503 })
    })
    state.visibilityState = 'hidden'
    assert.deepEqual(await fetchMessengerSummary(), { ok: true })
    state.visibilityState = 'visible'
    const serviceWorker = navigator.serviceWorker
    navigator.serviceWorker = undefined
    assert.deepEqual(await fetchMessengerSummary(), { ok: true })
    navigator.serviceWorker = serviceWorker
    const getNotifications = state.getNotifications
    state.getNotifications = undefined
    assert.deepEqual(await fetchMessengerSummary(), { ok: true })
    state.getNotifications = async () => [notice(targetId, closed, 'incoming_messenger_message')]
    assert.deepEqual(await fetchMessengerSummary(), { ok: true })
    state.getNotifications = async () => { throw new Error('недоступно') }
    assert.deepEqual(await fetchMessengerSummary(), { ok: true })
    state.getNotifications = getNotifications
    good = false
    await assert.rejects(fetchMessengerSummary())
    good = true
    duringFetch = () => { state.visibilityState = 'hidden' }
    await fetchMessengerSummary()
    state.visibilityState = 'visible'
    const controller = new AbortController()
    duringFetch = () => controller.abort()
    await fetchMessengerSummary({ signal: controller.signal })
    assert.deepEqual(requests, [null, null, null, null, null, targetId, targetId, targetId])
    assert.deepEqual(closed, [])
  })

  await t.test('Ограничение запроса не позволяет закрыть пришедшее после начала сверки', async (t) => {
    const closed = [], items = Array.from({ length: 34 }, () => notice(oid(), closed))
    const first = items[0].data.radistMessageId
    const later = oid()
    browser(t, items)
    let candidateIds
    t.mock.method(globalThis, 'fetch', async (_input, init) => {
      candidateIds = new Headers(init?.headers).get(header)?.split(',')
      items.push(notice(later, closed))
      return Response.json({ success: true, data: {}, readRadistMaxPushIds: [first, later] })
    })
    await fetchMessengerSummary()
    assert.equal(candidateIds?.length, 32)
    assert.ok(candidateIds.includes(first))
    assert.deepEqual(closed, [first])
    await fetchMessengerSummary()
    assert.ok(candidateIds.includes(later))
    assert.deepEqual(closed, [first, later])
  })
})

test('После возвращения в активный кабинет сводка перепроверяется даже при свежем кэше', async () => {
  const { load } = await createLoader({ '@tanstack/react-query': { useQuery: (opts) => opts } })
  const { useMessengerSummaryQuery } = load('helpers/useMessengerSummary.js')
  const options = useMessengerSummaryQuery()
  assert.equal(options.refetchOnWindowFocus, 'always')
  assert.equal(options.refetchIntervalInBackground, false)
})
