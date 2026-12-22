const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { createStore } = require('jotai')
const { QueryClient } = require('@tanstack/react-query')
const { loadBindings, transformSync } = require('next/dist/build/swc')
let bridge
before(async () => {
  await loadBindings()
  const { code } = transformSync(fs.readFileSync('state/queryCollectionBridge.js', 'utf8'), { filename: 'bridge.js', jsc: { parser: { syntax: 'ecmascript' } }, module: { type: 'commonjs' } })
  const m = { exports: {} }
  new Function('require', 'module', 'exports', code)(require, m, m.exports)
  bridge = m.exports
})
function setup() {
  const q = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const s = createStore()
  bridge.bindQueryStore(s, q)
  return { q, s }
}
test('адаптер реактивно читает Query без копии и не записывает при чтении', () => {
  const { q, s } = setup()
  const a = bridge.collectionAtom('clients')
  const off = s.sub(a, () => {})
  assert.deepEqual(s.get(a), [])
  const rows = [{ _id: 'one' }]
  q.setQueryData(['clients', {}], rows)
  assert.equal(s.get(a), q.getQueryData(['clients', {}]))
  assert.equal(q.getQueryCache().getAll().length, 1)
  q.setQueryData(['clients', {}], [])
  assert.deepEqual(s.get(a), [])
  off()
})
test('частичные записи не становятся полным списком; полный [] не воскрешает старые строки', () => {
  const { q, s } = setup()
  const a = bridge.collectionAtom('events')
  s.set(a, [{ _id: 'partial' }])
  assert.equal(q.getQueryData(['events', { scope: 'all' }]), undefined)
  assert.deepEqual(s.get(a), [{ _id: 'partial' }])
  q.setQueryData(['events', { scope: 'all' }], { data: [], meta: {} })
  assert.deepEqual(s.get(a), [])
})
test('старый интерфейс правит и откатывает существующие Query, не создавая зеркало', () => {
  const { q, s } = setup()
  const a = bridge.collectionAtom('clients')
  const rows = [{ _id: 'one', firstName: 'До' }]
  q.setQueryData(['clients', {}], rows)
  s.set(a, prev => prev.map(x => ({ ...x, firstName: 'После' })))
  assert.equal(q.getQueryData(['clients', {}])[0].firstName, 'После')
  s.set(a, rows)
  assert.equal(q.getQueryData(['clients', {}])[0].firstName, 'До')
  assert.equal(q.getQueryCache().getAll().filter(x => x.queryKey[0] === 'compat').length, 0)
})
test('вытеснение полного списка не воскрешает legacy-строки', () => {
  const { q, s } = setup()
  const a = bridge.collectionAtom('clients')
  s.set(a, [{ _id: 'old' }])
  q.setQueryData(['clients', {}], [])
  assert.deepEqual(s.get(a), [])
  q.removeQueries({ queryKey: ['clients', {}], exact: true })
  assert.deepEqual(s.get(a), [])
})
test('удаление карточки до загрузки полного списка сохраняется после повторного чтения и отката', () => {
  const { q, s } = setup()
  const a = bridge.collectionAtom('clients')
  q.setQueryData(['client', 'old'], { _id: 'old' })
  q.setQueryData(['services', {}], [{ _id: 'unrelated' }])
  s.set(a, [])
  assert.deepEqual(s.get(a), [])
  assert.equal(q.getQueryData(['client', 'old']), undefined)
  s.set(a, [{ _id: 'old' }])
  assert.equal(s.get(a)[0]._id, 'old')
  q.setQueryData(['clients', {}], [])
  q.removeQueries({ queryKey: ['clients', {}], exact: true })
  assert.deepEqual(s.get(a), [])
  assert.equal(q.getQueryData(['services', {}])[0]._id, 'unrelated')
})
test('новое хранилище не видит поздний ответ старого кабинета', async () => {
  const old = setup(), next = setup()
  const a = bridge.collectionAtom('clients')
  let finish
  const request = old.q.fetchQuery({ queryKey: ['clients', {}], queryFn: () => new Promise(r => { finish = r }) })
  finish([{ _id: 'secret-old' }]); await request
  assert.deepEqual(next.s.get(a), [])
  assert.equal(old.s.get(a)[0]._id, 'secret-old')
})
