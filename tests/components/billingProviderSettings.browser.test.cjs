const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-billing-settings')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import Settings from './layouts/content/SiteBillingProviderContent'
  window.client = new QueryClient()
  window.client.setQueryData(['billing-config'], {tariffDiscounts: {6: 0, 12: 0}})
  createRoot(document.getElementById('root')).render(
    <QueryClientProvider client={window.client}><Settings /></QueryClientProvider>
  )
`

test('Скидки на подписку — проверка процентов, повтор сохранения и обновление настроек', { timeout: 180000 }, async (t) => {
  const harness = await startHarness(entry, {
    '@helpers/useSnackbar': `export default () => ({
      success: (value) => window.success = value,
      error: (value) => window.failure = value
    })`,
  })
  t.after(() => harness.close())
  for (const width of [390, 1365]) {
    for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 840 } })
      const errors = []
      const saves = []
      const data = {
        paymentProvider: 'tochka',
        providers: [
          { id: 'tochka', title: 'Точка Банк', configured: false },
          { id: 'ozon-pay', title: 'Ozon Банк', configured: true },
        ],
        tariffDiscounts: { 6: 0, 12: 0 },
      }
      let release
      const wait = new Promise((resolve) => { release = resolve })
      page.setDefaultTimeout(6000)
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error' && !message.text().includes('409')) errors.push(message.text())
      })
      await page.route('**/api/site/billing-provider', async (route) => {
        if (route.request().method() === 'PUT') {
          saves.push(route.request().postDataJSON())
          if (saves.length === 1) {
            await wait
            return route.fulfill({ status: 409, json: { error: 'Ошибка сохранения' } })
          }
          Object.assign(data, saves.at(-1))
        }
        return route.fulfill({ json: { success: true, data } })
      })
      await page.goto(harness.origin)
      await page.evaluate((value) => document.body.classList.toggle('theme-dark', value), dark)
      const quarter = page.getByLabel('Скидка за 3 месяца, %')
      const half = page.getByLabel('Скидка за 6 месяцев, %')
      const year = page.getByLabel('Скидка за 12 месяцев, %')
      const save = page.getByRole('button', { name: 'Сохранить', exact: true })
      assert.equal(await save.isDisabled(), true)
      assert.equal(await quarter.inputValue(), '0')
      for (const invalid of ['-1', '100', '5.5', '']) {
        await quarter.fill(invalid)
        await page.getByText('Целое число от 0 до 99').waitFor()
        assert.equal(await save.isDisabled(), true)
      }
      await quarter.fill('5')
      await half.fill('10')
      await year.fill('20')
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await save.click()
      await page.getByRole('button', { name: 'Сохраняем…' }).waitFor()
      assert.equal(await quarter.isDisabled(), true)
      assert.equal(await half.isDisabled(), true)
      release()
      await page.waitForFunction(() => window.failure === 'Ошибка сохранения')
      assert.equal(await quarter.inputValue(), '5')
      assert.equal(await year.inputValue(), '20')
      await save.click()
      await page.waitForFunction(() => window.success && window.client.getQueryState(['billing-config']).isInvalidated)
      assert.equal(await save.isDisabled(), true)
      assert.deepEqual(saves, Array(2).fill({ tariffDiscounts: { 3: 5, 6: 10, 12: 20 } }))
      await page.getByRole('radio', { name: 'Ozon Банк' }).check()
      await year.fill('0')
      await save.click()
      await page.waitForFunction(() => document.querySelector('button[type="submit"]:disabled') && !document.querySelector('[aria-busy]'))
      assert.deepEqual(saves.at(-1), { paymentProvider: 'ozon-pay', tariffDiscounts: { 3: 5, 6: 10, 12: 0 } })
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
})

test('Возврат подписки — подтверждение, сверка банка и отдельная ручная часть', { timeout: 180000 }, async (t) => {
  const harness = await startHarness(entry.replace('./layouts/content/SiteBillingProviderContent', './components/SubscriptionRefundQueue'))
  t.after(() => harness.close())
  for (const width of [390, 1365]) {
    for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 840 } })
      const errors = []
      const calls = []
      const item = {
        userId: '1'.repeat(24), tenantId: '2'.repeat(24), cancellationId: 'cancel',
        name: 'Пользователь', requestedAt: '2026-03-01T10:00:00Z', tariffTitle: 'Годовой тариф',
        parts: [{ paymentId: '3'.repeat(24), amountKopecks: 123450, status: 'requested' }],
        manualAmount: 40, bonusAmount: 10,
      }
      page.setDefaultTimeout(7000)
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
      await page.route('**/api/billing/cancellations*', async (route) => {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON()
          calls.push(body)
          if (body.action === 'resolveManual') item.manualAmount = 0
          else item.parts[0].status = body.action === 'start' ? 'pending' : 'succeeded'
          return route.fulfill({ json: { success: true, data: { status: item.manualAmount ? 'review' : 'succeeded' } } })
        }
        return route.fulfill({ json: { success: true, data: item.manualAmount ? [item] : [], hasMore: false } })
      })
      await page.goto(harness.origin)
      await page.evaluate((value) => document.body.classList.toggle('theme-dark', value), dark)
      const click = (name) => page.getByRole('button', { name }).click()
      await click(/^Вернуть /)
      await click('Отмена')
      assert.equal(calls.length, 0)
      await click(/^Вернуть /)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      await click('Подтвердить возврат')
      await click('Проверить в банке')
      await page.getByText(/Банк подтвердил возврат/).waitFor()
      await click('Завершить сверку')
      await click('Возврат выполнен вручную')
      await page.getByText('Возврат завершён').waitFor()
      assert.deepEqual(calls.map((body) => body.action), ['start', 'sync', 'resolveManual'])
      assert.equal(calls[0].paymentId, item.parts[0].paymentId)
      assert.equal(calls[0].amountKopecks, undefined)
      assert.equal(calls[2].confirmed, true)
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
})
