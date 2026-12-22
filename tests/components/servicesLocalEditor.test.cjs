const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const React = require('react')
const { createRoot } = require('react-dom/client')
const { JSDOM } = require('jsdom')
const { atom, createStore, Provider } = require('jotai')
const { QueryClient, QueryClientProvider } = require('@tanstack/react-query')
const { loadBindings, transformSync } = require('next/dist/build/swc')

for (const existing of [false, true]) test(`настоящий редактор услуги и общий адаптер: полный каталог до открытия ${existing}`, async () => {
  await loadBindings()
  const dom = new JSDOM('<div id="root"></div>', { url: 'http://localhost' })
  global.window = dom.window; global.document = dom.window.document; global.IS_REACT_ACT_ENVIRONMENT = true
  const cache = new Map(), dummy = atom([]), modals = atom({}), itemActions = atom({})
  let finish, started = Promise.withResolvers(), titleProps, confirm, capturedServices, serviceActions, mutationReply
  const load = file => {
    file = path.resolve(file)
    if (file.includes('/state/selectors/') && !['serviceSelector.js', 'serviceEditSelector.js', 'serviceDeleteSelector.js'].includes(path.basename(file))) return { default: dummy, __esModule: true }
    if (file.includes('/state/atoms/') && !['servicesAtom.js', 'serviceGroupsAtom.js', 'serverSettingsAtom.js'].includes(path.basename(file))) return { default: dummy, __esModule: true }
    if (cache.has(file)) return cache.get(file)
    if (file.endsWith('.json')) return JSON.parse(fs.readFileSync(file, 'utf8'))
    const { code } = transformSync(fs.readFileSync(file, 'utf8'), { filename: file, jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } }, module: { type: 'commonjs' } })
    const m = { exports: {} }
    function resolve(id) {
      if (id === '@helpers/apiClient') return { apiJson: async (url, options) => {
        if (options?.method) { assert.equal(url, '/api/services/s1'); return mutationReply.promise }
        assert.equal(url, '/api/services'); started.resolve()
        return new Promise(r => { finish = data => r({ success: true, data }) })
      } }
      if (id === '@helpers/CRUD') return { postData() { throw new Error('Внешняя запись запрещена') }, putData() { throw new Error('Внешняя запись запрещена') }, deleteData() { throw new Error('Внешняя запись запрещена') } }
      if (id === '@helpers/constants') return { DEFAULT_SERVICE: { title: '', description: '', images: [], duration: 0, price: 0 } }
      if (id === '@state/atoms') return { modalsFuncAtom: modals }
      if (id === '@state/atoms/itemsFuncAtom') return { default: itemActions, __esModule: true }
      if (id.startsWith('@state/selectors/') && !['serviceSelector', 'serviceEditSelector', 'serviceDeleteSelector'].includes(path.basename(id))) return { default: dummy, __esModule: true }
      if (id.startsWith('@state/atoms/') && !['servicesAtom', 'serviceGroupsAtom', 'serverSettingsAtom'].includes(path.basename(id))) return { default: dummy, __esModule: true }
      if (id === '@components/Input') return { default: props => { titleProps = props; return React.createElement('input', { value: props.value, readOnly: true }) }, __esModule: true }
      if (id.startsWith('@components/')) return { default: ({ children }) => React.createElement('div', null, children), __esModule: true }
      if (id.startsWith('@state/')) return load('state/' + id.slice(7) + '.js')
      if (id.startsWith('@helpers/')) { const target = 'helpers/' + id.slice(9); return load(path.extname(target) ? target : target + '.js') }
      if (id.startsWith('.')) { const target = path.resolve(path.dirname(file), id); return load(path.extname(target) ? target : target + '.js') }
      return require(id)
    }
    new Function('require', 'module', 'exports', code)(resolve, m, m.exports)
    cache.set(file, m.exports); return m.exports
  }
  const q = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity, staleTime: 0 }, mutations: { gcTime: Infinity } } })
  const store = createStore()
  const bridge = load('state/queryCollectionBridge.js'); const off = bridge.bindQueryStore(store, q)
  load('state/store.js').activateStore(store)
  const services = load('state/atoms/servicesAtom.js').default
  const selector = load('state/selectors/serviceEditSelector.js').default
  const initial = { _id: 's1', title: 'Исходная услуга', images: [] }
  if (existing) q.setQueryData(['services', {}], [initial])
  else store.set(selector, initial) // Реальная краткая карточка до полного GET.
  const actions = load('state/itemsFuncGenerator.js').default({ info() {} }, { _id: 'owner' }, { disableServerSync: true }, ['service', 'event'])
  store.set(itemActions, actions)
  const Editor = load('layouts/modals/modalsFunc/serviceFunc.js').default('s1').Children
  const useEventServices = load('helpers/useEventServices.js').default
  const useServiceActions = load('helpers/useEntityQueries.js').useServiceActions
  function Consumer() {
    serviceActions = useServiceActions()
    capturedServices = useEventServices({ custom: { disableServerSync: true } }).services
    return React.createElement('output', null, capturedServices?.map(row => row.title).join(','))
  }
  const noop = () => {}
  const root = createRoot(document.getElementById('root'))
  try {
    await React.act(async () => root.render(React.createElement(QueryClientProvider, { client: q }, React.createElement(Provider, { store }, React.createElement(React.Fragment, null,
      React.createElement(Editor, { closeModal: noop, setOnConfirmFunc: fn => { confirm = fn }, setOnDeclineFunc: noop, setOnShowOnCloseConfirmDialog: noop, setDisableConfirm: noop, setDisableDecline: noop }), React.createElement(Consumer))))))
    await started.promise
    await React.act(async () => titleProps.onChange('Локальная правка'))
    await React.act(async () => confirm())
    assert.equal(store.get(services)[0].title, 'Локальная правка')
    await React.act(async () => { finish([initial, { _id: 's2', title: 'Соседняя услуга' }]); await new Promise(r => setTimeout(r, 20)) })
    assert.deepEqual(capturedServices.map(row => row.title), ['Локальная правка', 'Соседняя услуга'])
    assert.equal(q.getQueryData(['services', {}])[0].title, 'Исходная услуга')
    assert.equal(q.getQueryData(['localChanges', 'services']).length, 1)
    // Подтверждение той же версии снимает только её наложение.
    mutationReply = Promise.withResolvers()
    let saving
    await React.act(async () => { saving = serviceActions.set(store.get(services)[0]); await new Promise(r => setTimeout(r, 10)) })
    await React.act(async () => { mutationReply.resolve({ success: true, data: { ...initial, title: 'Подтверждена' } }); await saving })
    assert.equal(q.getQueryData(['localChanges', 'services']), undefined)
    assert.equal(capturedServices[0].title, 'Подтверждена')
    // Позднее подтверждение старой правки не погашает следующую локальную.
    await React.act(async () => store.set(selector, { ...initial, title: 'Версия 2', _localOnly: true }))
    mutationReply = Promise.withResolvers()
    await React.act(async () => { saving = serviceActions.set(store.get(services)[0]); await new Promise(r => setTimeout(r, 10)) })
    await React.act(async () => store.set(selector, { ...initial, title: 'Версия 3', _localOnly: true }))
    await React.act(async () => { mutationReply.resolve({ success: true, data: { ...initial, title: 'Версия 2' } }); await saving })
    assert.equal(capturedServices[0].title, 'Версия 3')
    const deleteSelector = load('state/selectors/serviceDeleteSelector.js').default
    await React.act(async () => store.set(deleteSelector, 's1'))
    assert.deepEqual(capturedServices.map(row => row._id), ['s2'])
    mutationReply = Promise.withResolvers()
    await React.act(async () => { saving = serviceActions.delete('s1'); await new Promise(r => setTimeout(r, 10)) })
    await React.act(async () => { mutationReply.resolve({ success: true }); await saving })
    assert.equal(q.getQueryData(['localChanges', 'services']), undefined)
    assert.deepEqual(capturedServices.map(row => row._id), ['s2'])
    const fresh = new QueryClient(); const next = createStore(); const offNext = bridge.bindQueryStore(next, fresh)
    assert.deepEqual(next.get(services), [])
    offNext(); fresh.clear()
    await React.act(async () => q.clear()); assert.deepEqual(store.get(services), [])
  } finally {
    await React.act(async () => root.unmount())
    off(); q.clear(); dom.window.close(); delete global.window; delete global.document
  }
})
