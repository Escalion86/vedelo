const assert = require('node:assert/strict')
const test = require('node:test')
const { setTimeout: delay } = require('node:timers/promises')
const { randomBytes, randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const { startTestMongo } = require('./startTestMongo.cjs')
const { allowDiagnostics } = require('./aiDiagnosticFixtures.cjs')

// Формат, который реально отдаёт publicPlan: changes, а не внутренний patch.
test('Диагностика: названия полей обеих транзакций, без значений, заголовка и финансовых сводок', async t => {
  const diagnostic = await import('../../server/aiDiagnostics.mjs')
  const { readLatestDiagnostics, withAiDiagnostics } = diagnostic
  const { AI_EDIT_TEST_MONGOD, MONGOD_BINARY } = process.env
  assert.ok(AI_EDIT_TEST_MONGOD || MONGOD_BINARY)
  await startTestMongo(t, AI_EDIT_TEST_MONGOD || MONGOD_BINARY)
  const db = mongoose.connection.db
  const pair = { tenantId: '111111111111111111111111', userId: '222222222222222222222222' }
  const actor = { tenantId: pair.tenantId, user: { _id: pair.userId, tenantId: pair.tenantId } }
  const env = { AI_DIAGNOSTICS_ENABLED: '1', AI_DIAGNOSTICS_KEY: randomBytes(32).toString('base64') }
  for (const [k,v] of Object.entries(env)) {
    const old = process.env[k]
    process.env[k] = v
    t.after(() => { if (old === undefined) delete process.env[k]; else process.env[k] = old })
  }
  await allowDiagnostics(diagnostic, db, pair)
  const run = async (result, pause = 0, text = 'Добавь две транзакции') => {
    const req = new Request('http://localhost/api/events/ai-edit', { headers: { 'X-Vedelo-Dialog': randomUUID() } })
    const output = await withAiDiagnostics(req, 'ai-edit', async diagnostic => {
      if (pause) await delay(pause) // время проверки сессии не относится к бюджету диагностики
      await diagnostic.authorize(actor)
      diagnostic.input(text, 'text')
      return Response.json(result)
    })
    assert.deepEqual(await output.json(), result)
    return (await readLatestDiagnostics(db, pair))?.entries.at(-1)
  }
  await t.test('Сохранены два действия и реальные названия полей', async () => {
    const entry = await run({ actionPlan: true, title: 'Чужой заголовок', steps: ['amount','paymentMethod'].map(field => ({
      entity: 'transaction', operation: 'create', description: 'Содержимое карточки',
      changes: [{ field, after: 'Служебное значение' }, { field: 'unknown', after: 12 }],
    })) })
    assert.deepEqual(entry?.fields, ['amount','paymentMethod'])
    assert.equal(entry.actions.length, 2)
    assert.doesNotMatch(JSON.stringify(entry), /Содержимое|Служебное|Чужой|unknown/)
  })
  await t.test('Значения из базы не выдаются за уточняющий вопрос', async () => {
    const entry = await run({ intent: 'question', question: 'Оплачено по договору 1234567 рублей.' })
    assert.doesNotMatch(JSON.stringify(entry), /1234567/)
  })
  await t.test('Медленный вход не отключает запись и пустой черновик виден', async () => {
    const entry = await run({ intent: 'create', fields: {} }, 220)
    assert.equal(entry?.intent, 'create')
    assert.deepEqual(entry.fields, [])
  })
  await t.test('Частичное сохранение с конфликтом не считается успехом', async () => {
    const entry = await run({ conflict: true, completed: [0], error: 'Данные клиента' })
    assert.equal(entry.outcome, 'conflict')
    assert.doesNotMatch(JSON.stringify(entry), /Данные клиента/)
  })
  await t.test('После заполнения окна доступны последний и предыдущий диалоги', async () => {
    const { DIAGNOSTIC_LIMITS } = await import('../../server/aiDiagnostics.mjs')
    const n = DIAGNOSTIC_LIMITS.entries
    for (let i = 1; i <= n; i++) await run({ intent: 'create' }, 0, `Запрос ${i}`)
    assert.equal((await readLatestDiagnostics(db, pair)).entries.at(-1).text, `Запрос ${n}`)
    const prev = await readLatestDiagnostics(db, { ...pair, back: 1 })
    assert.equal(prev.entries.at(-1).text, `Запрос ${n - 1}`)
    assert.equal(await readLatestDiagnostics(db, { ...pair, back: n - 1 }).then(x => x.entries[0].text), 'Запрос 1')
    assert.equal(await readLatestDiagnostics(db, { ...pair, back: n }), null)
  })
})
