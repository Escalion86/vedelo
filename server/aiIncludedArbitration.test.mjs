import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { once } from 'node:events'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
const { MongoClient } = createRequire(import.meta.url)('mongoose').mongo
import { acquireIncludedReservation, releaseIncludedReservation } from './aiIncludedArbitration.mjs'

const binary = process.env.MONGOD_BINARY || 'mongod'
const available = spawnSync(binary, ['--version'], { stdio: 'ignore' }).status === 0

test('арбитраж из разных процессов и защита от устаревшего освобождения', { skip: available ? false : 'mongod unavailable', timeout: 60000 }, async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'vedelo-arbitration-'))
  const server = net.createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const port = server.address().port
  await new Promise((resolve) => server.close(resolve))
  const mongo = spawn(binary, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port)], { stdio: 'ignore' })
  t.after(async () => {
    if (mongo.exitCode === null && mongo.signalCode === null) {
      const stopped = once(mongo, 'exit')
      mongo.kill()
      await stopped
    }
    await rm(dir, { recursive: true, force: true, maxRetries: 5 })
  })
  const uri = `mongodb://127.0.0.1:${port}/vedelo_arbitration?retryWrites=false`
  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 10000 })
  t.after(() => client.close())
  await client.connect()
  const db = client.db()
  assert.equal((await db.admin().command({ hello: 1 })).setName, undefined)
  const moduleUrl = new URL('./aiIncludedArbitration.mjs', import.meta.url).href
  const script = `import {createRequire} from 'node:module'; const {MongoClient}=createRequire(import.meta.url)('mongoose').mongo; import {acquireIncludedReservation} from ${JSON.stringify(moduleUrl)}; const c=new MongoClient(process.argv[1]); await c.connect(); const r=await acquireIncludedReservation(c.db().collection('reservations'),{tenantId:'tenant-a',month:'2026-12',operationId:process.argv[2]}); console.log(JSON.stringify(r)); await c.close()`
  const run = (id) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, uri, id], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'pipe'] })
    let out = '', err = ''
    child.stdout.on('data', (data) => { out += data })
    child.stderr.on('data', (data) => { err += data })
    child.on('error', reject)
    child.on('close', (code) => code === 0 ? resolve(JSON.parse(out)) : reject(new Error(err)))
  })
  const results = await Promise.all([run('one'), run('two')])
  assert.equal(results.filter(Boolean).length, 1)
  const winner = results.find(Boolean)
  const collection = db.collection('reservations')
  assert.ok(await acquireIncludedReservation(collection, { tenantId: 'tenant-b', month: '2026-12', operationId: 'other' }))
  assert.ok(await acquireIncludedReservation(collection, { tenantId: 'tenant-a', month: '2027-01', operationId: 'other' }))
  assert.equal(await releaseIncludedReservation(collection, { ...winner, token: 'stale' }), false)
  assert.equal(await releaseIncludedReservation(collection, winner), true)
  const next = await acquireIncludedReservation(collection, { tenantId: 'tenant-a', month: '2026-12', operationId: 'next' })
  assert.ok(next)
  assert.equal(await releaseIncludedReservation(collection, winner), false)
  assert.equal(await acquireIncludedReservation(collection, { tenantId: 'tenant-a', month: '2026-12', operationId: 'third' }), null)
})
