const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const { tmpdir } = require('node:os')

// Настоящие модалка транзакции, поля и Query. Вложенные окна возвращают
// тестовые записи через штатные обработчики выбора и сохранения.
const app = `
  import { createRoot } from 'react-dom/client'
  import { Provider, createStore } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import ClientTypeField from './components/ClientTypeField'
  import transactionFunc from './layouts/modals/modalsFunc/transactionFunc'
  import { modalsFuncAtom } from '@state/atoms'
  import addModalSelector from '@state/selectors/addModalSelector'
  import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
  import { queryKeys } from '@helpers/queryKeys'
  const store = createStore()
  const query = new QueryClient({defaultOptions:{queries:{retry:false, staleTime:Infinity}}})
  const clients = [
    {_id:'one', firstName:'Проверка очень длинного имени в поле клиента транзакции', phone:79990000001},
    {_id:'two', firstName:'Второй клиент'},
  ]
  query.setQueryData(queryKeys.clients(), clients)
  const order = {_id:'old', status:'active', clientId:'one', eventType:'Первый заказ', contractSum:1000}
  query.setQueryData(queryKeys.event(order._id), order)
  window.calls = []
  const log = action => id => window.calls.push([action,id])
  store.set(siteSettingsAtom, {custom:{primaryEntityTerminology:'orders'}})
  store.set(modalsFuncAtom, {
    add: modal => window.calls.push(modal.title),
    selectEvents: (_, excluded, done) => done([order._id]),
    event: {
      view: log('event.view'), edit: log('event.edit'),
      create: (status, {initialClient, onSaved}) => {
        window.calls.push(['event.create',status,initialClient?._id])
        const saved = {...order, _id:'new', clientId:initialClient?._id, eventType:'Новый заказ'}
        query.setQueryData(queryKeys.event(saved._id), saved)
        onSaved(saved)
      },
    },
    client: {
      view: log('client.view'), edit: log('client.edit'),
      select: done => done('two'),
      add: done => {
        const saved = {_id:'three', firstName:'Созданный клиент'}
        query.setQueryData(queryKeys.clients(), [...clients, saved])
        done(saved)
      },
    },
  })
  const isTypeField = location.pathname === '/types'
  if (isTypeField) {
    query.setQueryData(['client-types'], {items: [
      {value: 'none', name: 'Без типа'},
      {value: 'custom_1', name: 'Очень длинное название типа клиента для проверки ширины поля'},
    ]})
  } else store.set(addModalSelector, transactionFunc())
  document.body.classList.toggle('theme-dark', location.search === '?dark')
  createRoot(document.getElementById('root')).render(
    <Provider store={store}><QueryClientProvider client={query}>
      {isTypeField ? <ClientTypeField value="none" onChange={log('type')}/> : <ModalsPortal/>}
    </QueryClientProvider></Provider>
  )
`

let harness
test.before(async () => {
  process.env.PERIOD_QA_DIR ||= path.join(tmpdir(), 'vedelo-transaction-relations')
  process.env.ESBUILD_MODULE ||= require.resolve('../../mobile/node_modules/esbuild')
  process.env.PLAYWRIGHT_MODULE ||= require.resolve('playwright')
  if (process.platform === 'win32') {
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  }
  const { startHarness } = require('./periodPickerHarness.cjs')
  harness = await startHarness(app, {
    '@state/atoms': `export {default as modalsAtom} from '@state/atoms/modalsAtom'
      export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom'`,
    '@state/storeHelpers': 'export const setAtomValue = () => {}',
    'next/navigation': 'export const useRouter = () => ({})',
    'next/image': 'export default () => null',
    '@components/DateTimePicker': 'export default () => null',
  })
})
test.after(async () => harness?.close())

const toggle = field => field.locator('button[data-relation-toggle]')

async function openActions(field) {
  await toggle(field).click()
  await field.locator('[data-relation-toggle][aria-expanded="true"]').waitFor()
  await field.evaluate(async el => {
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    await Promise.all(el.getAnimations({ subtree: true }).map(animation => animation.finished.catch(() => {})))
  })
}

async function checkLayout(field, mobile) {
  const positions = () => field.page().locator('[data-relation-field], [data-relation-field] button[aria-label^="Выбрать "]')
    .evaluateAll(nodes => nodes.map(el => [el.offsetLeft, el.offsetTop, el.offsetWidth, el.offsetHeight]))
  assert.equal(await toggle(field).isVisible(), mobile)
  if (mobile) {
    assert.equal(await toggle(field).getAttribute('aria-expanded'), 'false')
    const before = await positions()
    await openActions(field)
    assert.deepEqual(await positions(), before)
  }
  const layout = await field.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const select = el.querySelector('button[aria-label^="Выбрать "]').getBoundingClientRect()
    const trigger = el.querySelector('[data-relation-toggle]')?.getBoundingClientRect()
    const actions = [...el.querySelectorAll('[data-relation-actions] button')]
    const rects = actions.map(button => button.getBoundingClientRect())
    return {
      labels: actions.map(button => button.getAttribute('aria-label').split(' ')[0]),
      fits: box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth &&
        rects.every((r, i) => r.width > 0 && r.width === r.height && r.left >= box.left &&
          r.right <= box.right && r.top === rects[0].top && (!i || r.left >= rects[i - 1].right) &&
          r.top < select.bottom && r.bottom > select.top),
      overlay: rects[0].left < select.right && rects.at(-1).right <= trigger?.left,
    }
  })
  assert.deepEqual(layout.labels, ['Просмотреть', 'Редактировать', 'Очистить', 'Создать'])
  assert.ok(layout.fits)
  assert.equal(layout.overlay, mobile)
  if (mobile) {
    await toggle(field).click()
    assert.equal(await toggle(field).getAttribute('aria-expanded'), 'false')
  }
}

test('Два действия справочника без выбора, клавиатура и смена ширины', async t => {
  const page = await harness.browser.newPage({ viewport: { width: 280, height: 640 }, reducedMotion: 'reduce' })
  t.after(() => page.close())
  page.setDefaultTimeout(7500)
  await page.goto(harness.origin + '/types')
  const trigger = toggle(page)
  const select = page.getByRole('combobox', { name: 'Тип клиента' })
  const edit = page.getByRole('button', { name: 'Редактировать типы клиентов' })
  await trigger.waitFor()
  assert.equal(await edit.count(), 0)
  const before = await select.boundingBox()
  await trigger.press('Enter')
  await page.keyboard.press('Tab')
  assert.ok(await edit.evaluate(el => el === document.activeElement))
  assert.deepEqual(await select.boundingBox(), before)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  assert.equal(await page.locator('[data-relation-actions]').evaluate(el => getComputedStyle(el).animationName), 'none')
  await page.keyboard.press('Escape')
  assert.ok(await trigger.evaluate(el => el === document.activeElement))
  await trigger.click()
  await edit.click()
  assert.deepEqual(await page.evaluate(() => window.calls), ['Список: Типы клиентов'])
  assert.equal(await edit.count(), 0)
  await trigger.click()
  await page.setViewportSize({ width: 768, height: 740 })
  await trigger.waitFor({ state: 'hidden' })
  await edit.waitFor()
  await page.setViewportSize({ width: 390, height: 740 })
  await trigger.waitFor()
  await edit.waitFor({ state: 'hidden' })
})

for (const width of [280, 320, 390, 1365]) for (const theme of ['light', 'dark']) {
  test(`Связи транзакции, ${width} px, ${theme}`, async (t) => {
    const page = await harness.browser.newPage({ viewport: { width, height: 900 } })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    t.after(() => page.close())
    await page.goto(harness.origin + '?' + theme)
    const button = name => page.getByRole('button', { name, exact: true })
    const mobile = width < 768
    const field = name => page.locator('[data-relation-field]').filter({ has: page.locator(`button[aria-label="${name}"]`) })
    const client = field('Выбрать клиента')
    const order = field('Выбрать заказ')
    const empty = async field => {
      const actions = field.locator('[data-relation-actions] button')
      assert.equal(await toggle(field).isVisible(), false)
      assert.equal(await actions.count(), 1)
      assert.ok(await actions.isVisible())
      assert.match(await actions.getAttribute('aria-label'), /^Создать /)
    }
    const act = async (field, name) => {
      if (mobile) await openActions(field)
      await field.getByRole('button', { name }).click()
      assert.equal(await field.locator('[data-relation-toggle][aria-expanded="true"]').count(), 0)
    }
    await client.waitFor()
    await empty(client)
    await empty(order)
    await button('Выбрать заказ').click()
    await client.getByText(/Проверка очень длинного/).waitFor()
    await checkLayout(order, mobile)
    await checkLayout(client, mobile)
    if (mobile) {
      await openActions(client)
      await page.keyboard.press('Escape')
      assert.equal(await toggle(client).getAttribute('aria-expanded'), 'false')
      await openActions(order)
      await page.getByText('Создание транзакции', { exact: true }).click()
      assert.equal(await toggle(order).getAttribute('aria-expanded'), 'false')
    }
    for (const [field, entity] of [[client, 'клиента'], [order, 'заказ']]) {
      await act(field, 'Просмотреть ' + entity)
      await act(field, 'Редактировать ' + entity)
    }
    await act(order, /^Очистить выбор/)
    await empty(order)
    await client.getByText(/Проверка очень длинного/).waitFor()
    await button('Создать заказ').click()
    await order.getByText(/Новый заказ/).waitFor()
    assert.deepEqual(await page.evaluate(() => window.calls), [
      ['client.view', 'one'], ['client.edit', 'one'], ['event.view', 'old'], ['event.edit', 'old'],
      ['event.create', 'active', 'one'],
    ])
    await button('Выбрать клиента').click()
    await client.getByText(/Второй клиент/).waitFor()
    await empty(order)
    await button('Выбрать заказ').click()
    await client.getByText(/Проверка очень длинного/).waitFor()
    await act(client, 'Создать нового клиента')
    await client.getByText(/Созданный клиент/).waitFor()
    await empty(order)
    await button('Выбрать заказ').click()
    await client.getByText(/Проверка очень длинного/).waitFor()
    await act(client, /^Очистить выбор клиента/)
    await empty(order)
    await empty(client)
    assert.deepEqual(errors, [])
  })
}
