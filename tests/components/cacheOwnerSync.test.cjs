const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const React = require('react')
const { createRoot } = require('react-dom/client')
const { JSDOM } = require('jsdom')
const { QueryClient } = require('@tanstack/react-query')
const { loadBindings, transformSync } = require('next/dist/build/swc')
test('автономная очередь хранит владельца и не отправляется из чужого кабинета', async () => {
  await loadBindings()
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  const oldEvent = global.Event, oldCustomEvent = global.CustomEvent
  global.Event = dom.window.Event
  global.CustomEvent = dom.window.CustomEvent
  global.window = dom.window; global.document = dom.window.document
  const originalNavigator = Object.getOwnPropertyDescriptor(global, 'navigator')
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true })
  global.IS_REACT_ACT_ENVIRONMENT = true
  const oldFetch = global.fetch
  const requests = [], notices = [], noticeKeys = [], statuses = new Map()
  window.fetch = async (url, options) => { requests.push({ url, options }); return new Response('{}', { status: statuses.get(url) ?? 200 }) }
  global.fetch = (...args) => window.fetch(...args)
  const cache = new Map()
  const load = file => {
    if (cache.has(file)) return cache.get(file)
    const { code } = transformSync(fs.readFileSync(file, 'utf8'), { filename: file, jsc: { parser: { syntax: 'ecmascript' } }, module: { type: 'commonjs' } })
    const m = { exports: {} }
    new Function('require', 'module', 'exports', code)(id => id.startsWith('@helpers/') ? load('helpers/' + id.slice(9) + '.js') : require(id), m, m.exports)
    cache.set(file, m.exports); return m.exports
  }
  const useSync = load('helpers/useServerSync.js').default
  const queue = load('helpers/serverSyncQueue.js')
  const q = new QueryClient()
  const snackbar = Object.fromEntries(['warning', 'success', 'error'].map(name => [name, (text, options) => {
    notices.push(text)
    if (options?.key) noticeKeys.push(options.key)
  }]))
  function Harness({ ownerKey, disabled }) { useSync({ queryClient: q, ownerKey, serverSyncDisabled: disabled, snackbar }); return null }
  const root = createRoot(document.getElementById('root'))
  const settle = () => new Promise(resolve => setTimeout(resolve, 25))
  const render = async (ownerKey, disabled) => {
    await React.act(async () => root.render(React.createElement(Harness, { ownerKey, disabled })))
    await settle()
  }
  const legacyWarnings = () => notices.filter(text => text.includes('старых изменений') || text.includes('старые изменения'))
  try {
    await render('a', true)
    const response = await window.fetch('/api/events/one', { method: 'PUT', body: JSON.stringify({ status: 'draft' }) })
    assert.equal(response.status, 202)
    assert.equal(queue.readServerSyncQueue()[0].ownerKey, 'a')
    const activeId = queue.readServerSyncQueue()[0].id
    queue.appendServerSyncQueueItem({ id: activeId, url: '/api/events/legacy', method: 'PUT', body: '{}' })
    queue.appendServerSyncQueueItem({ id: 'older-synced', url: '/api/events/old', status: 'synced' })
    queue.appendServerSyncQueueItem({ id: 'other', ownerKey: 'b', status: 'syncing' })
    const preserved = queue.readServerSyncQueue().slice(1)
    await render(undefined, false)
    await render(null, false)
    await render('b', false)
    assert.equal(requests.length, 0)
    await render('a', false)
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, '/api/events/one')
    assert.deepEqual(queue.readServerSyncQueue(), preserved)
    window.dispatchEvent(new Event('online'))
    await render('b', false)
    assert.equal(legacyWarnings().length, 1, notices.join('\n'))
    assert.match(window.localStorage.getItem(queue.LEGACY_SYNC_WARNING_KEY), /^[a-f0-9]{64}$/)

    queue.appendServerSyncQueueItem({ url: '/api/events/no-id', body: 'fixture-only' })
    await settle()
    assert.equal(legacyWarnings().length, 2)
    assert.equal(new Set(noticeKeys).size, 2)
    const mixed = queue.readServerSyncQueue()
    window.localStorage.setItem(queue.SERVER_SYNC_QUEUE_KEY, JSON.stringify(mixed.toReversed()))
    window.dispatchEvent(new Event('online'))
    await render(undefined, false)
    assert.equal(legacyWarnings().length, 2)
    assert.equal(requests.length, 1)

    const errorUrl = '/api/events/failure'
    statuses.set(errorUrl, 502)
    queue.appendServerSyncQueueItem({ id: 'failure', ownerKey: 'a', url: errorUrl })
    await render('a', false)
    const failed = queue.readServerSyncQueue().find(item => item.id === 'failure')
    assert.equal(failed.status, 'failed')
    assert.equal(failed.attempts, 1)
    assert.ok(Date.parse(failed.nextRetryAt) > Date.now())
    assert.ok(notices.some(text => text.includes('Повторим позже')))
    statuses.set(errorUrl, 409)
    queue.updateServerSyncQueueItem('failure', (item) => ({ ...item, nextRetryAt: null }), 'a')
    await settle()
    assert.equal(queue.readServerSyncQueue().find(item => item.id === 'failure').status, 'conflict')
    assert.ok(notices.some(text => text.includes('Есть конфликт')))
    assert.equal(legacyWarnings().length, 2)
    assert.deepEqual(requests.map(({ url }) => url), ['/api/events/one', errorUrl, errorUrl])
    assert.deepEqual(queue.readServerSyncQueue().filter(item => item.id !== 'failure'), mixed.toReversed())
  } finally {
    await React.act(async () => root.unmount())
    q.clear(); dom.window.close(); global.fetch = oldFetch; global.Event = oldEvent; global.CustomEvent = oldCustomEvent
    delete global.window; delete global.document
    Object.defineProperty(global, 'navigator', originalNavigator)
  }
})
