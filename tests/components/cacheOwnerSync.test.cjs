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
  const requests = [], notices = []
  window.fetch = async (url, options) => { requests.push({ url, options }); return new Response('{}', { status: 200 }) }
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
  const snackbar = Object.fromEntries(['warning', 'success', 'error'].map(name => [name, text => notices.push(text)]))
  function Harness({ ownerKey, disabled }) { useSync({ queryClient: q, ownerKey, serverSyncDisabled: disabled, snackbar }); return null }
  const root = createRoot(document.getElementById('root'))
  const render = (ownerKey, disabled) => React.act(async () => { root.render(React.createElement(Harness, { ownerKey, disabled })); await new Promise(resolve => setTimeout(resolve, 20)) })
  try {
    await render('a', true)
    const response = await window.fetch('/api/events/one', { method: 'PUT', body: JSON.stringify({ status: 'draft' }) })
    assert.equal(response.status, 202)
    assert.equal(queue.readServerSyncQueue()[0].ownerKey, 'a')
    queue.appendServerSyncQueueItem({ id: 'legacy', url: '/api/events/legacy', method: 'PUT', body: '{}' })
    await render('b', false)
    assert.equal(requests.length, 0)
    await render('a', false)
    await new Promise(resolve => setTimeout(resolve, 50))
    assert.equal(requests.length, 1)
    assert.equal(requests[0].url, '/api/events/one')
    assert.ok(queue.readServerSyncQueue().some(item => item.id === 'legacy'))
    assert.ok(notices.some(text => text.includes('без владельца')))
  } finally {
    await React.act(async () => root.unmount())
    q.clear(); dom.window.close(); global.fetch = oldFetch; global.Event = oldEvent; global.CustomEvent = oldCustomEvent
    delete global.window; delete global.document
    Object.defineProperty(global, 'navigator', originalNavigator)
  }
})
