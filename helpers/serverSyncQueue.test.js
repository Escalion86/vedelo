import test from 'node:test'
import assert from 'node:assert/strict'

import {
  appendServerSyncQueueItem,
  createServerSyncQueueItem,
  getReadyServerSyncQueueItems,
  getServerSyncQueueSummary,
  getUnassignedServerSyncRows,
  LEGACY_SYNC_WARNING_KEY,
  markServerSyncQueueItemFailed,
  markServerSyncQueueItemSyncing,
  removeSyncedServerSyncQueueItems,
  SERVER_SYNC_FLUSH_LOCK,
  SERVER_SYNC_QUEUE_KEY,
  updateServerSyncQueueItem,
  warnAboutUnassignedServerSyncItems,
} from './serverSyncQueue.js'

test('queue refuses a write when storage fails or the pending queue is full', () => {
  const previousWindow = globalThis.window
  let stored = '[]'
  globalThis.window = {
    localStorage: {
      getItem: () => stored,
      setItem: () => {
        throw new Error('QuotaExceededError')
      },
    },
    dispatchEvent: () => {},
  }
  try {
    assert.throws(
      () => appendServerSyncQueueItem({ id: 'new' }),
      /QuotaExceededError/
    )
    stored = JSON.stringify([{ id: 'existing', ownerKey: 'fixture', status: 'pending' }])
    assert.throws(
      () => updateServerSyncQueueItem('existing', markServerSyncQueueItemSyncing, 'fixture'),
      /QuotaExceededError/
    )
    assert.equal(JSON.parse(stored)[0].status, 'pending')
    stored = '{broken'
    assert.throws(() => appendServerSyncQueueItem({ id: 'new' }), SyntaxError)
    assert.equal(stored, '{broken')
    stored = JSON.stringify(
      Array.from({ length: 500 }, (_, index) => ({
        id: `old-${index}`,
        status: 'pending',
      }))
    )
    globalThis.window.localStorage.setItem = (_, value) => {
      stored = value
    }
    assert.throws(
      () => appendServerSyncQueueItem({ id: 'new' }),
      /SERVER_SYNC_QUEUE_FULL/
    )
    assert.equal(JSON.parse(stored).length, 500)
    assert.equal(JSON.parse(stored)[0].id, 'old-0')
  } finally {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  }
})

test('createServerSyncQueueItem adds sync metadata to queued write', () => {
  const item = createServerSyncQueueItem(
    {
      id: 'queue-1',
      url: '/api/events',
      method: 'POST',
      body: '{"title":"Lead"}',
      headers: { 'Content-Type': 'application/json' },
    },
    '2026-06-22T10:00:00.000Z'
  )

  assert.equal(item.status, 'pending')
  assert.equal(item.attempts, 0)
  assert.equal(item.createdAt, '2026-06-22T10:00:00.000Z')
  assert.equal(item.updatedAt, '2026-06-22T10:00:00.000Z')
  assert.equal(item.nextRetryAt, null)
  assert.equal(item.lastError, '')
})

test('getServerSyncQueueSummary counts statuses and ready items', () => {
  const queue = [
    { id: 'pending', status: 'pending' },
    {
      id: 'failed-ready',
      status: 'failed',
      nextRetryAt: '2026-06-22T09:59:00.000Z',
    },
    {
      id: 'failed-waiting',
      status: 'failed',
      nextRetryAt: '2026-06-22T10:01:00.000Z',
    },
    { id: 'conflict', status: 'conflict' },
    { id: 'syncing', status: 'syncing' },
  ]

  const summary = getServerSyncQueueSummary(queue, '2026-06-22T10:00:00.000Z')

  assert.equal(summary.total, 5)
  assert.equal(summary.pending, 1)
  assert.equal(summary.failed, 2)
  assert.equal(summary.conflict, 1)
  assert.equal(summary.syncing, 1)
  assert.equal(summary.ready, 2)
  assert.equal(summary.waitingRetry, 1)
})

test('markServerSyncQueueItemFailed increments attempts and schedules backoff', () => {
  const firstFailure = markServerSyncQueueItemFailed(
    { id: 'queue-1', attempts: 0 },
    'NetworkError',
    '2026-06-22T10:00:00.000Z'
  )
  const secondFailure = markServerSyncQueueItemFailed(
    firstFailure,
    'NetworkError again',
    '2026-06-22T10:00:05.000Z'
  )

  assert.equal(firstFailure.status, 'failed')
  assert.equal(firstFailure.attempts, 1)
  assert.equal(firstFailure.lastError, 'NetworkError')
  assert.equal(firstFailure.nextRetryAt, '2026-06-22T10:00:05.000Z')
  assert.equal(secondFailure.attempts, 2)
  assert.equal(secondFailure.nextRetryAt, '2026-06-22T10:00:35.000Z')
})

test('getReadyServerSyncQueueItems excludes conflicts and failed items before retry time', () => {
  const queue = [
    { id: 'pending', status: 'pending' },
    {
      id: 'failed-waiting',
      status: 'failed',
      nextRetryAt: '2026-06-22T10:01:00.000Z',
    },
    {
      id: 'failed-ready',
      status: 'failed',
      nextRetryAt: '2026-06-22T09:59:00.000Z',
    },
    { id: 'conflict', status: 'conflict' },
  ]

  const ready = getReadyServerSyncQueueItems(queue, '2026-06-22T10:00:00.000Z')

  assert.deepEqual(
    ready.map((item) => item.id),
    ['pending', 'failed-ready']
  )
})

test('removeSyncedServerSyncQueueItems drops synced writes and resets stale syncing writes', () => {
  const queue = [
    { id: 'synced', status: 'synced' },
    { id: 'syncing', status: 'syncing', attempts: 1 },
    { id: 'pending', status: 'pending' },
  ]

  const cleaned = removeSyncedServerSyncQueueItems(
    queue,
    '2026-06-22T10:00:00.000Z'
  )

  assert.deepEqual(
    cleaned.map((item) => item.id),
    ['syncing', 'pending']
  )
  assert.equal(cleaned[0].status, 'pending')
  assert.equal(cleaned[0].updatedAt, '2026-06-22T10:00:00.000Z')
})

test('markServerSyncQueueItemSyncing updates only transient status metadata', () => {
  const item = markServerSyncQueueItemSyncing(
    { id: 'queue-1', status: 'failed', attempts: 2 },
    '2026-06-22T10:00:00.000Z'
  )

  assert.equal(item.status, 'syncing')
  assert.equal(item.attempts, 2)
  assert.equal(item.updatedAt, '2026-06-22T10:00:00.000Z')
})

const legacyRecord = {
  id: 'local-example-id',
  createdAt: '2026-06-22T10:00:00.000Z',
  method: 'PUT',
  url: '/api/events/aaaaaaaaaaaaaaaaaaaaaaaa?hidden=address',
  body: 'fixture-body',
  headers: { example: 'fixture-header' },
  lastError: 'fixture-error',
}
const idlessRecord = { method: 'constructor', url: 'https://example.invalid/api/clients', createdAt: 'unknown' }
const otherRows = [
  { id: 'row-a', ownerKey: 'active-example', status: 'pending' },
  { id: 'row-b', ownerKey: 'different-example', status: 'syncing' },
]

function mockStorage(t, rows) {
  const savedWindow = globalThis.window
  const savedNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  const storage = new Map([[SERVER_SYNC_QUEUE_KEY, JSON.stringify(rows)]])
  const events = []
  const locks = []
  const localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  }
  globalThis.window = { localStorage, dispatchEvent: (event) => events.push(event) }
  const navigator = { locks: { request: async (name, options, callback) => {
    locks.push(name)
    return (callback ?? options)({ name })
  } } }
  Object.defineProperty(globalThis, 'navigator', { value: navigator, configurable: true })
  t.after(() => {
    if (savedWindow === undefined) delete globalThis.window
    else globalThis.window = savedWindow
    Object.defineProperty(globalThis, 'navigator', savedNavigator)
  })
  return {
    storage, events, locks, navigator, localStorage,
    read: () => JSON.parse(storage.get(SERVER_SYNC_QUEUE_KEY)),
    write: (items) => storage.set(SERVER_SYNC_QUEUE_KEY, JSON.stringify(items)),
  }
}

test('разбор показывает только разрешённые метаданные; удаляется ровно одна запись без идентификатора', async (t) => {
  const rows = [...otherRows, legacyRecord, idlessRecord]
  const { read, write, events, locks } = mockStorage(t, rows)
  const details = getUnassignedServerSyncRows(rows)
  assert.deepEqual(JSON.parse(JSON.stringify(details)), [
    { time: Date.parse(legacyRecord.createdAt), action: 'Изменение', category: 'workItems' },
    { time: null, action: 'Неизвестное действие', category: 'unknown' },
  ])
  const addedInOtherTab = { ...otherRows[1], id: 'later' }
  write([addedInOtherTab, idlessRecord, legacyRecord, ...otherRows])
  await details[1].remove(() => true)
  assert.deepEqual(read(), [addedInOtherTab, legacyRecord, ...otherRows])
  assert.deepEqual(events.map((event) => event.detail), [{ localRemoval: true }])
  assert.deepEqual(locks, [SERVER_SYNC_FLUSH_LOCK, 'artistcrm-server-sync-write'])
})

test('удаление отказывает при смене записи, привязке, пропаже или неоднозначности', async (t) => {
  const { read, write, events } = mockStorage(t, [legacyRecord])
  const [detail] = getUnassignedServerSyncRows([legacyRecord])
  for (const changed of [
    [{ ...legacyRecord, body: 'new-version' }],
    [{ ...legacyRecord, ownerKey: 'some-owner' }],
    [],
    [legacyRecord, { ...legacyRecord, body: 'other-record-with-same-id' }],
  ]) {
    write([...otherRows, ...changed])
    await assert.rejects(() => detail.remove(() => true), /SERVER_SYNC_ROW_CHANGED/)
    assert.deepEqual(read(), [...otherRows, ...changed])
  }
  const [ambiguous] = getUnassignedServerSyncRows([idlessRecord, idlessRecord])
  write([idlessRecord])
  await assert.rejects(() => ambiguous.remove(() => true), /SERVER_SYNC_ROW_AMBIGUOUS/)
  const [idless] = getUnassignedServerSyncRows([idlessRecord])
  write([idlessRecord, idlessRecord])
  await assert.rejects(() => idless.remove(() => true), /SERVER_SYNC_ROW_CHANGED/)
  assert.deepEqual(read(), [idlessRecord, idlessRecord])
  assert.deepEqual(events, [])
})

test('удаление ничего не меняет без разрешения, блокировки или рабочего хранилища', async (t) => {
  const rows = [legacyRecord, ...otherRows]
  const { storage, events, navigator, localStorage } = mockStorage(t, rows)
  const [detail] = getUnassignedServerSyncRows(rows)
  await assert.rejects(() => detail.remove(() => false), /SERVER_SYNC_REMOVE_FORBIDDEN/)
  const { request } = navigator.locks
  navigator.locks.request = async (_name, _options, callback) => callback(null)
  await assert.rejects(() => detail.remove(() => true), /SERVER_SYNC_LOCK_BUSY/)
  navigator.locks.request = undefined
  await assert.rejects(() => detail.remove(() => true), /SERVER_SYNC_LOCK_UNAVAILABLE/)
  navigator.locks.request = request
  localStorage.setItem = () => { throw new Error('test-write-error') }
  await assert.rejects(() => detail.remove(() => true), /test-write-error/)
  assert.equal(storage.get(SERVER_SYNC_QUEUE_KEY), JSON.stringify(rows))
  storage.set(SERVER_SYNC_QUEUE_KEY, '{broken')
  await assert.rejects(() => detail.remove(() => true), SyntaxError)
  assert.equal(storage.get(SERVER_SYNC_QUEUE_KEY), '{broken')
  localStorage.getItem = () => { throw new Error('test-read-error') }
  await assert.rejects(() => detail.remove(() => true), /test-read-error/)
  assert.deepEqual(events, [])
})

test('предупреждение не повторяется в памяти при отказе записи метки и не меняет очередь', async (t) => {
  const rows = [legacyRecord, ...otherRows]
  const { storage, localStorage, write, events } = mockStorage(t, rows)
  const attempts = []
  localStorage.setItem = (key, value) => {
    attempts.push({ key, value })
    throw new Error('test-write-error')
  }
  let warnings = 0
  const warn = () => warnAboutUnassignedServerSyncItems(() => warnings++, () => true)
  await warn()
  await warn()
  assert.equal(warnings, 1)
  assert.equal(storage.get(SERVER_SYNC_QUEUE_KEY), JSON.stringify(rows))
  write([...rows, idlessRecord])
  await warn()
  await warn()
  assert.equal(warnings, 2)
  assert.equal(storage.get(SERVER_SYNC_QUEUE_KEY), JSON.stringify([...rows, idlessRecord]))
  assert.equal(attempts.length, 2)
  for (const { key, value } of attempts) {
    assert.equal(key, LEGACY_SYNC_WARNING_KEY)
    assert.match(value, /^[a-f0-9]{64}$/)
  }
  assert.notEqual(attempts[0].value, attempts[1].value)
  assert.deepEqual(events, [])
})
