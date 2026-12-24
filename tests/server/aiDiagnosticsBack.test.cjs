const assert = require('node:assert/strict')
const test = require('node:test')
const { randomBytes, randomUUID } = require('node:crypto')
const mongoose = require('mongoose')
const { startTestMongo } = require('./startTestMongo.cjs')
const { allowDiagnostics } = require('./aiDiagnosticFixtures.cjs')

const pair = { tenantId: '111111111111111111111111', userId: '222222222222222222222222' }
const flags = ['--tenant', pair.tenantId, '--user', pair.userId]

test('CLI: back необязателен и принимает только целые десятичные 0..63 для latest', async () => {
  const { parseDiagnosticArguments: parse } = await import('../../scripts/ai-diagnostics.mjs')
  assert.deepEqual(parse(['latest', ...flags]), { command: 'latest', flags: { tenant: pair.tenantId, user: pair.userId } })
  for (let back = 0; back <= 63; back++) {
    const parsed = parse(['latest', ...flags, '--back', String(back)])
    assert.equal(Number(parsed.flags.back), back)
  }
  for (const back of ['-1', '64', '1.0', '1.5', '1e1', '0x1', '+1', '01', '00', ' 1', '1 ', '1\n', '1\r', 'NaN', 'Infinity', '', '--user']) {
    assert.throws(() => parse(['latest', ...flags, '--back', back]), `Недопустимый back: ${JSON.stringify(back)}`)
  }
  for (const argv of [
    ['latest', ...flags, '--back'],
    ['latest', ...flags, '--back', '1', '--back', '2'],
    ['latest', ...flags, '--back', '1', '--all', '1'],
    ['latest', '--tenant', '*', '--user', pair.userId, '--back', '1'],
    ['latest', '--tenant', pair.tenantId, '--back', '1'],
    ['revoke', ...flags, '--confirm', 'УДАЛИТЬ_ДИАГНОСТИКУ', '--back', '1'],
    ['export-audio', ...flags, '--entry', randomUUID(), '--out', '/unused.bin', '--confirm', 'ЭКСПОРТИРОВАТЬ_АУДИО', '--back', '1'],
  ]) assert.throws(() => parse(argv))
})

test('CLI: предыдущий диалог читается адресно, без обхода TTY и границ пары', async t => {
  const diagnostic = await import('../../server/aiDiagnostics.mjs')
  const { runDiagnosticCommand } = await import('../../scripts/ai-diagnostics.mjs')
  await startTestMongo(t, process.env.AI_EDIT_TEST_MONGOD || process.env.MONGOD_BINARY)
  const db = mongoose.connection.db
  for (const [name, value] of Object.entries({ AI_DIAGNOSTICS_ENABLED: '1', AI_DIAGNOSTICS_KEY: randomBytes(32).toString('base64') })) {
    const previous = process.env[name]
    process.env[name] = value
    t.after(() => { if (previous === undefined) delete process.env[name]; else process.env[name] = previous })
  }
  await allowDiagnostics(diagnostic, db, pair)
  const actor = { tenantId: pair.tenantId, user: { _id: pair.userId, tenantId: pair.tenantId } }
  const dialogs = []
  for (let index = 0; index < 64; index++) {
    const dialogId = randomUUID()
    dialogs.push(dialogId)
    const request = new Request('http://localhost/api/events/ai-edit', { headers: { 'X-Vedelo-Dialog': dialogId } })
    await diagnostic.withAiDiagnostics(request, 'ai-edit', async recorder => {
      await recorder.authorize(actor)
      recorder.input(`Синтетическое поручение ${index}`, 'text')
      return Response.json({ intent: 'create', fields: {} })
    })
  }
  const read = async (args, isTTY = true) => {
    let text = ''
    await runDiagnosticCommand(['latest', ...args], { db, output: { isTTY, write: chunk => { text += chunk } } })
    return JSON.parse(text)
  }
  for (const [args, index] of [[flags, 63], [[...flags, '--back', '0'], 63], [[...flags, '--back', '1'], 62], [[...flags, '--back', '63'], 0]]) {
    const saved = await read(args)
    assert.equal(saved.dialogId, dialogs[index])
    assert.equal(saved.entries.length, 1)
    assert.equal(saved.entries[0].text, `Синтетическое поручение ${index}`)
  }
  for (const back of ['0', '1', '63']) {
    let writes = 0
    const dbGuard = { collection() { throw new Error('TTY должен проверяться до чтения БД') } }
    await assert.rejects(runDiagnosticCommand(['latest', ...flags, '--back', back], {
      db: dbGuard, output: { isTTY: false, write() { writes++ } },
    }), /только в терминале/)
    assert.equal(writes, 0)
  }
  for (const other of [
    { ...pair, tenantId: '333333333333333333333333' },
    { ...pair, userId: '444444444444444444444444' },
  ]) {
    if (other.tenantId === pair.tenantId) await allowDiagnostics(diagnostic, db, other)
    assert.equal(await read(['--tenant', other.tenantId, '--user', other.userId, '--back', '1']), null)
  }
  await diagnostic.revokeDiagnostics(db, pair)
  assert.equal(await read([...flags, '--back', '1']), null)
})
