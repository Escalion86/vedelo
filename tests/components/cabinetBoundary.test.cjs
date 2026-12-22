const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const React = require('react')
const { createRoot } = require('react-dom/client')
const { JSDOM } = require('jsdom')
const { useQueryClient, useQuery, useMutation } = require('@tanstack/react-query')
const { useAtomValue } = require('jotai')
const { loadBindings, transformSync } = require('next/dist/build/swc')
test('смонтированная граница изолирует первый рендер, поздний GET и запись старого владельца', async () => {
  await loadBindings()
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  global.window = dom.window; global.document = dom.window.document
  global.IS_REACT_ACT_ENVIRONMENT = true
  const modules = new Map()
  const load = file => {
    if (modules.has(file)) return modules.get(file)
    const { code } = transformSync(fs.readFileSync(file, 'utf8'), { filename: file, jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } }, module: { type: 'commonjs' } })
    const m = { exports: {} }; modules.set(file, m.exports)
    const resolve = id => {
      if (id.startsWith('@state/')) return load('state/' + id.slice(7) + '.js')
      if (id.startsWith('@helpers/')) return load('helpers/' + id.slice(9) + '.js')
      if (id === './queryKeys') return load('helpers/queryKeys.js')
      return require(id)
    }
    new Function('require', 'module', 'exports', code)(resolve, m, m.exports)
    modules.set(file, m.exports); return m.exports
  }
  const Boundary = load('components/CabinetStateBoundary.js').default
  const { collectionAtom } = load('state/queryCollectionBridge.js')
  const clients = collectionAtom('clients')
  const pending = {}, clientsByOwner = {}, writes = {}, frames = [], allClients = new Set(), allQueries = new Set()
  function Probe({ owner }) {
    const q = useQueryClient(); clientsByOwner[owner] = q; allClients.add(q)
    useQuery({ queryKey: ['delayed'], queryFn: () => new Promise(resolve => { pending[owner] = resolve }) })
    for (const query of q.getQueryCache().getAll()) allQueries.add(query)
    const mutation = useMutation({ gcTime: 0, mutationFn: () => new Promise(resolve => { writes[owner] = resolve }), onSuccess: data => q.setQueryData(['clients', {}], data) })
    const rows = useAtomValue(clients)
    frames.push({ owner, rows: rows.map(x => x._id) })
    return React.createElement('button', { onClick: () => mutation.mutate() }, rows.map(x => x._id).join(','))
  }
  const root = createRoot(document.getElementById('root'))
  const render = async user => React.act(async () => root.render(React.createElement(Boundary, { initial: { loggedUser: user, clients: [{ _id: user._id }] } }, React.createElement(Probe, { owner: user._id }))))
  try {
    await render({ _id: 'old', tenantId: 'tenant-a' })
    await React.act(async () => document.querySelector('button').click())
    await render({ _id: 'next', tenantId: 'tenant-b', impersonation: { active: true, originalUserId: 'admin' } })
    await React.act(async () => { pending.old('late-old'); writes.old([{ _id: 'late-secret' }]); await new Promise(resolve => setTimeout(resolve, 30)) })
    assert.ok(frames.filter(x => x.owner === 'next').every(x => x.rows.join(',') === 'next'))
    assert.deepEqual(clientsByOwner.next.getQueryData(['clients', {}]), [{ _id: 'next' }])
    assert.equal(clientsByOwner.next.getQueryData(['delayed']), undefined)
    await render({ _id: 'next', tenantId: 'tenant-c' })
    assert.deepEqual(clientsByOwner.next.getQueryData(['clients', {}]), [{ _id: 'next' }])
  } finally {
    await React.act(async () => root.unmount())
    await new Promise(resolve => setTimeout(resolve, 50))
    for (const q of allClients) q.clear()
    // cancel/clear удаляет запрос из кэша до finally его fetch. Дожидаемся
    // finally и уничтожаем сохранённые ссылки, включая уже удалённые запросы.
    await new Promise(resolve => setTimeout(resolve, 10))
    for (const query of allQueries) query.destroy()
    dom.window.close(); delete global.window; delete global.document
  }
})
