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

test('регрессия: один остаток допускает один резерв и временный конфликт', { timeout: 60000 }, async (t) => {
  const binary = process.env.MONGOD_BINARY
  assert.ok(binary && path.isAbsolute(binary), 'задайте абсолютный MONGOD_BINARY')
  assert.equal(spawnSync(binary, ['--version'], { stdio: 'ignore' }).status, 0)
  const directory = await mkdtemp(path.join(os.tmpdir(), 'vedelo-ai-race-'))
  const listener = net.createServer().listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const port = listener.address().port
  await new Promise((resolve) => listener.close(resolve))
  const mongo = spawn(binary, ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' })
  t.after(async () => {
    if (mongo.exitCode === null && mongo.signalCode === null) {
      const stopped = once(mongo, 'exit')
      mongo.kill('SIGTERM')
      await stopped
    }
    await rm(directory, { recursive: true, force: true, maxRetries: 5 })
  })
  const mongoose = require('mongoose')
  const connect = async () => {
    if (mongoose.connection.readyState !== 1) await mongoose.connect(`mongodb://127.0.0.1:${port}`, {
      dbName: 'vedelo_ai_race', retryWrites: false, serverSelectionTimeoutMS: 20000,
    })
    return mongoose.connection
  }
  const { load } = await createLoader({ '@server/dbConnect': { __esModule: true, default: connect } })
  const billing = load('server/aiBilling.js')
  const { default: Users } = load('models/Users.js')
  const { default: Tariffs } = load('models/Tariffs.js')
  const { default: AiUsage } = load('models/AiUsage.js')
  await connect()
  try {
    const hello = await mongoose.connection.db.admin().command({ hello: 1 })
    assert.equal(hello.setName, undefined, 'нужен standalone')
    const tariff = await Tariffs.create({ title: 'Проверка', price: 1, allowAi: true, aiIncludedRubPerMonth: 1 })
    const user = await Users.create({ balance: 0, tariffId: tariff._id, email: 'race@vedelo.test', phone: '+79000000099' })
    const tenantId = String(user._id)
    await AiUsage.create({ tenantId, userId: tenantId, operationId: 'earlier', feature: 'event_draft', provider: 'aitunnel', source: 'platform', status: 'succeeded', coveredByTariff: true, providerCostMicrorubles: 900000 })
    const initial = await billing.getTenantAiIncludedState({ tenantId })
    assert.equal(initial.remainingRub, 0.1)
    const results = await Promise.allSettled(['parallel-a', 'parallel-b'].map((operationId) => billing.reservePlatformAiUsage({ tenantId, feature: 'event_draft', operationId })))
    const reservations = results.filter((r) => r.status === 'fulfilled').map((r) => r.value)
    assert.equal(reservations.length, 1)
    assert.equal(results.find((r) => r.status === 'rejected').reason.code, 'AI_INCLUDED_BUSY')
    const reservation = reservations[0]
    assert.ok(reservation.coveredByTariff && reservation.reserveKopecks === 0)
    const pending = await AiUsage.find({ tenantId, operationId: { $in: ['parallel-a', 'parallel-b'] } }).lean()
    assert.equal(pending.length, 1)
    assert.equal(pending[0].status, 'reserved')
    await Promise.all([0, 1].map(() => billing.settlePlatformAiUsage(reservation, { cost_rub: 0.1 })))
    const final = await billing.getTenantAiIncludedState({ tenantId })
    assert.equal(final.usedRub, 1)
    assert.equal(final.operations, 2)
    assert.equal((await Users.findById(tenantId).lean()).balance, 0)
    console.log(JSON.stringify({ standalone: true, reserved: pending.length, usedRub: final.usedRub, operations: final.operations }))
  } finally {
    await mongoose.connection.dropDatabase()
    await mongoose.connection.close()
  }
})
