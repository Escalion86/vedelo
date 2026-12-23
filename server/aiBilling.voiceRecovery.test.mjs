import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { once } from 'node:events'

const require = createRequire(import.meta.url)
const { createLoader } = require('../tests/server/loadWithAliases.cjs')
const transcriptionUrl = 'https://api.aitunnel.ru/v1/audio/transcriptions'
const journalUrl = 'https://api.aitunnel.ru/v1/aitunnel/requests/'
const key = 'synthetic-platform-key'
const id = (n) => `audio-${String(n).padStart(22, '0')}`
const audio = new Blob(['synthetic'], { type: 'audio/webm' })
const sessionHeader = 'x-session-id'

const voiceResponse = (requestId, payload = { text: '' }) => Response.json(payload, {
  headers: requestId === null ? {} : { 'X-Request-Id': requestId },
})

const providerRecord = (post, requestId, overrides) => ({
  object: 'request', id: requestId, endpoint: '/v1/audio/transcriptions',
  model: post.model, created_at: post.at, session_id: post.session,
  cost_rub: 0.31, usage: { transcription_seconds: 4.5 }, ...overrides,
})

test('автосверка диктовки через настоящий резерв и журнал MongoDB', { timeout: 90000 }, async (t) => {
  assert.ok(path.isAbsolute(process.env.MONGOD_BINARY || ''), 'нужен локальный MongoDB из qa.sh')
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vedelo-voice-recovery-'))
  const listener = net.createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const { port } = listener.address()
  await new Promise((resolve) => listener.close(resolve))
  const mongo = spawn(process.env.MONGOD_BINARY, ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' })
  const mongoose = require('mongoose')
  t.after(async () => {
    await mongoose.disconnect()
    if (mongo.exitCode === null && mongo.signalCode === null) {
      const stopped = once(mongo, 'exit'); mongo.kill(); await stopped
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  await mongoose.connect(`mongodb://127.0.0.1:${port}/vedelo_voice_recovery`, { retryWrites: false, serverSelectionTimeoutMS: 20000 })

  const env = { AITUNNEL_KEY: key, AI_TRANSCRIPTION_API_URL: '', AITUNNEL_VOICE_TRANSCRIPTION_MODEL: 'gpt-transcribe' }
  for (const [name, value] of Object.entries(env)) {
    const prior = process.env[name]
    process.env[name] = value
    t.after(() => { if (prior === undefined) delete process.env[name]; else process.env[name] = prior })
  }
  const settings = (tenantId) => ({ tenantId, aiTranscriptionProvider: 'artistcrm', aiIntegrationEnabled: true })
  const context = (req) => {
    const tenantId = req.headers.get('x-test-tenant')
    return { tenantId, user: { _id: tenantId, role: 'dev' } }
  }
  const { load } = await createLoader({
    '@server/dbConnect': { __esModule: true, default: async () => mongoose.connection },
    '@server/getRequestContext': { __esModule: true, default: context },
    '@server/getUserTariffAccess': { __esModule: true, default: async () => ({ allowAi: true }) },
    '@server/aiSettings': { getTenantAiSettings: settings },
  })
  const billing = load('server/aiBilling.js')
  const { transcribeAudioBlob } = load('server/callTranscription.js')
  const { default: Users } = load('models/Users.js')
  const { default: Tariffs } = load('models/Tariffs.js')
  const { default: AiUsage } = load('models/AiUsage.js')
  const { default: Payments } = load('models/Payments.js')
  const { POST: web } = load('app/api/events/voice-transcript/route.js')
  const { POST: mobile } = load('app/api/mobile/v1/events/voice-transcript/route.js')
  const { GET: usageApi } = load('app/api/ai/usage/route.js')
  const tariff = await Tariffs.create({ title: 'Проверка', price: 1, allowAi: true, aiIncludedRubPerMonth: 10 })
  let counter = 0
  const owner = async (included = true) => {
    counter++
    const user = await Users.create({ balance: 20, ...(included ? { tariffId: tariff._id } : {}), email: `test${counter}@vedelo.test`, phone: `+7****00${String(counter).padStart(4, '0')}` })
    return String(user._id)
  }
  const locks = mongoose.connection.db.collection('aiIncludedReservations')
  const hold = (tenantId) => locks.findOne({ tenantId })
  const scope = (tenantId, operationId) => ({ tenantId, ...(operationId ? { operationId } : {}) })
  const usage = (tenantId, operationId) => AiUsage.findOne(scope(tenantId, operationId)).select('+voiceJournal').lean()
  const reserve = (tenantId, operationId) => billing.reservePlatformAiUsage({ tenantId, operationId, feature: 'event_draft' })
  const transcribe = (tenantId, operationId, opts = {}, config = {}) => transcribeAudioBlob(audio, 'test.webm', { ...settings(tenantId), ...config }, { feature: 'voice_transcription', operationId, ...opts })
  const submit = (route, tenantId) => {
    const form = new FormData()
    form.set('audio', audio, 'test.webm')
    return route(new Request('http://vedelo.test/voice', { method: 'POST', headers: { 'x-test-tenant': tenantId }, body: form }))
  }
  const mockProvider = (subtest, { post, get, redirect = () => 'error' }) => {
    const calls = []
    subtest.mock.method(globalThis, 'fetch', async (url, opts) => {
      assert.equal(opts.headers.Authorization, `Bearer ${key}`)
      assert.ok(opts.signal instanceof AbortSignal)
      if (opts.method === 'POST') {
        assert.equal(url, transcriptionUrl)
        assert.equal(opts.redirect, redirect())
        const call = { method: 'POST', session: new Headers(opts.headers).get(sessionHeader), model: opts.body.get('model'), at: new Date().toISOString() }
        calls.push(call)
        return post(call, opts)
      }
      assert.equal(opts.method, 'GET')
      assert.equal(opts.redirect, 'error')
      assert.equal(opts.cache, 'no-store')
      assert.equal(opts.body, undefined)
      assert.ok(url.startsWith(journalUrl))
      const requestId = url.slice(journalUrl.length)
      calls.push({ method: 'GET', requestId })
      return get(requestId, opts)
    })
    return calls
  }
  const checkNoCharge = async (tenantId) => {
    assert.equal((await Users.findById(tenantId).lean()).balance, 20)
    assert.equal(await Payments.countDocuments({ tenantId }), 0)
  }
  const editUsage = (tenantId, operationId, update) => AiUsage.collection.updateOne(
    scope(new mongoose.Types.ObjectId(tenantId), operationId), update
  )
  const expireCheck = (tenantId, operationId) => editUsage(tenantId, operationId,
    { $set: { 'voiceJournal.nextCheckAt': new Date(0) } })
  const failLockRelease = (subtest) => {
    const db = mongoose.connection.db
    const collectionFor = db.collection
    const connectionMock = subtest.mock.method(db, 'collection', function (name, ...args) {
      const collection = collectionFor.call(this, name, ...args)
      if (name === 'aiIncludedReservations') collection.deleteOne = async () => { throw new Error('test release failure') }
      return collection
    })
    return () => connectionMock.mock.restore()
  }

  await t.test('строгий отказ до генерации закрывается failed без расхода, новая диктовка проходит без GET', async (s) => {
    const tenantId = await owner(), requestId = id(101)
    const logs = []
    s.mock.method(console, 'error', (...args) => logs.push(args))
    let posts = 0
    const calls = mockProvider(s, {
      post() {
        posts++
        if (posts > 1) return voiceResponse(id(102), { text: 'Новая команда', usage: { cost_rub: 0.1 } })
        return Response.json({ error: { code: 400, type: 'invalid_request', message: 'private audio secret', request_id: requestId } },
          { status: 400, headers: { 'X-Request-Id': requestId } })
      },
      get() { assert.fail('отказы до генерации отсутствуют в журнале') },
    })
    const response = await submit(web, tenantId)
    const body = await response.json()
    assert.equal(response.status, 422)
    assert.equal(body.code, 'VOICE_PROVIDER_REJECTED')
    assert.equal(body.category, 'invalid_request')
    assert.equal(body.providerStatus, 400)
    const saved = await usage(tenantId)
    assert.equal(saved.status, 'failed')
    assert.equal(saved.providerCostMicrorubles, 0)
    assert.equal(saved.chargedKopecks, 0)
    assert.equal(await hold(tenantId), null)
    assert.equal((await billing.getTenantAiIncludedState({ tenantId })).usedRub, 0)
    assert.doesNotMatch(JSON.stringify([body, logs, saved.errorCode]), /private audio secret|audio-000|synthetic-platform-key/)
    assert.equal((await submit(mobile, tenantId)).status, 200)
    assert.deepEqual(calls.map(({ method }) => method), ['POST', 'POST'])
    await checkNoCharge(tenantId)
  })

  await t.test('все разрешённые пары отказывают до генерации, тело и metadata не утекают', async (s) => {
    const logs = []
    s.mock.method(console, 'error', (...args) => logs.push(args))
    let response, requestNumber = 110
    const calls = mockProvider(s, { post() { return response }, get() { assert.fail('GET не нужен') } })
    for (const [type, status, message] of [
      ['invalid_request', 400, 'Сервис распознавания отклонил запрос.'],
      ['model_not_found', 400, 'Модель распознавания недоступна.'],
      ['sensitive_data_blocked', 400, 'Запрос отклонён из-за ограничения сервиса распознавания.'],
      ['authentication_failed', 401, 'Сервис распознавания отказал в доступе.'],
      ['insufficient_balance', 402, 'Достигнут лимит сервиса распознавания.'],
      ['budget_exceeded', 402, 'Достигнут лимит сервиса распознавания.'],
      ['permission_denied', 403, 'Сервис распознавания отказал в доступе.'],
    ]) {
      const tenantId = await owner(), requestId = id(requestNumber++)
      response = Response.json({ error: { code: status, type, message: 'private audio secret', request_id: requestId } },
        { status, headers: { 'X-Request-Id': requestId } })
      const result = await submit(web, tenantId), body = await result.json()
      assert.equal(result.status, 422, type)
      assert.equal(body.category, type)
      assert.equal(body.providerStatus, status)
      assert.equal(body.error, `${message} Расходов нет. Если отказ повторяется, обратитесь в поддержку.`, type)
      const saved = await usage(tenantId)
      assert.equal(saved.status, 'failed')
      assert.deepEqual(saved.voiceJournal.refusal, { category: type, status })
      assert.equal(await hold(tenantId), null)
      assert.doesNotMatch(JSON.stringify(saved), /private audio secret/)
      assert.doesNotMatch(JSON.stringify([body, logs]), new RegExp(`${requestId}|${saved.voiceJournal.sessionId}|private audio secret|${key}`))
      await checkNoCharge(tenantId)
    }
    assert.equal(calls.length, 7)
  })

  await t.test('неоднозначные формы, расходы, ID, редиректы и неизвестные категории не снимают резерв даже после 404', async (s) => {
    const logs = []
    s.mock.method(console, 'error', (...args) => logs.push(args))
    let response, sequence = 150
    const calls = mockProvider(s, { post() { return response }, get() { return new Response(null, { status: 404 }) } })
    const variants = [
      { error: { code: '400' } }, { error: { code: 401 } }, { error: { type: 'authentication_failed' } },
      { error: { type: 'provider_error' } }, { error: { type: 'upstream_invalid_response' } },
      { error: { type: 'private audio secret' } }, { error: { type: 'constructor' } },
      { error: { type: { toString: 'private audio secret' } } }, { error: { type: null } },
      { status: 500 }, { status: 401 }, { error: { request_id: id(999) } },
      { headerId: null }, { headerId: '../private' }, { error: { request_id: '../private' } },
      { error: { message: null } }, { error: { metadata: { cost_rub: 0, private: 'private audio secret' } } },
      { error: { usage: { cost_rub: 0 } } }, { extra: { usage: { cost_rub: 0 } } },
      { extra: { cost_rub: 0 } }, { extra: { text: 'Успешная расшифровка' } },
      { extra: { text: '' } }, { extra: { cost_pending: true } },
      { headers: { 'X-AITunnel-Cost-Pending': 'true' } },
      { headers: { 'X-AITunnel-Cost-Rub': '0' } },
      { headers: { 'cost-rub': '0' } },
      { redirected: true }, { url: 'https://elsewhere.test/' }, { invalidJson: true },
    ]
    for (const variant of variants) {
      const tenantId = await owner(), requestId = id(sequence++)
      const status = variant.status || 400
      const payload = { error: { code: status, type: 'invalid_request', message: 'private audio secret', request_id: requestId, ...variant.error }, ...variant.extra }
      const headerId = variant.headerId === undefined ? requestId : variant.headerId
      const headers = { ...(headerId === null ? {} : { 'X-Request-Id': headerId }), ...variant.headers }
      response = variant.invalidJson ? new Response('private audio secret', { status, headers }) : Response.json(payload, { status, headers })
      if (variant.redirected) Object.defineProperty(response, 'redirected', { value: true })
      if (variant.url) Object.defineProperty(response, 'url', { value: variant.url })
      const result = await submit(web, tenantId), body = await result.json()
      assert.equal(result.status, 409, JSON.stringify(variant))
      assert.equal(body.code, 'VOICE_PROVIDER_UNCONFIRMED')
      assert.match(body.error, /Не отправляйте запись повторно/)
      const saved = await usage(tenantId)
      assert.equal(saved.status, 'reconciliation')
      const lock = await hold(tenantId)
      assert.equal(lock.token, saved.includedLock.token)
      await assert.rejects(reserve(tenantId, 'after-uncertain'), { code: 'AI_INCLUDED_BUSY' })
      assert.equal((await hold(tenantId)).token, lock.token)
      assert.equal((await usage(tenantId)).status, 'reconciliation')
      assert.doesNotMatch(JSON.stringify([body, logs, saved.errorCode]), /private audio secret|synthetic-platform-key|audio-000/)
      await checkNoCharge(tenantId)
    }
    assert.equal(calls.filter(({ method }) => method === 'POST').length, variants.length)
  })

  await t.test('сбой снятия отказа восстанавливается без GET; испорченная привязка и новый владелец не освобождаются', async (s) => {
    const tenantId = await owner(), requestId = id(200)
    const calls = mockProvider(s, {
      post() { return Response.json({ error: { code: 400, type: 'invalid_request', message: 'private', request_id: requestId } },
        { status: 400, headers: { 'X-Request-Id': requestId } }) },
      get() { assert.fail('записанный отказ восстанавливается без GET') },
    })
    const restoreRelease = failLockRelease(s)
    try { await assert.rejects(transcribe(tenantId, 'release-refusal'), { code: 'AI_RECONCILIATION_REQUIRED' }) }
    finally { restoreRelease() }
    const saved = await usage(tenantId), lock = await hold(tenantId)
    assert.equal(saved.status, 'failed')
    assert.equal(saved.providerCostMicrorubles, 0)
    for (const change of [
      { 'includedLock.token': 'other-owner' }, { 'voiceJournal.refusalProtocol': 0 },
      { 'voiceJournal.requestId': null }, { 'voiceJournal.receivedAt': null },
      { 'voiceJournal.refusal.category': 'provider_error' },
      { providerCostMicrorubles: 1 }, { settlement: { targetChargeKopecks: 1 } },
    ]) {
      await editUsage(tenantId, saved.operationId, { $set: change })
      await assert.rejects(reserve(tenantId, 'invalid-refusal'), { code: 'AI_INCLUDED_BUSY' })
      assert.equal((await hold(tenantId)).token, lock.token)
      await editUsage(tenantId, saved.operationId, { $set: { includedLock: saved.includedLock, voiceJournal: saved.voiceJournal,
        providerCostMicrorubles: 0, settlement: null } })
    }
    const recovering = await Promise.allSettled([
      reserve(tenantId, 'after-refusal-release'), reserve(tenantId, 'competing-refusal-release'),
    ])
    assert.equal(recovering.filter(({ status }) => status === 'fulfilled').length, 1)
    assert.equal(recovering.find(({ status }) => status === 'rejected').reason.code, 'AI_INCLUDED_BUSY')
    const next = recovering.find(({ status }) => status === 'fulfilled').value
    assert.equal((await hold(tenantId)).token, next.includedLock.token)
    await billing.failPlatformAiUsage({ tenantId, usageId: saved._id, operationId: saved.operationId, includedLock: saved.includedLock })
    assert.equal((await hold(tenantId)).token, next.includedLock.token)
    await billing.failPlatformAiUsage(next)
    assert.deepEqual(calls.map(({ method }) => method), ['POST'])
    await checkNoCharge(tenantId)
  })

  await t.test('отказ не отменяет начатый расчёт, смену статуса, владельца или журнала между чтением и CAS', async (s) => {
    let current, sequence = 210
    mockProvider(s, {
      post() { return Response.json({ error: { code: 400, type: 'invalid_request', message: 'private', request_id: current.requestId } },
        { status: 400, headers: { 'X-Request-Id': current.requestId } }) },
      get() { assert.fail('никаких повторных запросов') },
    })
    for (const change of [
      { status: 'settling', settlement: { targetChargeKopecks: 7 } },
      { status: 'succeeded', providerCostMicrorubles: 70000 },
      { status: 'reconciliation' }, { providerCostMicrorubles: 70000 },
      { 'voiceJournal.sessionId': 'other-session' }, { 'includedLock.token': 'other-token' },
      { model: 'other-model' }, { userId: new mongoose.Types.ObjectId() },
    ]) {
      const tenantId = await owner()
      current = { requestId: id(sequence++) }
      const operationId = `cas-refusal-${tenantId}`
      const originalUpdate = AiUsage.findOneAndUpdate
      let intercepted = false
      const hook = s.mock.method(AiUsage, 'findOneAndUpdate', function (filter, update, ...args) {
        if (update?.$set?.['voiceJournal.refusal'] && !intercepted) {
          intercepted = true
          return { lean: async () => {
            await editUsage(tenantId, operationId, { $set: change })
            return originalUpdate.call(this, filter, update, ...args).lean()
          } }
        }
        return originalUpdate.call(this, filter, update, ...args)
      })
      try { await assert.rejects(transcribe(tenantId, operationId), { code: 'VOICE_PROVIDER_UNCONFIRMED' }) }
      finally { hook.mock.restore() }
      assert.equal(intercepted, true)
      const saved = await usage(tenantId)
      assert.notEqual(saved.status, 'failed')
      assert.equal(saved.voiceJournal.refusal, undefined)
      assert.ok(await hold(tenantId))
      if (change.providerCostMicrorubles) assert.equal(saved.providerCostMicrorubles, change.providerCostMicrorubles)
      if (change.settlement) assert.deepEqual(saved.settlement, change.settlement)
      await checkNoCharge(tenantId)
    }
  })

  await t.test('личный ключ, кошелёк, звонки и live не используют доказательство отказа диктовки', async (s) => {
    let requestId = id(230)
    let personal = false
    const calls = mockProvider(s, {
      redirect: () => personal ? undefined : 'error',
      post(call) {
        assert.equal(call.session, null)
        return Response.json({ error: { code: 400, type: 'invalid_request', message: 'private', request_id: requestId } },
          { status: 400, headers: { 'X-Request-Id': requestId } })
      },
      get() { assert.fail('вне тарифной диктовки нет автосверки') },
    })
    for (const [included, opts, config] of [
      [false, {}, {}], [true, { live: true }, {}], [true, { allowEmpty: true }, {}],
      [true, { feature: 'call_transcription' }, {}],
      [true, {}, { aiTranscriptionProvider: 'aitunnel', aitunnelKey: key }],
    ]) {
      const tenantId = await owner(included)
      personal = Boolean(config.aitunnelKey)
      await assert.rejects(transcribe(tenantId, `not-covered-voice-${tenantId}`, opts, config), /TRANSCRIPTION_HTTP_400/)
      const saved = await usage(tenantId)
      if (config.aitunnelKey) { assert.equal(saved, null); assert.equal(await hold(tenantId), null) }
      else { assert.equal(saved.status, 'reconciliation'); assert.equal(saved.voiceJournal, undefined) }
      requestId = id(Number(requestId.slice(-3)) + 1)
    }
    assert.equal(calls.length, 5)
  })

  await t.test('без полного журнала или при повторном ID отказ не становится бесплатным', async (s) => {
    let tenantId, requestId, edit
    const calls = mockProvider(s, {
      post() {
        const response = Response.json({ error: { code: 400, type: 'invalid_request', message: 'private', request_id: requestId } },
          { status: 400, headers: { 'X-Request-Id': requestId } })
        const read = response.json.bind(response)
        response.json = async () => { if (edit) await editUsage(tenantId, `incomplete-refusal-${tenantId}`, edit); return read() }
        return response
      },
      get() { assert.fail('резерв без полного журнала не сверяется') },
    })
    let sequence = 240
    for (const change of [
      { $unset: { 'voiceJournal.sentAt': '' } }, { $unset: { 'voiceJournal.receivedAt': '' } },
      { $unset: { 'voiceJournal.sessionId': '' } }, { $unset: { 'voiceJournal.requestId': '' } },
      { $unset: { 'voiceJournal.refusalProtocol': '' } },
      { $set: { 'voiceJournal.method': 'GET' } },
      { $set: { 'voiceJournal.url': 'https://elsewhere.test/' } },
      { $set: { 'voiceJournal.sentAt': new Date('2099-01-01') } },
    ]) {
      tenantId = await owner(); requestId = id(sequence++); edit = change
      await assert.rejects(transcribe(tenantId, `incomplete-refusal-${tenantId}`), { code: 'VOICE_PROVIDER_UNCONFIRMED' })
      assert.equal((await usage(tenantId)).status, 'reconciliation')
      assert.ok(await hold(tenantId))
    }
    edit = null; requestId = id(250); tenantId = await owner()
    await assert.rejects(transcribe(tenantId, 'unique-refusal'), { code: 'VOICE_PROVIDER_REJECTED' })
    tenantId = await owner()
    await assert.rejects(transcribe(tenantId, 'duplicate-refusal'), { code: 'VOICE_PROVIDER_UNCONFIRMED' })
    assert.equal((await usage(tenantId)).voiceJournal.requestId, undefined)
    assert.ok(await hold(tenantId))
    assert.equal(calls.length, 10)
  })

  await t.test('сеть и сбой записи отказа не раскрывают исходное исключение и сохраняют резерв', async (s) => {
    const first = await owner(), second = await owner(), requestId = id(260)
    let network = true
    const calls = mockProvider(s, {
      post() {
        if (network) throw new Error('private audio secret network')
        return Response.json({ error: { code: 400, type: 'invalid_request', message: 'private audio secret', request_id: requestId } },
          { status: 400, headers: { 'X-Request-Id': requestId } })
      },
      get() { assert.fail('нет повторного запроса') },
    })
    await assert.rejects(transcribe(first, 'network'), (error) => {
      assert.equal(error.code, 'AI_RECONCILIATION_REQUIRED')
      assert.doesNotMatch(JSON.stringify([error.message, error]), /private audio secret/)
      return true
    })
    assert.equal((await usage(first)).status, 'reconciliation')
    assert.ok(await hold(first))
    network = false
    const originalUpdate = AiUsage.findOneAndUpdate
    const hook = s.mock.method(AiUsage, 'findOneAndUpdate', function (filter, update, ...args) {
      if (update?.$set?.['voiceJournal.refusal']) return { lean: async () => { throw new Error('private audio secret database') } }
      return originalUpdate.call(this, filter, update, ...args)
    })
    try {
      await assert.rejects(transcribe(second, 'failed-refusal-write'), (error) => {
        assert.equal(error.code, 'AI_RECONCILIATION_REQUIRED')
        assert.doesNotMatch(JSON.stringify([error.message, error]), /private audio secret/)
        return true
      })
    } finally { hook.mock.restore() }
    assert.notEqual((await usage(second)).status, 'failed')
    assert.ok(await hold(second))
    assert.equal(calls.length, 2)
  })

  await t.test('смена владельца настоящего захвата во время POST не снимает новый или чужой резерв', async (s) => {
    const tenantId = await owner(), stranger = await owner(), requestId = id(270)
    let replaced
    const calls = mockProvider(s, {
      post() {
        const response = Response.json({ error: { code: 400, type: 'invalid_request', message: 'private', request_id: requestId } },
          { status: 400, headers: { 'X-Request-Id': requestId } })
        const read = response.json.bind(response)
        response.json = async () => {
          const original = await hold(tenantId)
          replaced = { ...original, token: 'new-owner-token', operationId: 'new-owner-operation' }
          await locks.replaceOne({ _id: original._id, tenantId, token: original.token }, replaced)
          return read()
        }
        return response
      },
      get() { assert.fail('владелец захвата не соответствует операции') },
    })
    const foreign = await reserve(stranger, 'foreign-reservation')
    await assert.rejects(transcribe(tenantId, 'replaced-owner'), { code: 'VOICE_PROVIDER_UNCONFIRMED' })
    assert.equal((await usage(tenantId)).status, 'reconciliation')
    assert.deepEqual(await hold(tenantId), replaced)
    await assert.rejects(reserve(tenantId, 'must-remain-busy'), { code: 'AI_INCLUDED_BUSY' })
    assert.deepEqual(await hold(tenantId), replaced)
    assert.equal((await hold(stranger)).token, foreign.includedLock.token)
    assert.equal(calls.length, 1)
    await billing.failPlatformAiUsage(foreign)
  })

  await t.test('заголовок сохранён до JSON; следующая диктовка Android сверяет Web без повторной отправки старой', async (s) => {
    const tenantId = await owner(), requestId = id(1)
    let first
    const calls = mockProvider(s, {
      post(call) {
        if (first) return voiceResponse(id(2), { text: 'Новая команда', usage: { cost_rub: 0.12 } })
        first = call
        const response = voiceResponse(requestId)
        const read = response.json.bind(response)
        response.json = async () => {
          const saved = await usage(tenantId)
          // Сохраняем наблюдение отдельно: транспорт ловит ошибки парсинга.
          first.beforeJson = { status: saved?.status, requestId: saved?.voiceJournal?.requestId }
          return read()
        }
        return response
      },
      get(receivedId) {
        assert.equal(receivedId, requestId)
        return Response.json(providerRecord(first, requestId))
      },
    })
    const original = await submit(web, tenantId)
    const body = await original.json()
    assert.equal(original.status, 409)
    assert.equal(body.code, 'VOICE_COST_UNCONFIRMED')
    assert.deepEqual(first.beforeJson, { status: 'dispatching', requestId })
    assert.ok(first.session && !first.session.includes(tenantId))
    const pending = await usage(tenantId)
    assert.equal(pending.status, 'reconciliation')
    assert.equal((await AiUsage.findOne(scope(tenantId)).lean()).voiceJournal, undefined)
    for (const suffix of ['', '?scope=admin']) {
      const response = await usageApi(new Request('http://vedelo.test/api/ai/usage' + suffix, { headers: { 'x-test-tenant': tenantId } }))
      const report = await response.text()
      assert.equal(response.status, 200)
      for (const value of [requestId, first.session, key, 'voiceJournal']) assert.ok(!report.includes(value))
    }
    const next = await submit(mobile, tenantId)
    assert.equal(next.status, 200)
    assert.deepEqual(await next.json(), { success: true, transcript: 'Новая команда', provider: 'artistcrm', model: 'gpt-transcribe' })
    assert.deepEqual(calls.map(({ method }) => method), ['POST', 'GET', 'POST'])
    assert.notEqual(calls[0].session, calls[2].session)
    const saved = await usage(tenantId, pending.operationId)
    assert.equal(saved.status, 'succeeded')
    assert.equal(saved.providerCostMicrorubles, 310000)
    assert.equal(saved.audioSeconds, 4.5)
    assert.equal(saved.chargedKopecks, 0)
    assert.equal((await billing.getTenantAiIncludedState({ tenantId })).usedRub, 0.43)
    assert.equal(await hold(tenantId), null)
    await checkNoCharge(tenantId)
  })

  await t.test('404, перенаправление, плохой ответ, несовпадения и нечисловая цена не закрывают резерв; ноль допустим только явно', async (s) => {
    const tenantId = await owner(), requestId = id(3)
    let first, reply = () => new Response(null, { status: 404 })
    const calls = mockProvider(s, {
      post(call) { first = call; return new Response('invalid json', { headers: { 'X-Request-Id': requestId } }) },
      get(receivedId) { assert.equal(receivedId, requestId); return reply() },
    })
    await assert.rejects(transcribe(tenantId, 'invalid-json'), { code: 'VOICE_COST_UNCONFIRMED' })
    const busy = () => assert.rejects(reserve(tenantId, 'waiting'), { code: 'AI_INCLUDED_BUSY' })
    await busy()
    await busy()
    assert.deepEqual(calls.map(({ method }) => method), ['POST', 'GET'])
    const attempts = [
      () => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.test/' } }),
      () => new Response('invalid'),
      () => { throw new DOMException('timeout', 'TimeoutError') },
      ...[
        { id: id(4) }, { object: 'other' }, { endpoint: '/v1/chat/completions' }, { model: 'other-model' },
        { session_id: 'another-operation' }, { session_id: null }, { created_at: 'yesterday' },
        { parent_id: id(4) }, { tools: { rounds: 2 } },
        { created_at: '1999-02-01T00:00:00.000Z' }, { created_at: '2099-01-01T00:00:00.000Z' },
        { cost_rub: undefined }, { cost_rub: '0' }, { cost_rub: null }, { cost_rub: false }, { cost_rub: -1 }, { cost_rub: 1e100 },
      ].map((change) => () => Response.json(providerRecord(first, requestId, change))),
    ]
    for (const attempt of attempts) {
      reply = attempt
      await expireCheck(tenantId, 'invalid-json')
      await busy()
      assert.equal((await usage(tenantId, 'invalid-json')).status, 'reconciliation')
      assert.equal((await hold(tenantId)).operationId, 'invalid-json')
    }
    assert.deepEqual(calls.map(({ method }) => method), ['POST', ...Array(attempts.length + 1).fill('GET')])
    await expireCheck(tenantId, 'invalid-json')
    reply = () => Response.json(providerRecord(first, requestId, { cost_rub: 0 }))
    const next = await reserve(tenantId, 'after-zero')
    assert.equal((await usage(tenantId, 'invalid-json')).status, 'succeeded')
    assert.equal((await usage(tenantId, 'invalid-json')).providerCostMicrorubles, 0)
    assert.equal((await hold(tenantId)).operationId, 'after-zero')
    await billing.failPlatformAiUsage(next)
    await checkNoCharge(tenantId)
  })

  await t.test('два кабинета не могут привязать один ID; ID отсутствует или небезопасен, кошелёк, фрагменты и импорт не сверяются', async (s) => {
    const shared = id(5)
    const cases = [shared, shared, null, '../requests', id(6), id(7)]
    const calls = mockProvider(s, {
      post() { return voiceResponse(cases.shift()) },
      get() { assert.fail('в этих операциях журнал не запрашивается') },
    })
    const [first, duplicate, noId, invalid, paid, live, importer] = await Promise.all([
      owner(), owner(), owner(), owner(), owner(false), owner(), owner(),
    ])
    await assert.rejects(transcribe(first, 'first-id'), { code: 'VOICE_COST_UNCONFIRMED' })
    await assert.rejects(transcribe(duplicate, 'duplicate-id'), { code: 'VOICE_COST_UNCONFIRMED' })
    await assert.rejects(transcribe(noId, 'missing-id'), { code: 'VOICE_COST_UNCONFIRMED' })
    await assert.rejects(transcribe(invalid, 'unsafe-id'), { code: 'VOICE_COST_UNCONFIRMED' })
    await assert.rejects(transcribe(paid, 'wallet'), { code: 'VOICE_COST_UNCONFIRMED' })
    await assert.rejects(transcribe(live, 'live', { live: true }), /TRANSCRIPTION_EMPTY/)
    assert.equal((await usage(first)).voiceJournal?.requestId, shared)
    for (const tenantId of [duplicate, noId, invalid, paid, live]) {
      const saved = await usage(tenantId)
      assert.equal(saved.status, 'reconciliation')
      assert.equal(saved.voiceJournal?.requestId, undefined)
      if (tenantId !== paid) await assert.rejects(reserve(tenantId, `next-${tenantId}`), { code: 'AI_INCLUDED_BUSY' })
    }
    const wallet = (await Users.findById(paid).lean()).balance
    assert.ok(wallet < 20)
    const prepaid = await reserve(paid, 'after-wallet')
    await billing.failPlatformAiUsage(prepaid)
    assert.equal((await Users.findById(paid).lean()).balance, wallet)
    const store = load('server/fileImportBudget.mjs').createFileImportBudgetStore({ users: Users.collection, ownerId: new mongoose.Types.ObjectId(importer) })
    const budget = await billing.reserveFileImportAiBudget({ tenantId: importer, budgetId: `${new mongoose.Types.ObjectId()}_a1`, store,
      options: { platform: true, amountKopecks: 150, markup: 1.5, feature: 'file_analysis', model: 'fixture' } })
    await assert.rejects(reserve(importer, 'waiting-on-import'), { code: 'AI_INCLUDED_BUSY' })
    assert.equal((await hold(importer)).token, budget.includedLock.token)
    assert.equal(calls.length, 6)
  })

  await t.test('живой POST не сверяется, конкурент делает один GET, опоздавший ответ не меняет расчёт и новый захват', async (s) => {
    const tenantId = await owner(), requestId = id(8)
    const parsing = Promise.withResolvers(), resumePost = Promise.withResolvers()
    const checking = Promise.withResolvers(), resumeGet = Promise.withResolvers()
    let first
    const calls = mockProvider(s, {
      post(call) {
        first = call
        const response = voiceResponse(requestId)
        response.json = async () => { parsing.resolve(); await resumePost.promise; return { text: '' } }
        return response
      },
      async get(receivedId) {
        checking.resolve()
        await resumeGet.promise
        return Response.json(providerRecord(first, receivedId))
      },
    })
    const initial = assert.rejects(transcribe(tenantId, 'live-post'), { code: 'VOICE_COST_UNCONFIRMED' })
    try {
      await Promise.race([parsing.promise, initial])
      await assert.rejects(reserve(tenantId, 'before-body'), { code: 'AI_INCLUDED_BUSY' })
      assert.equal((await usage(tenantId)).status, 'dispatching')
      assert.deepEqual(calls.map(({ method }) => method), ['POST'])
    } finally { resumePost.resolve(); await initial }
    const waiting = assert.rejects(reserve(tenantId, 'automatic-check'), { code: 'AI_INCLUDED_BUSY' })
    try {
      await Promise.race([checking.promise, waiting])
      await assert.rejects(reserve(tenantId, 'competing-check'), { code: 'AI_INCLUDED_BUSY' })
      assert.deepEqual(calls.map(({ method }) => method), ['POST', 'GET'])
      const pending = await usage(tenantId)
      await billing.reconcileIncludedAiUsage({ tenantId, operationId: pending.operationId, token: pending.includedLock.token,
        providerUsage: { cost_rub: 0.77 }, evidence: 'синтетическая ручная сверка' })
      const next = await reserve(tenantId, 'new-owner')
      resumeGet.resolve()
      await waiting
      assert.equal((await hold(tenantId)).token, next.includedLock.token)
      assert.equal((await usage(tenantId, 'live-post')).providerCostMicrorubles, 770000)
      await billing.failPlatformAiUsage(next)
    } finally { resumeGet.resolve(); await waiting }
    await checkNoCharge(tenantId)
  })

  await t.test('оборванная после заголовков диктовка требует выдержки, полного журнала и подтверждения цены', async (s) => {
    const tenantId = await owner(), operationId = 'interrupted-after-headers', requestId = id(10)
    const model = 'gpt-transcribe'
    const original = await billing.reservePlatformAiUsage({ tenantId, operationId, feature: 'voice_transcription', model })
    const sessionId = await billing.markPlatformAiDispatched(original, { trackVoiceJournal: true })
    await billing.rememberPlatformVoiceRequest(original, sessionId, requestId)
    // Как после остановки процесса: заголовок записан, но обработки тела и settle не было.
    const pending = await usage(tenantId, operationId)
    assert.equal(pending.status, 'dispatching')
    assert.equal(pending.voiceJournal.requestId, requestId)
    assert.equal(pending.voiceJournal.sessionId, sessionId)
    assert.ok(pending.voiceJournal.receivedAt >= pending.voiceJournal.sentAt)
    const sentAt = new Date(Date.now() - 6 * 60_000)
    const receivedAt = new Date(+sentAt + 1000)
    const voiceJournal = { requestId, sessionId, sentAt, receivedAt }
    const providerPost = { session: sessionId, model, at: sentAt.toISOString() }
    const checking = Promise.withResolvers(), resumeGet = Promise.withResolvers()
    let confirmCost = false
    const calls = mockProvider(s, {
      post() { assert.fail('старое аудио не отправляется повторно') },
      async get(receivedId) {
        assert.equal(receivedId, requestId)
        if (!confirmCost) return Response.json(providerRecord(providerPost, receivedId, { session_id: 'another-operation' }))
        checking.resolve()
        await resumeGet.promise
        return Response.json(providerRecord(providerPost, receivedId))
      },
    })
    const busy = () => assert.rejects(reserve(tenantId, 'waiting-on-interrupted'), { code: 'AI_INCLUDED_BUSY' })
    for (const journal of [
      { ...voiceJournal, receivedAt: pending.voiceJournal.receivedAt },
      { sessionId, sentAt }, { requestId, sentAt, receivedAt }, { requestId, sessionId, receivedAt },
      { requestId, sessionId, sentAt }, { ...voiceJournal, receivedAt: null },
      { ...voiceJournal, sentAt: new Date(+receivedAt + 1) },
    ]) {
      await editUsage(tenantId, operationId, { $set: { voiceJournal: journal } })
      await busy()
      const saved = await usage(tenantId, operationId)
      assert.equal(saved.status, 'dispatching')
      assert.equal(saved.voiceJournal.nextCheckAt, undefined)
      assert.equal((await hold(tenantId)).token, original.includedLock.token)
    }
    assert.deepEqual(calls, [])
    await editUsage(tenantId, operationId, { $set: { voiceJournal } })
    await busy() // Возраст разрешает только GET; несовпадение сессии не закрывает операцию.
    await busy() // Повтор до конца интервала не запускает ещё один GET.
    assert.deepEqual(calls, [{ method: 'GET', requestId }])
    assert.equal((await usage(tenantId, operationId)).status, 'dispatching')
    assert.equal((await hold(tenantId)).token, original.includedLock.token)

    await expireCheck(tenantId, operationId)
    confirmCost = true
    const recovering = reserve(tenantId, 'after-interrupted')
    try {
      await Promise.race([checking.promise, recovering])
      await busy()
      assert.equal((await hold(tenantId)).token, original.includedLock.token)
    } finally { resumeGet.resolve() }
    const next = await recovering
    assert.deepEqual(calls, [{ method: 'GET', requestId }, { method: 'GET', requestId }])
    const saved = await usage(tenantId, operationId)
    assert.equal(saved.status, 'succeeded')
    assert.equal(saved.providerCostMicrorubles, 310000)
    assert.equal((await billing.getTenantAiIncludedState({ tenantId })).usedRub, 0.31)
    assert.equal((await hold(tenantId)).token, next.includedLock.token)
    await billing.failPlatformAiUsage(next)
    await checkNoCharge(tenantId)
  })

  await t.test('обычное завершение с подтверждённым нулём освобождает только совпавший захват без GET', async (s) => {
    const tenantId = await owner(), operationId = 'normal-settle'
    const calls = mockProvider(s, {
      post() { return voiceResponse(null, { text: 'Текст есть', usage: { cost_rub: 0 } }) },
      get() { assert.fail('стоимость уже подтверждена обычным ответом') },
    })
    const restoreRelease = failLockRelease(s)
    try { await assert.rejects(transcribe(tenantId, operationId), /test release failure/) }
    finally { restoreRelease() }
    const saved = await usage(tenantId, operationId)
    const lock = await hold(tenantId)
    assert.equal(saved.status, 'succeeded')
    assert.equal(saved.providerCostMicrorubles, 0)
    assert.equal(saved.voiceJournal.reconciled, undefined)
    assert.equal(saved.voiceJournal.requestId, undefined)
    assert.equal(lock.token, saved.includedLock.token)

    await editUsage(tenantId, operationId, { $set: { 'includedLock.token': 'not-the-owner' } })
    await assert.rejects(reserve(tenantId, 'wrong-owner'), { code: 'AI_INCLUDED_BUSY' })
    assert.equal((await hold(tenantId)).token, lock.token)
    await editUsage(tenantId, operationId, { $set: { 'includedLock.token': lock.token } })
    await editUsage(tenantId, operationId, { $unset: { providerCostMicrorubles: '' } })
    await assert.rejects(reserve(tenantId, 'unknown-cost'), { code: 'AI_INCLUDED_BUSY' })
    assert.equal((await hold(tenantId)).token, lock.token)
    await editUsage(tenantId, operationId, { $set: { providerCostMicrorubles: saved.providerCostMicrorubles } })
    const next = await reserve(tenantId, 'after-normal-settle')
    assert.equal((await hold(tenantId)).token, next.includedLock.token)
    assert.deepEqual(calls.map(({ method }) => method), ['POST'])
    await billing.failPlatformAiUsage(next)
    await checkNoCharge(tenantId)
  })

  await t.test('отложенный расчёт не превращается в ноль; сбой снятия захвата не требует второго GET', async (s) => {
    const tenantId = await owner(), requestId = id(9)
    let first
    const timeout = s.mock.method(AbortSignal, 'timeout')
    const calls = mockProvider(s, {
      post(call) {
        first = call
        return Response.json({ text: 'Текст есть', usage: { cost_rub: 0 } }, {
          headers: { 'X-Request-Id': requestId, 'X-AITunnel-Cost-Pending': 'true' },
        })
      },
      get(receivedId) { return Response.json(providerRecord(first, receivedId, { cost_rub: 10 })) },
    })
    await assert.rejects(transcribe(tenantId, 'cost-pending'), { code: 'AI_RECONCILIATION_REQUIRED' })
    assert.equal((await usage(tenantId)).status, 'reconciliation')
    const restoreRelease = failLockRelease(s)
    try { await assert.rejects(reserve(tenantId, 'failed-release'), { code: 'AI_INCLUDED_BUSY' }) }
    finally { restoreRelease() }
    assert.equal((await usage(tenantId)).status, 'succeeded')
    assert.equal((await usage(tenantId)).providerCostMicrorubles, 10000000)
    assert.equal((await hold(tenantId)).operationId, 'cost-pending')
    // Повтор идентификатора операции не отправляет прежнее аудио, даже если лимит исчерпан.
    await assert.rejects(transcribe(tenantId, 'cost-pending'), { code: 11000 })
    assert.equal(await hold(tenantId), null)
    const next = await reserve(tenantId, 'after-release')
    assert.equal(next.coveredByTariff, false)
    await billing.failPlatformAiUsage(next)
    assert.deepEqual(calls.map(({ method }) => method), ['POST', 'GET'])
    assert.deepEqual(timeout.mock.calls.map(({ arguments: [ms] }) => ms), [45000, 3000])
    await checkNoCharge(tenantId)
  })

  await t.test('нестандартный адрес диктовки отклоняется до отправки и захвата', async (s) => {
    const [included, paid] = await Promise.all([owner(), owner(false)])
    const fetch = s.mock.method(globalThis, 'fetch', () => assert.fail('общий ключ не должен покинуть штатный хост'))
    process.env.AI_TRANSCRIPTION_API_URL = 'https://elsewhere.test/v1/audio/transcriptions'
    try {
      for (const tenantId of [included, paid]) {
        await assert.rejects(transcribe(tenantId, 'wrong-host'), /TRANSCRIPTION_PROVIDER_UNSUPPORTED/)
        assert.equal(await hold(tenantId), null)
        assert.equal(await usage(tenantId), null)
        await checkNoCharge(tenantId)
      }
    } finally { process.env.AI_TRANSCRIPTION_API_URL = '' }
    assert.equal(fetch.mock.callCount(), 0)
  })
})
