const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-tariff-gift')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const user = {
  _id: 'owner', firstName: 'Анна', tariffId: 'pro', balance: 1500,
  tariffActiveUntil: '2099-01-31T12:00:00.000Z',
}
const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import userTariffChange from './layouts/modals/modalsFunc/userTariffChangeFunc'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import { bindQueryStore } from '@state/queryCollectionBridge'
  import usersAtom from '@state/atoms/usersAtom'
  import modalsAtom from '@state/atoms/modalsAtom'
  import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
  import { queryKeys } from '@helpers/queryKeys'
  const store = createStore()
  const query = new QueryClient()
  bindQueryStore(store, query)
  const user = ${JSON.stringify(user)}
  const users = [user, { _id: 'another' }]
  store.set(usersAtom, users)
  query.setQueryData(queryKeys.users(), users)
  query.setQueryData(queryKeys.user(user._id), user)
  window.accounts = () => [
    store.get(usersAtom), query.getQueryData(queryKeys.users()), query.getQueryData(queryKeys.user(user._id)),
  ]
  const add = props => store.set(modalsAtom, stack => [...stack, { id: stack.length + 1, props }])
  store.set(modalsFuncAtom, { add })
  add(userTariffChange(user._id, () => { window.refreshed = true }))
  createRoot(document.getElementById('root')).render(
    <Provider store={store}>
      <QueryClientProvider client={query}><ModalsPortal /></QueryClientProvider>
    </Provider>
  )
`
const mocks = {
  '@state/atoms': "export { default as modalsFuncAtom } from '@state/atoms/modalsFuncAtom'",
  '@helpers/constants': 'export const DEFAULT_USER = {}',
  'next/navigation': 'export const useRouter = () => ({refresh() {}})',
  '@helpers/useSnackbar': 'export default () => ({ success(text) { window.success = text } })',
  '@components/Tooltip': 'export default ({children}) => children',
}

test('Продление в подарок доступно только с разрешением, сохраняет ввод после ошибки и обновляет обе карточки', { timeout: 120000 }, async (t) => {
  const harness = await startHarness(entry, mocks)
  t.after(() => harness.close())
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await harness.browser.newPage({ viewport: { width, height: 844 }, timezoneId: 'UTC' })
    const errors = []
    const actions = []
    const data = {
      ...user, canGiftTariff: false,
      pendingTariffChange: { tariffId: 'free', title: 'Старт', startsAt: user.tariffActiveUntil },
      allowedTariffIds: [],
      tariffs: [
        { _id: 'pro', title: 'Профи', price: 500, allowedMonths: [6] },
        { _id: 'free', title: 'Старт', price: 0 },
      ],
    }
    page.setDefaultTimeout(5000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text()) })
    await page.route('**/api/billing/preferences?userId=owner', async route => {
      if (route.request().method() === 'POST') {
        actions.push(route.request().postDataJSON())
        if (actions.length === 1) return route.fulfill({ status: 409, json: { error: 'Ошибка продления' } })
        data.tariffActiveUntil = actions.length === 2 ? '2099-02-28T12:00:00.000Z' : '2099-03-02T12:00:00.000Z'
        data.pendingTariffChange.startsAt = data.nextChargeAt = data.tariffActiveUntil
      }
      return route.fulfill({ json: { data } })
    })
    const button = name => page.getByRole('button', { name, exact: true })
    const count = page.getByLabel('Количество', { exact: true })
    const unit = page.getByLabel('Единица срока')
    await page.goto(harness.origin)
    await page.getByText('Доступ к скрытым тарифам').waitFor()
    assert.equal(await count.count(), 0)
    data.canGiftTariff = true
    await page.reload()
    await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
    await count.fill('0')
    assert.equal(await button('Подарить продление').isDisabled(), true)
    await count.fill('1.5')
    assert.equal(await button('Подарить продление').isDisabled(), true)
    await count.fill('121')
    await count.press('Tab')
    assert.ok(await unit.evaluate(node => document.activeElement === node))
    await unit.selectOption('months')
    assert.equal(await button('Подарить продление').isDisabled(), true)
    await count.fill('1')
    await page.getByText(/Новый срок до/).getByText(/28.02.2099/).waitFor()
    await button('Подарить 1 месяц').press('Enter')
    const confirmation = page.getByRole('dialog', { name: 'Подарить 1 месяц?' })
    await confirmation.waitFor()
    assert.match(await confirmation.innerText(), /Анна.+Профи.+28.02.2099.+Старт/)
    await button('Отмена').click()
    await confirmation.waitFor({ state: 'detached' })
    assert.equal(actions.length, 0)
    await button('Подарить 1 месяц').click()
    await button('Подарить').click()
    await page.getByRole('alert').getByText('Ошибка продления').waitFor()
    assert.equal(await count.inputValue(), '1')
    await button('Подарить 1 месяц').click()
    await button('Подарить').evaluate(node => { node.click(); node.click() })
    await page.waitForFunction(() => window.refreshed && window.success.includes('28.02.2099'))
    assert.equal(actions.length, 2)
    assert.deepEqual(actions[0], { action: 'gift', tariffId: 'pro', count: 1, unit: 'months', expectedUntil: user.tariffActiveUntil })
    assert.deepEqual(actions[1], actions[0])
    assert.equal(await count.inputValue(), '')
    await page.getByText(/«Профи» действует до 28.02.2099/).waitFor()
    const [atom, list, detail] = await page.evaluate(() => window.accounts())
    assert.deepEqual(atom, list)
    assert.deepEqual(list[0], detail)
    assert.deepEqual(list[1], { _id: 'another' })
    assert.equal(detail.firstName, user.firstName)
    assert.equal(detail.balance, user.balance)
    assert.equal(detail.tariffActiveUntil, data.tariffActiveUntil)
    assert.equal(detail.pendingTariffChange.startsAt, data.tariffActiveUntil)
    assert.equal(detail.nextChargeAt, data.tariffActiveUntil)
    await unit.selectOption('days')
    await count.fill('2')
    await button('Подарить 2 дня').click()
    await button('Подарить').click()
    await page.getByText(/«Профи» действует до 02.03.2099/).waitFor()
    assert.deepEqual(actions.at(-1), { ...actions[0], unit: 'days', count: 2, expectedUntil: detail.tariffActiveUntil })
    assert.ok(await page.getByRole('dialog', { name: 'Смена тарифа' }).evaluate(node => node.scrollWidth <= node.clientWidth))
    assert.deepEqual(errors, [])
    await page.close()
  }
})
