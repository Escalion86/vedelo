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
const barrier = () => {
  let arrive, resume
  const reached = new Promise((resolve) => { arrive = resolve })
  const continued = new Promise((resolve) => { resume = resolve })
  return { reached, resume, stop: async () => { arrive(); await continued } }
}

test('платный резерв: отказ и кошелёк синхронизированы на автономной MongoDB', { timeout: 90000 }, async (t) => {
  const binary = process.env.MONGOD_BINARY
  assert.ok(binary && path.isAbsolute(binary))
  assert.equal(spawnSync(binary, ['--version'], { stdio: 'ignore' }).status, 0)
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vedelo-paid-recovery-'))
  const listener = net.createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  const mongo = spawn(binary, ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' })
  const mongoose = require('mongoose')
  t.after(async () => {
    await mongoose.disconnect()
    if (mongo.exitCode === null && mongo.signalCode === null) {
      const stopped = once(mongo, 'exit'); mongo.kill(); await stopped
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  await mongoose.connect(`mongodb://127.0.0.1:${port}/paid_recovery`, { retryWrites: false, serverSelectionTimeoutMS: 20000 })
  assert.equal((await mongoose.connection.db.admin().command({ hello: 1 })).setName, undefined)
  const { load } = await createLoader({ '@server/dbConnect': { __esModule: true, default: async () => mongoose.connection } })
  const billing = load('server/aiBilling.js')
  const chat = load('server/aiChatCompletion.js')
  const Users = load('models/Users.js').default
  const AiUsage = load('models/AiUsage.js').default
  const Payments = load('models/Payments.js').default
  let counter = 0
  const owner = async () => {
    const user = await Users.create({ balance: 20, bonusBalance: 0.4, walletSources: [{ paymentId: 'synthetic-bank', amountKopecks: 1960 }], email: `paid${++counter}@synthetic.invalid`, phone: `synthetic-${counter}` })
    return String(user._id)
  }
  const reserve = (tenantId, operationId) => billing.reservePlatformAiUsage({ tenantId, operationId, feature: 'event_draft' })
  const journal = (tenantId, operationId) => AiUsage.findOne({ tenantId, operationId }).lean()
  const wallet = (tenantId) => Users.collection.findOne({ _id: new mongoose.Types.ObjectId(tenantId) })
  const args = (usage) => ({ tenantId: String(usage.tenantId), usageId: usage._id, operationId: usage.operationId, confirmedNoCharge: true, evidence: 'Управляемое исполнение остановлено до отправки, расхода нет' })
  const isHold = (update) => Object.entries(update.$set || {}).some(([key, value]) => key.startsWith('aiUsageWallet.') && value.stage === 'reserved')
  const assertRestored = async (tenantId, operationId) => {
    const usage = await journal(tenantId, operationId), user = await wallet(tenantId)
    assert.equal(usage.status, 'failed')
    assert.equal(usage.chargedKopecks, 0)
    assert.equal(user.balance, 20)
    assert.equal(user.bonusBalance, 0.4)
    assert.deepEqual(user.walletSources, [{ paymentId: 'synthetic-bank', amountKopecks: 1960 }])
    assert.equal(user.aiUsageWallet[String(usage._id)].stage, 'failed')
    assert.equal(await Payments.countDocuments({ tenantId }), 0)
    await assert.rejects(billing.markPlatformAiDispatched({ tenantId, operationId, usageId: usage._id }), { code: 'AI_OPERATION_INTERRUPTED' })
    return usage
  }

  await t.test('потеря подтверждения записи удержания до активации; две сверки возвращают точные источники', async () => {
    const tenantId = await owner(), operationId = 'lost-hold-ack'
    const original = Users.collection.updateOne
    Users.collection.updateOne = async function (filter, update, ...rest) {
      const result = await original.call(this, filter, update, ...rest)
      if (result.matchedCount && isHold(update)) throw new Error('CONTROLLED_LOST_ACK')
      return result
    }
    try { await assert.rejects(reserve(tenantId, operationId), /CONTROLLED_LOST_ACK/) }
    finally { Users.collection.updateOne = original }
    const usage = await journal(tenantId, operationId)
    assert.equal(usage.status, 'reserving')
    assert.equal((await wallet(tenantId)).balance, 19)
    assert.equal((await wallet(tenantId)).bonusBalance, 0)
    await billing.reconcilePlatformAiUsage(args(usage))
    await billing.reconcilePlatformAiUsage(args(usage))
    await assertRestored(tenantId, operationId)
  })

  for (const phase of ['before', 'after']) {
    await t.test(`сверка дважды ${phase === 'before' ? 'до CAS удержания' : 'после CAS до активации'}, затем продолжение старого исполнителя`, async () => {
      const tenantId = await owner(), operationId = `pause-${phase}`
      const pause = barrier(), original = Users.collection.updateOne
      const originalFetch = global.fetch, originalKey = process.env.AITUNNEL_KEY
      process.env.AITUNNEL_KEY = 'synthetic-key'
      let sends = 0
      global.fetch = async () => { sends++; throw new Error('Отправка запрещена после сверки') }
      let intercepted = false
      Users.collection.updateOne = async function (filter, update, ...rest) {
        if (isHold(update) && !intercepted) {
          intercepted = true
          if (phase === 'before') await pause.stop()
          const result = await original.call(this, filter, update, ...rest)
          if (phase === 'after') await pause.stop()
          return result
        }
        return original.call(this, filter, update, ...rest)
      }
      const pending = chat.requestAiChatCompletion({ settings: { tenantId, aiAnalysisProvider: 'artistcrm' }, messages: [], operationId, feature: 'event_draft' })
      const rejected = assert.rejects(pending, { code: 'AI_OPERATION_INTERRUPTED' })
      try {
        await pause.reached
        const usage = await journal(tenantId, operationId)
        assert.equal(usage.status, 'reserving')
        assert.equal((await wallet(tenantId)).balance, phase === 'before' ? 20 : 19)
        await billing.reconcilePlatformAiUsage(args(usage))
        await billing.reconcilePlatformAiUsage(args(usage))
        await assertRestored(tenantId, operationId)
      } finally {
        pause.resume()
        try { await rejected }
        finally {
          Users.collection.updateOne = original
          global.fetch = originalFetch
          if (originalKey === undefined) delete process.env.AITUNNEL_KEY
          else process.env.AITUNNEL_KEY = originalKey
        }
      }
      assert.equal(sends, 0)
      await assertRestored(tenantId, operationId)
    })
  }

  for (const phase of ['before', 'after']) {
    await t.test(`отдельный процесс приостановлен ${phase === 'before' ? 'до' : 'после'} CAS; сверка из другого процесса запрещает отправку`, async () => {
      const tenantId = await owner(), operationId = `process-${phase}`
      const script = `const mongoose = require('mongoose'); const {createLoader} = require('./tests/server/loadWithAliases.cjs');
        (async () => {
          await mongoose.connect(process.argv[1], {retryWrites:false});
          const {load} = await createLoader({'@server/dbConnect':{__esModule:true,default:async()=>mongoose.connection}});
          const Users = load('models/Users.js').default;
          const original = Users.collection.updateOne; let paused = false, sends = 0;
          const stop = async () => { const resumed = new Promise(resolve => process.once('message', resolve)); process.send({paused:true}); await resumed };
          Users.collection.updateOne = async function(filter, update, ...rest) {
            if (!paused && Object.entries(update.$set || {}).some(([key,value]) => key.startsWith('aiUsageWallet.') && value.stage === 'reserved')) {
              paused = true;
              if (process.argv[4] === 'before') await stop();
              const result = await original.call(this, filter, update, ...rest);
              if (process.argv[4] === 'after') await stop();
              return result;
            }
            return original.call(this, filter, update, ...rest);
          };
          process.env.AITUNNEL_KEY = 'synthetic-key';
          global.fetch = async () => { sends++; throw Error('Запрещённая отправка') };
          try {
            await load('server/aiChatCompletion.js').requestAiChatCompletion({settings:{tenantId:process.argv[2],aiAnalysisProvider:'artistcrm'},messages:[],feature:'event_draft',operationId:process.argv[3]});
            process.send({unexpectedSuccess:true,sends});
          } catch(error) { process.send({code:error.code,message:error.message,sends}); }
          await mongoose.disconnect(); process.disconnect();
        })().catch(error=>{console.error(error);process.exit(1)})`
      const child = spawn(process.execPath, ['-e', script, `mongodb://127.0.0.1:${port}/paid_recovery`, tenantId, operationId, phase], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
      let stderr = ''
      child.stderr.on('data', (data) => { stderr += data })
      const closed = once(child, 'close')
      try {
        const [message] = await Promise.race([once(child, 'message'), closed.then(() => { throw new Error(stderr || 'Процесс не достиг барьера') })])
        assert.equal(message.paused, true)
        const usage = await journal(tenantId, operationId)
        assert.equal(usage.status, 'reserving')
        assert.equal((await wallet(tenantId)).balance, phase === 'before' ? 20 : 19)
        await billing.reconcilePlatformAiUsage(args(usage))
        await billing.reconcilePlatformAiUsage(args(usage))
        await assertRestored(tenantId, operationId)
        const result = once(child, 'message')
        child.send('resume')
        const [outcome] = await result
        assert.equal(outcome.code, 'AI_OPERATION_INTERRUPTED', JSON.stringify(outcome))
        assert.equal(outcome.sends, 0)
        assert.equal((await closed)[0], 0, stderr)
        await assertRestored(tenantId, operationId)
      } finally {
        if (child.exitCode === null && child.signalCode === null) { child.kill('SIGKILL'); await closed }
      }
    })
  }

  await t.test('сбой между терминальным отказом журнала и возвратом; повтор доводит возврат один раз', async () => {
    const tenantId = await owner(), operationId = 'refund-crash'
    const r = await reserve(tenantId, operationId)
    const usage = await journal(tenantId, operationId)
    const original = Users.collection.updateOne
    Users.collection.updateOne = async function (filter, update, ...rest) {
      if (Object.entries(update.$set || {}).some(([key, value]) => key.startsWith('aiUsageWallet.') && value.stage === 'failed')) throw new Error('REFUND_CRASH')
      return original.call(this, filter, update, ...rest)
    }
    try { await assert.rejects(billing.reconcilePlatformAiUsage(args(usage)), /REFUND_CRASH/) }
    finally { Users.collection.updateOne = original }
    assert.equal((await journal(tenantId, operationId)).status, 'failed')
    assert.equal((await wallet(tenantId)).balance, 19)
    await assert.rejects(billing.markPlatformAiDispatched(r), { code: 'AI_OPERATION_INTERRUPTED' })
    await Promise.all([billing.reconcilePlatformAiUsage(args(usage)), billing.reconcilePlatformAiUsage(args(usage))])
    await assertRestored(tenantId, operationId)
  })

  await t.test('сбой до отметки отсутствующего удержания; позднее удержание возвращается повтором', async () => {
    const tenantId = await owner(), operationId = 'missing-marker-crash'
    const pause = barrier(), original = Users.collection.updateOne
    let held = false, crashed = false
    Users.collection.updateOne = async function (filter, update, ...rest) {
      if (isHold(update) && !held) { held = true; await pause.stop() }
      if (!crashed && Object.entries(update.$set || {}).some(([key, value]) => key.startsWith('aiUsageWallet.') && value.stage === 'failed')) {
        crashed = true
        throw new Error('MARKER_CRASH')
      }
      return original.call(this, filter, update, ...rest)
    }
    const rejected = assert.rejects(reserve(tenantId, operationId), { code: 'AI_OPERATION_INTERRUPTED' })
    let usage
    try {
      await pause.reached
      usage = await journal(tenantId, operationId)
      await assert.rejects(billing.reconcilePlatformAiUsage(args(usage)), /MARKER_CRASH/)
      assert.equal((await journal(tenantId, operationId)).status, 'failed')
      assert.equal((await wallet(tenantId)).balance, 20)
    } finally { pause.resume(); try { await rejected } finally { Users.collection.updateOne = original } }
    assert.equal((await wallet(tenantId)).balance, 19)
    await billing.reconcilePlatformAiUsage(args(usage))
    await billing.reconcilePlatformAiUsage(args(usage))
    await assertRestored(tenantId, operationId)
  })

  await t.test('потеря подтверждения возврата не зачисляет второй раз', async () => {
    const tenantId = await owner(), operationId = 'lost-refund-ack'
    await reserve(tenantId, operationId)
    const usage = await journal(tenantId, operationId), original = Users.collection.updateOne
    Users.collection.updateOne = async function (filter, update, ...rest) {
      const result = await original.call(this, filter, update, ...rest)
      if (result.matchedCount && Object.entries(update.$set || {}).some(([key, value]) => key.startsWith('aiUsageWallet.') && value.stage === 'failed')) throw new Error('REFUND_ACK_LOST')
      return result
    }
    try { await assert.rejects(billing.reconcilePlatformAiUsage(args(usage)), /REFUND_ACK_LOST/) }
    finally { Users.collection.updateOne = original }
    await assertRestored(tenantId, operationId)
    await billing.reconcilePlatformAiUsage(args(usage))
    await assertRestored(tenantId, operationId)
  })

  await t.test('устаревшая сверка reserving проигрывает активации и отправке', async () => {
    const tenantId = await owner(), operationId = 'activation-wins'
    const holdPause = barrier(), reconcilePause = barrier()
    const originalWallet = Users.collection.updateOne, originalUsage = AiUsage.updateOne
    Users.collection.updateOne = async function (filter, update, ...rest) {
      const result = await originalWallet.call(this, filter, update, ...rest)
      if (isHold(update)) await holdPause.stop()
      return result
    }
    const pending = reserve(tenantId, operationId)
    try {
      await holdPause.reached
      const usage = await journal(tenantId, operationId)
      let paused = false
      AiUsage.updateOne = async function (filter, ...rest) {
        if (!paused) { paused = true; await reconcilePause.stop() }
        return originalUsage.call(this, filter, ...rest)
      }
      const checking = billing.reconcilePlatformAiUsage(args(usage))
      await reconcilePause.reached
      holdPause.resume()
      const r = await pending
      await billing.markPlatformAiDispatched(r)
      reconcilePause.resume()
      await checking
      assert.equal((await journal(tenantId, operationId)).status, 'dispatching')
      assert.equal((await wallet(tenantId)).balance, 19)
      assert.equal((await wallet(tenantId)).aiUsageWallet[String(usage._id)].stage, 'reserved')
      assert.equal(await Payments.countDocuments({ tenantId }), 0)
    } finally { holdPause.resume(); reconcilePause.resume(); Users.collection.updateOne = originalWallet; AiUsage.updateOne = originalUsage }
  })

  await t.test('завершённый платный кошелёк не возвращается повторной сверкой', async () => {
    const tenantId = await owner(), operationId = 'already-settled'
    const r = await reserve(tenantId, operationId)
    await billing.markPlatformAiDispatched(r)
    await billing.settlePlatformAiUsage(r, { cost_rub: 1 })
    const usage = await journal(tenantId, operationId), before = await wallet(tenantId)
    await billing.reconcilePlatformAiUsage(args(usage))
    await billing.reconcilePlatformAiUsage(args(usage))
    const after = await wallet(tenantId)
    assert.equal(after.balance, 18.5)
    assert.equal(after.bonusBalance, before.bonusBalance)
    assert.deepEqual(after.walletSources, before.walletSources)
    assert.deepEqual(after.aiUsageWallet, before.aiUsageWallet)
    assert.equal((await journal(tenantId, operationId)).status, 'succeeded')
    assert.equal(await Payments.countDocuments({ tenantId }), 1)
  })

  await t.test('устаревший отказ недостаточного баланса не перезаписывает сверку', async () => {
    const tenantId = await owner(), operationId = 'insufficient-late'
    await Users.collection.updateOne({ _id: new mongoose.Types.ObjectId(tenantId) }, { $set: { balance: 0.4, walletSources: [] } })
    const pause = barrier(), original = AiUsage.findOneAndUpdate
    AiUsage.findOneAndUpdate = async function (filter, update, ...rest) {
      if (update.errorCode === 'AI_BALANCE_INSUFFICIENT') await pause.stop()
      return original.call(this, filter, update, ...rest)
    }
    const pending = reserve(tenantId, operationId)
    const rejected = assert.rejects(pending, { code: 'AI_OPERATION_INTERRUPTED' })
    try {
      await pause.reached
      const usage = await journal(tenantId, operationId)
      await billing.reconcilePlatformAiUsage(args(usage))
      await billing.reconcilePlatformAiUsage(args(usage))
    } finally { pause.resume(); try { await rejected } finally { AiUsage.findOneAndUpdate = original } }
    const usage = await journal(tenantId, operationId), user = await wallet(tenantId)
    assert.equal(usage.status, 'failed')
    assert.equal(usage.errorCode, 'AI_RECONCILED_NO_CHARGE')
    assert.equal(user.balance, 0.4)
    assert.equal(user.bonusBalance, 0.4)
    assert.deepEqual(user.walletSources, [])
    assert.equal(user.aiUsageWallet[String(usage._id)].stage, 'failed')
    assert.equal(await Payments.countDocuments({ tenantId }), 0)
  })

  await t.test('старые записи без версии не восстанавливаются; точная идентичность обязательна', async () => {
    const tenantId = await owner(), other = await owner()
    const r = await reserve(tenantId, 'identity')
    const usage = await journal(tenantId, 'identity'), heldWallet = await wallet(tenantId)
    await assert.rejects(billing.reconcilePlatformAiUsage({ ...args(usage), tenantId: other }), /не найдена/)
    await assert.rejects(billing.reconcilePlatformAiUsage({ ...args(usage), operationId: 'wrong' }), /не найдена/)
    await AiUsage.collection.updateOne({ _id: usage._id }, { $unset: { walletProtocol: '' } })
    await assert.rejects(billing.reconcilePlatformAiUsage(args(usage)), /версии/)
    assert.equal((await wallet(tenantId)).balance, heldWallet.balance)
    assert.deepEqual((await wallet(tenantId)).aiUsageWallet, heldWallet.aiUsageWallet)
    await billing.markPlatformAiDispatched(r)
    await billing.settlePlatformAiUsage(r, { cost_rub: 1 })
    const settled = await wallet(tenantId)
    // Завершённый кошелёк не возвращается повторной сверкой.
    await assert.rejects(billing.reconcilePlatformAiUsage(args(usage)), /версии/)
    assert.equal((await wallet(tenantId)).balance, settled.balance)
  })
})
