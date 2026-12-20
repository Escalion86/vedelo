const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const React = require('react')
const { JSDOM } = require('jsdom')
const { loadBindings, transformSync } = require('next/dist/build/swc')

const dom = new JSDOM('<!doctype html><html><body></body></html>')
const { window } = dom
const { document } = window
global.window = window
global.document = dom.window.document
global.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = require('react-dom/client')
const state = {}
const emptyList = []
const items = {
  client: {
    set: async (value) => {
      state.saved = value
      return value
    },
  },
}
const Box = ({ children }) => React.createElement('div', null, children)
const Input = ({ label, value, onChange }) =>
  React.createElement('input', {
    'aria-label': label,
    value: value ?? '',
    onChange: (event) => onChange(event.target.value),
  })
const mocks = {
  jotai: { useAtomValue: (value) => value },
  '@state/atoms/itemsFuncAtom': items,
  '@state/atoms/loggedUserAtom': {role:'user'},
  '@state/atoms/siteSettingsAtom': {},
  '@state/atoms/tariffsAtom': [],
  '@components/AppButton': ({ children, onClick }) =>
    React.createElement('button', { type: 'button', onClick }, children),
  '@components/Notice': ({ children, role }) =>
    React.createElement('div', { role }, children),
  '@components/FieldHelp': () => null,
  '@state/atoms': { modalsFuncAtom: {} },
  '@helpers/useClientsQuery': {
    useClientsQuery: () => ({ data: emptyList }),
    useClientQuery: () => state.query,
  },
  '@helpers/useErrors': () => [
    {},
    () => false,
    (value) => state.errors.push(value),
    () => {},
  ],
  '@fortawesome/react-fontawesome': { FontAwesomeIcon: () => null },
}
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const filename = path.resolve(file)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: {
      parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'commonjs' },
  })
  const compiledModule = { exports: {} }
  const resolve = (id) => {
    if (id in mocks) return mocks[id]
    if (id === '@components/Input') return Input
    if (id === '@components/PhoneInput') return (props) => React.createElement(Input, {
      ...props, onChange: (value) => props.onChange(value ? Number(value) : null),
    })
    if (id.startsWith('@components/')) return Box
    if (id.startsWith('@helpers/') && id.endsWith('.json')) return require(path.resolve(`helpers/${id.slice(9)}`))
    if (id.startsWith('@helpers/')) return load(`helpers/${id.slice(9)}${path.extname(id) ? '' : '.js'}`)
    if (id.startsWith('.')) return load(path.resolve(path.dirname(filename), id))
    return require(id)
  }
  new Function('require', 'module', 'exports', code)(
    resolve,
    compiledModule,
    compiledModule.exports
  )
  cache.set(file, compiledModule.exports)
  return compiledModule.exports
}
test.before(async () => loadBindings())
test.after(() => dom.window.close())

const mountClient = async ({ clientId, query = {}, options, create = false, actor = {role:'user'} }) => {
  const user = mocks['@state/atoms/loggedUserAtom']
  for(const key of Object.keys(user))delete user[key]
  Object.assign(user,actor)
  Object.assign(state, { query, saved: null, errors: [], confirm: null, disabled: null })
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  const noop = () => {}
  const { Children } = load('layouts/modals/modalsFunc/clientFunc.js')
    .default(clientId, create, undefined, options)
  const props = {
    closeModal: noop,
    setOnConfirmFunc: (fn) => { state.confirm = fn },
    setOnShowOnCloseConfirmDialog: noop,
    setDisableConfirm: (value) => { state.disabled = value },
  }
  const render = async (result) => {
    state.query = result
    await React.act(() => root.render(React.createElement(Children, props)))
  }
  const input = (label) => container.querySelector(`input[aria-label="${label}"]`)
  const type = async (label, value) =>
    React.act(() => {
      const field = input(label)
      assert.ok(field, `Поле «${label}» должно быть доступно`)
      Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')
        .set.call(field, value)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
    })
  const submit = async () => {
    assert.equal(state.disabled, false)
    assert.equal(typeof state.confirm, 'function')
    await React.act(async () => state.confirm())
    return state
  }
  const close = async () => {
    await React.act(() => root.unmount())
    container.remove()
  }
  await render(query)
  return { state, container, render, input, type, submit, close }
}

module.exports = { mountClient }
