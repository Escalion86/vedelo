const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const mongoose = require('mongoose')
const { loadBindings, transformSync } = require('next/dist/build/swc')
const { startTestMongo } = require('./startTestMongo.cjs')
const oid = () => new mongoose.Types.ObjectId()
const owner = String(oid()),
  other = String(oid()),
  clientId = String(oid())
let tenantId = owner,
  denied = false,
  sends = 0,
  notifications = 0,
  failSend = false,
  radistAccess = false
const actor = () => ({ _id: tenantId, role: 'user' })
const custom = {
  vkGroupId: '100',
  vkGroupEnabled: true,
  vkGroupAccessToken: 'fixture',
  avitoEnabled: true,
  avitoUserId: '123',
  avitoClientId: 'app',
  avitoClientSecret: 'fixture',
}
const targets = [],
  audits = [],
  receipts = { calls: [], tokens: 0 }
const mocks = {
  '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
  '@server/getRequestContext': async () => ({ tenantId }),
  '@server/getTenantContext': async () => ({ tenantId, ...(radistAccess ? {
    user: actor(), session: { user: actor() },
  } : {}) }),
  '@server/dbConnect': async () => {},
  '@server/getUserTariffAccess': async () => radistAccess ? ({
    user: actor(), allowAvitoIntegration: true, allowVkIntegration: true, allowTelegramIntegration: true,
  }) : ({}),
  '@server/integrationAccess': {
    isTenantIntegrationAllowed: async () => !denied,
    hasIntegrationAccess: (_, p) => !denied && p !== 'telephony',
    getIntegrationAccessError: () => 'нет доступа',
    requireTenantIntegrationAccess: async () =>
      denied
        ? { ok: false, status: 403, error: 'нет доступа' }
        : { ok: true, tenantId },
  },
  '@models/SiteSettings': {
    findOne: (scope) =>
      scope['custom.avitoWebhookToken']
        ? scope['custom.avitoWebhookToken'] === 'test-hook'
          ? { tenantId, custom }
          : null
        : { lean: async () => ({ custom }) },
    findOneAndUpdate: () => ({ lean: async () => ({ custom }) }),
  },
  '@models/Calls': {},
  '@server/telegramQuestionnaire': {
    pauseTelegramQuestionnaire: async () => {},
  },
  '@server/messengerPush': {
    notifyIncomingClientMessage: async () => {
      notifications++
    },
  },
  '@server/activityHistory': {
    recordActivityHistory: async (item) => {
      audits.push(item)
    },
  },
  '@helpers/constants': { DEFAULT_USERS_NOTIFICATIONS: {}, DEFAULT_GOOGLE_CALENDAR_REMINDERS: { overrides: [] } },
  '@helpers/maxContact': { isValidMaxContact: () => true },
}
const cache = {}
function load(file) {
  if (cache[file]) return cache[file]
  const { code } = transformSync(fs.readFileSync(file, 'utf8'), {
    filename: file,
    jsc: { parser: { syntax: 'ecmascript' }, target: 'es2022' },
    module: { type: 'commonjs' },
  })
  const mod = { exports: {} }
  cache[file] = mod.exports
  function resolve(id) {
    if (Object.hasOwn(mocks, id)) return mocks[id]
    if (id.startsWith('.') || /^@(server|helpers|models|schemas)\//.test(id)) {
      const p = id.startsWith('.')
        ? path.join(path.dirname(file), id)
        : id.slice(1)
      return load(/\.m?js$/.test(p) ? p : p + '.js')
    }
    return require(id)
  }
  const transport = async (url, options) => {
    if (String(url).includes('users.get'))
      return Response.json({ response: [] })
    if (String(url).includes('/token/')) {
      receipts.tokens++
      await receipts.onToken?.()
      return Response.json({ access_token: 'test' })
    }
    if (new URL(url).pathname.endsWith('/read')) {
      receipts.calls.push({ path: new URL(url).pathname, options })
      return receipts.onRead ? receipts.onRead() : Response.json({ ok: true })
    }
    targets.push(String(url))
    sends++
    if (failSend) throw new Error('test network')
    return Response.json({ response: sends, id: String(sends) })
  }
  new Function('require', 'module', 'exports', 'fetch', code)(
    resolve,
    mod,
    mod.exports,
    transport
  )
  return mod.exports
}
const request = (body, query = '', id = '') => ({
  url: 'https://test.invalid/api' + query,
  headers: new Headers(id ? { 'Idempotency-Key': id } : {}),
  json: async () => body,
})
const params = (id) => ({ params: { id } })
const user = params(clientId)
const vkBody = (peer, n) => ({
  group_id: 100,
  object: { message: { peer_id: peer, from_id: peer, id: n, text: 'Вопрос' } },
})
test(
  'Переписка: маршруты и хранилище',
  { skip: !process.env.MESSENGER_TEST_MONGOD, timeout: 90000 },
  async (t) => {
    await loadBindings()
    await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
    for (const name of ['Clients', 'Events']) {
      mocks['@models/' + name] = load('models/' + name + '.js').default
      await mocks['@models/' + name].init()
    }
    const api = load('app/api/clients/[id]/messenger/route.js')
    const vk = load(
      'app/api/integrations/vk/conversations/[id]/messages/route.js'
    )
    const av = load(
      'app/api/integrations/avito/conversations/[id]/messages/route.js'
    )
    const model = (name) => load('models/' + name + '.js').default
    const vc = model('VkConversations'),
      vm = model('VkMessages'),
      ac = model('AvitoConversations'),
      am = model('AvitoMessages')
    await Promise.all([vc, vm, ac, am].map((m) => m.init()))
    const v = await vc.create({
      tenantId,
      clientId,
      vkPeerId: '1',
      vkGroupId: '100',
      unreadCount: 2,
    })
    const a = await ac.create({
      tenantId,
      clientId,
      avitoChatId: '2',
      unreadCount: 1,
    })
    const sentAt = new Date()
    const incoming = (conversationId, n) => ({
      _id: oid(),
      tenantId,
      conversationId,
      direction: 'incoming',
      sentAt,
      text: String(n),
    })
    const items = await vm.insertMany(
      Array.from({ length: 501 }, (_, n) => ({
        ...incoming(v._id, n + 1),
        vkPeerId: '1',
        vkMessageId: String(n + 1),
      }))
    )
    await am.insertMany(
      Array.from({ length: 301 }, (_, n) => ({
        ...incoming(a._id, n + 1),
        avitoChatId: '2',
        avitoMessageId: String(n + 1),
      }))
    )
    await t.test(
      '501-е в карточке, устойчивый курсор, равные даты',
      async () => {
        const { data } = await (await api.GET(request(), user)).json()
        const rows = data.messages.filter((m) => m.provider === 'vk')
        assert.equal(rows.at(-1)._id, String(items[500]._id))
        assert.equal(rows.length, 500)
        const prev = await (
          await api.GET(
            request(
              null,
              '?provider=vk&before=' + encodeURIComponent(data.older.vk)
            ),
            user
          )
        ).json()
        assert.deepEqual(
          prev.data.messages.map((m) => m._id),
          [String(items[0]._id)]
        )
        assert.equal(
          (await api.GET(request(null, '?provider=vk&before=broken'), user))
            .status,
          400
        )
      }
    )
    for (const [name, route, thread, end] of [
      ['ВК', vk, v, 501],
      ['Авито', av, a, 301],
    ])
      await t.test(
        name + ': последние 300, без пропусков на границе',
        async () => {
          const ctx = params(String(thread._id))
          const { data } = await (await route.GET(request(), ctx)).json()
          assert.equal(data.messages.length, 300)
          assert.equal(data.messages.at(-1).text, String(end))
          const page = await (
            await route.GET(
              request(null, '?before=' + encodeURIComponent(data.before)),
              ctx
            )
          ).json()
          assert.equal(page.data.messages.at(-1).text, String(end - 300))
        }
      )
    await t.test(
      'старый запрос без позиции не снимает отметки во всех диалогах',
      async () => {
        await api.PATCH(request({}), user)
        assert.equal((await ac.findById(a._id)).unreadCount, 1)
        assert.equal((await vc.findById(v._id)).unreadCount, 2)
      }
    )
    await t.test(
      'показанное, параллельное новое сообщение, повтор отметки, другой канал и владелец',
      async () => {
        const latest = await vm.create({
          ...incoming(v._id, 502),
          vkPeerId: '1',
          vkMessageId: '502',
        })
        await vc.updateOne({ _id: v._id }, { $set: { unreadCount: 3 } })
        const body = {
          provider: 'vk',
          conversationId: String(v._id),
          messageIds: [String(items[500]._id)],
        }
        tenantId = other
        try {
          assert.equal((await api.PATCH(request(body), user)).status, 404)
        } finally {
          tenantId = owner
        }
        denied = true
        try {
          assert.equal((await api.PATCH(request(body), user)).status, 403)
        } finally {
          denied = false
        }
        assert.equal(
          (await api.PATCH(request(body), params(String(oid())))).status,
          404
        )
        for (let n = 0; n < 2; n++)
          assert.equal((await api.PATCH(request(body), user)).status, 200)
        assert.equal((await vc.findById(v._id)).unreadCount, 2)
        assert.equal((await ac.findById(a._id)).unreadCount, 1)
        assert.equal((await vm.findById(latest._id)).unread, true)
      }
    )
    await t.test(
      'ответы ВК: смена группы не подменяет отправителя',
      async () => {
        custom.vkGroupId = '200'
        const was = sends
        try {
          const res = await vk.POST(
            request({ text: 'Привет' }),
            params(String(v._id))
          )
          assert.equal(res.status, 409)
          assert.equal(sends, was)
        } finally {
          custom.vkGroupId = '100'
        }
      }
    )
    await t.test(
      'повтор одного намерения на двух маршрутах не удваивает отправку',
      async () => {
        const was = sends
        const body = {
          provider: 'vk',
          conversationId: String(v._id),
          text: 'Ответ',
        }
        const key = 'operation-shared-123'
        const one = await api.POST(request(body, '', key), user)
        assert.equal(one.status, 201)
        const two = await vk.POST(request(body, '', key), params(String(v._id)))
        assert.equal(two.status, 201)
        assert.equal(sends, was + 1)
        const conflict = await vk.POST(
          request({ text: 'Иное' }, '', key),
          params(String(v._id))
        )
        assert.equal(conflict.status, 409)
      }
    )
    await t.test(
      'обрыв связи после отправки не вызывает автоматический повтор',
      async () => {
        const was = sends
        const key = 'unknown-send-123'
        const body = { text: 'Сбой' }
        failSend = true
        try {
          assert.ok(
            (await vk.POST(request(body, '', key), params(String(v._id))))
              .status >= 400
          )
        } finally {
          failSend = false
        }
        assert.equal(
          (await vk.POST(request(body, '', key), params(String(v._id)))).status,
          409
        )
        assert.equal(sends, was + 1)
      }
    )
    for (const provider of ['avito', 'vk'])
      await t.test(
        provider + ': параллельное первое сообщение и повтор',
        async () => {
          const isVk = provider === 'vk',
            peer = '456',
            n = 88,
            threads = isVk ? vc : ac,
            messages = isVk ? vm : am
          const scope = { tenantId, [isVk ? 'vkPeerId' : 'avitoChatId']: peer }
          const send = isVk
            ? load('server/vkGroup.js').createOrUpdateVkLead
            : load('server/avito.js').createOrUpdateAvitoLead
          const put = (id) =>
            send({
              tenantId,
              siteSettings: { custom },
              body: isVk
                ? vkBody(peer, id)
                : {
                    payload: {
                      value: {
                        id: String(id),
                        chat_id: peer,
                        author_id: 13,
                        user_id: 123,
                        content: { text: 'Вопрос' },
                      },
                    },
                  },
            })
          const pushed = notifications
          await Promise.all([put(n), put(n), put(n + 1)])
          await put(n)
          assert.equal(
            await mocks['@models/Events'].countDocuments({
              tenantId,
              'clientData.lead.source': isVk ? 'vk_group' : 'avito',
            }),
            1
          )
          assert.equal(await messages.countDocuments(scope), 2)
          assert.equal((await threads.findOne(scope)).unreadCount, 2)
          assert.equal(notifications - pushed, 2)
        }
      )

    await t.test(
      'Телеграм: параллельный повтор, редактирование и чужое подключение',
      async () => {
        const save = load(
          'server/telegramBusiness.js'
        ).saveTelegramBusinessMessage
        const peer = '700'
        const put = (n, account = 'a', edit = false) =>
          save({
            tenantId,
            settings: {
              businessConnectionId: account,
              businessAccountUserId: '1',
            },
            edited: edit,
            message: {
              message_id: n,
              business_connection_id: account,
              from: { id: peer },
              chat: { id: peer, type: 'private' },
              text: edit ? 'Правка' : 'Текст',
            },
          })
        const pairs = await Promise.all([put(1), put(1)])
        assert.equal(pairs.filter((x) => x.isNewMessage).length, 1)
        await put(1, 'a', true)
        await put(2, 'a', true)
        await put(1)
        assert.equal(
          (
            await model('TelegramMessages').findOne({
              tenantId,
              telegramChatId: peer,
              telegramMessageId: '1',
            })
          ).text,
          'Правка'
        )
        assert.equal(
          (
            await model('TelegramConversations').findOne({
              tenantId,
              telegramChatId: peer,
            })
          ).unreadCount,
          1
        )
        await assert.rejects(put(3, 'b'), { code: 'account_changed' })
        assert.equal(
          (
            await model('TelegramConversations').findOne({
              tenantId,
              telegramChatId: peer,
            })
          ).businessConnectionId,
          'a'
        )
      }
    )
    await t.test(
      'Авито: повтор после прерывания записи и раздельная обработка владельцев',
      async () => {
        const put = (tenantId) =>
          load('server/avito.js').createOrUpdateAvitoLead({
            tenantId,
            siteSettings: { custom },
            body: {
              payload: {
                value: {
                  id: 'unique',
                  chat_id: 'new',
                  author_id: 17,
                  user_id: 123,
                  content: { text: 'Привет' },
                },
              },
            },
          })
        const original = am.create
        am.create = async () => {
          throw new Error('test failure')
        }
        try {
          await assert.rejects(put(owner), /test failure/)
        } finally {
          am.create = original
        }
        await put(owner)
        await put(other)
        await put(owner)
        for (const tenantId of [owner, other]) {
          const thread = await ac.findOne({ tenantId, avitoChatId: 'new' })
          assert.equal(thread.unreadCount, 1)
          assert.equal(thread.avitoAccountId, '123')
          assert.equal(thread.avitoUserId, '17')
          assert.equal(
            await am.countDocuments({
              tenantId,
              conversationId: thread._id,
              text: 'Привет',
            }),
            1
          )
          assert.equal(
            await mocks['@models/Events'].countDocuments({
              tenantId,
              'clientData.lead.avitoChatId': 'new',
            }),
            1
          )
        }
        custom.avitoUserId = '777'
        try {
          const id = String(
            (await ac.findOne({ tenantId, avitoChatId: 'new' }))._id
          )
          assert.equal(
            (await av.POST(request({ text: 'Нет' }), params(id))).status,
            409
          )
        } finally {
          custom.avitoUserId = '123'
        }
      }
    )

    await t.test(
      'Авито без телефона: клиент, заявка, чат, ответ, изоляция покупателей и повтор',
      async () => {
        const service = load('server/avito.js')
        const put = (chat_id, author_id, id) =>
          service.createOrUpdateAvitoLead({
            tenantId,
            siteSettings: { custom },
            body: {
              payload: {
                value: {
                  id,
                  chat_id,
                  author_id,
                  user_id: 123,
                  content: { text: 'Вопрос по объявлению' },
                },
              },
            },
          })
        const first = await put('x1', 181, 'm1')
        assert.ok(first.event.clientId)
        const client = await mocks['@models/Clients'].findById(
          first.event.clientId
        )
        assert.equal(client.preferredContactChannel, 'avito')
        assert.ok(!client.phone)
        assert.equal(String(first.conversation.clientId), String(client._id))
        const history = (
          await (await api.GET(request(), params(String(client._id)))).json()
        ).data
        assert.equal(history.messages[0].text, 'Вопрос по объявлению')
        assert.equal(history.defaultProvider, 'avito')
        const res = await api.POST(
          request(
            {
              provider: 'avito',
              conversationId: String(first.conversation._id),
              text: 'Ответ',
            },
            '',
            'reply-for-visitor'
          ),
          params(String(client._id))
        )
        assert.equal(res.status, 201)
        assert.equal(
          String((await put('x2', 181, 'm2')).event.clientId),
          String(client._id)
        )
        assert.notEqual(
          String((await put('x3', 182, 'm3')).event.clientId),
          String(client._id)
        )
        assert.notEqual(
          String((await put('x4', undefined, 'm4')).event.clientId),
          String((await put('x5', undefined, 'm5')).event.clientId)
        )
        const count = await mocks['@models/Clients'].countDocuments({
          tenantId,
        })
        await put('self', 123, 'own')
        assert.equal(
          await mocks['@models/Clients'].countDocuments({ tenantId }),
          count
        )
      }
    )
    await t.test(
      'Авито: ручное восстановление одной старой заявки и истории, без посторонних записей',
      async () => {
        const event = await mocks['@models/Events'].create({
          tenantId,
          status: 'draft',
          clientData: { lead: { source: 'avito', avitoChatId: 'old' } },
        })
        const thread = await ac.create({
          tenantId,
          eventId: event._id,
          avitoChatId: 'old',
          raw: { payload: { value: { user_id: 123, author_id: 999 } } },
        })
        await am.create({
          tenantId,
          conversationId: thread._id,
          eventId: event._id,
          direction: 'incoming',
          avitoChatId: 'old',
          text: 'Заявка',
        })
        const repair = load(
          'app/api/integrations/avito/link-client/route.js'
        ).POST
        const call = () => repair(request({ eventId: String(event._id) }))
        tenantId = other
        try {
          assert.equal((await call()).status, 404)
        } finally {
          tenantId = owner
        }
        const before = await mocks['@models/Clients'].countDocuments({
          tenantId,
        })
        const responses = await Promise.all([call(), call()])
        assert.deepEqual(
          responses.map((r) => r.status),
          [200, 200]
        )
        const fresh = await mocks['@models/Events'].findById(event._id)
        assert.ok(fresh.clientId)
        assert.equal(
          String((await ac.findById(thread._id)).clientId),
          String(fresh.clientId)
        )
        assert.equal(
          String((await am.findOne({ conversationId: thread._id })).clientId),
          String(fresh.clientId)
        )
        assert.equal(
          await mocks['@models/Clients'].countDocuments({ tenantId }),
          before + 1
        )
        assert.equal(
          audits.filter(
            (x) =>
              x.entityType === 'event' &&
              x.operation === 'update' &&
              String(x.entityId) === String(event._id)
          ).length,
          1
        )
      }
    )

    await t.test(
      'Авито: одновременные объявления одного покупателя, отсутствие автора и данные продавца',
      async () => {
        const start = (chat_id, author_id) =>
          load('server/avito.js').createOrUpdateAvitoLead({
            tenantId,
            siteSettings: { custom },
            body: {
              payload: {
                value: {
                  id: chat_id,
                  chat_id,
                  user_id: 123,
                  author_id,
                  user: { name: 'Продавец', phone: '79000000011' },
                  content: { text: 'Запрос' },
                },
              },
            },
          })
        const [one, two] = await Promise.all([
          start('par1', 199),
          start('par2', 199),
        ])
        assert.equal(String(one.event.clientId), String(two.event.clientId))
        const card = await mocks['@models/Clients'].findById(one.event.clientId)
        assert.ok(!card.phone)
        assert.notEqual(card.firstName, 'Продавец')
        assert.equal(card.avitoIdentity, undefined)
        assert.notEqual(
          String((await start('no1', 0)).event.clientId),
          String((await start('no2', 0)).event.clientId)
        )
      }
    )
    await t.test(
      'Телеграм: удаление не меняет чужой диалог и пересчитывает счётчик',
      async () => {
        const remove = load(
          'server/telegramBusiness.js'
        ).removeTelegramBusinessMessages
        const tc = model('TelegramConversations')
        const scope = { tenantId, telegramChatId: '700' }
        const call = (business_connection_id) =>
          remove({
            tenantId,
            deleted: {
              business_connection_id,
              chat: { id: 700 },
              message_ids: [1],
            },
          })
        await call('b')
        assert.equal((await tc.findOne(scope)).unreadCount, 1)
        await call('a')
        assert.equal((await tc.findOne(scope)).unreadCount, 0)
        assert.equal((await tc.findOne(scope)).lastMessageText, '')
      }
    )
    await t.test(
      'Авито: явная отметка выбранных сообщений и всего диалога',
      async () => {
        const patch = load(
          'app/api/integrations/avito/conversations/[id]/route.js'
        ).PATCH
        const act = (body) => patch(request(body), params(String(a._id)))
        assert.equal(
          (await act({ markRead: true, messageIds: [] })).status,
          400
        )
        await act({ markRead: true, messageIds: [String(oid())] })
        assert.equal((await ac.findById(a._id)).unreadCount, 1)
        await act({ markRead: true })
        assert.equal((await ac.findById(a._id)).unreadCount, 0)
        assert.equal(
          await am.countDocuments({ conversationId: a._id, unread: true }),
          0
        )
      }
    )

    await require('./avitoReadReceipts.cjs')(t, {
      api, av, ac, am, oid, owner, other, clientId, custom, receipts, request, params,
      direct: load('app/api/integrations/avito/conversations/[id]/route.js'),
      cfg: load('server/radistApi.js').configs(),
      setTenant: (value) => { tenantId = value },
      setDenied: (value) => { denied = value },
      setRadistAccess: (value) => { radistAccess = value },
      rc: model('RadistConversations'), rm: model('RadistMessages'),
      externalCalls: targets,
      panel: load('app/api/integrations/avito/conversations/route.js'),
      pushPayload: load('helpers/incomingMessageNotification.js').buildIncomingMessagePushPayload,
    })

    await t.test(
      'Авито: приоритет при наличии телефона, пустом поле и ручном выборе клиента',
      async () => {
        const clients = mocks['@models/Clients']
        for (const [suffix, initial, expected] of [
          [11, null, 'avito'],
          [12, '', 'avito'],
          [13, 'telegram', 'telegram'],
        ]) {
          const phone = '790000000' + suffix
          const previous =
            initial !== null
              ? await clients.create({
                  tenantId,
                  phone: Number(phone),
                  firstName: 'Анна',
                  preferredContactChannel: initial,
                })
              : null
          const lead = await load('server/avito.js').createOrUpdateAvitoLead({
            tenantId,
            siteSettings: { custom },
            body: {
              payload: {
                value: {
                  id: 'id' + suffix,
                  chat_id: 'phone' + suffix,
                  author_id: 200 + suffix,
                  user_id: 123,
                  phone,
                  content: { text: 'Запрос' },
                },
              },
            },
          })
          const client = await clients.findById(lead.event.clientId)
          if (previous) assert.equal(String(previous._id), String(client._id))
          assert.equal(client.preferredContactChannel, expected)
          assert.equal(String(client.phone), phone)
        }
      }
    )
    await t.test(
      'Авито: из заявки доступно только её объявление, сводка видит чат без ссылки и телефона',
      async () => {
        const [one, two] = await Promise.all(
          ['x1', 'x2'].map((avitoChatId) =>
            ac.findOne({ tenantId, avitoChatId })
          )
        )
        const cid = String(one.clientId),
          filter = `?provider=avito&eventId=${one.eventId}`
        const summary = await load(
          'app/api/clients/messenger-summary/route.js'
        ).GET(request())
        const card = (await summary.json()).data.byClientId[cid]
        assert.equal(card.hasAvito, true)
        assert.equal(card.conversationCount, 2)
        const res = (
          await (await api.GET(request(null, filter), params(cid))).json()
        ).data
        assert.deepEqual(
          res.conversations.map((c) => c._id),
          [String(one._id)]
        )
        assert.ok(
          res.messages.every((m) => m.conversationId === String(one._id))
        )
        const post = (conversationId) =>
          api.POST(
            request(
              {
                provider: 'avito',
                conversationId: String(conversationId),
                text: 'Ответ',
              },
              filter,
              'scoped-avito-answer'
            ),
            params(cid)
          )
        const before = sends
        assert.equal((await post(two._id)).status, 404)
        assert.equal(sends, before)
        const result = await post(one._id)
        assert.equal(result.status, 201)
        assert.equal((await result.json()).data.conversations.length, 1)
        assert.equal(
          (await api.GET(request(null, '?eventId=malformed'), params(cid)))
            .status,
          400
        )
      }
    )

    await t.test(
      'Авито: чужой автор не наследует связь с клиентом, повтор с пустым полем не подменяет покупателя',
      async () => {
        const service = load('server/avito.js')
        const put = (id, author_id) =>
          service.createOrUpdateAvitoLead({
            tenantId,
            siteSettings: { custom },
            body: {
              payload: {
                type: 'message',
                value: {
                  id,
                  author_id,
                  user_id: 123,
                  chat_id: 'verify-author',
                  content: { text: id },
                },
              },
            },
          })
        const first = await put('first', 761)
        assert.equal((await put('stranger', 876)).status, 409)
        const thread = await ac.findById(first.conversation._id)
        assert.equal(thread.avitoUserId, '761')
        assert.equal(thread.unreadCount, 1)
        assert.equal(await am.countDocuments({ conversationId: thread._id }), 1)
      }
    )
    await t.test(
      'Авито: отказ привязки при отличии владельца, исходного чата или другой карточки',
      async () => {
        const chatId = 'protect',
          event = await mocks['@models/Events'].create({
            tenantId,
            status: 'draft',
            clientData: { lead: { source: 'avito', avitoChatId: chatId } },
          })
        const thread = await ac.create({
          tenantId,
          eventId: event._id,
          avitoChatId: chatId,
          raw: {
            payload: {
              value: { user_id: 999, author_id: 12, chat_id: chatId },
            },
          },
        })
        const call = () =>
          load('app/api/integrations/avito/link-client/route.js').POST(
            request({ eventId: String(event._id) })
          )
        const before = await mocks['@models/Clients'].countDocuments({
          tenantId,
        })
        assert.equal((await call()).status, 409)
        await ac.updateOne(
          { _id: thread._id },
          {
            $set: {
              'raw.payload.value.user_id': 123,
              'raw.payload.value.chat_id': 'different',
            },
          }
        )
        assert.equal((await call()).status, 409)
        assert.equal(
          await mocks['@models/Clients'].countDocuments({ tenantId }),
          before
        )
        assert.equal(
          (await mocks['@models/Events'].findById(event._id)).clientId,
          null
        )
        await ac.updateOne(
          { _id: thread._id },
          { $set: { 'raw.payload.value.chat_id': chatId, clientId: oid() } }
        )
        assert.equal((await call()).status, 409)
      }
    )
    await t.test(
      'ВК: входящий секрет не сохраняется и не возвращается, нулевой id различает сообщения',
      async () => {
        const service = load('server/vkGroup.js')
        const put = (n) => {
          const body = vkBody(902, 0)
          body.secret = 'hidden-fixture'
          body.object.message.conversation_message_id = n
          return service.createOrUpdateVkLead({
            tenantId,
            siteSettings: { custom },
            body,
          })
        }
        const first = await put(7)
        await put(7)
        await put(8)
        const thread = await vc.findById(first.conversation._id)
        assert.equal(thread.unreadCount, 2)
        const msgs = await vm.find({ conversationId: thread._id }).lean()
        assert.equal(msgs.length, 2)
        const lead = await mocks['@models/Events'].findById(thread.eventId)
        assert.ok(
          !JSON.stringify([thread, msgs, lead]).includes('hidden-fixture')
        )
        await vc.updateOne(
          { _id: thread._id },
          { $set: { raw: { secret: 'old-value' } } }
        )
        await vm.updateMany(
          { conversationId: thread._id },
          { $set: { raw: { secret: 'old-value' } } }
        )
        const get = await vk.GET(request(), params(String(thread._id)))
        assert.ok(!(await get.text()).includes('old-value'))
      }
    )
    await t.test(
      'Мобильный маршрут: страницы истории и прочтение одной записи, доступ по тарифу',
      async () => {
        const mobile = load(
          'app/api/mobile/v1/conversations/[provider]/[id]/messages/route.js'
        )
        const patch = load(
          'app/api/mobile/v1/conversations/[provider]/[id]/route.js'
        )
        const ctx = { params: { provider: 'vk', id: String(v._id) } }
        const page = (await (await mobile.GET(request(), ctx)).json()).data
        assert.ok(page.before)
        assert.equal(page.messages.length, 300)
        assert.equal(page.messages[0].raw, undefined)
        const earlier = (
          await (
            await mobile.GET(
              request(null, '?before=' + encodeURIComponent(page.before)),
              ctx
            )
          ).json()
        ).data
        assert.ok(earlier.messages.length > 0)
        assert.ok(
          earlier.messages.every(
            (m) => !page.messages.some((other) => other._id === m._id)
          )
        )
        const pending = await vm.find({ conversationId: v._id, unread: true })
        assert.equal(pending.length, 2)
        const action = () =>
          patch.PATCH(
            request({ markRead: true, messageIds: [String(pending[0]._id)] }),
            ctx
          )
        denied = true
        try {
          assert.equal((await action()).status, 403)
        } finally {
          denied = false
        }
        assert.equal((await (await action()).json()).data.unreadCount, 1)
        const tg = load('server/telegramBusiness.js')
        const incoming = (n) =>
          tg.saveTelegramBusinessMessage({
            tenantId,
            settings: { businessConnectionId: 'test' },
            message: {
              message_id: n,
              business_connection_id: 'test',
              from: { id: 1234 },
              chat: { id: 1234 },
              text: 'Привет',
            },
          })
        const { conversation, message } = await incoming(5)
        await incoming(6)
        const telegram = {
          params: { provider: 'telegram', id: String(conversation._id) },
        }
        assert.equal(
          (await (await mobile.GET(request(), telegram)).json()).data.messages
            .length,
          2
        )
        assert.equal(
          (
            await (
              await patch.PATCH(
                request({ markRead: true, messageIds: [String(message._id)] }),
                telegram
              )
            ).json()
          ).data.unreadCount,
          1
        )
      }
    )

    if (process.env.MESSENGER_BROWSER_FLOW === '1')
      await t.test(
        'Авито: уведомление → карточка заявки → выбранный чат → ответ и независимое прочтение',
        async () => {
          const hook = load(
            'app/api/integrations/avito/webhook/[token]/route.js'
          )
          const incoming = (chat_id, text) =>
            hook.POST(
              new Request('https://test.invalid/api', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  id: 'notify_' + chat_id,
                  payload: {
                    type: 'message',
                    value: {
                      id: 'message_' + chat_id,
                      author_id: 45890,
                      user_id: 123,
                      chat_id,
                      type: 'text',
                      content: { text },
                    },
                  },
                }),
              }),
              { params: { token: 'test-hook' } }
            )
          const a = await incoming('first-listing', 'Вопрос по первой заявке')
          const b = await incoming('second-listing', 'Вопрос по второй заявке')
          assert.equal(a.status, 201)
          assert.equal(b.status, 201)
          const event = await mocks['@models/Events']
            .findById((await a.json()).data.eventId)
            .lean()
          const client = await mocks['@models/Clients']
            .findById(event.clientId)
            .lean()
          const thread = await ac.findOne({ tenantId, eventId: event._id })
          const other = await ac.findOne({
            tenantId,
            eventId: (await b.json()).data.eventId,
          })
          assert.equal(String(other.clientId), String(client._id))
          assert.equal(client.preferredContactChannel, 'avito')
          assert.ok(!client.avitoUrl && !client.phone)
          const before = sends
          await require('../components/avitoLeadFlow.cjs').exerciseLeadCard({
            event,
            client,
            api,
            summary: load('app/api/clients/messenger-summary/route.js'),
            threadId: String(thread._id),
          })
          assert.equal(sends, before + 1)
          assert.equal(
            new URL(targets.at(-1)).pathname,
            '/messenger/v1/accounts/123/chats/first-listing/messages'
          )
          assert.equal((await ac.findById(thread._id)).unreadCount, 0)
          assert.equal((await ac.findById(other._id)).unreadCount, 1)
          assert.equal(
            await am.countDocuments({
              conversationId: thread._id,
              direction: 'outgoing',
              text: 'Отвечаю по первой заявке',
            }),
            1
          )
          assert.equal(
            await am.countDocuments({
              conversationId: other._id,
              direction: 'outgoing',
            }),
            0
          )
        }
      )

    await t.test(
      'Авито: одновременные чаты с телефоном и без не создают две карточки',
      async () => {
        const service = load('server/avito.js')
        const send = (chat_id, phone) =>
          service.createOrUpdateAvitoLead({
            tenantId,
            siteSettings: { custom },
            body: {
              payload: {
                value: {
                  id: chat_id,
                  chat_id,
                  user_id: 123,
                  author_id: 7790,
                  phone,
                  content: { text: 'Запрос' },
                },
              },
            },
          })
        const [one, two] = await Promise.all([
          send('mixed-first', '79000000095'),
          send('mixed-second'),
        ])
        assert.equal(String(one.event.clientId), String(two.event.clientId))
        const records = audits.filter(
          (x) =>
            x.entityType === 'client' &&
            x.operation === 'create' &&
            String(x.entityId) === String(one.event.clientId)
        )
        assert.equal(records.length, 1)
        assert.equal(records[0].source, 'avito')
        assert.equal(records[0].after.avitoIdentity, undefined)
      }
    )
    await t.test(
      'Авито: нельзя установить внутреннюю привязку через создание обычного контакта',
      async () => {
        const { createClientOnce } = load('server/clientCreation.js')
        const Clients = mocks['@models/Clients']
        const response = await createClientOnce({
          tenantId,
          Clients,
          body: { firstName: 'Имя', avitoIdentity: 'arbitrary' },
          documents: [],
        })
        assert.ok(response.created)
        assert.equal(response.data.avitoIdentity, undefined)
        assert.equal(
          await Clients.countDocuments({
            tenantId,
            avitoIdentity: 'arbitrary',
          }),
          0
        )
      }
    )
    await t.test(
      'Авито и ВК: новое сообщение без имени не затирает имя в чате',
      async () => {
        const avito = load('server/avito.js')
        const put = (id, name) =>
          avito.createOrUpdateAvitoLead({
            tenantId,
            siteSettings: { custom },
            body: {
              payload: {
                value: {
                  id,
                  chat_id: 'name',
                  user_id: 123,
                  author_id: 76501,
                  author: { name },
                  content: { text: 'Здравствуйте' },
                },
              },
            },
          })
        await put('name-1', 'Андрей')
        const next = await put('name-2')
        assert.equal(next.conversation.clientName, 'Андрей')
        assert.equal(next.event.clientData.lead.name, 'Андрей')
        const vk = load('server/vkGroup.js')
        const onVk = (n) =>
          vk.createOrUpdateVkLead({
            tenantId,
            siteSettings: { custom },
            body: vkBody(6702, n),
          })
        const previous = await onVk(1)
        await vc.updateOne(
          { _id: previous.conversation._id },
          { $set: { clientName: 'Антон' } }
        )
        assert.equal((await onVk(2)).conversation.clientName, 'Антон')
      }
    )
  }
)
