const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const React = require('react')
const { createRoot } = require('react-dom/client')
const { JSDOM } = require('jsdom')
const { useQueryClient, useQuery } = require('@tanstack/react-query')
const { loadBindings, transformSync } = require('next/dist/build/swc')

test('переход обновляет ранее полный журнал, включая [], один раз и без ручного GET', async () => {
  await loadBindings()
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  global.window = dom.window; global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const modules = new Map(), clients = new Set(), queries = new Set()
  let server = [], reads = 0, q, pending, payload
  const deferred = () => Promise.withResolvers()
  const load = file => {
    if (modules.has(file)) return modules.get(file)
    const { code } = transformSync(fs.readFileSync(file, 'utf8'), { filename: file, jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } }, module: { type: 'commonjs' } })
    const m = { exports: {} }
    const resolve = id => {
      if (id.endsWith('/apiClient') || id === './apiClient') return { apiJson: async () => { reads++; if (pending) return pending.promise; return payload ?? { success: true, data: server } } }
      if (id.startsWith('@state/')) return load('state/' + id.slice(7) + '.js')
      if (id.startsWith('@helpers/')) return load('helpers/' + id.slice(9) + '.js')
      if (id.startsWith('./')) return load('helpers/' + id.slice(2) + '.js')
      return require(id)
    }
    new Function('require', 'module', 'exports', code)(resolve, m, m.exports)
    modules.set(file, m.exports); return m.exports
  }
  const Boundary = load('components/CabinetStateBoundary.js').default
  function Probe() {
    q = useQueryClient(); clients.add(q)
    const { data } = useQuery({ queryKey: ['transactions', { scope: 'list' }], queryFn: async () => { throw new Error('Проба не читает журнал вручную') }, enabled: false })
    for (const query of q.getQueryCache().getAll()) queries.add(query)
    return React.createElement('span', null, JSON.stringify(data))
  }
  const root = createRoot(document.getElementById('root'))
  const render = async (page, transactions = []) => React.act(async () => {
    root.render(React.createElement(Boundary, { initial: { page, loggedUser: { _id: 'owner' }, transactionsComplete: true, transactions } }, React.createElement(Probe)))
    await new Promise(resolve => setTimeout(resolve, 30))
  })
  try {
    await render('clients'); assert.equal(reads, 0)
    server = [{ _id: 'payment', amount: 852 }]
    await render('transactions'); await React.act(async () => new Promise(resolve => setTimeout(resolve, 30)))
    assert.deepEqual(q.getQueryData(['transactions', { scope: 'list' }]), server)
    assert.equal(reads, 1)
    await render('transactions', [{ _id: 'old', amount: 1 }]); assert.equal(reads, 1)
    await render('clients'); server = []
    await render('transactions'); await React.act(async () => new Promise(resolve => setTimeout(resolve, 30)))
    assert.deepEqual(q.getQueryData(['transactions', { scope: 'list' }]), [])
    assert.equal(reads, 2)
    await render('transactions'); assert.equal(reads, 2)
    const key = ['transactions', { scope: 'list' }]
    q.setDefaultOptions({ queries: { retry: false, gcTime: Infinity } })
    const local = [{ _id: 'payment', amount: 999 }]
    await render('clients'); pending = deferred()
    await render('transactions'); assert.equal(reads, 3)
    await React.act(async () => q.setQueryData(key, local))
    await React.act(async () => { pending.resolve({ success: true, data: [{ _id: 'payment', amount: 1 }] }); await new Promise(r => setTimeout(r, 30)) })
    assert.deepEqual(q.getQueryData(key), local, 'Позднее чтение не отменяет более новую запись')
    pending = undefined
    for (const partial of [{ complete: false }, { transactionsComplete: false }, { meta: { hasMore: true } }, { meta: { complete: false } }, { success: false }]) {
      await render('clients'); payload = { data: [], ...partial }
      await render('transactions'); await React.act(async () => new Promise(r => setTimeout(r, 30)))
      assert.deepEqual(q.getQueryData(key), local, 'Неполный ответ не заменяет полный журнал')
      assert.equal(q.getQueryState(key).status, 'error')
    }
    payload = undefined
    // Настоящая смена Provider, старое чтение ещё не завершено.
    await render('clients'); pending = deferred(); await render('transactions')
    const old = q, finishOld = pending
    await React.act(async () => {
      root.render(React.createElement(Boundary, { initial: { page: 'transactions', loggedUser: { _id: 'other' }, transactionsComplete: true, transactions: [{ _id: 'other-payment', amount: 7 }] } }, React.createElement(Probe)))
      await new Promise(r => setTimeout(r, 30))
    })
    assert.notEqual(q, old)
    await React.act(async () => { finishOld.resolve({ success: true, data: local }); await new Promise(r => setTimeout(r, 30)) })
    assert.deepEqual(q.getQueryData(key), [{ _id: 'other-payment', amount: 7 }])
    assert.equal(old.getQueryCache().getAll().length, 0)
  } finally {
    await React.act(async () => root.unmount())
    for (const client of clients) client.clear()
    await new Promise(resolve => setTimeout(resolve, 10))
    for (const query of queries) query.destroy()
    dom.window.close(); delete global.window; delete global.document
  }
})
