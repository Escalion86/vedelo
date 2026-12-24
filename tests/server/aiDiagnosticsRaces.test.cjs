const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { randomUUID } = require('node:crypto')
const { startTestMongo } = require('./startTestMongo.cjs')
const { allowDiagnostics } = require('./aiDiagnosticFixtures.cjs')
const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
const latch = () => { let resolve; const promise = new Promise(r => { resolve = r }); return { promise, resolve } }

test('диагностика: запоздалый допуск, аудио и изменение настроек во время записи', async t => {
  await startTestMongo(t, process.env.AI_EDIT_TEST_MONGOD)
  const diagnostic = await import('../../server/aiDiagnostics.mjs')
  const db = mongoose.connection.db
  const pair = { tenantId: '111111111111111111111111', userId: '222222222222222222222222' }
  const ids = diagnostic.diagnosticPair(pair.tenantId, pair.userId)
  const context = { tenantId: pair.tenantId, user: { _id: pair.userId } }
  const key = Buffer.alloc(32, 4).toString('base64')
  process.env.AI_DIAGNOSTICS_ENABLED = '1'; process.env.AI_DIAGNOSTICS_KEY = key
  process.env.AI_DIAGNOSTICS_AUDIO_PAIR = `${pair.tenantId}:${pair.userId}`
  t.after(() => { for (const k of ['AI_DIAGNOSTICS_ENABLED', 'AI_DIAGNOSTICS_KEY', 'AI_DIAGNOSTICS_AUDIO_PAIR']) delete process.env[k] })
  await allowDiagnostics(diagnostic, db, pair)
  const change = async action => {
    const { revision } = await diagnostic.getDiagnosticConsent(db, pair)
    return diagnostic.changeDiagnosticConsent(db, pair, { action, version: '1', revision })
  }
  const latest = () => diagnostic.readLatestDiagnostics(db, pair)
  const voice = async ({ before, after } = {}) => diagnostic.withAiDiagnostics(new Request('http://local', { headers: { 'X-Vedelo-Dialog': randomUUID() } }), 'voice-transcript', async recorder => {
    if (before) await before()
    await recorder.authorize(context)
    await recorder.voice(new File([Buffer.from([1, 2, 3])], 'synthetic.bin'))
    if (after) await after()
    return Response.json({ transcript: 'Синтетическая расшифровка' })
  })
  await t.test('запрос начат до согласия, но авторизован после: нет сохранения', async () => {
    await change('deny')
    const entered = latch(), release = latch()
    const inflight = voice({ before: async () => { entered.resolve(); await release.promise } })
    await entered.promise; await pause(5); await change('allow')
    release.resolve(); assert.equal((await inflight).status, 200)
    assert.equal(await latest(), null)
  })
  await t.test('аудио, захваченное до audio-off, не попадает в повторное audio-on', async () => {
    await change('allow'); await change('audio-on')
    const entered = latch(), release = latch()
    const inflight = voice({ after: async () => { entered.resolve(); await release.promise } })
    await entered.promise
    await change('audio-off'); await change('audio-on')
    release.resolve(); await inflight
    assert.equal((await latest()).entries.length, 1)
    assert.deepEqual((await latest()).audioEntryIds, [])
    await voice(); assert.equal((await latest()).audioEntryIds.length, 1)
  })
  await t.test('срок содержимого и аудио не продлевается при новом пустом окне', async () => {
    await change('allow'); const consent = await change('audio-on'); await voice()
    const c = db.collection('ai_diagnostic_dialogs')
    await c.updateOne(ids, { $set: { expiresAt: new Date(Date.now() - 1) } })
    await voice()
    assert.equal((await latest()).entries.length, 1)
    assert.equal((await diagnostic.getDiagnosticConsent(db, pair)).audioUntil, consent.audioUntil)
    assert.equal((await db.collection('ai_diagnostic_audio').findOne(ids)).expiresAt.toISOString(), consent.audioUntil)
  })
  await t.test('флаг и ключ перепроверяются после асинхронного допуска непосредственно перед записью', async () => {
    const users = db.collection('users'), collection = db.collection.bind(db)
    const lookup = t.mock.method(db, 'collection', name => name === 'users' ? users : collection(name))
    for (const name of ['AI_DIAGNOSTICS_ENABLED', 'AI_DIAGNOSTICS_KEY']) {
      process.env.AI_DIAGNOSTICS_ENABLED = '1'; process.env.AI_DIAGNOSTICS_KEY = key
      await change('allow')
      const find = users.findOne.bind(users); let count = 0
      const spy = t.mock.method(users, 'findOne', async (...args) => {
        const result = await find(...args)
        if (++count === 2) delete process.env[name]
        return result
      })
      await voice()
      spy.mock.restore()
      process.env.AI_DIAGNOSTICS_ENABLED = '1'; process.env.AI_DIAGNOSTICS_KEY = key
      assert.equal(await latest(), null)
    }
    lookup.mock.restore()
  })
})
