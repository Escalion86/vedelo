const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const sessionId = 'c0d0a599-526b-4eab-a17a-45b920c8477c'
const otherSession = 'c5305003-05d4-48b6-a039-975ad07020c5'
const start = { action: 'start', sessionId }
const stop = { action: 'stop', sessionId }
const publish = { action: 'publish', sessionId, tip: 'Уточните место встречи' }
const read = { action: 'read' }
const empty = { success: true, active: false, tip: '', expiresInMs: 0 }

function lineFor(id) {
  const lineKey = id.repeat(32)
  return {
    tenantId: id,
    userId: id,
    enabled: true,
    approvedKey: lineKey,
    lineKey,
    did: id === 'a' ? '70000000001' : '70000000002',
    mobile: id === 'a' ? '70000000003' : '70000000004',
    callerId: id === 'a' ? '70000000001' : '70000000002',
    displayMode: 'caller',
  }
}

async function fixture(overrides = {}) {
  const account = (_id) => ({ _id, tenantId: _id, role: 'user' })
  const { load } = await createLoader({
    '@server/callCoachPbxState': { pbxScopes: new Map() },
    '@server/callCoachLine': {
      async getCoachLine(tenantId, userId) {
        assert.equal(tenantId, userId)
        return tenantId === 'a' ? lineFor(tenantId) : null
      },
    },
    '@server/getTenantContext': async () => ({
      user: account('a'),
      tenantId: 'a',
    }),
    '@server/mobile/auth': {
      async getMobileUser(request) {
        const id = request.headers.get('authorization').slice(7)
        if (!['a', 'b'].includes(id)) return null
        return { user: account(id) }
      },
    },
    '@server/dbConnect': async () => {},
    '@models/Users': {
      findById(id) {
        return { select: () => ({ lean: () => account(id) }) }
      },
    },
    '@models/SiteSettings': {
      findOne({ tenantId }) {
        assert.ok(['a', 'b'].includes(tenantId))
        return { select: () => ({ lean: () => ({}) }) }
      },
    },
    '@server/aiBilling': { isAiBalanceError: () => false },
    '@server/getUserTariffAccess': async (id) => ({
      user: account(id),
      allowCallCoach: true,
      allowAi: false,
      allowTelephony: false,
    }),
    ...overrides,
  })
  const { POST } = load('app/api/calls/coach/live/route.js')
  return async (input, token, status = 200, owner = token ?? 'a') => {
    const request = new Request('https://vedelo.test/api/calls/coach/live', {
      method: 'POST',
      headers: {
        'X-Coach-Owner': owner,
        ...(token && { Authorization: 'Bearer ' + token }),
      },
      body: JSON.stringify(input),
    })
    const result = await POST(request)
    assert.equal(result.status, status)
    assert.equal(result.headers.get('Cache-Control'), 'no-store')
    return result.json()
  }
}

test('Подсказка из Web видна по bearer только владельцу и не продлевается чтением', async (t) => {
  const post = await fixture()
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  await post(start)
  assert.deepEqual(await post(read, 'a'), { ...empty, active: true })
  await post(publish)
  now += 12_000
  assert.deepEqual(await post(read, 'a'), {
    success: true,
    active: true,
    tip: publish.tip,
    expiresInMs: 18_000,
  })
  await post(read, 'expired', 401, 'a')
  await post(read, 'b', 403, 'a')
  assert.deepEqual(await post(read, 'b'), empty)
  await post(stop, 'b', 409)
  now += 18_000
  assert.deepEqual(await post(read, 'a'), { ...empty, active: true })
  now += 870_000
  assert.deepEqual(await post(read, 'a'), empty)
  await post(publish, undefined, 409)
})

test('Новая сессия очищает старый совет и отвергает опоздавшие запросы', async () => {
  const post = await fixture()
  await post(start)
  await post(publish)
  await post({ ...start, sessionId: otherSession })
  await post(publish, undefined, 409)
  await post(stop, undefined, 409)
  assert.deepEqual(await post(read, 'a'), { ...empty, active: true })
  await post({ ...publish, sessionId: otherSession })
  await post({ ...publish, sessionId: otherSession, tip: '' })
  assert.deepEqual(await post(read, 'a'), { ...empty, active: true })
  await post({ ...stop, sessionId: otherSession })
  assert.deepEqual(await post(read, 'a'), empty)
})

test('Принимаются только команды сеанса и короткий текст подсказки', async () => {
  const post = await fixture()
  await post(start)
  for (const input of [
    { action: 'invalid' },
    { ...read, tenantId: 'b' },
    { ...start, sessionId: {} },
    { ...publish, tip: ['нет'] },
    { ...publish, transcript: 'не передавать' },
    { ...publish, sessionId: '' },
  ])
    await post(input, undefined, 400)
  await post({ ...publish, tip: 'a'.repeat(401) }, undefined, 413)
  await post({ ...publish, tip: 'a'.repeat(5000) }, undefined, 413)
  assert.deepEqual(await post(read, 'a'), { ...empty, active: true })
  await post(stop)
})

const listener = {
  action: 'read',
  listenerId: sessionId,
  phone: '70000000001',
  script: 'Спросите дату\nПредложите встречу',
}
const detach = { action: 'detach', listenerId: sessionId }
const tick = () => new Promise((resolve) => setImmediate(resolve))

async function pbx(t, overrides = {}) {
  const connections = []
  const speech = []
  const prompts = []
  const post = await fixture({
    '../scripts/telephony/asterisk.mjs': {
      captureAsterisk(opts) {
        return new Promise((resolve) => {
          connections.push({ ...opts, hangup: () => resolve('ended') })
          opts.signal.addEventListener('abort', () => resolve('ended'), {
            once: true,
          })
          opts.onConnected()
        })
      },
    },
    '@server/callTranscription': {
      transcribeAudioBlob(audio) {
        speech.push(audio)
        return 'Нужна встреча ' + speech.length
      },
    },
    '@server/aiChatCompletion': {
      requestAiChatCompletion({ messages }) {
        prompts.push(JSON.parse(messages[1].content))
        return { content: JSON.stringify({ tip: publish.tip }) }
      },
    },
    ...overrides,
  })
  return { post, connections, speech, prompts }
}

function say(connection) {
  connection.onPcm(Buffer.alloc(320 * 20, 7))
  connection.onPcm(Buffer.alloc(320 * 31))
}

test('Одинаковые телефон и listenerId у двух владельцев не смешивают звук, подсказки и отписку', async (t) => {
  const { post, connections } = await pbx(t, {
    '@server/callCoachLine': {
      getCoachLine: async (tenantId, userId) => {
        assert.equal(tenantId, userId)
        return lineFor(userId)
      },
    },
    '@server/aiChatCompletion': {
      requestAiChatCompletion: async ({ messages }) => ({
        content: JSON.stringify({
          tip: JSON.parse(messages[1].content).script,
        }),
      }),
    },
  })
  const b = { ...listener, script: 'Вопрос второго владельца' }
  await post(listener, 'a')
  await post(b, 'b')
  assert.equal(connections.length, 2)
  for (const [i, id] of ['a', 'b'].entries()) {
    const { line } = connections[i]
    assert.equal(line.lineKey, lineFor(id).lineKey)
    assert.equal(line.mobile, lineFor(id).mobile)
    assert.equal('approvedKey' in line, false)
  }
  say(connections[1])
  await tick()
  assert.equal((await post(listener, 'a')).tip, '')
  assert.equal((await post(b, 'b')).tip, b.script)
  await post(detach, 'a')
  assert.equal(connections[0].signal.aborted, true)
  assert.equal(connections[1].signal.aborted, false)
  assert.equal((await post(b, 'b')).tip, b.script)
  await post(detach, 'b')
})

test('Линия без подтверждения, чужая и отсутствующая не открывают АТС даже при старых глобальных настройках', async (t) => {
  const saved = process.env.CALL_COACH_PBX_OWNER_ID
  process.env.CALL_COACH_PBX_OWNER_ID = 'a'
  t.after(() => {
    if (saved === undefined) delete process.env.CALL_COACH_PBX_OWNER_ID
    else process.env.CALL_COACH_PBX_OWNER_ID = saved
  })
  const own = lineFor('a')
  let record
  const { post, connections } = await pbx(t, {
    '@server/callCoachLine': { getCoachLine: async () => record },
  })
  for (record of [
    null,
    lineFor('b'),
    { ...own, userId: 'b' },
    { ...own, tenantId: 'b' },
    { ...own, enabled: false },
    { ...own, approvedKey: '' },
    { ...own, approvedKey: 'b'.repeat(32) },
  ]) {
    assert.equal((await post(listener, 'a')).source, 'web')
  }
  await post({ ...listener, lineKey: own.lineKey }, 'a', 400)
  assert.equal(connections.length, 0)
  record = own
  await post(listener, 'a')
  record = { ...own, enabled: false }
  assert.equal((await post(listener, 'a')).issue, 'ended')
  assert.equal(connections[0].signal.aborted, true)
  record = own
  assert.equal((await post(listener, 'a')).issue, 'ended')
})

test('Отключение в настройках отменяет зависшее чтение линии и уже открытый поток', async () => {
  const { load } = await createLoader({
    '@server/callCoachPbxState': { pbxScopes: new Map() },
    '@server/callCoachLine': {
      getCoachLine: () =>
        new Promise((resolve) => {
          resume = resolve
        }),
    },
    '../scripts/telephony/asterisk.mjs': {
      captureAsterisk: async ({ signal }) => {
        signals.push(signal)
        await new Promise((resolve) =>
          signal.addEventListener('abort', resolve, { once: true })
        )
        return 'ended'
      },
    },
    './callCoachPbxAnalysis': {},
  })
  const { readPbx, revokePbx } = load('server/callCoachPbx.js')
  let resume
  const signals = []
  const identity = { tenantId: 'a', userId: 'a' }
  const pending = readPbx(listener, identity, identity)
  revokePbx('a', 'a')
  resume(lineFor('a'))
  assert.equal((await (await pending).json()).issue, 'ended')
  assert.equal(signals.length, 0)
  const next = readPbx(
    { ...listener, listenerId: otherSession },
    identity,
    identity
  )
  resume(lineFor('a'))
  await next
  revokePbx('a', 'b')
  assert.equal(signals[0].aborted, false)
  revokePbx('a', 'a')
  assert.equal(signals[0].aborted, true)
})

test('От явного подключения в APK до совета по сценарию из двух реплик АТС', async (t) => {
  const { post, connections, speech, prompts } = await pbx(t)
  await post(start)
  await post(publish)
  await post(read, 'a')
  assert.equal(connections.length, 0)
  const first = await post(listener, 'a')
  assert.equal(first.source, 'pbx')
  assert.equal(first.tip, '')
  assert.equal(connections[0].phone, listener.phone)
  connections[0].onPcm(Buffer.alloc(32000))
  await tick()
  assert.equal(speech.length, 0)
  say(connections[0])
  say(connections[0])
  await tick()
  await tick()
  assert.equal(speech.length, 2)
  assert.equal(
    Buffer.from(await speech[0].arrayBuffer()).readUInt32LE(24),
    16000
  )
  assert.deepEqual(prompts[1], {
    script: listener.script,
    transcript: 'Нужна встреча 1\nНужна встреча 2',
    previousTip: publish.tip,
  })
  const result = await post(listener, 'a')
  assert.equal(result.tip, publish.tip)
  assert.ok(
    result.active && result.expiresInMs > 0 && result.expiresInMs <= 30000
  )
  assert.equal(
    'transcript' in result || 'phone' in result || 'script' in result,
    false
  )
  assert.equal(connections.length, 1)
  connections[0].hangup()
  await tick()
  assert.equal((await post(listener, 'a')).issue, 'ended')
  assert.equal(connections.length, 1)
  await post(stop)
})

test('Другой tenant, неверные поля и тариф без помощника не открывают поток АТС', async (t) => {
  const { post, connections } = await pbx(t)
  await post(listener, 'expired', 401)
  await post(listener, 'b', 403, 'a')
  assert.equal((await post(listener, 'b')).source, 'web')
  for (const bad of [
    { phone: '' },
    { phone: {} },
    { script: '' },
    { script: 'x'.repeat(4001) },
    { listenerId: 'other' },
    { tenantId: 'a' },
    { url: 'https://other.invalid' },
  ]) {
    await post({ ...listener, ...bad }, 'a', 400)
  }
  await post({ ...listener, script: 'x'.repeat(23000) }, 'a', 413)
  assert.equal(connections.length, 0)
  const disabled = await pbx(t, {
    '@server/getUserTariffAccess': async (_id) => ({
      user: { _id, role: 'dev' }, allowCallCoach: false,
    }),
  })
  await disabled.post(listener, 'a', 403)
  assert.equal(disabled.connections.length, 0)
})

test('Снятие опции прерывает звук и удаляет подсказку только у своего владельца', async (t) => {
  let allowed = true
  const { post, connections } = await pbx(t, {
    '@server/getUserTariffAccess': async (_id) => ({
      user: { _id }, allowCallCoach: _id !== 'a' || allowed,
    }),
  })
  await post(start, 'a')
  await post(publish, 'a')
  await post(start, 'b')
  await post(listener, 'a')
  assert.equal(connections[0].signal.aborted, false)
  await post(listener, 'b', 403, 'a')
  assert.equal(connections[0].signal.aborted, false)
  allowed = false
  await post(listener, 'a', 403)
  assert.equal(connections[0].signal.aborted, true)
  assert.equal((await post(read, 'b')).active, true)
  allowed = true
  assert.deepEqual(await post(read, 'a'), empty)
  assert.equal((await post(listener, 'a')).issue, 'ended')
  await post(stop, 'b')
})

test('Отписка прерывает обработку, конкурент не перехватывает и не останавливает сеанс', async (t) => {
  let finish
  const { post, connections, prompts } = await pbx(t, {
    '@server/callTranscription': {
      transcribeAudioBlob: () =>
        new Promise((resolve) => {
          finish = resolve
        }),
    },
  })
  await post(listener, 'a')
  say(connections[0])
  await tick()
  const second = { ...listener, listenerId: otherSession }
  assert.equal((await post(second, 'a')).issue, 'busy')
  await post(detach, 'b')
  assert.equal(connections[0].signal.aborted, false)
  await post(detach, 'a')
  assert.equal(connections[0].signal.aborted, true)
  await post(second, 'a')
  finish('Запоздалая фраза')
  await tick()
  assert.equal(prompts.length, 0)
  assert.equal((await post(listener, 'a')).issue, 'ended')
  assert.equal((await post(second, 'a')).tip, '')
  await post({ ...detach, listenerId: otherSession }, 'a')
})

test('Потеря опроса или подмена номера завершает подписку без повторного подключения', async (t) => {
  const { post, connections } = await pbx(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  await post(listener, 'a')
  now += 12_001
  say(connections[0])
  assert.equal(connections[0].signal.aborted, true)
  assert.equal((await post(listener, 'a')).issue, 'ended')
  const second = { ...listener, listenerId: otherSession }
  await post(second, 'a')
  assert.equal(
    (await post({ ...second, phone: '70000000002' }, 'a')).issue,
    'ended'
  )
  assert.equal(connections[1].signal.aborted, true)
  assert.equal(connections.length, 2)
})
