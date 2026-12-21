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

const setup = async (t, kind) => {
  const tenantId = String(new mongoose.Types.ObjectId())
  const user = { _id: tenantId, role: 'dev' }
  const token = `test-webhook-${tenantId}`
  const testSecret = 'synthetic-secret'
  const calls = [], pushes = [], hooks = []
  let checkpoint, routeAttempt
  const { promise: entered, resolve: enter } = Promise.withResolvers()
  const { promise: blocked, resolve: release } = Promise.withResolvers()
  const { load: loadState } = await createLoader()
  const state = loadState('server/messengerState.js')
  const { load } = await createLoader({
    '@server/getTenantContext': async () => ({ tenantId, user, session: { user } }),
    '@server/getUserTariffAccess': async (id) => ({ user: id === tenantId ? user : null, allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true }),
    '@server/integrationAccess': {
      hasIntegrationAccess: (_, provider) => provider === 'telegram',
      hasTelegramQuestionnaireAccess: () => false,
    },
    '@server/dbConnect': async () => {},
    '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    '@server/activityHistory': { recordActivityHistory: async () => {} },
    '@server/messengerPush': { notifyIncomingClientMessage: async (item) => pushes.push(item.messageId) },
    '@server/telegramQuestionnaire': {},
    '@helpers/constants': { DEFAULT_USERS_NOTIFICATIONS: {} },
    '@models/Calls': {},
    '@server/messengerState': {
      ...state,
      withThread: (owner, channel, peer, run) => {
        if (channel === 'radist-direct') {
          assert.ok(owner, 'Для отправки без tenant нельзя обращаться к базе')
          if (String(owner) === tenantId && peer === kind) routeAttempt?.()
        }
        return state.withThread(owner, channel, peer, run)
      },
    },
    undici: {
      Agent: class {}, ProxyAgent: class {}, Socks5ProxyAgent: class {},
      fetch: async (url, { body }) => {
        const uri = new URL(url)
        assert.equal(uri.origin, 'https://api.telegram.org')
        calls.push([uri.pathname.split('/').at(-1), JSON.parse(body).business_connection_id])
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
    const path = uri.pathname.replace('/v2/companies/7/', '')
    if (path === '/v2/users/me') return Response.json({ companies: [7] })
    if (path === 'messaging/chats/sources/') return Response.json([{ connection_id: 11, type: kind, name: 'Тестовый аккаунт' }])
    if (path === 'connections/11') return Response.json({ id: 11, type: kind, params: { user_id: account } })
    if (path === 'webhooks/' && method === 'POST') {
      const { secret, ...hook } = JSON.parse(body)
      assert.ok(secret)
      hooks.push({ ...hook, id: randomUUID(), has_secret: true })
      return Response.json(hooks[0])
    }
    if (path === 'webhooks/') return Response.json(hooks)
    assert.fail(`Неожиданный маршрут ${method} ${path}`)
  })
  await SiteSettings.create({ tenantId, custom: {
    telegramBusinessEnabled: true, telegramBusinessConnectionId: connection,
    telegramBusinessAccountUserId: account, telegramBusinessWebhookToken: token,
    telegramBusinessWebhookSecret: testSecret,
    avitoEnabled: true, avitoUserId: account, avitoClientId: 'test-client', avitoClientSecret: 'synthetic-secret',
  } })
  const change = (action, input) => radist.POST(request({ action, ...input }))
  const assertOk = async (response) => {
    assert.equal(response.status, 200, await response.clone().text())
    return (await response.json()).data
  }
  await assertOk(await change('connect', { apiKey: 'synthetic-key-for-radist-direct-tests' }))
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
  return { load, tenantId, account, connection, calls, pushes, Messages, duringSwitch, send, incoming, switchToSecondAccount }
}

test('Прямые каналы и подтверждение перехода на Радист', { timeout: 60000 }, async (t) => {
  assert.ok(process.env.MESSENGER_TEST_MONGOD, 'Укажите исполняемый файл временной MongoDB')
  process.env.RADIST_ENCRYPTION_KEY = 'synthetic-radist-direct-test-master-key'
  process.env.RADIST_PUBLIC_ORIGIN = 'https://cabinet.test'
  process.env.AVITO_API_BASE_URL = 'https://api.avito.ru'
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)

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
