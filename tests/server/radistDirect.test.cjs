const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const test = require('node:test')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

const request = (body, headers = {}) => new Request('https://cabinet.test/api', {
  method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
  body: JSON.stringify(body),
})

let nextCompany = 7
const setup = async (t, kind, legacy = null) => {
  const companyId = nextCompany++
  const tenantId = String(new mongoose.Types.ObjectId())
  const user = { _id: tenantId, role: 'dev' }
  const token = `test-webhook-${tenantId}`
  const testSecret = 'synthetic-secret'
  const calls = [], pushes = [], hooks = []
  let checkpoint, routeAttempt, revokeAt
  const saved = { ...user }
  const { promise: entered, resolve: enter } = Promise.withResolvers()
  const { promise: blocked, resolve: release } = Promise.withResolvers()
  const { load: loadState } = await createLoader()
  const state = loadState('server/messengerState.js')
  const { load } = await createLoader({
    '@server/getTenantContext': async () => ({ tenantId, user, session: { user } }),
    '@server/getUserTariffAccess': async (id) => ({ user: id === tenantId ? saved : null, allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true }),
    '@server/integrationAccess': {
      hasIntegrationAccess: (_, provider) => provider === 'telegram',
      hasTelegramQuestionnaireAccess: () => false,
    },
    '@server/dbConnect': async () => {},
    '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    '@server/activityHistory': { recordActivityHistory: async () => {} },
    '@server/messengerPush': { notifyIncomingClientMessage: async (item) => pushes.push(item.messageId) },
    '@server/telegramQuestionnaire': {},
    '@models/Calls': {},
    '@server/messengerState': {
      ...state,
      withThread: (owner, channel, peer, run) => {
        if (channel === 'radist-direct') {
          assert.ok(owner, 'Для отправки без tenant нельзя обращаться к базе')
          if (String(owner) === tenantId && peer === kind) routeAttempt?.()
        }
        if (legacy && channel === 'radist-direct' && peer === kind && hooks.length)
          return state.withThread(owner, channel, peer, async (...args) => {
            await legacy.beforeActivate?.()
            return run(...args)
          })
        return state.withThread(owner, channel, peer, run)
      },
    },
    undici: {
      Agent: class {}, ProxyAgent: class {}, Socks5ProxyAgent: class {},
      fetch: async (url, { body }) => {
        const uri = new URL(url)
        assert.equal(uri.origin, 'https://api.telegram.org')
        calls.push([uri.pathname.split('/').at(-1), JSON.parse(body).business_connection_id])
        if (uri.pathname.endsWith('/getBusinessConnection')) {
          assert.equal(uri.pathname, '/bottest-bot/getBusinessConnection')
          assert.deepEqual(JSON.parse(body), { business_connection_id: connection })
          assert.equal(await mongoose.connection.db.collection('messengerThreadLocks').countDocuments({
            _id: JSON.stringify([tenantId, 'radist-direct', kind]),
          }), 0)
          return legacy.reply()
        }
        if (checkpoint === 'send') await waitAtBoundary()
        return Response.json({ ok: true, result: { message_id: 99 } })
      },
    },
  })
  const telegram = load('server/telegramBusiness.js')
  const webhook = load('app/api/integrations/telegram/webhook/[token]/route.js')
  const radist = load('app/api/integrations/radist/route.js')
  const { configs, hookUrl } = load('server/radistApi.js')
  const SiteSettings = load('models/SiteSettings.js').default
  const Messages = load('models/TelegramMessages.js').default
  const account = '701'
  const connection = 'direct-1'
  const waitAtBoundary = async () => {
    enter()
    await blocked
    const cfg = await configs().findOne({ _id: tenantId })
    // Транспорт или запись не должны пересечь сохранённую границу переключения.
    assert.equal(Boolean(cfg.sources[0].switchedAt), false)
  }
  t.mock.method(global, 'fetch', async (url, { method, body }) => {
    const uri = new URL(url)
    if (uri.origin === 'https://api.avito.ru') {
      if (uri.pathname === '/token/') return Response.json({ access_token: 'synthetic-access' })
      assert.equal(uri.pathname, `/messenger/v1/accounts/${account}/chats/test-chat/messages`)
      calls.push(['avito', account])
      await waitAtBoundary()
      return Response.json({ id: 'test-message' })
    }
    assert.equal(uri.origin, 'https://api.radist.online')
    const path = uri.pathname.replace(`/v2/companies/${companyId}/`, '')
    if (path === `/v2/companies/${companyId}`) return Response.json({ id: companyId, is_partner: false })
    if (path === '/v2/users/me') return Response.json({ companies: [companyId] })
    if (path === 'messaging/chats/sources/') return Response.json([{ connection_id: 11, type: kind, name: 'Тестовый аккаунт' }])
    if (path === 'connections/11') return Response.json({ id: 11, type: kind, params: { user_id: legacy ? legacy.account : account } })
    if (path === 'webhooks/' && method === 'POST') {
      const { secret, ...hook } = JSON.parse(body)
      assert.ok(secret)
      hooks.push({ ...hook, id: randomUUID(), has_secret: true })
      return Response.json(hooks[0])
    }
    if (path === 'webhooks/') {
      if (!hooks.length) await legacy?.beforeCreate?.()
      if (hooks.length === revokeAt) saved.role = 'user'
      return Response.json(hooks)
    }
    assert.fail(`Неожиданный маршрут ${method} ${path}`)
  })
  await SiteSettings.create({ tenantId, custom: {
    telegramBusinessEnabled: true, telegramBusinessConnectionId: connection,
    ...(legacy ? { telegramBusinessBotToken: 'test-bot', telegramBusinessBotId: '51' } : { telegramBusinessAccountUserId: account }),
    telegramBusinessWebhookToken: token,
    telegramBusinessWebhookSecret: testSecret,
    avitoEnabled: true, avitoUserId: account, avitoClientId: 'test-client', avitoClientSecret: 'synthetic-secret',
  } })
  const change = (action, input) => radist.POST(request({ action, ...input }))
  const assertOk = async (response) => {
    assert.equal(response.status, 200, await response.clone().text())
    return (await response.json()).data
  }
  await assertOk(await change('connect', { apiKey: 'synthetic-key-for-radist-direct-tests' }))
  if (legacy) {
    assert.equal((await configs().findOne({ _id: tenantId })).sources[0].accountId, undefined)
    legacy.account = account
    legacy.reply = () => Response.json({ ok: true, result: { id: connection, is_enabled: true, user: { id: 701 } } })
  }
  assert.equal((await change('enable', { source: 11 })).status, 409)
  assert.equal(hooks.length, 0)

  const duringSwitch = async (mode, direct) => {
    checkpoint = mode
    const operation = direct()
    try {
      await Promise.race([entered, operation.then(() => assert.fail('Операция не дошла до контрольной точки'))])
      const lock = await mongoose.connection.db.collection('messengerThreadLocks').findOne({
        _id: JSON.stringify([tenantId, 'radist-direct', kind]),
      })
      const { promise: attempting, resolve: attempt } = Promise.withResolvers()
      routeAttempt = attempt
      const switching = change('enable', { source: 11, switchDirect: true }).then(assertOk)
      // На исходном коде переключение успевало завершиться, пока старая операция ждала.
      await (lock ? Promise.race([attempting, switching]) : switching)
      release()
      const [result, status] = await Promise.all([operation, switching])
      assert.equal(status.sources[0].switched, true)
      assert.equal(hooks[0].url, hookUrl())
      return result
    } finally {
      release()
      checkpoint = null
      await Promise.allSettled([operation])
    }
  }
  const send = (businessConnectionId = connection, media = false, owner = tenantId) => {
    const options = { tenantId: owner, botToken: 'test-bot', businessConnectionId, chatId: '17' }
    return media
      ? telegram.sendTelegramBusinessMedia({ ...options, media: [{ type: 'photo', url: 'https://cabinet.test/photo' }] })
      : telegram.sendTelegramBusinessMessage({ ...options, text: 'Тест' })
  }
  const webhookCall = (body) => webhook.POST(request(body, { 'x-telegram-bot-api-secret-token': testSecret }), { params: { token } })
  const incoming = (messageId, conn = connection) => {
    const peer = conn === connection ? 17 : 18
    return webhookCall({ business_message: {
      business_connection_id: conn, message_id: messageId, from: { id: peer },
      chat: { id: peer, type: 'private' }, text: 'Входящее',
    } })
  }
  const switchToSecondAccount = () => webhookCall({ business_connection: { id: 'direct-2', user: { id: 702 }, is_enabled: true } })
  const observation = Messages.findOneAndUpdate
  t.mock.method(Messages, 'findOneAndUpdate', async function (...args) {
    if (checkpoint === 'receive') await waitAtBoundary()
    return observation.apply(this, args)
  })
  const enable = (at) => {
    revokeAt = at
    return change('enable', { source: 11, switchDirect: true })
  }
  return { load, tenantId, account, connection, calls, pushes, Messages, duringSwitch, send, incoming, switchToSecondAccount,
    enable, saved, config: () => configs().findOne({ _id: tenantId }),
    onRouteAttempt: (callback) => { routeAttempt = callback },
    hooks, change, assertOk, source: async () => (await configs().findOne({ _id: tenantId })).sources[0],
    settings: () => SiteSettings.findOne({ tenantId }).lean().then((row) => row.custom),
    setDirect: (key, value) => SiteSettings.updateOne({ tenantId }, { $set: { [`custom.telegramBusiness${key}`]: value } }),
  }
}

test('Прямые каналы и подтверждение перехода на Радист', { timeout: 60000 }, async (t) => {
  assert.ok(process.env.MESSENGER_TEST_MONGOD, 'Укажите исполняемый файл временной MongoDB')
  process.env.RADIST_ENCRYPTION_KEY = 'synthetic-radist-direct-test-master-key'
  process.env.RADIST_PUBLIC_ORIGIN = 'https://cabinet.test'
  process.env.AVITO_API_BASE_URL = 'https://api.avito.ru'
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)

  await t.test('старое подключение: только явное подтверждение сверяет владельца и блокирует прямую отправку', async (t) => {
    const { change, calls, send, hooks, assertOk, source, settings } = await setup(t, 'telegram', {})
    assert.equal((await change('enable', { source: 11, switchDirect: 'true' })).status, 409)
    assert.deepEqual(calls, [])
    const status = await assertOk(await change('enable', { source: 11, switchDirect: true }))
    assert.equal(status.sources[0].switched, true)
    assert.equal(hooks.length, 1)
    assert.equal((await source()).directConnection, 'direct-1')
    assert.equal((await settings()).telegramBusinessAccountUserId, '701')
    await assert.rejects(send(), { status: 409, code: 'account_changed' })
    assert.deepEqual(calls, [['getBusinessConnection', 'direct-1']])
  })

  await t.test('смена подключения через вебхук ждёт активации после восстановления владельца', async (t) => {
    const { load, change, assertOk, settings, source, switchToSecondAccount, onRouteAttempt, send } =
      await setup(t, 'telegram', {})
    const SiteSettings = load('models/SiteSettings.js').default
    const recovered = Promise.withResolvers()
    const resume = Promise.withResolvers()
    const attempted = Promise.withResolvers()
    const update = SiteSettings.updateOne
    t.mock.method(SiteSettings, 'updateOne', async function (...args) {
      const result = await update.apply(this, args)
      if (result.matchedCount && args[1].$set?.['custom.telegramBusinessAccountUserId'] === '701') {
        recovered.resolve()
        await resume.promise
      }
      return result
    })

    const activation = change('enable', { source: 11, switchDirect: true }).then(assertOk)
    let webhook
    try {
      await Promise.race([recovered.promise, activation.then(() => assert.fail('Владелец не восстановлен'))])
      assert.ok(!(await source()).active)
      onRouteAttempt(attempted.resolve)
      webhook = switchToSecondAccount()
      await Promise.race([attempted.promise, webhook])
      const current = await settings()
      assert.equal(current.telegramBusinessAccountUserId, '701')
      assert.equal(current.telegramBusinessConnectionId, 'direct-1')
    } finally {
      resume.resolve()
      await Promise.allSettled([activation, webhook])
    }
    assert.equal((await activation).sources[0].switched, true)
    assert.equal((await source()).directConnection, 'direct-1')
    assert.equal((await webhook).status, 200)
    const current = await settings()
    assert.equal(current.telegramBusinessAccountUserId, '702')
    assert.equal(current.telegramBusinessConnectionId, 'direct-2')
    assert.deepEqual(await send('direct-2'), { message_id: 99 })
    await assert.rejects(send(), { status: 409, code: 'account_changed' })
  })

  await t.test('неверный владелец, подключение или ошибка Телеграма не создают подписку', async (t) => {
    const legacy = {}
    const { change, calls, hooks, settings, source } = await setup(t, 'telegram', legacy)
    const enable = () => change('enable', { source: 11, switchDirect: true, accountId: '701', telegramBusinessAccountUserId: '701' })
    legacy.account = '0'
    assert.equal((await enable()).status, 409)
    assert.deepEqual(calls, [])
    legacy.account = '701'
    const replies = [
      ...[{ id: 'direct-2' }, { is_enabled: false }, { is_enabled: 1 },
        ...[702, '701', 0, -1, 1.5, 2 ** 53, null].map((id) => ({ user: { id } })),
      ].map((patch) => () => Response.json({ ok: true, result: {
        id: 'direct-1', is_enabled: true, user: { id: 701 }, user_chat_id: 701, ...patch,
      } })),
      () => Response.json({ ok: false, description: 'test-bot' }, { status: 403 }),
      () => { throw new Error('test-bot') },
    ]
    for (const reply of replies) {
      legacy.reply = reply
      const response = await enable()
      assert.equal(response.status, 409)
      assert.doesNotMatch(await response.text(), /test-bot/)
    }
    assert.equal(calls.length, replies.length)
    assert.equal(hooks.length, 0)
    assert.ok(!(await source()).active)
    assert.equal((await settings()).telegramBusinessAccountUserId, undefined)
  })

  for (const [phase, key, value] of [
    ['beforeCreate', 'BotToken', 'new-test-bot'], ['beforeCreate', 'ConnectionId', 'direct-2'],
    ['beforeActivate', 'AccountUserId', '702'], ['beforeActivate', 'BotId', '52'],
  ]) await t.test(`смена ${key} на этапе ${phase} отменяет переход`, async (t) => {
    const legacy = {}
    const { change, hooks, setDirect, settings, source } = await setup(t, 'telegram', legacy)
    legacy[phase] = () => setDirect(key, value)
    assert.equal((await change('enable', { source: 11, switchDirect: true })).status, 409)
    assert.equal(hooks.length, phase === 'beforeCreate' ? 0 : 1)
    assert.equal((await settings())[`telegramBusiness${key}`], value)
    assert.ok(!(await source()).active)
    assert.ok(!(await source()).switchedAt)
  })

  for (const at of [0, 1]) {
    await t.test(`Клиентский доступ не заменяет роль сессии, подписок: ${at}`, async (t) => {
      process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS = '1'
      t.after(() => { delete process.env.NEXT_PUBLIC_RADIST_CLIENT_REQUESTS })
      const { enable, hooks, config } = await setup(t, 'telegram')
      assert.equal((await enable(at)).status, 403)
      assert.equal(hooks.length, at)
      const [source] = (await config()).sources
      assert.ok(!source.active && !source.switchedAt)
      if (at) assert.equal(source.hookId, hooks[0].id)
    })
    await t.test(`Отзыв роли ${at ? 'после подписки' : 'до подписки'} не переключает прямой канал`, async (t) => {
      const { enable, hooks, config } = await setup(t, 'telegram')
      assert.equal((await enable(at)).status, 403)
      assert.equal(hooks.length, at)
      const [source] = (await config()).sources
      assert.ok(!source.active && !source.switchedAt)
      if (at) assert.equal(source.hookId, hooks[0].id)
    })
  }
  await t.test('Прямой Телеграм снова работает после отзыва роли, переключатель сохранён', async (t) => {
    const { enable, saved, send, incoming, config, Messages, tenantId } = await setup(t, 'telegram')
    assert.equal((await enable()).status, 200)
    await assert.rejects(send(), { status: 409 })
    saved.role = 'user'
    assert.deepEqual(await send(), { message_id: 99 })
    assert.equal((await incoming(17)).status, 200)
    assert.equal(await Messages.countDocuments({ tenantId, direction: 'incoming' }), 1)
    assert.ok((await config()).sources[0].switchedAt)
  })

  await t.test('отправка текста Телеграма завершается до переключения; текст и медиа после него не уходят', async (t) => {
    const { send, duringSwitch, calls, connection, switchToSecondAccount } = await setup(t, 'telegram')
    assert.deepEqual(await duringSwitch('send', () => send()), { message_id: 99 })
    await assert.rejects(send(), { status: 409, code: 'account_changed' })
    await assert.rejects(send(connection, true), { status: 409, code: 'account_changed' })
    assert.equal((await switchToSecondAccount()).status, 200)
    await send('direct-2')
    await send('direct-2', true)
    await assert.rejects(send(), { status: 409, code: 'account_changed' })
    await send('test-without-tenant', false, null)
    assert.deepEqual(calls, [
      ['sendMessage', connection], ['sendMessage', 'direct-2'], ['sendPhoto', 'direct-2'], ['sendMessage', 'test-without-tenant'],
    ])
  })

  await t.test('переключённый Телеграм не пишет прямой дубль и сохраняет приём у другого аккаунта', async (t) => {
    const { tenantId, duringSwitch, incoming, Messages, pushes, switchToSecondAccount } = await setup(t, 'telegram')
    assert.equal((await duringSwitch('receive', () => incoming(21))).status, 200)
    assert.equal((await incoming(21)).status, 200)
    assert.equal((await incoming(22)).status, 200)
    assert.equal((await switchToSecondAccount()).status, 200)
    assert.equal((await incoming(23, 'direct-2')).status, 200)
    assert.deepEqual(pushes, ['21', '23'])
    const saved = await Messages.find({ tenantId }).sort({ telegramMessageId: 1 }).lean()
    assert.deepEqual(saved.map((row) => [row.telegramMessageId, row.businessConnectionId, row.direction, row.unread]), [
      ['21', 'direct-1', 'incoming', true], ['23', 'direct-2', 'incoming', true],
    ])
  })

  await t.test('прямой ответ Авито не пересекает переключение', async (t) => {
    const { load, tenantId, account, duringSwitch, calls } = await setup(t, 'avito')
    const Avito = load('models/AvitoConversations.js').default
    const { replyToThread } = load('server/messengerReply.js')
    const thread = await Avito.create({ tenantId, avitoChatId: 'test-chat', avitoAccountId: account })
    const reply = () => replyToThread({ tenantId, provider: 'avito', conversationId: String(thread._id), text: 'Тест' })
    assert.equal((await duringSwitch('send', reply)).status, 'sent')
    await assert.rejects(reply(), { status: 409, code: 'account_changed' })
    assert.deepEqual(calls, [['avito', account]])
  })
})
