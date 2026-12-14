import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import mongoose from 'mongoose'
import { provisionLine } from './line.mjs'

function line() {
  const tenantId = new mongoose.Types.ObjectId()
  return {
    _id: new mongoose.Types.ObjectId(),
    tenantId,
    userId: tenantId,
    enabled: true,
    did: '70000000001',
    callerId: '70000000001',
    mobile: '70000000002',
    displayMode: 'company',
    lineKey: 'a'.repeat(32),
    approvedKey: '',
  }
}

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), 'vedelo-one-line-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const row = line()
  const checks = []
  const collection = {
    async findOne(filter) {
      assert.deepEqual(filter, {
        tenantId: row.tenantId,
        userId: row.userId,
        enabled: true,
      })
      return { ...row }
    },
    async updateOne(filter, update) {
      const { approvedKey: _, ...original } = row
      if (filter.lineKey !== row.lineKey) return { matchedCount: 0 }
      assert.deepEqual(filter, original)
      assert.deepEqual(update.$set, { approvedKey: row.lineKey })
      row.approvedKey = update.$set.approvedKey
      return { matchedCount: 1 }
    },
  }
  const run = (action, opts = {}) =>
    provisionLine({
      collection,
      owner: String(row.tenantId),
      action,
      dir: join(dir, 'route'),
      env: { CALL_COACH_ARI_CHANNEL_PREFIX: 'PJSIP/novofon-in-' },
      check: async (env) => {
        checks.push(env.CALL_COACH_ARI_CHANNEL_PREFIX)
        return { errors: [] }
      },
      ...opts,
    })
  return { run, row, checks, dir: join(dir, 'route') }
}

test('Одобрение только для версии маршрута, установленной для данного владельца', async (t) => {
  const { run, row, checks } = await fixture(t)
  await run('prepare')
  assert.equal(row.approvedKey, '')
  await assert.rejects(run('prepare'), { code: 'EEXIST' })
  await assert.rejects(run('approve', { owner: { $ne: '' } }))
  await assert.rejects(
    run('approve', { collection: { findOne: async () => line() } })
  )
  assert.equal(row.approvedKey, '')
  assert.deepEqual(checks, [])
  const message = await run('approve')
  assert.deepEqual(checks, [
    'PJSIP/novofon-in-',
    'PJSIP/novofon-out-' + row.did + '-',
  ])
  assert.equal(row.approvedKey, row.lineKey)
  assert.ok(!message.includes(row.mobile) && !message.includes(row.lineKey))
})

test('Сбой проверки, смена ключа и несовпадающие файлы не дают одобрить линию', async (t) => {
  const { run, row, dir } = await fixture(t)
  await run('prepare')
  await assert.rejects(
    run('approve', { check: async () => ({ errors: ['offline'] }) }),
    /АТС/
  )
  await assert.rejects(
    run('approve', {
      check: async () => {
        row.lineKey = 'b'.repeat(32)
        return { errors: [] }
      },
    }),
    /изменилась/
  )
  await assert.rejects(run('approve'), /Файлы/)
  row.lineKey = 'a'.repeat(32)
  await appendFile(join(dir, 'pjsip.conf'), '\n[unexpected]\n')
  await assert.rejects(run('approve'), /Файлы/)
  assert.equal(row.approvedKey, '')
})
