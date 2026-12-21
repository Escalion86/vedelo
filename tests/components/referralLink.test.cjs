const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const React = require('react')
const { JSDOM } = require('jsdom')
const { loadBindings, transformSync } = require('next/dist/build/swc')

const ref = '6976304ca24ad0fe7d7b2b15'
const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://vedelo.ru' })
global.window = dom.window
global.document = dom.window.document
global.IS_REACT_ACT_ENVIRONMENT = true
const { createRoot } = require('react-dom/client')
let copied = ''
let qrUrls = []
let percent = 12.5
Object.defineProperty(global, 'navigator', { configurable: true, value: { clipboard: { writeText: async (value) => { copied = value } } } })
global.fetch = async (url, options) => {
  if (String(url).includes('/qr/generate')) {
    qrUrls.push(JSON.parse(options.body).data.url)
    return new Response(new Blob(['qr'], { type: 'image/png' }))
  }
  return Response.json({ success: true, data: { percent, referrals: [], referralsCount: 0 } })
}
const Box = ({ children }) => React.createElement('div', null, children)
const mocks = {
  '@components/Button': ({ name, onClick, disabled }) => React.createElement('button', { onClick, disabled }, name),
  '@components/LoadingSpinner': () => null,
  '@components/Notice': Box,
  '@components/CabinetIcon': () => null,
  './CabinetServices.module.css': {},
  '@helpers/formatDate': String,
  '@helpers/formatMoney': { formatMoney: String },
  '@helpers/useSnackbar': () => ({ success() {}, error() {} }),
  '@state/atoms/loggedUserAtom': {},
  jotai: { useAtomValue: () => ({ _id: ref }) },
  'next/image': () => null,
  'next/navigation': { useRouter: () => ({ push() {} }) },
}
function compile(name) {
  const filename = path.resolve('layouts/content', name)
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript', jsx: true }, transform: { react: { runtime: 'automatic' } } },
    module: { type: 'commonjs' },
  })
  const compiledModule = { exports: {} }
  new Function('require', 'module', 'exports', code)((id) => id in mocks ? mocks[id] : require(id), compiledModule, compiledModule.exports)
  return compiledModule.exports
}
function load() {
  mocks['./FieldHelp'] = () => null
  mocks['./CabinetIcon'] = mocks['@components/CabinetIcon']
  mocks['./AiBadge'] = compile('../../components/AiBadge.js')
  mocks['./AiFieldHighlight'] = compile('../../components/AiFieldHighlight.js')
  mocks['./InputWrapper'] = compile('../../components/InputWrapper.js')
  mocks['./ClipboardActionButton'] = compile('../../components/ClipboardActionButton.js')
  mocks['@helpers/copyToClipboard'] = compile('../../helpers/copyToClipboard.js')
  mocks['@components/CopyField'] = compile('../../components/CopyField.js')
  mocks['./CabinetServices'] = compile('CabinetServices.js')
  return compile('ReferralsContent.js').default
}
test.before(async () => loadBindings())
test.after(() => dom.window.close())
test('Web: показ, копирование и QR используют /register?ref без mode', async () => {
  copied = ''; qrUrls = []
  const container = document.createElement('div')
  document.body.append(container)
  const root = createRoot(container)
  try {
    await React.act(async () => { root.render(React.createElement(load())); await new Promise((resolve) => setTimeout(resolve, 30)) })
    const expected = `https://vedelo.ru/register?ref=${ref}`
    assert.match(container.textContent, /12,5\s%/)
    const field = container.querySelector('input[aria-label="Реферальная ссылка"]')
    assert.equal(field?.value, expected)
    const button = field.parentElement.querySelector('button[aria-label="Скопировать ссылку"]')
    assert.ok(button)
    await React.act(async () => { button.click() })
    assert.equal(copied, expected)
    assert.ok(qrUrls.includes(expected), 'QR кодирует ту же короткую ссылку')
    assert.ok(qrUrls.every((url) => !url.includes('mode=')))
  } finally {
    await React.act(async () => root.unmount())
    container.remove()
  }
})

test('При нулевой ставке владелец ссылки не видит обещания бонусов', async () => {
  percent = 0
  const container = document.createElement('div')
  const root = createRoot(container)
  try {
    await React.act(async () => root.render(React.createElement(load())))
    assert.match(container.textContent, /бонусы не начисляются \(0\s%\)/)
    assert.doesNotMatch(container.textContent, /5\s%/)
  } finally {
    await React.act(async () => root.unmount())
  }
})
