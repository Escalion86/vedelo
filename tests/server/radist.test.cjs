const test = require('node:test')
const assert = require('node:assert/strict')
const { randomUUID, randomBytes } = require('node:crypto')
const mongoose = require('mongoose')
const { startTestMongo } = require('./startTestMongo.cjs')
const { createLoader } = require('./loadWithAliases.cjs')

// Контракт API v2. Сеть и учётная запись не используются, хранилище — изолированный mongod.
const id = () => String(new mongoose.Types.ObjectId())
const tenantId = id(),
  owner = { _id: tenantId, role: 'dev', tenantId }
let user = owner,
  saved = owner,
  actor = owner
const context = async () => ({
  tenantId: user?.tenantId,
  user,
  session: { user: actor },
})
const mocks = {
  '@server/getRequestContext': context,
  '@server/getTenantContext': context,
  '@server/getUserTariffAccess': async () => ({ user: saved, allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true }),
  '@server/integrationAccess': {
    hasIntegrationAccess: (_, p) => p === 'radist',
    getIntegrationAccessError: () => 'Закрыто',
  },
  '@server/dbConnect': async () => {},
  '@server/activityHistory': { recordActivityHistory: async () => {} },
  '@helpers/constants': { DEFAULT_USERS_NOTIFICATIONS: {}, DEFAULT_GOOGLE_CALENDAR_REMINDERS: { overrides: [] } },
  '@helpers/maxContact': { isValidMaxContact: () => true },
  '@server/telegramBusiness': {},
  '@server/avito': {},
  '@server/vkGroup': {},
  '@server/telegramConversationReply': {},
  '@models/SiteSettings': {},
  '@models/Calls': {},
  '@server/pushNotifications': { sendPushToTenant: async () => ({}) },
}
const company = 82,
  vk = 12,
  max = 13
const key = randomBytes(30).toString('hex')
const chat = (connection_id, chat_id) => ({
  connection_id,
  chat_id,
  source_chat_id: 'peer-' + chat_id,
  is_group: chat_id === 99,
  name: 'Контакт ' + chat_id,
})
const message = (cid, direction = 'inbound', text = 'Добрый день') => ({
  chat_id: 'peer-' + cid,
  message_id: randomUUID(),
  direction,
  message_type: 'text',
  text: { text },
  created_at: new Date().toISOString(),
})
const request = (data, headers = {}) =>
  new Request('https://cabinet.test/api/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(data),
  })
test(
  'Радист: доступ, выбор собеседника и переписка',
  { skip: !process.env.MESSENGER_TEST_MONGOD, timeout: 60000 },
  async (t) => {
    await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
    process.env.RADIST_ENCRYPTION_KEY = randomBytes(32).toString('base64')
    process.env.RADIST_PUBLIC_ORIGIN = 'https://cabinet.test'
    const { load } = await createLoader(mocks)
    const api = load('app/api/integrations/radist/route.js'),
      hook = load('app/api/integrations/radist/webhook/route.js')
    const messenger = load('app/api/clients/[id]/messenger/route.js'),
      summary = load('app/api/clients/messenger-summary/route.js')
    const clients = load('models/Clients.js').default,
      events = load('models/Events.js').default
    const threads = load('models/RadistConversations.js').default,
      messages = load('models/RadistMessages.js').default
    const settings = mongoose.connection.db.collection('radistIntegrations')
    const call = (action, args = {}) => api.POST(request({ action, ...args }))
    const data = async (response) => {
      const r = await response
      const out = await r.json()
      assert.equal(r.ok, true, JSON.stringify(out))
      assert.equal(JSON.stringify(out).includes(key), false)
      return out.data
    }
    const hooks = new Map(),
      history = [],
      sent = [],
      routes = []
    let deny = false,
      badHook = false,
      failed = false,
      moved = false
    const sources = [
      { type: 'vk_direct', connection_id: vk, name: 'Работа' },
      { type: 'max_personal', connection_id: max, name: 'Личный' },
      { type: 'vk_group', connection_id: 14 },
      { type: 'avito', connection_id: 15 },
      { type: 'telegram', connection_id: 16 },
      { type: 'max_bot', connection_id: 17 },
      { type: 'whatsapp', connection_id: 18 },
      { type: 'waba', connection_id: 19 },
      { type: 'telegram_bot', connection_id: 20 },
    ]
    const original = global.fetch
    t.after(() => {
      global.fetch = original
    })
    global.fetch = async (url, opt) => {
      const u = new URL(url),
        method = opt.method || 'GET',
        path = u.pathname.replace('/v2/companies/82/', '')
      routes.push(path)
      assert.equal(u.origin, 'https://api.radist.online')
      assert.equal(opt.redirect, 'error')
      assert.equal(new Headers(opt.headers).get('X-Api-Key'), key)
      if (deny) return Response.json({ detail: key }, { status: 403 })
      if (path === `/v2/companies/${company}`) return Response.json({ id: company, is_partner: false })
      if (path === '/v2/users/me')
        return Response.json({ companies: [company] })
      if (path === 'messaging/chats/sources/') return Response.json(sources)
      if (path === 'webhooks/' && method === 'POST') {
        const b = JSON.parse(opt.body)
        assert.equal(
          b.url,
          'https://cabinet.test/api/integrations/radist/webhook'
        )
        assert.ok(b.secret.length >= 32)
        const row = { ...b, id: randomUUID(), has_secret: true }
        hooks.set(b.connection_id, row)
        return Response.json({ ...row, secret: undefined })
      }
      if (path === 'webhooks/' && method === 'GET')
        return Response.json(
          [...hooks.values()].map((h) => ({
            ...h,
            secret: undefined,
            has_secret: !badHook,
          }))
        )
      if (method === 'DELETE' && path.startsWith('webhooks/')) {
        for (const [k, h] of hooks)
          if (path === 'webhooks/' + h.id) hooks.delete(k)
        return new Response(null, { status: 204 })
      }
      if (path === 'messaging/chats/with_contacts/')
        return Response.json({
          data: [
            {
              is_group: false,
              chats: [chat(vk, 21), chat(max, 22), chat(vk, 99)],
              contact_name: 'Собеседник',
            },
          ],
          response_metadata: {},
        })
      if (path.startsWith('messaging/chats/')) {
        const cid = Number(path.split('/').pop())
        return Response.json(chat(cid === 22 || moved ? max : vk, cid))
      }
      if (path === 'messaging/messages/' && method === 'GET')
        return Response.json(history)
      if (path === 'messaging/messages/' && method === 'POST') {
        const b = JSON.parse(opt.body)
        sent.push(b)
        if (failed) throw Error(key)
        const m = message(b.chat_id, 'outbound', b.text.text)
        history.push(m)
        return Response.json({
          mode: 'async',
          message: m,
          chat: { id: b.chat_id, is_group: false },
        })
      }
      throw Error('Неожиданный маршрут: ' + path)
    }
    const webhook = (source, cid, m, extra = {}) =>
      hook.POST(
        request(
          {
            company_id: company,
            event_type: 'messages.create',
            event: {
              connection_id: source,
              chat_id: cid,
              chat: { id: cid, is_group: false },
              message: m,
            },
            ...extra,
          },
          { 'X-Radist-Webhook-Secret': hooks.get(source)?.secret || 'invalid' }
        )
      )
    let clientId, threadId
    const params = () => ({ params: { id: clientId } })
    const send = (requestId = 'radist-req-1') =>
      messenger.POST(
        request(
          {
            provider: 'radist',
            conversationId: threadId,
            text: 'Ответ',
            chat_id: 999,
          },
          { 'Idempotency-Key': requestId }
        ),
        params()
      )
    await t.test(
      'Нет сессии, чужой кабинет, архив, подмена и расхождение ролей закрывают доступ',
      async () => {
        user = null
        assert.equal((await api.GET()).status, 401)
        for (const patch of [
          { role: 'admin' },
          { role: 'user' },
          { _id: id() },
          { archive: true },
          { impersonation: { active: true } },
        ]) {
          user = { ...owner, ...patch }
          assert.equal((await api.GET()).status, 403)
          assert.equal((await call('connect', { apiKey: key })).status, 403)
        }
        user = owner
        actor = { ...owner, role: 'admin' }
        assert.equal((await api.GET()).status, 403)
        actor = owner
        saved = { ...owner, role: 'user' }
        assert.equal((await api.GET()).status, 403)
        saved = owner
        assert.equal(routes.length, 0)
        assert.equal((await hook.POST(request({}))).status, 401)
      }
    )
    await t.test(
      'Проверка ключа, без секретов в ответе и без захвата чужих каналов',
      async () => {
        deny = true
        const bad = await call('connect', { apiKey: key })
        assert.equal(bad.ok, false)
        assert.equal((await bad.text()).includes(key), false)
        deny = false
        assert.equal(await settings.countDocuments(), 0)
        const cfg = await data(call('connect', { apiKey: key }))
        assert.deepEqual(cfg.sources.map((s) => s.kind).sort(), [
          'avito',
          'max_personal',
          'telegram',
          'vk_direct',
          'whatsapp',
        ])
        assert.equal(hooks.size, 0)
        for (const source of [14, 17, 19, 20])
          assert.equal((await call('enable', { source })).ok, false)
        assert.equal(
          (await call('connect', { apiKey: key, companyId: 77 })).ok,
          false
        )
        await data(call('enable', { source: vk }))
        assert.equal(hooks.size, 1)
        badHook = true
        assert.equal((await call('enable', { source: max })).ok, false)
        assert.ok(
          !(await data(api.GET())).sources.find((s) => s.id === max).active
        )
        badHook = false
        await data(call('enable', { source: max }))
        assert.equal(hooks.size, 2)
        const raw = JSON.stringify(await settings.findOne({}))
        assert.equal(raw.includes(key), false)
        assert.equal(raw.includes(hooks.get(vk).secret), false)
        assert.equal(
          JSON.stringify(await data(api.GET())).includes(hooks.get(vk).secret),
          false
        )
      }
    )
    await t.test(
      'Чаты только по запросу, без групп и без автосохранения личных сообщений',
      async () => {
        assert.equal((await webhook(vk, 21, message(21))).status, 200)
        assert.equal(await messages.countDocuments(), 0)
        assert.equal(await clients.countDocuments(), 0)
        assert.equal(await threads.countDocuments(), 0)
        const choices = await data(call('chats', { source: vk }))
        assert.deepEqual(
          choices.chats.map((c) => c.id),
          [21]
        )
        for (const chatId of [22, 99])
          assert.equal(
            (await call('attach', { source: vk, chatId, createClient: true }))
              .ok,
            false
          )
        const foreign = await clients.create({
          tenantId: id(),
          firstName: 'Другой',
        })
        assert.equal(
          (
            await call('attach', {
              source: vk,
              chatId: 21,
              clientId: String(foreign._id),
            })
          ).ok,
          false
        )
        assert.equal(
          (await call('attach', { source: vk, chatId: 21 })).ok,
          false
        )
        const cfg = await data(
          call('attach', { source: vk, chatId: 21, createClient: true })
        )
        const thread = cfg.threads[0]
        clientId = thread.clientId
        threadId = thread.id
        assert.ok(clientId && threadId)
        assert.equal(thread.allowReply, false)
        assert.equal((await send('blocked-1')).status, 403)
        assert.equal(sent.length, 0)
        assert.equal(await clients.countDocuments({ tenantId }), 1)
      }
    )
    await t.test(
      'Входящее, повтор, неверный источник, архив владельца и изоляция сводки',
      async () => {
        const m = message(21)
        history.push(m)
        const badSecret = randomBytes(32).toString('base64url')
        assert.equal(
          (
            await hook.POST(
              request(
                { company_id: company },
                { 'X-Radist-Webhook-Secret': badSecret }
              )
            )
          ).status,
          401
        )
        await webhook(vk, 21, { ...m, created_at: '2000-01-01T00:00:00Z' })
        await webhook(vk, 21, { ...m, chat_id: 'peer-22' })
        await webhook(vk, 21, m, { company_id: 83 })
        await webhook(max, 21, m)
        await webhook(vk, 21, m, {
          event: {
            connection_id: vk,
            chat_id: 21,
            chat: { is_group: true },
            message: m,
          },
        })
        saved = { ...owner, archive: true }
        await webhook(vk, 21, m)
        saved = owner
        assert.equal(await messages.countDocuments(), 0)
        await Promise.all([webhook(vk, 21, m), webhook(vk, 21, m)])
        assert.equal(await messages.countDocuments(), 1)
        assert.equal(await events.countDocuments(), 0)
        const list = await data(messenger.GET(request({}), params()))
        assert.equal(list.messages[0].text, 'Добрый день')
        assert.equal(list.conversations[0].canReply, false)
        assert.equal(
          (await data(summary.GET(request({})))).byClientId[clientId]
            .unreadCount,
          1
        )
        const receipt = request({
          provider: 'radist',
          conversationId: threadId,
          messageIds: [list.messages[0]._id],
        })
        user = { ...owner, role: 'admin' }
        assert.equal(
          (await data(messenger.GET(request({}), params()))).messages.length,
          0
        )
        assert.equal(
          (await data(summary.GET(request({})))).unreadItems.length,
          0
        )
        assert.equal(
          (await messenger.PATCH(receipt.clone(), params())).status,
          403
        )
        assert.equal((await send()).status, 403)
        user = owner
        assert.equal(
          (await data(messenger.PATCH(receipt, params()))).unreadCount,
          0
        )
        await webhook(vk, 21, m)
        assert.equal((await threads.findById(threadId)).unreadCount, 0)
      }
    )
    await t.test(
      'Другой разработчик не видит настройки, историю, счётчик и не может ответить в чужой чат',
      async () => {
        const other = id()
        user = actor = saved = { role: 'dev', _id: other, tenantId: other }
        try {
          assert.equal((await data(api.GET())).configured, false)
          assert.equal(
            (await data(messenger.GET(request({}), params()))).messages.length,
            0
          )
          assert.deepEqual(
            (await data(summary.GET(request({})))).byClientId,
            {}
          )
          assert.equal((await send('other-developer')).status, 404)
          assert.equal(
            (await call('update', { id: threadId, allowReply: true })).ok,
            false
          )
          assert.equal(sent.length, 0)
        } finally {
          user = actor = saved = owner
        }
      }
    )
    await t.test(
      'Только явный ответ, без двойной отправки и без повторной записи эха',
      async () => {
        await data(
          call('update', { id: threadId, allowReply: true, autoLead: true })
        )
        moved = true
        assert.equal((await send('blocked-2')).ok, false)
        moved = false
        await data(send())
        await data(send())
        assert.deepEqual(sent, [
          { chat_id: 21, message_type: 'text', text: { text: 'Ответ' } },
        ])
        const m = history.at(-1)
        await webhook(vk, 21, m, {
          event_type: 'messages.delivery.read',
          event: { connection_id: vk, chat_id: 21, message_id: m.message_id },
        })
        await webhook(vk, 21, m)
        assert.equal(await messages.countDocuments(), 2)
        assert.equal(
          (await messages.findOne({ direction: 'outgoing' })).status,
          'read'
        )
        failed = true
        const result = await send('send-timeout')
        assert.equal(result.ok, false)
        assert.equal((await result.text()).includes(key), false)
        failed = false
        assert.equal((await send('send-timeout')).ok, false)
        assert.equal(sent.length, 2)
        history.push(message(21))
        await data(call('sync', { id: threadId }))
        assert.equal(await messages.countDocuments(), 3)
        assert.equal(await events.countDocuments(), 0)
        const incoming = message(21)
        await webhook(vk, 21, incoming)
        await webhook(vk, 21, incoming)
        await webhook(vk, 21, message(21))
        assert.equal(
          await events.countDocuments({ tenantId, clientId, status: 'draft' }),
          1
        )
        assert.ok(
          !JSON.stringify(await events.findOne({})).includes('Добрый день')
        )
      }
    )
    await t.test(
      'МАКС отдельно, пауза, отключение, архив только для чтения',
      async () => {
        const cfg = await data(
          call('attach', {
            source: max,
            chatId: 22,
            clientId,
            allowReply: true,
          })
        )
        const second = cfg.threads.find((s) => s.id !== threadId)
        assert.ok(second)
        await webhook(max, 22, message(22))
        const list = await data(messenger.GET(request({}), params()))
        assert.equal(list.conversations.length, 2)
        assert.match(
          list.conversations.find((c) => c._id === second.id).providerLabel,
          /МАКС/
        )
        await data(
          messenger.POST(
            request({
              provider: 'radist',
              conversationId: second.id,
              text: 'Ответ в МАКС',
            }),
            params()
          )
        )
        assert.equal(sent.at(-1).chat_id, 22)
        if (process.env.MESSENGER_BROWSER_FLOW === '1') {
          await require('../components/radistFlow.cjs').exerciseRadist({
            api,
            messenger,
            clientId,
            threadId,
          })
          assert.deepEqual(sent.at(-1), {
            chat_id: 21,
            message_type: 'text',
            text: { text: 'Из веб-кабинета' },
          })
        }
        await data(call('pause', { id: threadId }))
        const count = await messages.countDocuments()
        await webhook(vk, 21, message(21))
        assert.equal(await messages.countDocuments(), count)
        assert.equal((await send('paused-1')).ok, false)
        await data(call('disable', { source: vk }))
        assert.equal(hooks.has(vk), false)
        assert.equal(hooks.has(max), true)
        await data(call('disconnect'))
        assert.equal(hooks.size, 0)
        assert.equal(await settings.countDocuments(), 0)
        assert.equal((await data(api.GET())).configured, false)
        assert.ok(
          (
            await data(messenger.GET(request({}), params()))
          ).conversations.every((c) => !c.canReply)
        )
      }
    )
    await t.test('Правила, личное исключение и сводка без вызовов поставщика', async (t) => {
      await data(call('connect', { apiKey: key }))
      const state = await data(call('enable', { source: max, rules: { preset: 'work' } }))
      assert.deepEqual(state.sources.find((s) => s.id === max).rules, {
        preset: 'work', autoClient: false, autoLead: false, keepUnknown: true,
        allowReply: true, history: true, notify: 'all',
      })
      const privateId = state.threads.find((s) => s.source === max).id
      await data(call('update', { id: privateId, allowReply: true }))
      const before = routes.length
      const reconciliation = t.mock.method(load('models/Users.js').default, 'aggregate')
      const overview = await data(summary.GET(request({})))
      assert.equal(overview.radistEnabled, true)
      assert.equal(overview.hasChatIntegration, true)
      assert.equal(overview.radistUnassignedCount, 0)
      for (const req of [new Request('https://cabinet.test/api/clients/messenger-summary'), { headers: {} }, {}]) {
        const response = await summary.GET(req)
        assert.deepEqual(await data(response.clone()), overview)
        assert.equal(Object.hasOwn(await response.json(), 'readRadistMaxPushIds'), false)
      }
      assert.equal(reconciliation.mock.callCount(), 0)
      assert.equal(routes.length, before)
      const count = await messages.countDocuments()
      await data(call('private', { id: privateId }))
      assert.equal((await data(messenger.GET(request({}), params()))).conversations.some((c) => c._id === privateId), false)
      assert.equal((await call('update', { id: privateId, allowReply: true })).ok, false)
      await webhook(max, 22, message(22))
      assert.equal(await messages.countDocuments(), count)
      await data(call('disconnect'))
    })
    await t.test(
      'Отозванный ключ: остановить сразу все источники и не заявлять об удалении в Радисте',
      async () => {
        await data(call('connect', { apiKey: key }))
        for (const source of [vk, max]) await data(call('enable', { source }))
        await data(call('update', { id: threadId, allowReply: true }))
        assert.equal((await call('forget', { confirmed: true })).ok, false)
        deny = true
        const refused = await call('disconnect')
        assert.equal(refused.status, 403)
        const failure = await refused.json()
        assert.ok(!JSON.stringify(failure).includes(key))
        assert.equal(failure.error.code, 'provider_error')
        const stopped = await data(api.GET())
        assert.ok(stopped.sources.every((s) => !s.active))
        assert.ok(stopped.threads.every((t) => !t.active))
        assert.equal((await call('forget')).ok, false)
        assert.equal(
          (await data(call('forget', { confirmed: true }))).configured,
          false
        )
        assert.equal(hooks.size, 2)
        assert.equal((await webhook(vk, 21, message(21))).status, 401)
      }
    )
  }
)
