const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')
const { allowDiagnostics } = require('./aiDiagnosticFixtures.cjs')

const tenantId = '111111111111111111111111'
const userId = '222222222222222222222222'
const dialogId = '33333333-3333-4333-8333-333333333333'
const context = { tenantId, user: { _id: userId, tenantId }, authType: 'mobile' }

test('реальный голосовой маршрут сохраняет синтетическую расшифровку при согласии', async t => {
  assert.ok(process.env.AI_EDIT_TEST_MONGOD, 'Требуется изолированная Mongo')
  await startTestMongo(t, process.env.AI_EDIT_TEST_MONGOD)
  process.env.AI_DIAGNOSTICS_ENABLED = '1'
  process.env.AI_DIAGNOSTICS_KEY = Buffer.alloc(32, 7).toString('base64')
  t.after(() => { delete process.env.AI_DIAGNOSTICS_ENABLED; delete process.env.AI_DIAGNOSTICS_KEY })
  const pair = { tenantId: new mongoose.Types.ObjectId(tenantId), userId: new mongoose.Types.ObjectId(userId) }
  const { load } = await createLoader({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@server/getRequestContext': async () => context,
    '@server/dbConnect': async () => {},
    '@server/aiAssistantAccess': { getAiAssistantAccess: async () => ({ allowAi: true }), limitAiAssistant: async () => null },
    '@server/aiSettings': { getTenantAiSettings: async () => ({}) },
    '@server/callTranscription': { transcribeAudioBlob: async () => ({ transcript: 'Раз, два, три, четыре.', provider: 'synthetic', model: 'synthetic' }) },
    '@server/aiBilling': { isAiBalanceError: () => false },
  })
  const form = new FormData()
  await allowDiagnostics(load('server/aiDiagnostics.mjs'), mongoose.connection.db, { tenantId, userId })
  form.set('audio', new File([Buffer.from([1, 2, 3])], 'synthetic.webm'))
  const response = await load('app/api/events/voice-transcript/route.js').POST(new Request('http://local/api/events/voice-transcript', {
    method: 'POST', headers: { 'X-Vedelo-Dialog': dialogId }, body: form,
  }))
  assert.equal(response.status, 200)
  assert.equal((await response.json()).transcript, 'Раз, два, три, четыре.')
  const saved = await mongoose.connection.db.collection('ai_diagnostic_dialogs').findOne(pair)
  assert.equal(saved.entries.length, 1, 'Маршрут должен записать диагностику')
})

test('диагностика: Mongo, общие маршруты и операторская CLI', async t => {
  await startTestMongo(t, process.env.AI_EDIT_TEST_MONGOD)
  const db = mongoose.connection.db
  const key = Buffer.alloc(32, 9).toString('base64')
  const audioBytes = Buffer.from([0, 1, 2, 255, 17])
  const foreignTenant = '555555555555555555555555'
  const foreignUser = '666666666666666666666666'
  const pair = { tenantId, userId }
  let actor = context, accessUser = context.user, allowed = true, transcript = 'Раз, два, три, четыре.'
  let voiceError, editError, question = '', parsed = {}, providerCalls = 0, transcribeCalls = 0, hold
  const logs = []
  t.mock.method(console, 'error', (...args) => logs.push(args))
  t.mock.method(console, 'warn', (...args) => logs.push(args))
  const { load } = await createLoader({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@server/getRequestContext': async () => actor,
    '@server/getUserTariffAccess': async () => ({ allowAi: allowed, hasTariff: true, user: accessUser }),
    '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    '@server/dbConnect': async () => {},
    '@server/aiSettings': { getTenantAiSettings: async () => ({}) },
    '@server/aiChatCompletion': { requestAiChatCompletion: async () => {
      providerCalls++
      return { content: JSON.stringify(parsed) }
    } },
    '@server/callTranscription': { transcribeAudioBlob: async () => {
      transcribeCalls++
      if (hold) await hold()
      if (voiceError) throw voiceError
      return { transcript, provider: 'synthetic', model: 'synthetic' }
    } },
    '@server/aiBilling': { isAiBalanceError: () => false },
    '@server/aiEventIntent': { resolveAiEventIntent: async () => ({ intent: 'create' }) },
    '@server/aiActions': { aiActionTarget: () => null },
    '@server/aiEdit': {
      prepareAiEdit: async () => {
        if (editError) throw editError
        return { question, steps: [{ entity: 'event', operation: 'update', changes: [{ field: 'contractSum', after: 99999 }, { field: 'password', after: 'NEVER' }] }] }
      },
      searchAiEditEvents: async () => ({ question }),
      applyAiEdit: async () => ({ done: true }),
    },
    '@server/aiRecordDraft': {},
  })
  const diagnostic = load('server/aiDiagnostics.mjs')
  const routes = Object.fromEntries(['voice-transcript', 'ai-edit', 'ai-draft'].map(name => [name, load(`app/api/events/${name}/route.js`)]))
  routes.mobile = load('app/api/mobile/v1/events/ai-assistant/route.js')
  const c = Object.fromEntries(Object.entries(diagnostic.DIAGNOSTIC_COLLECTIONS).map(([name, collection]) => [name, db.collection(collection)]))
  const ids = diagnostic.diagnosticPair(tenantId, userId)
  const grant = () => allowDiagnostics(diagnostic, db, pair)
  const grantAudio = () => allowDiagnostics(diagnostic, db, pair, { audio: true })
  const latest = () => diagnostic.readLatestDiagnostics(db, pair)
  const post = async (name, body, dialog = dialogId, bytes = audioBytes) => {
    if (name === 'voice-transcript') {
      body = new FormData()
      body.set('audio', new File([bytes], 'synthetic.webm', { type: 'audio/webm' }))
    } else body = JSON.stringify(body)
    const response = await routes[name].POST(new Request('http://local/api/events/' + name, {
      method: 'POST', headers: dialog === undefined ? {} : { 'X-Vedelo-Dialog': dialog }, body,
    }))
    return { status: response.status, body: await response.json() }
  }
  const reset = async () => {
    process.env.AI_DIAGNOSTICS_ENABLED = '1'
    process.env.AI_DIAGNOSTICS_KEY = key
    process.env.AI_DIAGNOSTICS_AUDIO_PAIR = `${tenantId}:${userId}`
    actor = context; accessUser = context.user; allowed = true; transcript = 'Раз, два, три, четыре.'
    voiceError = editError = hold = undefined; question = ''; parsed = {}; providerCalls = transcribeCalls = 0
    await diagnostic.revokeDiagnostics(db, pair)
  }
  t.after(() => { for (const name of ['AI_DIAGNOSTICS_ENABLED', 'AI_DIAGNOSTICS_KEY', 'AI_DIAGNOSTICS_AUDIO_PAIR']) delete process.env[name] })

  await t.test('по умолчанию и без ключа нет даже обращения к диагностической БД', async () => {
    await reset()
    const collection = db.collection.bind(db)
    for (const enabled of [false, true]) {
      if (enabled) { process.env.AI_DIAGNOSTICS_ENABLED = '1'; delete process.env.AI_DIAGNOSTICS_KEY }
      else delete process.env.AI_DIAGNOSTICS_ENABLED
      const spy = t.mock.method(db, 'collection', name => {
        assert.ok(!name.startsWith('ai_diagnostic_'), 'Не должно быть обращения к диагностической коллекции')
        return collection(name)
      })
      assert.equal((await post('voice-transcript')).status, 200)
      spy.mock.restore()
    }
    assert.equal(transcribeCalls, 2)
    assert.equal(await c.dialogs.countDocuments({}), 0)
  })
  await t.test('без согласия данные не записываются; индексы TTL создаются до первой записи', async () => {
    await reset()
    await diagnostic.ensureDiagnosticIndexes(db)
    assert.equal((await post('voice-transcript')).status, 200)
    assert.equal(await c.dialogs.countDocuments({}), 0)
    await grantAudio()
    for (const collection of Object.values(c)) {
      const indexes = await collection.indexes()
      assert.ok(indexes.some(index => index.key.expiresAt === 1 && index.expireAfterSeconds === 0))
    }
    const consent = await c.consents.findOne(ids)
    assert.equal(consent.expiresAt, undefined)
    const text = await c.dialogs.findOne(ids)
    assert.ok(text.expiresAt - text.startedAt <= 7 * 86400000)
    assert.ok(consent.audioExpiresAt - (await c.audio.findOne(ids)).startedAt <= 86400000)
    const { revision } = await diagnostic.getDiagnosticConsent(db, pair)
    for (const extra of [{ hours: 169 }, { audioHours: 25 }, { ticket: 'Имя пользователя' }, { confirm: 'да' }])
      await assert.rejects(diagnostic.changeDiagnosticConsent(db, pair, { action: 'allow', version: '1', revision, ...extra }))
  })
  await t.test('голос → реальный разбор черновика с пустыми fields; одно общее сопоставление', async () => {
    await reset(); await grantAudio()
    assert.equal((await post('voice-transcript')).body.transcript, transcript)
    const result = await post('ai-edit', { mode: 'create', text: transcript, inputSource: 'voice', tenantId: foreignTenant, userId: foreignUser })
    assert.equal(result.status, 200)
    assert.deepEqual(result.body.fields, {})
    const saved = await latest()
    assert.equal(saved.dialogId, dialogId)
    assert.equal(saved.entries.length, 2)
    assert.equal(saved.entries[0].transcript, transcript)
    assert.deepEqual(saved.entries[1].fields, [])
    assert.equal(saved.entries[1].intent, 'create')
    assert.equal(transcribeCalls, 1); assert.equal(providerCalls, 1)
    assert.equal(saved.audioEntryIds.length, 1)
    assert.deepEqual(await diagnostic.readDiagnosticAudio(db, { ...pair, entryId: saved.audioEntryIds[0] }), audioBytes)
    const raw = JSON.stringify(await Promise.all(Object.values(c).map(collection => collection.find({}).toArray())))
    assert.ok(!raw.includes(transcript)); assert.ok(!raw.includes('SUP-123'))
    assert.equal(await c.dialogs.countDocuments(diagnostic.diagnosticPair(foreignTenant, foreignUser)), 0)
  })
  await t.test('ручной ввод, вопрос и отдельный ответ: история до согласия не копируется', async () => {
    await reset(); await grant()
    question = 'Когда нужна работа?'
    await post('ai-edit', { eventId: '777777777777777777777777', text: 'Измени стоимость' })
    question = ''
    await post('ai-edit', { eventId: '777777777777777777777777', text: 'Старая история до согласия\nВопрос помощника: Старый вопрос\nУточнение: 4000 рублей' })
    const saved = await latest()
    assert.equal(saved.entries[0].text, 'Измени стоимость')
    assert.equal(saved.entries[0].question, 'Когда нужна работа?')
    assert.deepEqual(saved.entries[0].fields, ['contractSum'])
    assert.deepEqual(saved.entries[0].actions, [{ entity: 'event', operation: 'update' }])
    assert.equal(saved.entries[1].reply, '4000 рублей')
    assert.ok(!JSON.stringify(saved).includes('Старая история'))
    assert.ok(!JSON.stringify(saved).includes('Старый вопрос'))
    assert.ok(!JSON.stringify(saved).includes('99999'))
    assert.ok(!JSON.stringify(saved).includes('NEVER'))
  })
  await t.test('общие ai-draft и мобильная обёртка сохраняют только разрешённые поля', async () => {
    await reset(); await grant()
    parsed = { contractSum: 4000, password: 'NEVER' }
    assert.equal((await post('ai-draft', { text: 'Заказ за 4000 рублей' })).status, 200)
    assert.equal((await post('mobile', { text: 'Свадьба за 4000 рублей', supportsRecordDraft: true })).status, 200)
    const saved = await latest()
    assert.equal(saved.entries.length, 2)
    assert.ok(saved.entries.every(entry => entry.fields.includes('contractSum')))
    assert.ok(saved.entries.every(entry => !entry.fields.includes('password')))
    assert.equal(providerCalls, 2)
  })
  await t.test('чужая пара, имперсонация, устаревший доступ и неверные ID не получают диагностику', async () => {
    await reset(); await grantAudio()
    for (const value of [
      { tenantId: foreignTenant, user: { _id: userId, tenantId: foreignTenant } },
      { tenantId, user: { _id: foreignUser, tenantId } },
      { tenantId, user: { ...context.user, impersonation: { active: true } } },
      { ...context, session: { user: { impersonation: { active: true } } } },
      { tenantId: 'invalid', user: { _id: 'invalid' } },
    ]) {
      actor = value; accessUser = value.user
      await post('voice-transcript')
    }
    actor = context; accessUser = { ...context.user, tenantId: foreignTenant }
    assert.equal((await post('voice-transcript')).status, 403)
    actor = {}; assert.equal((await post('ai-edit', { text: 'Создай заявку' })).status, 401)
    assert.equal((await c.dialogs.findOne(ids)).entries.length, 0)
    assert.equal((await c.audio.findOne(ids)).entries.length, 0)
    assert.equal(await diagnostic.readLatestDiagnostics(db, { tenantId: foreignTenant, userId }), null)
  })
  await t.test('расшифровка остаётся при последующем отказе разбора, ошибки не содержат исключения', async () => {
    await reset(); await grantAudio()
    await post('voice-transcript')
    editError = new Error('PRIVATE_PROVIDER_PAYLOAD')
    assert.equal((await post('ai-edit', { eventId: '777777777777777777777777', text: transcript, inputSource: 'voice' })).status, 502)
    voiceError = Object.assign(new Error('PRIVATE_PROVIDER_PAYLOAD'), { code: 'VOICE_PROVIDER_REJECTED', category: 'authentication_failed', providerStatus: 401 })
    assert.equal((await post('voice-transcript')).status, 422)
    const saved = await latest()
    assert.equal(saved.entries[0].transcript, transcript)
    assert.equal(saved.entries[1].status, 502)
    assert.equal(saved.entries[1].category, 'provider_or_server')
    assert.equal(saved.entries[2].category, 'provider_rejected')
    assert.equal(saved.entries[2].providerStatus, 401)
    assert.equal(saved.audioEntryIds.length, 1)
    assert.ok(!JSON.stringify([saved, logs]).includes('PRIVATE_PROVIDER_PAYLOAD'))
  })
  await t.test('потенциальные секреты скрываются целиком, аудио диалога удаляется и не возвращается', async () => {
    await reset(); await grantAudio()
    await post('voice-transcript')
    for (const value of ['Пароль: СИНТЕТИЧЕСКИЙ', 'Bearer synthetic-token', 'Ключ доступа: образец', 'clipboard: образец', 'Токен: образец', 'код подтверждения 123456', 'api_key=synthetic', 'sk-synthetic-test', 'То\u200bкен: образец', 'Заметка\nX-Custom: образец']) {
      transcript = value
      await post('voice-transcript')
      const entry = (await latest()).entries.at(-1)
      assert.equal(entry.redacted, true)
      assert.equal(entry.transcript, '[Текст скрыт: возможный секрет]')
    }
    transcript = 'Обычная фраза после скрытого текста'
    await post('voice-transcript')
    assert.equal((await latest()).audioEntryIds.length, 0)
    await post('voice-transcript', null, 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')
    assert.equal((await latest()).audioEntryIds.length, 0)
    await post('ai-draft', { text: 'Мой пароль: СИНТЕТИЧЕСКИЙ', clipboardPhone: '79990000000' })
    const last = (await latest()).entries.at(-1)
    assert.equal(last.text, '[Текст скрыт: возможный секрет]')
    assert.ok(!JSON.stringify([await latest(), logs]).includes('СИНТЕТИЧЕСКИЙ'))
    assert.ok(!JSON.stringify(await latest()).includes('79990000000'))
  })
  await t.test('аудио требует точную настройку пары, отдельное согласие и имеет атомарные лимиты', async () => {
    await reset(); await grant()
    await post('voice-transcript'); assert.equal((await latest()).audioEntryIds.length, 0)
    process.env.AI_DIAGNOSTICS_AUDIO_PAIR = `${foreignTenant}:${userId}`
    await assert.rejects(grantAudio())
    process.env.AI_DIAGNOSTICS_AUDIO_PAIR = `${tenantId}:${userId}`
    await grantAudio()
    await post('voice-transcript', null, dialogId, Buffer.alloc(diagnostic.DIAGNOSTIC_LIMITS.audioBytes + 1))
    assert.equal((await latest()).audioEntryIds.length, 0)
    await Promise.all(Array.from({ length: 5 }, () => post('voice-transcript')))
    assert.equal((await latest()).audioEntryIds.length, 3)
    const audio = await c.audio.findOne(ids)
    assert.equal(audio.audioCount, 3)
    assert.equal(audio.audioBytes, audioBytes.length * 3)
  })
  await t.test('истёкшие записи не читаются до TTL-очистки, аудио истекает отдельно', async () => {
    await reset(); await grantAudio(); await post('voice-transcript')
    const entryId = (await latest()).audioEntryIds[0]
    await c.audio.updateOne(ids, { $set: { expiresAt: new Date(Date.now() - 1000) } })
    assert.equal(await diagnostic.readDiagnosticAudio(db, { ...pair, entryId }), null)
    assert.equal((await latest()).audioEntryIds.length, 0)
    assert.equal((await latest()).entries.length, 1)
    await c.dialogs.updateOne(ids, { $set: { expiresAt: new Date(Date.now() - 1000) } })
    assert.equal(await latest(), null)
    await post('voice-transcript')
    assert.equal((await c.dialogs.findOne(ids)).entries.length, 1)
  })
  await t.test('отзыв удаляет всё немедленно; запоздавший запрос не попадает в повторное согласие', async () => {
    await reset(); await grantAudio(); await post('voice-transcript')
    let release, entered
    const waiting = new Promise(resolve => { release = resolve })
    const providerEntered = new Promise(resolve => { entered = resolve })
    hold = async () => { entered(); await waiting }
    const inflight = post('voice-transcript')
    await providerEntered
    await diagnostic.revokeDiagnostics(db, pair)
    for (const collection of [c.dialogs, c.audio]) assert.equal(await collection.countDocuments(ids), 0)
    assert.equal((await c.consents.findOne(ids)).status, 'denied')
    assert.equal(await latest(), null)
    await grantAudio()
    release(); assert.equal((await inflight).status, 200)
    assert.equal(await latest(), null)
    assert.equal((await c.audio.findOne(ids)).entries.length, 0)
    hold = undefined
    await post('voice-transcript'); assert.equal((await latest()).entries.length, 1)
  })
  await t.test('неверный UUID получает отдельный случайный диалог, чужой UUID не является доступом', async () => {
    await reset(); await grant()
    await post('voice-transcript', null, 'invalid')
    const first = (await latest()).dialogId
    await post('voice-transcript', null, '')
    const second = (await latest()).dialogId
    assert.notEqual(first, second)
    assert.match(first, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    assert.equal((await latest()).entries.length, 1)
  })
  await t.test('смена ключа и подмена AAD закрывают чтение, текст ограничен и записи не растут бесконечно', async () => {
    await reset(); await grant(); await post('voice-transcript')
    process.env.AI_DIAGNOSTICS_KEY = Buffer.alloc(32, 2).toString('base64')
    await assert.rejects(latest())
    process.env.AI_DIAGNOSTICS_KEY = key
    await c.dialogs.updateOne(ids, { $set: { 'entries.0.dialogId': 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' } })
    await assert.rejects(latest())
    await grant()
    transcript = 'Я'.repeat(14000)
    await post('voice-transcript')
    assert.equal((await latest()).entries[0].transcript.length, diagnostic.DIAGNOSTIC_LIMITS.text)
    await c.dialogs.updateOne(ids, { $set: { entryCount: diagnostic.DIAGNOSTIC_LIMITS.entries } })
    await post('voice-transcript')
    assert.equal((await latest()).entries.length, 2)
  })
  await t.test('сбой и медленная диагностическая БД не ломают ответ и не повторяют провайдера', async () => {
    await reset(); await grant()
    const collection = db.collection.bind(db)
    const collectionSpy = t.mock.method(db, 'collection', name => name === diagnostic.DIAGNOSTIC_COLLECTIONS.dialogs ? c.dialogs : collection(name))
    let spy = t.mock.method(c.dialogs, 'updateOne', async () => { throw new Error('PRIVATE_DB_FAILURE') })
    assert.equal((await post('voice-transcript')).status, 200)
    assert.equal(transcribeCalls, 1)
    spy.mock.restore()
    // Маршрут не ждёт бесконечную запись; нет платного повтора.
    spy = t.mock.method(c.dialogs, 'updateOne', async () => new Promise(() => {}))
    const started = Date.now()
    assert.equal((await post('voice-transcript')).status, 200)
    assert.ok(Date.now() - started < 700)
    assert.equal(transcribeCalls, 2)
    spy.mock.restore()
    collectionSpy.mock.restore()
    assert.equal((await c.dialogs.findOne(ids)).entries.length, 0)
    assert.ok(!JSON.stringify(logs).includes('PRIVATE_DB_FAILURE'))
  })
  await t.test('неверный или удалённый ключ и выключение во время запроса не допускают записи', async () => {
    await reset(); await grantAudio()
    for (const value of ['', 'not-base64', Buffer.alloc(32, 3).toString('base64')]) {
      process.env.AI_DIAGNOSTICS_KEY = value
      assert.equal((await post('voice-transcript')).status, 200)
    }
    process.env.AI_DIAGNOSTICS_KEY = key
    hold = async () => { delete process.env.AI_DIAGNOSTICS_KEY }
    assert.equal((await post('voice-transcript')).status, 200)
    process.env.AI_DIAGNOSTICS_KEY = key
    hold = async () => { delete process.env.AI_DIAGNOSTICS_ENABLED }
    assert.equal((await post('voice-transcript')).status, 200)
    assert.equal((await c.dialogs.findOne(ids)).entries.length, 0)
    assert.equal((await c.audio.findOne(ids)).entries.length, 0)
    assert.equal(transcribeCalls, 5)
  })
  await t.test('CLI: строгие аргументы, реальная принадлежность, просмотр, приватный экспорт и отзыв', async () => {
    await reset()
    const { runDiagnosticCommand, parseDiagnosticArguments } = await import('../../scripts/ai-diagnostics.mjs')
    const flags = ['--tenant', tenantId, '--user', userId]
    const enable = ['enable', ...flags, '--ticket', 'SUP-456', '--hours', '2', '--confirm', 'ПОЛУЧЕНО_ЛИЧНОЕ_СОГЛАСИЕ']
    for (const argv of [[], ['latest'], ['latest', ...flags, '--all', '1'], ['latest', ...flags, '--user', userId], ['latest', '--tenant', '*', '--user', userId], [...enable, '--audio-confirm', 'ПОЛУЧЕНО_СОГЛАСИЕ_НА_АУДИО'], [...enable, '--hours', '169']]) assert.throws(() => parseDiagnosticArguments(argv))
    let outputText = ''
    const output = { isTTY: true, write: text => { outputText += text } }
    await assert.rejects(runDiagnosticCommand(enable, { db, output }))
    await grantAudio()
    await post('voice-transcript')
    outputText = ''
    await runDiagnosticCommand(['latest', ...flags], { db, output })
    const saved = JSON.parse(outputText)
    assert.equal(saved.entries[0].transcript, transcript)
    await assert.rejects(runDiagnosticCommand(['latest', ...flags], { db, output: { isTTY: false } }))
    const fs = require('node:fs/promises'), path = require('node:path'), os = require('node:os')
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'diagnostic-export-'))
    try {
      const filename = path.join(directory, 'audio.bin')
      const argv = ['export-audio', ...flags, '--entry', saved.audioEntryIds[0], '--out', filename, '--confirm', 'ЭКСПОРТИРОВАТЬ_АУДИО']
      await runDiagnosticCommand(argv, { db, output })
      assert.equal((await fs.stat(filename)).mode & 0o777, 0o600)
      assert.deepEqual(await fs.readFile(filename), audioBytes)
      await assert.rejects(runDiagnosticCommand(argv, { db, output }))
      await fs.symlink(filename, path.join(directory, 'link'))
      await assert.rejects(runDiagnosticCommand(argv.map(value => value === filename ? path.join(directory, 'link') : value), { db, output }))
    } finally { await fs.rm(directory, { recursive: true, force: true }) }
    await runDiagnosticCommand(['revoke', ...flags, '--confirm', 'УДАЛИТЬ_ДИАГНОСТИКУ'], { db, output })
    for (const collection of [c.dialogs, c.audio]) assert.equal(await collection.countDocuments(ids), 0)
    assert.equal((await c.consents.findOne(ids)).status, 'denied')
    // Проверяем и настоящий вход CLI в отдельном процессе с собственным подключением.
    const { promisify } = require('node:util')
    const execFile = promisify(require('node:child_process').execFile)
    const env = { ...process.env, MONGODB_URI: `mongodb://${mongoose.connection.host}:${mongoose.connection.port}`,
      MONGODB_DBNAME: mongoose.connection.name }
    await assert.rejects(execFile(process.execPath, ['scripts/ai-diagnostics.mjs', ...enable], { env }))
    await grantAudio()
    await assert.rejects(execFile(process.execPath, ['scripts/ai-diagnostics.mjs', 'latest', ...flags], { env }), error => {
      assert.equal(error.code, 1)
      assert.doesNotMatch(error.stderr, /mongodb:|SUP-456/)
      return true
    })
    await execFile(process.execPath, ['scripts/ai-diagnostics.mjs', 'revoke', ...flags, '--confirm', 'УДАЛИТЬ_ДИАГНОСТИКУ'], { env })
    for (const collection of [c.dialogs, c.audio]) assert.equal(await collection.countDocuments(ids), 0)
    assert.equal((await c.consents.findOne(ids)).status, 'denied')
  })
  await t.test('настоящий TTL-монитор Mongo физически удаляет истёкшие документы всех коллекций', async () => {
    await reset(); await grantAudio(); await post('voice-transcript')
    const expired = new Date(Date.now() - 1000)
    for (const collection of [c.dialogs, c.audio]) await collection.updateOne(ids, { $set: { expiresAt: expired } })
    assert.equal(await latest(), null)
    // Не меняем параметры mongod: ждём штатный проход TTL-монитора временной БД.
    const deadline = Date.now() + 75000
    let remaining
    do {
      remaining = await Promise.all([c.dialogs, c.audio].map(collection => collection.countDocuments(ids)))
      if (remaining.every(count => count === 0)) break
      await new Promise(resolve => setTimeout(resolve, 500))
    } while (Date.now() < deadline)
    assert.deepEqual(remaining, [0, 0])
    assert.equal((await c.consents.findOne(ids)).status, 'allowed')
  })
})
