const assert = require('node:assert/strict')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-tariff-periods')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { Provider, createStore } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import { DEFAULT_TARIFF } from './helpers/constants'
  import modalsAtom from './state/atoms/modalsAtom'
  import itemsFuncAtom from './state/atoms/itemsFuncAtom'
  import tariffsAtom from './state/atoms/tariffsAtom'
  import { bindQueryStore } from './state/queryCollectionBridge'
  import tariffFunc from './layouts/modals/modalsFunc/tariffFunc'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  const store = createStore()
  const query = new QueryClient()
  bindQueryStore(store, query)
  window.saved = []
  store.set(itemsFuncAtom, { tariff: { set: (tariff, clone) => {
    window.saved.push({ tariff, clone })
    store.set(tariffsAtom, [tariff])
  } } })
  store.set(tariffsAtom, [{ ...DEFAULT_TARIFF, _id: 'paid', title: 'Профи', price: 500 }])
  window.openPlan = (id, clone = false) => store.set(modalsAtom, [{ id: 'editor', props: tariffFunc(id, clone) }])
  createRoot(document.getElementById('root')).render(
    <Provider store={store}><QueryClientProvider client={query}><ModalsPortal /></QueryClientProvider></Provider>
  )
`

test('Редактор тарифа сохраняет выбор сроков и не разрешает пустой набор', { timeout: 240000 }, async (t) => {
  const harness = await startHarness(entry, {
    'next/navigation': 'export const useRouter = () => ({refresh(){}})',
    '@state/atoms': 'import {atom} from "jotai"; export const modalsFuncAtom=atom({confirm(){}})',
  })
  t.after(() => harness.close())
  for (const width of [390, 1365]) {
    for (const dark of [false, true]) {
      const page = await harness.browser.newPage({
        viewport: { width, height: 840 }, colorScheme: dark ? 'dark' : 'light',
      })
      const errors = []
      page.setDefaultTimeout(7500)
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
      await page.goto(harness.origin)
      await page.evaluate((value) => {
        document.body.classList.toggle('theme-dark', value)
        window.openPlan('paid')
      }, dark)
      const checkbox = (name) => page.getByRole('checkbox', { name, exact: true })
      const month = checkbox('1 месяц')
      const quarter = checkbox('3 месяца')
      const half = checkbox('6 месяцев')
      const year = checkbox('12 месяцев')
      const coach = checkbox('Помощник разговора')
      const save = page.getByRole('button', { name: 'Применить', exact: true })
      await month.waitFor()
      for (const term of [month, quarter, half, year]) assert.equal(await term.isChecked(), true)
      assert.equal(await save.count(), 0)
      assert.equal(await coach.isChecked(), false)
      await coach.press('Space')
      assert.equal(await coach.isChecked(), true)
      assert.equal(await save.isDisabled(), false)
      await month.press('Space')
      await year.click()
      await quarter.press('Space')
      await page.getByText('Тариф можно оплатить только за 6 месяцев сразу.').waitFor()
      await page.getByText('Без помесячной оплаты продление только вручную.').waitFor()
      assert.equal(await save.isDisabled(), false)
      await half.click()
      await page.getByText('Выберите хотя бы один срок оплаты').waitFor()
      // The modal footer receives disabled state in an effect after the editor renders.
      await page.getByRole('button', { name: 'Применить', exact: true, disabled: true }).waitFor()
      assert.equal(await save.isDisabled(), true)
      assert.equal(await page.evaluate(() => window.saved.length), 0)
      await quarter.click()
      await page.getByText('Тариф можно оплатить только за 3 месяца сразу.').waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      const bounds = await year.boundingBox()
      assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width)
      await save.click()
      await page.waitForFunction(() => window.saved.length === 1)
      assert.deepEqual(await page.evaluate(() => window.saved[0].tariff.allowedMonths), [3])
      assert.equal(await page.evaluate(() => window.saved[0].tariff.allowCallCoach), true)
      await month.waitFor({ state: 'detached' })
      await page.evaluate(() => window.openPlan('paid', true))
      await half.waitFor()
      assert.equal(await quarter.isChecked(), true)
      assert.equal(await half.isChecked(), false)
      assert.equal(await month.isChecked(), false)
      assert.equal(await year.isChecked(), false)
      assert.equal(await coach.isChecked(), true)
      await year.click()
      await half.click()
      await page.getByRole('button', { name: 'Создать', exact: true }).click()
      await page.waitForFunction(() => window.saved.length === 2)
      const clone = await page.evaluate(() => window.saved[1])
      assert.equal(clone.clone, true)
      assert.equal(clone.tariff.allowCallCoach, true)
      assert.deepEqual(clone.tariff.allowedMonths, [3, 6, 12])
      await month.waitFor({ state: 'detached' })
      await page.evaluate(() => window.openPlan())
      await page.getByText('Стоимость в месяц (₽)').first().waitFor()
      assert.equal(await month.count(), 0)
      assert.equal(await coach.isChecked(), false)
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
})
