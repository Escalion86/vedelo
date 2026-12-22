import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import { once } from 'node:events'

const require = createRequire(import.meta.url)
const { createLoader } = require('../tests/server/loadWithAliases.cjs')

test('резерв: отправка, сверка, поздний ответ и общий бюджет импорта на standalone MongoDB', { timeout: 90000 }, async (t) => {
  const binary = process.env.MONGOD_BINARY
  assert.ok(binary && path.isAbsolute(binary))
  assert.equal(spawnSync(binary, ['--version'], { stdio: 'ignore' }).status, 0)
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vedelo-ai-recovery-'))
  const listener = net.createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  const mongo = spawn(binary, ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' })
  t.after(async () => {
    if (mongo.exitCode === null && mongo.signalCode === null) {
      const stopped = once(mongo, 'exit'); mongo.kill(); await stopped
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  const mongoose = require('mongoose')
  const connect = async () => {
    if (mongoose.connection.readyState !== 1) await mongoose.connect(`mongodb://127.0.0.1:${port}/vedelo_ai_recovery`, { retryWrites: false, serverSelectionTimeoutMS: 20000 })
    return mongoose.connection
  }
  const unused = () => { throw new Error('Внешняя интеграция не должна вызываться') }
  const { load } = await createLoader({
    '@server/dbConnect': { __esModule: true, default: connect },
    '@server/getRequestContext': { __esModule: true, default: unused },
    '@server/getUserTariffAccess': { __esModule: true, default: unused },
    '@server/aiSettings': { getTenantAiSettings: unused },
    '@server/activityHistory': { recordActivityHistory: unused },
  })
  const billing = load('server/aiBilling.js')
  const { default: Users } = load('models/Users.js')
  const { default: Tariffs } = load('models/Tariffs.js')
  const { default: AiUsage } = load('models/AiUsage.js')
  const { default: Payments } = load('models/Payments.js')
  const { default: FileImports } = load('models/FileImports.js')
  const { createFileImportBudgetStore } = load('server/fileImportBudget.mjs')
  const fileService = load('server/fileImportService.js')
  const chat = load('server/aiChatCompletion.js')
  const transcription = load('server/callTranscription.js')
  const originalFetch = global.fetch
  const originalKey = process.env.AITUNNEL_KEY
  process.env.AITUNNEL_KEY = 'synthetic-key'
  await connect()
  try {
    assert.equal((await mongoose.connection.db.admin().command({ hello: 1 })).setName, undefined)
    const tariff = await Tariffs.create({ title: 'Проверка', price: 1, allowAi: true, aiIncludedRubPerMonth: 10 })
    let counter = 0
    const owner = async (included = true) => {
      counter++
      const user = await Users.create({ balance: 20, ...(included ? { tariffId: tariff._id } : {}), email: `test${counter}@vedelo.test`, phone: `+7900000${String(counter).padStart(4, '0')}` })
      return String(user._id)
    }
    const usage = (operationId) => AiUsage.findOne({ operationId }).lean()
    const locks = () => mongoose.connection.db.collection('aiIncludedReservations')
    const reserve = (tenantId, operationId, extra = {}) => billing.reservePlatformAiUsage({ tenantId, feature: 'event_draft', operationId, ...extra })
    const settings = (tenantId) => ({ tenantId, aiAnalysisProvider: 'artistcrm', aiTranscriptionProvider: 'artistcrm', aiIntegrationEnabled: true })

    await t.test('два процесса вызывают настоящий резерв; выход владельца не снимает отправленный запрос', async () => {
      const tenantId = await owner()
      const script = `const mongoose = require('mongoose'); const {createLoader} = require('./tests/server/loadWithAliases.cjs'); (async () => {
        await mongoose.connect(process.argv[1], {retryWrites:false});
        const {load} = await createLoader({'@server/dbConnect':{__esModule:true,default:async()=>mongoose.connection}});
        const billing = load('server/aiBilling.js'); process.send({ready:true});
        process.once('message', async () => { try {
          const reservation = await billing.reservePlatformAiUsage({tenantId:process.argv[2],feature:'event_draft',operationId:process.argv[3]});
          await billing.markPlatformAiDispatched(reservation); process.send({reservation}); return;
        } catch(error) {process.send({code:error.code,message:error.message});}
        await mongoose.disconnect(); process.disconnect(); });
      })().catch(error=>{console.error(error);process.exit(1)})`
      let ready = 0
      const children = []
      const run = (operationId) => new Promise((resolve, reject) => {
        const child = spawn(process.execPath, ['-e', script, `mongodb://127.0.0.1:${port}/vedelo_ai_recovery`, tenantId, operationId], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
        children.push(child)
        let result, errors = ''
        child.stderr.on('data', (data) => { errors += data })
        child.on('error', reject)
        child.on('message', (message) => {
          if (message.ready) { if (++ready === 2) children.forEach((worker) => worker.send('go')) }
          else { result = message; if (message.reservation) child.kill('SIGKILL') }
        })
        child.on('close', (code, signal) => result && (code === 0 || signal === 'SIGKILL') ? resolve(result) : reject(new Error(errors)))
      })
      const results = await Promise.all([run('process-one'), run('process-two')])
      const success = results.filter((r) => r.reservation)
      assert.equal(success.length, 1)
      assert.equal(results.find((r) => r.code).code, 'AI_INCLUDED_BUSY')
      const r = success[0].reservation
      assert.equal((await usage(r.operationId)).status, 'dispatching')
      await assert.rejects(reserve(tenantId, 'after-owner-exit'), { code: 'AI_INCLUDED_BUSY' })
      await billing.reconcileIncludedAiUsage({ tenantId, operationId: r.operationId, token: r.includedLock.token,
        confirmedNoCharge: true, evidence: 'синтетический процесс остановлен до сетевого вызова' })
      assert.equal(await locks().countDocuments({ tenantId }), 0)
      assert.equal((await Users.findById(tenantId).lean()).balance, 20)
    })

    await t.test('авария сразу после захвата: резерв не исчезает и снимается только точным владельцем', async () => {
      const tenantId = await owner()
      const script = `const mongoose = require('mongoose'); const {createLoader} = require('./tests/server/loadWithAliases.cjs'); (async () => {
        await mongoose.connect(process.argv[1], {retryWrites:false});
        const db = mongoose.connection.db, original = db.collection.bind(db);
        db.collection = (name, ...args) => { const c = original(name, ...args); if (name === 'aiIncludedReservations') {
          const insert = c.insertOne.bind(c); c.insertOne = async (...values) => { const result = await insert(...values); process.send({inserted:true}); await new Promise(() => {}); return result };
        } return c };
        const {load} = await createLoader({'@server/dbConnect':{__esModule:true,default:async()=>mongoose.connection}});
        await load('server/aiBilling.js').reservePlatformAiUsage({tenantId:process.argv[2],feature:'event_draft',operationId:'early-crash'});
      })().catch(error=>{console.error(error);process.exit(1)})`
      const child = spawn(process.execPath, ['-e', script, `mongodb://127.0.0.1:${port}/vedelo_ai_recovery`, tenantId], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
      try {
        const [message] = await Promise.race([once(child, 'message'), once(child, 'exit').then(() => { throw new Error('процесс завершился до захвата') })])
        assert.equal(message.inserted, true)
        const exited = once(child, 'exit'); child.kill('SIGKILL'); await exited
        const lock = await locks().findOne({ tenantId, operationId: 'early-crash' })
        assert.ok(lock)
        assert.equal(await AiUsage.countDocuments({ tenantId, operationId: 'early-crash' }), 0)
        await assert.rejects(reserve(tenantId, 'after-early-crash'), { code: 'AI_INCLUDED_BUSY' })
        await billing.releaseTenantAiIncluded({ ...lock, token: 'wrong-owner' })
        assert.equal(await locks().countDocuments({ tenantId }), 1)
        await billing.releaseTenantAiIncluded(lock)
        assert.equal(await locks().countDocuments({ tenantId }), 0)
        const next = await reserve(tenantId, 'after-recovery')
        await billing.failPlatformAiUsage(next)
        assert.equal((await Users.findById(tenantId).lean()).balance, 20)
      } finally { if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL') }
    })

    await t.test('отказ до отправки, повтор operationId и чужой владелец', async () => {
      const tenantId = await owner()
      const r = await reserve(tenantId, 'before')
      await billing.failPlatformAiUsage({ ...r, includedLock: { ...r.includedLock, token: 'stale' } })
      assert.equal((await usage('before')).status, 'reserved')
      await billing.failPlatformAiUsage(r)
      assert.equal(await locks().countDocuments({ tenantId }), 0)
      await assert.rejects(reserve(tenantId, 'before'), { code: 11000 })
      const next = await reserve(tenantId, 'after-before')
      await billing.failPlatformAiUsage(r)
      assert.equal(await locks().countDocuments({ tenantId, token: next.includedLock.token }), 1)
      await billing.failPlatformAiUsage(next)
      assert.equal((await Users.findById(tenantId).lean()).balance, 20)
    })

    for (const route of ['reconcileIncludedAiUsage', 'reconcilePlatformAiUsage']) {
      await t.test(`тариф: запоздалая сверка через ${route} не отменяет начатую отправку`, async () => {
        const tenantId = await owner(), operationId = `stale-${route}`
        const r = await reserve(tenantId, operationId)
        assert.equal(r.coveredByTariff, true)
        const original = AiUsage.findOne
        let captured = false
        // Отправка начинается между первым чтением реального документа и его обработкой.
        AiUsage.findOne = function (...args) {
          const query = original.apply(this, args)
          if (captured || args[0]?.operationId !== operationId) return query
          const lean = query.lean.bind(query)
          query.lean = async (...options) => {
            const snapshot = await lean(...options)
            assert.equal(snapshot.status, 'reserved')
            captured = true
            await billing.markPlatformAiDispatched(r)
            return snapshot
          }
          return query
        }
        try {
          await billing[route]({ tenantId, operationId, usageId: r.usageId, token: r.includedLock.token,
            confirmedNoCharge: true, evidence: 'На момент первого чтения отправка ещё не началась' })
        } finally { AiUsage.findOne = original }
        assert.ok(captured)
        assert.equal((await usage(operationId)).status, 'dispatching')
        assert.equal(await locks().countDocuments({ tenantId, token: r.includedLock.token }), 1)
        await assert.rejects(reserve(tenantId, `concurrent-${route}`), { code: 'AI_INCLUDED_BUSY' })
        await billing.settlePlatformAiUsage(r, { cost_rub: 1 })
        await billing.settlePlatformAiUsage(r, { cost_rub: 2 })
        assert.equal((await usage(operationId)).status, 'succeeded')
        assert.equal((await usage(operationId)).providerCostMicrorubles, 1000000)
        assert.equal(await locks().countDocuments({ tenantId }), 0)
        assert.equal((await Users.findById(tenantId).lean()).balance, 20)
        assert.equal(await Payments.countDocuments({ tenantId }), 0)
      })
    }

    await t.test('тариф: чужой токен не снимает захват, точная сверка до отправки сохраняет отмену', async () => {
      const tenantId = await owner(), operationId = 'included-verified-cancel'
      const r = await reserve(tenantId, operationId)
      const check = { tenantId, operationId, usageId: r.usageId, token: r.includedLock.token,
        confirmedNoCharge: true, evidence: 'Отправка остановлена до вызова поставщика' }
      for (const route of ['reconcileIncludedAiUsage', 'reconcilePlatformAiUsage']) {
        await assert.rejects(billing[route]({ ...check, token: 'other' }), /не найдена/)
        assert.equal((await usage(operationId)).status, 'reserved')
        assert.equal(await locks().countDocuments({ tenantId }), 1)
      }
      await billing.reconcilePlatformAiUsage(check)
      await billing.reconcileIncludedAiUsage(check)
      await assert.rejects(billing.markPlatformAiDispatched(r), { code: 'AI_OPERATION_INTERRUPTED' })
      assert.equal((await usage(operationId)).status, 'failed')
      assert.equal(await locks().countDocuments({ tenantId }), 0)
      assert.equal((await Users.findById(tenantId).lean()).balance, 20)
      assert.equal(await Payments.countDocuments({ tenantId }), 0)
    })

    await t.test('оба транспорта сохраняют неизвестный исход без платного повторения', async () => {
      for (const kind of ['chat', 'transcription']) {
        const tenantId = await owner()
        let calls = 0
        global.fetch = async () => { calls++; throw new Error('synthetic-network-after-dispatch') }
        const operationId = `network-${kind}`
        if (kind === 'chat') await assert.rejects(chat.requestAiChatCompletion({ settings: settings(tenantId), messages: [], operationId }))
        else await assert.rejects(transcription.transcribeAudioBlob(new Blob(['test']), 'test.webm', settings(tenantId), { operationId }))
        const saved = await usage(operationId)
        assert.equal(saved.status, 'reconciliation')
        await assert.rejects(reserve(tenantId, `blocked-${kind}`), { code: 'AI_INCLUDED_BUSY' })
        assert.equal(calls, 1)
        const args = { tenantId, operationId, token: saved.includedLock.token, evidence: 'синтетическое подтверждение провайдера', providerUsage: { cost_rub: 0.25 } }
        await Promise.all([billing.reconcileIncludedAiUsage(args), billing.reconcileIncludedAiUsage(args)])
        assert.equal((await usage(operationId)).providerCostMicrorubles, 250000)
        assert.equal(await locks().countDocuments({ tenantId }), 0)
        assert.equal(await Payments.countDocuments({ tenantId }), 0)
        assert.equal((await Users.findById(tenantId).lean()).balance, 20)
      }
    })

    await t.test('поздний ответ и сбой между журналом и освобождением', async () => {
      const tenantId = await owner()
      const r = await reserve(tenantId, 'late')
      await billing.markPlatformAiDispatched(r)
      await billing.failPlatformAiUsage(r, 'NETWORK_UNKNOWN')
      const collection = locks()
      const db = mongoose.connection.db
      const originalCollection = db.collection
      collection.deleteOne = async () => { throw new Error('synthetic-release-crash') }
      db.collection = function (name, ...args) { return name === 'aiIncludedReservations' ? collection : originalCollection.call(this, name, ...args) }
      try { await assert.rejects(billing.settlePlatformAiUsage(r, { cost_rub: 0.3 })) }
      finally { db.collection = originalCollection }
      assert.equal((await usage('late')).status, 'succeeded')
      await assert.rejects(reserve(tenantId, 'still-blocked'), { code: 'AI_INCLUDED_BUSY' })
      await billing.settlePlatformAiUsage(r, { cost_rub: 8 })
      assert.equal((await usage('late')).providerCostMicrorubles, 300000)
      assert.equal(await locks().countDocuments({ tenantId }), 0)
    })

    await t.test('оплаченный резерв: атомарный кошелёк, сбой журнала и повтор сверки', async () => {
      const tenantId = await owner(false)
      const r = await reserve(tenantId, 'paid-recovery')
      await billing.markPlatformAiDispatched(r)
      await billing.failPlatformAiUsage(r)
      assert.equal((await usage('paid-recovery')).status, 'reconciliation')
      const originalUpdate = Payments.updateOne
      Payments.updateOne = async () => { throw new Error('synthetic-ledger-crash') }
      try { await assert.rejects(billing.reconcilePlatformAiUsage({ tenantId, operationId: r.operationId, usageId: r.usageId, providerUsage: { cost_rub: 1 }, evidence: 'проверка' })) }
      finally { Payments.updateOne = originalUpdate }
      assert.equal((await Users.findById(tenantId).lean()).balance, 18.5)
      await Promise.all([0, 1].map(() => billing.reconcilePlatformAiUsage({ tenantId, operationId: r.operationId, usageId: r.usageId, providerUsage: { cost_rub: 9 }, evidence: 'повтор' })))
      assert.equal((await Users.findById(tenantId).lean()).balance, 18.5)
      assert.equal(await Payments.countDocuments({ tenantId, purpose: 'ai' }), 1)
      const failed = await reserve(tenantId, 'paid-nocharge')
      await billing.markPlatformAiDispatched(failed)
      const args = { tenantId, operationId: failed.operationId, usageId: failed.usageId, confirmedNoCharge: true, evidence: 'подтверждено отсутствие расхода' }
      await Promise.all([billing.reconcilePlatformAiUsage(args), billing.reconcilePlatformAiUsage(args)])
      assert.equal((await Users.findById(tenantId).lean()).balance, 18.5)
    })

    await t.test('импорт и обычный вызов используют один захват, журнал предшествует освобождению', async () => {
      const tenantId = await owner()
      const jobId = new mongoose.Types.ObjectId()
      const budgetId = `${jobId}_i1`
      const store = createFileImportBudgetStore({ users: Users.collection, ownerId: new mongoose.Types.ObjectId(tenantId) })
      const options = { amountKopecks: 150, markup: 1.5, platform: true, feature: 'file_import', model: 'test' }
      const budget = await billing.reserveFileImportAiBudget({ tenantId, budgetId, store, options })
      assert.equal(budget.holdKopecks, 0)
      await assert.rejects(reserve(tenantId, 'blocked-by-import'), { code: 'AI_INCLUDED_BUSY' })
      const job = { _id: jobId, tenantId, userId: tenantId, budgetId }
      await store.execute(budgetId, 'one', async (dispatch) => { await dispatch(); return { content: '{}', provider: 'aitunnel', usage: { cost_rub: 0.5 } } })
      const originalUpdate = AiUsage.updateOne
      AiUsage.updateOne = () => { throw new Error('synthetic-import-ledger-crash') }
      try { await assert.rejects(fileService.closeFileImportBudget(job)) }
      finally { AiUsage.updateOne = originalUpdate }
      assert.equal((await store.read(budgetId)).closed, true)
      assert.equal(await locks().countDocuments({ tenantId }), 1)
      await fileService.closeFileImportBudget(job)
      await fileService.closeFileImportBudget(job)
      assert.equal(await locks().countDocuments({ tenantId }), 0)
      assert.equal(await AiUsage.countDocuments({ tenantId, operationId: `file:${budgetId}:one` }), 1)
      assert.equal((await billing.getTenantAiIncludedState({ tenantId })).usedRub, 0.5)
      assert.equal((await Users.findById(tenantId).lean()).balance, 20)
    })

    await t.test('неопределённый импорт не закрывается; сверка не вызывает провайдера', async () => {
      const tenantId = await owner()
      const jobId = new mongoose.Types.ObjectId()
      const budgetId = `${jobId}_a1`
      const store = createFileImportBudgetStore({ users: Users.collection, ownerId: new mongoose.Types.ObjectId(tenantId) })
      const budget = await billing.reserveFileImportAiBudget({ tenantId, budgetId, store,
        options: { amountKopecks: 150, markup: 1.5, platform: true, feature: 'file_analysis', model: 'test' } })
      await FileImports.collection.insertOne({ _id: jobId, tenantId: new mongoose.Types.ObjectId(tenantId), userId: new mongoose.Types.ObjectId(tenantId), budgetIds: [budgetId] })
      let calls = 0
      global.fetch = async () => { calls++; throw new Error('unknown-after-dispatch') }
      await assert.rejects(store.execute(budgetId, 'analysis', async (onDispatch) => chat.requestAiChatCompletion({
        settings: settings(tenantId), messages: [], prepaidImport: true, onDispatch,
      })))
      await assert.rejects(store.close(budgetId), { code: 'AI_RECONCILIATION_REQUIRED' })
      await assert.rejects(store.execute(budgetId, 'other', async () => { calls++ }), { code: 'AI_RECONCILIATION_REQUIRED' })
      const args = { tenantId, jobId, budgetId, operationId: 'analysis', token: budget.includedLock.token,
        result: { content: '{}', provider: 'aitunnel', usage: { cost_rub: 0.4 } }, evidence: 'сверка' }
      await fileService.reconcileFileImportOperation(args)
      await fileService.reconcileFileImportOperation(args)
      assert.equal(calls, 1)
      assert.equal(await locks().countDocuments({ tenantId }), 0)
      assert.equal(await AiUsage.countDocuments({ tenantId }), 1)
      assert.equal((await store.read(budgetId)).spentCoveredProviderKopecks, 40)
    })

    await t.test('новый месяц, другой кабинет и личный ключ не блокируются', async () => {
      const tenantId = await owner()
      const other = await owner()
      const old = await reserve(tenantId, 'month-old', { now: new Date(2026, 10, 30) })
      const next = await reserve(tenantId, 'month-new', { now: new Date(2026, 11, 1) })
      const foreign = await reserve(other, 'other-tenant')
      global.fetch = async () => new Response(JSON.stringify({ choices: [{ message: { content: '{}' } }], usage: { cost_rub: 0.1 } }), { status: 200 })
      const personal = await chat.requestAiChatCompletion({ settings: { ...settings(tenantId), aiAnalysisProvider: 'aitunnel', aitunnelKey: 'synthetic-personal' }, messages: [] })
      assert.equal(personal.provider, 'aitunnel')
      assert.equal(await AiUsage.countDocuments({ tenantId }), 2)
      await billing.settlePlatformAiUsage(old, { cost_rub: 0.2 })
      assert.equal((await billing.getTenantAiIncludedState({ tenantId, now: new Date(2026, 10, 1) })).usedRub, 0.2)
      assert.equal((await billing.getTenantAiIncludedState({ tenantId, now: new Date(2026, 11, 1) })).usedRub, 0)
      await billing.failPlatformAiUsage(next)
      await billing.failPlatformAiUsage(foreign)
    })

    const childEnv = { ...process.env, FILE_IMPORT_TEST_MONGO_URI: `mongodb://127.0.0.1:${port}` }
    delete childEnv.NODE_TEST_CONTEXT
    const child = spawn(process.execPath, ['--test', 'server/fileImportBudget.integration.test.mjs'], {
      env: childEnv, stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (data) => { output += data })
    child.stderr.on('data', (data) => { output += data })
    const [code] = await once(child, 'close')
    console.log(output)
    assert.equal(code, 0, 'существующие проверки бюджета должны пройти')
    assert.match(output, /tests 2/)
    assert.match(output, /skipped 0/)
  } finally {
    global.fetch = originalFetch
    if (originalKey === undefined) delete process.env.AITUNNEL_KEY
    else process.env.AITUNNEL_KEY = originalKey
    await mongoose.connection.dropDatabase()
    await mongoose.connection.close()
  }
})
