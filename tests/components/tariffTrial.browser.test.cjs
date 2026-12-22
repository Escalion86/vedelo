const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-tariff-trial')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const initialUntil = '2099-01-31T12:34:56.789Z'
const extendedUntil = '2099-02-02T12:34:56.789Z'
const owner = { _id: 'owner', firstName: 'Анна', tariffId: 'pro', balance: 1500, tariffActiveUntil: initialUntil }
const tariffs = [
  { _id: 'pro', title: 'Профи', price: 500 },
  { _id: 'docs', title: 'Документы', price: 900, allowedMonths: [6] },
  { _id: 'secret', title: 'Скрытый', price: 1000, hidden: true },
]
const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import userTariffChange from './layouts/modals/modalsFunc/userTariffChangeFunc'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import { bindQueryStore } from '@state/queryCollectionBridge'
  import usersAtom from '@state/atoms/usersAtom'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import modalsAtom from '@state/atoms/modalsAtom'
  import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
  import { queryKeys } from '@helpers/queryKeys'
  const store = createStore()
  const query = new QueryClient()
  bindQueryStore(store, query)
  const owner = ${JSON.stringify(owner)}
  const mode = new URLSearchParams(location.search).get('mode')
  store.set(loggedUserAtom, {
    _id: 'actor', role: mode === 'admin' ? 'admin' : 'dev',
    impersonation: mode === 'impersonation' ? { active: true } : null,
  })
  query.setQueryData(queryKeys.users(), [owner, { _id: 'another' }])
  query.setQueryData(queryKeys.user(owner._id), owner)
  window.accounts = () => [store.get(usersAtom), query.getQueryData(queryKeys.user(owner._id))]
  const add = props => store.set(modalsAtom, stack => [...stack, { id: stack.length + 1, props }])
  store.set(modalsFuncAtom, { add })
  add(userTariffChange(owner._id, () => { window.saved = (window.saved || 0) + 1 }))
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

async function capture(page, name) {
  const dir = process.env.VMX_QA_DIR
  if (!dir) return
  await fs.mkdir(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `${name}.png`), animations: 'disabled', fullPage: true })
  const html = await page.evaluate(() => {
    const clone = document.documentElement.cloneNode(true)
    clone.querySelectorAll('script').forEach(node => node.remove())
    const fields = document.querySelectorAll('input, option')
    clone.querySelectorAll('input, option').forEach((node, i) => {
      if (node.tagName === 'OPTION') node.toggleAttribute('selected', fields[i].selected)
      else {
        node.setAttribute('value', fields[i].value)
        node.toggleAttribute('checked', fields[i].checked)
      }
    })
    return '<!doctype html>' + clone.outerHTML
  })
  await fs.writeFile(path.join(dir, `${name}.html`), html)
}

test('Пробный тариф: роль, смена без списания, подтверждение продления и перечитывание в обеих темах', { timeout: 120000 }, async (t) => {
  const harness = await startHarness(entry, mocks)
  t.after(() => harness.close())
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await harness.browser.newPage({ viewport: { width, height: 900 }, timezoneId: 'UTC' })
    const errors = []
    const actions = []
    const data = {
      ...owner, tariffs, allowedTariffIds: [], canGiftTariff: false, nextChargeAt: null,
      registrationTrial: { tariffId: owner.tariffId, endsAt: initialUntil, revision: 3 },
      registrationOffer: { tariffId: owner.tariffId, tariffTitle: 'Профи', endsAt: initialUntil },
      trialEndsAt: initialUntil, billingRevision: 3, pendingTariffChange: null,
    }
    page.setDefaultTimeout(5000)
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text()) })
    await page.route('**/api/billing/preferences?userId=owner', async route => {
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON()
        actions.push(body)
        if (actions.length === 2) return route.fulfill({ status: 409, json: { error: 'Данные пробного периода изменились' } })
        if (body.action === 'switchTrial') data.tariffId = data.registrationTrial.tariffId = body.tariffId
        if (body.action === 'extendTrial') data.tariffActiveUntil = data.registrationTrial.endsAt = extendedUntil
        data.billingRevision = ++data.registrationTrial.revision
        data.trialEndsAt = data.registrationTrial.endsAt
        data.registrationOffer = {
          tariffId: data.tariffId, tariffTitle: 'Документы', endsAt: data.tariffActiveUntil,
        }
      }
      return route.fulfill({ json: { data } })
    })
    const button = name => page.getByRole('button', { name, exact: true })
    const panel = page.getByRole('region', { name: 'Пробный период после регистрации' })
    const choice = panel.getByLabel('Новый тариф на пробный период')
    const days = panel.getByLabel('Дней продления')
    for (const mode of ['admin', 'impersonation']) {
      await page.goto(`${harness.origin}/?mode=${mode}`)
      await page.getByText('Доступ к скрытым тарифам').waitFor()
      assert.equal(await panel.count(), 0)
    }
    const trial = data.registrationTrial
    data.registrationTrial = null
    await page.goto(harness.origin)
    await page.getByText('Доступ к скрытым тарифам').waitFor()
    assert.equal(await panel.count(), 0)
    data.registrationTrial = trial
    await page.reload()
    await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
    await panel.waitFor()
    assert.match(await panel.innerText(), /Профи.+31.01.2099.+12:34/s)
    assert.deepEqual(await choice.locator('option').evaluateAll(nodes => nodes.map(node => node.value)), ['', 'docs'])
    assert.equal(await panel.getByRole('button', { name: 'Сменить пробный тариф' }).isDisabled(), true)
    await choice.selectOption('docs')
    await choice.press('Tab')
    assert.ok(await panel.getByRole('button', { name: 'Сменить пробный тариф' }).evaluate(node => document.activeElement === node))
    await button('Сменить пробный тариф').press('Enter')
    const switchDialog = page.getByRole('dialog', { name: 'Сменить пробный тариф?' })
    assert.match(await switchDialog.innerText(), /Анна.+Профи.+Документы.+31.01.2099/s)
    await button('Отмена').click()
    await switchDialog.waitFor({ state: 'detached' })
    assert.equal(actions.length, 0)
    await button('Сменить пробный тариф').click()
    await button('Сменить тариф').evaluate(node => { node.click(); node.click() })
    await page.waitForFunction(() => window.saved === 1)
    assert.equal(actions.length, 1)
    assert.deepEqual(actions[0], {
      action: 'switchTrial', tariffId: 'docs', expectedTariffId: 'pro', expectedUntil: initialUntil, expectedRevision: 3,
    })
    assert.match(await panel.innerText(), /Документы.+31.01.2099/s)
    assert.equal(await page.getByText('Подарить продление', { exact: true }).count(), 0)
    for (const invalid of ['0', '1.5', '366']) {
      await days.fill(invalid)
      assert.equal(await button('Продлить пробный период').isDisabled(), true)
    }
    await days.fill('2')
    await panel.getByText(/Новый срок:.*02.02.2099/).waitFor()
    const theme = dark ? 'dark' : 'light'
    await capture(page, `tariff-trial-${width}-${theme}-preview`)
    await button('Продлить пробный период').click()
    const extendDialog = page.getByRole('dialog', { name: 'Продлить пробный период?' })
    assert.match(await extendDialog.innerText(), /Анна.+Документы.+02.02.2099/s)
    await capture(page, `tariff-trial-${width}-${theme}-confirm`)
    await button('Продлить').click()
    await page.getByRole('alert').getByText('Данные пробного периода изменились').waitFor()
    assert.equal(await days.inputValue(), '2')
    await button('Продлить пробный период').click()
    await button('Продлить').click()
    await page.waitForFunction(() => window.saved === 2)
    assert.equal(actions.length, 3)
    assert.deepEqual(actions[1], actions[2])
    assert.deepEqual(actions[2], {
      action: 'extendTrial', days: 2, expectedTariffId: 'docs', expectedUntil: initialUntil, expectedRevision: 4,
    })
    const [list, detail] = await page.evaluate(() => window.accounts())
    assert.deepEqual(list[0], detail)
    assert.deepEqual(list[1], { _id: 'another' })
    assert.equal(detail.balance, owner.balance)
    assert.equal(detail.tariffId, 'docs')
    assert.equal(detail.registrationOffer.tariffTitle, 'Документы')
    assert.equal(detail.tariffActiveUntil, extendedUntil)
    assert.equal(detail.trialEndsAt, extendedUntil)
    assert.ok(await panel.evaluate(node => node.scrollWidth <= node.clientWidth))
    await page.reload()
    await panel.getByText(/Документы.*02.02.2099/).waitFor()
    assert.deepEqual(errors, [])
    await page.close()
  }
})
