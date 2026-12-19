const test = require('node:test')
const assert = require('node:assert/strict')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const React = require('react')
const { JSDOM } = require('jsdom')
const { loadBindings, transformSync } = require('next/dist/build/swc')

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  pretendToBeVisual: true,
})
global.window = dom.window
global.document = dom.window.document
global.Node = dom.window.Node
global.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
global.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
global.IS_REACT_ACT_ENVIRONMENT = true
Object.defineProperty(global, 'navigator', {
  configurable: true,
  value: dom.window.navigator,
})
Object.defineProperty(dom.window.navigator, 'clipboard', {
  configurable: true,
  value: { writeText: async (value) => { copied.push(value) } },
})

const copied = []
const opened = []
const notifications = []
dom.window.open = (url) => {
  opened.push(url)
  return null
}

const { createRoot } = require('react-dom/client')
const mocks = {
  jotai: { useAtomValue: () => ({}) },
  '@components/CabinetIcon': { __esModule: true, default: () => null },
  '@components/ClientChatButton': { __esModule: true, default: () => null },
  '@helpers/useSnackbar': {
    __esModule: true,
    default: () => ({
      success: (message) => notifications.push(['success', message]),
      warning: (message) => notifications.push(['warning', message]),
      error: (message) => notifications.push(['error', message]),
    }),
  },
  '@state/atoms': { modalsFuncAtom: {} },
  '@state/atoms/itemsFuncAtom': { __esModule: true, default: {} },
  '@state/atoms/loggedUserAtom': { __esModule: true, default: {} },
  '@state/atoms/siteSettingsAtom': { __esModule: true, default: { custom: {} } },
  '@state/atoms/tariffsAtom': { __esModule: true, default: [] },
  '@helpers/customSettings': { getCustomValue: () => false },
  '@helpers/tariffAccess': { getUserTariffAccess: () => ({ allowTelephony: false }) },
}

const cache = new Map()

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
    if (id === '@components/NovofonCallButton')
      return loadModule('components/NovofonCallButton.js')
    if (id === '@components/DropDown') return loadModule('components/DropDown.js')
    if (id === '@helpers/maxContact') return loadModule('helpers/maxContact.js')
    if (id === '@helpers/useLongPressCopy')
      return loadModule('helpers/useLongPressCopy.js')
    if (id === '@helpers/avitoContact.mjs')
      return require('../../helpers/avitoContact.mjs')
    return require(id)
  }
  new Function('require', 'module', 'exports', code)(resolve, loaded, loaded.exports)
  return loaded.exports
}

const pointer = (type, pointerType = 'touch', button = 0) => {
  const event = new dom.window.MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    button,
  })
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  return event
}
const click = () =>
  new dom.window.MouseEvent('click', { bubbles: true, cancelable: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const lastNotification = () => notifications.at(-1)

async function longPress(button) {
  await React.act(async () => {
    button.dispatchEvent(pointer('pointerdown'))
  })
  await React.act(async () => {
    await sleep(560)
  })
  await React.act(async () => {
    button.dispatchEvent(pointer('pointerup'))
    button.dispatchEvent(click())
  })
}

test.before(async () => loadBindings())
test.after(() => dom.window.close())

test('долгое нажатие на кнопку контакта копирует номер или ссылку и показывает уведомление', async () => {
  const ContactsIconsButtons = loadModule('components/ContactsIconsButtons.js').default
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const user = {
    _id: 'client-1',
    phone: '79991234567',
    whatsapp: '79991234567',
    telegram: 'durov',
    email: 'client@example.ru',
  }
  try {
    await React.act(async () => {
      root.render(React.createElement(ContactsIconsButtons, {
        user,
        compactButtons: true,
        cabinetIcons: true,
        showChat: true,
      }))
    })

    // Telegram-ссылка: копируется ссылка, а не @username.
    const telegram = container.querySelector('button[aria-label="@durov"]')
    assert.ok(telegram)
    await longPress(telegram)
    assert.equal(copied.at(-1), 'https://t.me/durov')
    assert.deepEqual(lastNotification(), ['success', 'Ссылка скопирована'])
    assert.equal(opened.length, 0, 'клик после долгого нажатия не открывает Telegram')

    // Обычный короткий клик по-прежнему открывает приложение и не копирует.
    const copiedCount = copied.length
    await React.act(async () => {
      telegram.dispatchEvent(pointer('pointerdown'))
      telegram.dispatchEvent(pointer('pointerup'))
      telegram.dispatchEvent(click())
    })
    assert.equal(copied.length, copiedCount)
    assert.equal(opened.at(-1), 'tg://resolve?domain=durov')

    // WhatsApp: копируется нормализованный номер телефона.
    const whatsapp = container.querySelector('button[aria-label="+79991234567"]')
    assert.ok(whatsapp)
    await longPress(whatsapp)
    assert.equal(copied.at(-1), '+79991234567')
    assert.deepEqual(lastNotification(), ['success', 'Номер телефона скопирован'])
    assert.equal(opened.at(-1), 'tg://resolve?domain=durov')

    // Почта: копируется адрес.
    const email = container.querySelector('button[aria-label="client@example.ru"]')
    assert.ok(email)
    await longPress(email)
    assert.equal(copied.at(-1), 'client@example.ru')
    assert.deepEqual(lastNotification(), ['success', 'Электронная почта скопирована'])

    // Отмена долгого нажатия уходом курсора: копирования нет, обычный клик работает.
    const beforeCancel = copied.length
    await React.act(async () => {
      telegram.dispatchEvent(pointer('pointerdown'))
    })
    await React.act(async () => {
      await sleep(200)
      telegram.dispatchEvent(pointer('pointerleave'))
      telegram.dispatchEvent(pointer('pointerup'))
      telegram.dispatchEvent(click())
    })
    assert.equal(copied.length, beforeCancel)
    assert.equal(opened.at(-1), 'tg://resolve?domain=durov')
  } finally {
    await React.act(async () => root.unmount())
    container.remove()
  }
})

test('долгое нажатие на кнопку звонка копирует номер телефона', async () => {
  const NovofonCallButton = loadModule('components/NovofonCallButton.js').default
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const client = { _id: 'client-2', phone: 79991234567 }
  try {
    await React.act(async () => {
      root.render(React.createElement(NovofonCallButton, { client }))
    })
    const button = container.querySelector('button')
    assert.ok(button)
    const openedBefore = opened.length
    await longPress(button)
    assert.equal(copied.at(-1), '+79991234567')
    assert.deepEqual(lastNotification(), ['success', 'Номер телефона скопирован'])
    assert.equal(opened.length, openedBefore, 'клик после долгого нажатия не звонит')

    await React.act(async () => {
      button.dispatchEvent(pointer('pointerdown'))
      button.dispatchEvent(pointer('pointerup'))
      button.dispatchEvent(click())
    })
    assert.equal(opened.at(-1), 'tel:+79991234567')
  } finally {
    await React.act(async () => root.unmount())
    container.remove()
  }
})
