const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const React = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { JSDOM } = require('jsdom')
const { loadBindings, transformSync } = require('next/dist/build/swc')

const cache = new Map()
const mocks = {
  jotai: { useAtomValue: () => ({}) },
  '@components/CabinetIcon': {
    __esModule: true,
    default: ({ name, style, fill }) =>
      React.createElement('svg', {
        'data-icon': name,
        fill,
        style,
      }),
  },
  '@components/ClientChatButton': { __esModule: true, default: () => null },
  '@components/NovofonCallButton': { __esModule: true, default: () => null },
  '@helpers/useSnackbar': { __esModule: true, default: () => ({}) },
  '@state/atoms': { modalsFuncAtom: {} },
  '@state/atoms/itemsFuncAtom': { __esModule: true, default: {} },
}

function loadModule(file) {
  const filename = path.resolve(file)
  if (cache.has(filename)) return cache.get(filename).exports
  const loaded = { exports: {} }
  cache.set(filename, loaded)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: {
      parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'commonjs' },
  })
  const resolve = (id) => {
    if (id in mocks) return mocks[id]
    if (id === '@helpers/maxContact') return loadModule('helpers/maxContact.js')
    if (id === '@helpers/avitoContact.mjs') return require('../../helpers/avitoContact.mjs')
    if (id === '@helpers/useLongPressCopy') return loadModule('helpers/useLongPressCopy.js')
    return require(id)
  }
  new Function('require', 'module', 'exports', code)(resolve, loaded, loaded.exports)
  return loaded.exports
}

test.before(async () => loadBindings())

const renderContacts = (user) => {
  const Contacts = loadModule('components/ContactsIconsButtons.js').default
  const html = renderToStaticMarkup(
    React.createElement(Contacts, {
      user,
      compactButtons: true,
      cabinetIcons: true,
      showChat: true,
    })
  )
  return new JSDOM(html).window.document
}

test('unconfirmed phone-derived messenger icons are red in the cabinet contact row', () => {
  const document = renderContacts({ _id: 'c1', phone: '79991234567' })
  for (const name of ['whatsapp', 'send', 'max']) {
    const icon = document.querySelector(`svg[data-icon="${name}"]`)
    assert.ok(icon, `${name} icon is rendered`)
    assert.match(icon.getAttribute('style') || '', /var\(--cabinet-danger\)/, `${name} is red`)
  }
})

test('confirmed messenger contacts keep their normal cabinet icon colors', () => {
  const document = renderContacts({
    _id: 'c2',
    phone: '79991234567',
    whatsapp: '79991234567',
    telegram: 'confirmed_client',
    max: 'https://max.ru/u/confirmed',
  })
  const color = (name) =>
    document.querySelector(`svg[data-icon="${name}"]`)?.getAttribute('style') || ''
  assert.match(color('whatsapp'), /var\(--cabinet-success\)/)
  assert.match(color('send'), /var\(--cabinet-info\)/)
  assert.match(color('max'), /var\(--cabinet-info\)/)
  for (const name of ['whatsapp', 'send', 'max']) {
    assert.doesNotMatch(color(name), /var\(--cabinet-danger\)/)
  }
})
