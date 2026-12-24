const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')
const { randomUUID } = require('node:crypto')
const pair = { tenantId: '111111111111111111111111', userId: '222222222222222222222222' }

test('личное согласие: реальные Mongo и оба HTTP-обработчика', async t => {
  await startTestMongo(t, process.env.AI_EDIT_TEST_MONGOD)
  const db = mongoose.connection.db
  process.env.AI_DIAGNOSTICS_ENABLED = '1'
  process.env.AI_DIAGNOSTICS_KEY = Buffer.alloc(32, 9).toString('base64')
  process.env.AI_DIAGNOSTICS_AUDIO_PAIR = `${pair.tenantId}:${pair.userId}`
  t.after(() => { for (const k of ['AI_DIAGNOSTICS_ENABLED', 'AI_DIAGNOSTICS_KEY', 'AI_DIAGNOSTICS_AUDIO_PAIR']) delete process.env[k] })
  let actor = { tenantId: pair.tenantId, user: { _id: pair.userId, tenantId: pair.tenantId }, authType: 'web' }
  const { load } = await createLoader({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@server/getRequestContext': async () => actor,
    '@server/dbConnect': async () => {},
  })
  const diagnostic = load('server/aiDiagnostics.mjs')
  const ids = diagnostic.diagnosticPair(pair.tenantId, pair.userId)
  await db.collection('users').insertOne({ _id: ids.userId, tenantId: ids.tenantId })
  const routes = [load('app/api/ai/diagnostics-consent/route.js'), load('app/api/mobile/v1/ai/diagnostics-consent/route.js')]
  const invoke = async (mobile, body, extra = {}) => {
    const url = `http://local/api/${mobile ? 'mobile/v1/' : ''}ai/diagnostics-consent`
    actor.authType = mobile ? 'mobile' : 'web'
    const method = body === undefined ? 'GET' : 'POST'
    const response = await routes[Number(mobile)][method](new Request(url, { method,
      headers: { 'content-type': 'application/json', origin: 'http://local', ...(mobile ? { authorization: 'Bearer synthetic' } : {}), ...extra },
      ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
    }))
    assert.match(response.headers.get('cache-control') || '', /no-store/)
    const json = await response.json()
    return { status: response.status, data: mobile && response.ok ? json.data : json, json }
  }
  const get = async (mobile = false) => (await invoke(mobile)).data
  const change = async (action, mobile = false, revision) => invoke(mobile, { action, version: '1', revision: revision || (await get(mobile)).revision })
  const run = async (text = 'Синтетический запрос', hold) => diagnostic.withAiDiagnostics(new Request('http://local', { headers: { 'X-Vedelo-Dialog': randomUUID() } }), 'ai-edit', async recorder => {
    await recorder.authorize(actor)
    recorder.input(text, 'text')
    if (hold) await hold()
    return Response.json({ question: 'Когда нужна работа?', intent: 'clarify' })
  })
  const latest = () => diagnostic.readLatestDiagnostics(db, pair)
  await t.test('точная форма, бессрочные решения, одинаковые данные в мобильной обёртке', async () => {
    const initial = await get()
    assert.deepEqual(Object.keys(initial).sort(), ['available', 'status', 'version', 'revision', 'decidedAt', 'audioEligible', 'audioUntil'].sort())
    assert.equal(initial.status, 'unknown'); assert.equal(initial.decidedAt, null)
    assert.equal(initial.available, true); assert.equal(initial.version, '1'); assert.equal(initial.audioEligible, true)
    assert.deepEqual(await get(true), initial)
    await run(); assert.equal(await latest(), null)
    const allowed = await change('allow')
    assert.equal(allowed.status, 200); assert.equal(allowed.data.status, 'allowed')
    assert.ok(Date.parse(allowed.data.decidedAt)); assert.notEqual(allowed.data.revision, initial.revision)
    const saved = await db.collection('ai_diagnostic_consents').findOne(ids)
    assert.equal(saved.expiresAt, undefined, 'Решение не должно удаляться по TTL')
    await run(); assert.equal((await latest()).entries.length, 1)
    assert.equal((await change('deny', true)).data.status, 'denied')
    assert.equal(await latest(), null)
    assert.equal(await db.collection('ai_diagnostic_dialogs').countDocuments(ids), 0)
    assert.equal((await get()).status, 'denied')
  })
  await t.test('строгий JSON, версия и устаревшие/чужие ревизии, конкурентная запись', async () => {
    const revision = (await get()).revision
    for (const body of [{ action: 'allow', version: '1', revision, userId: pair.userId }, { action: 'allow', version: 1, revision }, { action: 'allow', revision }, [], 'null', '{']) {
      assert.equal((await invoke(false, body)).status, 400)
    }
    assert.equal((await invoke(false, { action: 'allow', version: '1', revision }, { 'content-type': 'text/plain' })).status, 415)
    assert.equal((await change('allow', false, randomUUID())).status, 409)
    const results = await Promise.all([change('allow', false, revision), change('deny', true, revision)])
    assert.deepEqual(results.map(x => x.status).sort(), [200, 409])
    assert.equal((await change('allow', false, revision)).status, 409)
  })
  await t.test('межсайтовые запросы, имперсонация, удалённая/архивная/перемещённая личность', async () => {
    for (const headers of [{ origin: 'http://evil' }, { origin: 'null' }, { 'sec-fetch-site': 'cross-site' }]) {
      assert.equal((await invoke(false, undefined, headers)).status, 403)
      assert.equal((await invoke(true, { action: 'deny', version: '1', revision: (await get()).revision }, headers)).status, 403)
    }
    actor.session = { user: { impersonation: { active: true } } }
    assert.equal((await invoke(false)).status, 403)
    delete actor.session
    actor.user.impersonation = { active: true }
    assert.equal((await invoke(true)).status, 403)
    delete actor.user.impersonation
    await db.collection('users').updateOne({ _id: ids.userId }, { $set: { archive: true } })
    assert.equal((await invoke(false)).status, 403)
    await run(); assert.equal(await latest(), null)
    await db.collection('users').updateOne({ _id: ids.userId }, { $set: { archive: false, tenantId: new mongoose.Types.ObjectId() } })
    assert.equal((await invoke(true)).status, 403)
    await db.collection('users').deleteOne({ _id: ids.userId })
    assert.equal((await invoke(false)).status, 403)
    await db.collection('users').insertOne({ _id: ids.userId, tenantId: ids.tenantId })
    const old = actor; actor = { authType: 'web' }
    assert.equal((await invoke(false)).status, 401); actor = old
  })
  await t.test('clear оставляет разрешение, отзыв/clear/повторное согласие отсекают поздние запросы', async () => {
    await change('allow'); await run()
    const decidedAt = (await get()).decidedAt
    for (const action of ['clear', 'deny', 'allow']) {
      let release, entered
      const wait = new Promise(resolve => { release = resolve })
      const started = new Promise(resolve => { entered = resolve })
      const inflight = run('Запоздалый запрос', async () => { entered(); await wait })
      await started
      const result = await change(action)
      assert.equal(result.status, 200)
      if (action === 'clear') { assert.equal(result.data.status, 'allowed'); assert.equal(result.data.decidedAt, decidedAt) }
      if (action === 'deny') await change('allow')
      release(); await inflight
      assert.equal(await latest(), null)
      await run(); assert.equal((await latest()).entries.length, 1)
    }
  })
  await t.test('флаг и ключ выключают включение, но не удаление/отзыв; аудио только выбранной паре', async () => {
    await change('allow')
    assert.equal((await change('audio-on', true)).status, 200)
    assert.ok(Date.parse((await get()).audioUntil) - Date.now() <= 86400000)
    await run()
    const audioOff = await change('audio-off')
    assert.equal(audioOff.data.audioUntil, null)
    assert.equal((await latest()).entries.length, 1, 'Отключение аудио не удаляет текст')
    delete process.env.AI_DIAGNOSTICS_AUDIO_PAIR
    assert.equal((await get()).audioEligible, false)
    assert.equal((await change('audio-on')).status, 403)
    for (const key of ['AI_DIAGNOSTICS_ENABLED', 'AI_DIAGNOSTICS_KEY']) {
      const old = process.env[key]; delete process.env[key]
      assert.equal((await get()).available, false)
      assert.equal((await change('allow')).status, 503)
      assert.equal((await change('audio-on')).status, 503)
      assert.equal((await change('clear')).status, 200)
      assert.equal((await change('deny')).data.status, 'denied')
      process.env[key] = old
    }
  })
  await t.test('старое содержимое не продлевается, бессрочное согласие открывает новое окно', async () => {
    await change('allow'); await run()
    const c = db.collection('ai_diagnostic_dialogs')
    const before = await c.findOne(ids)
    await run(); assert.equal((await c.findOne(ids)).expiresAt.getTime(), before.expiresAt.getTime())
    assert.ok(before.expiresAt - before.startedAt <= 7 * 86400000)
    await c.updateOne(ids, { $set: { expiresAt: new Date(Date.now() - 1) } })
    assert.equal(await latest(), null)
    await run(); const after = await latest()
    assert.equal(after.entries.length, 1)
    assert.equal((await get()).status, 'allowed')
  })
  await t.test('CLI не умеет включать даже при ручном подтверждении', async () => {
    const { parseDiagnosticArguments } = await import('../../scripts/ai-diagnostics.mjs')
    assert.throws(() => parseDiagnosticArguments(['enable', '--tenant', pair.tenantId, '--user', pair.userId, '--ticket', 'SUP-1', '--hours', '1', '--confirm', 'ПОЛУЧЕНО_ЛИЧНОЕ_СОГЛАСИЕ']))
    assert.equal(diagnostic.grantDiagnostics, undefined)
  })
  await t.test('реальная смена аккаунта не принимает ревизию прежней личности; владелец без tenantId разрешён', async () => {
    const previous = await get()
    const old = actor
    const owner = new mongoose.Types.ObjectId()
    await db.collection('users').insertOne({ _id: owner })
    actor = { user: { _id: String(owner) }, tenantId: String(owner), authType: 'web' }
    assert.equal((await get()).status, 'unknown')
    assert.equal((await change('allow', false, previous.revision)).status, 409)
    assert.equal((await change('deny', true)).data.status, 'denied')
    actor = old
    assert.equal((await get()).revision, previous.revision)
  })
  await t.test('clear без ключа сохраняет выбор и возобновляет только пустую историю после возврата ключа', async () => {
    await change('allow'); await run()
    const old = process.env.AI_DIAGNOSTICS_KEY
    delete process.env.AI_DIAGNOSTICS_KEY
    assert.equal((await change('clear')).data.status, 'allowed')
    process.env.AI_DIAGNOSTICS_KEY = old
    await run()
    assert.equal((await latest()).entries.length, 1)
  })
  await t.test('отключение аудио без ключа не удаляет и не скрывает сохранённый текст', async () => {
    process.env.AI_DIAGNOSTICS_AUDIO_PAIR = `${pair.tenantId}:${pair.userId}`
    await change('allow'); await change('audio-on'); await run()
    const old = process.env.AI_DIAGNOSTICS_KEY
    delete process.env.AI_DIAGNOSTICS_KEY
    assert.equal((await change('audio-off')).status, 200)
    process.env.AI_DIAGNOSTICS_KEY = old
    assert.equal((await latest()).entries.length, 1)
    await run(); assert.equal((await latest()).entries.length, 1, 'Новый UUID даёт отдельный диалог, старый доступен адресно')
    assert.equal((await diagnostic.readLatestDiagnostics(db, { ...pair, back: 1 })).entries.length, 1)
  })
  await t.test('ошибка удаления не выдаётся за успех, повторное удаление убирает остаток старого поколения', async () => {
    await change('allow'); await run()
    const c = db.collection('ai_diagnostic_dialogs'), collection = db.collection.bind(db)
    const lookup = t.mock.method(db, 'collection', name => name === 'ai_diagnostic_dialogs' ? c : collection(name))
    const broken = t.mock.method(c, 'deleteMany', async () => { throw new Error('Синтетический сбой') })
    assert.equal((await change('deny')).status, 503)
    assert.equal(await latest(), null)
    broken.mock.restore(); lookup.mock.restore()
    assert.equal((await change('deny')).status, 200)
    assert.equal(await c.countDocuments(ids), 0)
  })
  await t.test('прерванная смена решения не блокирует профиль навсегда и не включает неизвестный выбор', async () => {
    await change('deny')
    const c = db.collection('ai_diagnostic_consents')
    await c.updateOne(ids, { $set: { ready: false, transitionUntil: new Date(Date.now() - 1000) } })
    const result = await get()
    assert.equal(result.status, 'denied')
    assert.equal((await change('allow', false, result.revision)).status, 200)
    await run(); assert.equal((await latest()).entries.length, 1)
  })
  await t.test('блокировка небезопасного аудио переживает отключение, включение и очистку истории', async () => {
    process.env.AI_DIAGNOSTICS_AUDIO_PAIR = `${pair.tenantId}:${pair.userId}`
    await change('allow'); await change('audio-on')
    await run('Мой пароль: синтетический')
    await change('audio-off'); await change('audio-on'); await change('clear')
    const c = await db.collection('ai_diagnostic_audio').findOne(ids)
    assert.equal(c.audioBlocked, true)
  })
  await t.test('ожидание тела ограничено в обоих API: ошибка, отмена чтения, без изменения решения', async () => {
    await change('deny')
    for (const mobile of [false, true]) {
      actor.authType = mobile ? 'mobile' : 'web'
      const before = await get(mobile)
      let canceled = false
      const body = new ReadableStream({ cancel() { canceled = true } })
      const started = Date.now()
      const response = await routes[Number(mobile)].POST(new Request('http://local/api/ai/diagnostics-consent', {
        method: 'POST', duplex: 'half', body,
        headers: { origin: 'http://local', 'content-type': 'application/json', ...(mobile ? { authorization: 'Bearer synthetic' } : {}) },
      }))
      assert.equal(response.status, 503)
      assert.ok(Date.now() - started < 7000)
      assert.match(response.headers.get('cache-control'), /no-store/)
      assert.equal(canceled, true)
      assert.deepEqual(await get(mobile), before)
    }
  })
  await t.test('ошибки чтения БД и слишком большое тело не выдают успех или исходное исключение', async () => {
    for (const mobile of [false, true]) assert.equal((await invoke(mobile, ' '.repeat(1025))).status, 413)
    const users = db.collection('users'), collection = db.collection.bind(db)
    const lookup = t.mock.method(db, 'collection', name => name === 'users' ? users : collection(name))
    const broken = t.mock.method(users, 'findOne', async () => { throw new Error('PRIVATE_CONSENT_FAILURE') })
    for (const mobile of [false, true]) {
      const response = await invoke(mobile)
      assert.equal(response.status, 503)
      assert.doesNotMatch(JSON.stringify(response.json), /PRIVATE_CONSENT_FAILURE/)
    }
    broken.mock.restore(); lookup.mock.restore()
  })
})
