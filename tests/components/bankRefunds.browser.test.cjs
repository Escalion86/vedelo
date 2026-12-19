const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

const providerModule = process.env.PLAYWRIGHT_MODULE
const buildModule = process.env.ESBUILD_MODULE
const paymentId = '66a000000000000000000001'
const tenantId = '66a000000000000000000002'
const eventId = '66a000000000000000000003'

const app = `
  import { createRoot } from 'react-dom/client'
  import { Provider, createStore } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import { modalsAtom, modalsFuncAtom } from './state/atoms'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import BillingOperationsContent from './layouts/content/BillingOperationsContent'
  import EventOzonPayments from './components/EventOzonPayments'
  const store = createStore()
  let modalId = 0
  store.set(modalsFuncAtom, { add: props => store.set(modalsAtom, modals =>
    modals.some(entry => entry.props.uid === props.uid) ? modals : [...modals, { id: ++modalId, props }]) })
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const tracked = ['paymentHistory', 'users', 'missingPaymentReceiptsCount', 'transactions', 'statistics', 'clientRelations']
  window.resetTracking = () => tracked.forEach(key => client.setQueryData([key], true))
  window.invalidated = () => tracked.filter(key => client.getQueryState([key])?.isInvalidated)
  window.resetTracking()
  const isPlatform = location.pathname === '/operations'
  createRoot(document.querySelector('main')).render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        {isPlatform ? <BillingOperationsContent /> : <div style={{maxWidth:620, margin:'auto', padding:16}}>
          <EventOzonPayments tenantId="${tenantId}" eventId="${eventId}" canCreate defaultAmount={16000}
            defaultEmail="qa@example.test" defaultServiceName="Фотосъёмка" />
        </div>}
        <ModalsPortal />
      </QueryClientProvider>
    </Provider>
  )
`

test('банковский возврат в администрировании и карточке заказа', {
  skip: !providerModule || !buildModule,
  timeout: 120000,
}, async () => {
  const esbuild = require(buildModule)
  const { chromium } = require(providerModule)
  const mocks = {
    'next/navigation': 'export const useRouter = () => ({ refresh() {} })',
    '@components/Tooltip': 'export default ({ children }) => children',
    '@components/PaymentReceiptControl': 'export default () => null',
    '@components/PeriodPicker': 'export default () => null',
    '@helpers/useSnackbar': 'export default () => ({ success(){}, info(){}, error(){} })',
  }
  const bundle = await esbuild.build({
    stdin: { contents: app, resolveDir: process.cwd(), loader: 'jsx' },
    bundle: true, write: false, outdir: 'memory', jsx: 'automatic', tsconfig: 'jsconfig.json',
    loader: { '.js': 'jsx' },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [{ name: 'refund-test', setup(build) {
      build.onResolve({ filter: /^(next\/navigation|@components\/(Tooltip|PaymentReceiptControl|PeriodPicker)|@helpers\/useSnackbar)$/ },
        ({ path }) => ({ path, namespace: 'stub' }))
      build.onLoad({ filter: /.*/, namespace: 'stub' }, ({ path }) => ({ contents: mocks[path], loader: 'jsx' }))
    } }],
  })
  const styles = (await fs.readFile('app/globals.css', 'utf8'))
    .replace("@import 'tailwindcss';", "@import 'tailwindcss' source(none);")
  const { css } = await require('postcss')([require('@tailwindcss/postcss')()]).process(
    styles, { from: path.resolve('app/globals.css') }
  )
  const browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH })
  try {
    for (const width of [390, 1365]) for (const dark of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: dark ? 'dark' : 'light' })
      page.setDefaultTimeout(7500)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      const platformCalls = [], crmCalls = []
      let bankRefundStatus = dark ? 'failed' : null
      let crmPayment = {
        id: paymentId, amount: 499.5, serviceName: 'Фотосъёмка', receiptEmail: 'fixture@example.test',
        status: 'paid', transactionId: 'original-transaction', canRefund: true,
      }
      const bankRefund = () => ({
        bankRefundStatus, bankRefundAmount: 499.5, bankRefundAdjustmentRequired: bankRefundStatus === 'succeeded',
      })
      const crmPath = `/api/events/${eventId}/ozon-pay`
      await page.route('https://vedelo.test/**', async (route) => {
        const request = route.request()
        const pathname = new URL(request.url()).pathname
        if (['/operations', '/event'].includes(pathname)) return route.fulfill({ contentType: 'text/html; charset=utf-8', body:
          `<!doctype html><html lang="ru"><head><meta charset="utf-8"><title>Возвраты Ведело</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body class="${dark ? 'theme-dark' : ''}"><main></main></body></html>` })
        if (pathname === '/api/billing/cancellations') return route.fulfill({ json: { success: true, data: [], hasMore: false } })
        if (pathname === '/api/billing/operations') return route.fulfill({ json: { data: [{
          id: paymentId, title: 'Оплата тарифа', amount: 499.5, sourceTitle: 'Точка', status: 'succeeded', direction: 'in',
          management: { canRefund: !bankRefundStatus || bankRefundStatus === 'failed', refundTenantId: tenantId, ...bankRefund() },
          user: { id: 'buyer', name: 'Покупатель' },
        }], meta: { page: 1, total: 1, pageCount: 1 } } })
        if (pathname === `/api/billing/refunds/${paymentId}`) {
          const body = request.postDataJSON()
          platformCalls.push(body)
          bankRefundStatus = body.action === 'start' ? 'reconciliation_required' : 'succeeded'
          return route.fulfill({ json: { success: true, data: bankRefund() } })
        }
        if (pathname === crmPath) return route.fulfill({ json: { payments: [crmPayment], enabled: true } })
        if (pathname === `${crmPath}/${paymentId}/refund` || pathname === `${crmPath}/${paymentId}`) {
          const start = pathname.endsWith('/refund')
          crmCalls.push([start ? 'start' : 'sync', request.method(), request.postData()])
          crmPayment = {
            ...crmPayment, canRefund: false,
            ...(start ? { refundStatus: 'pending' } : {
              refundStatus: 'succeeded', status: 'refunded', refundTransactionId: 'refund-transaction', refundAdjustmentRequired: dark,
            }),
          }
          return route.fulfill({ json: { payment: crmPayment } })
        }
        return route.abort()
      })

      const open = async (scene) => {
        await page.goto(`https://vedelo.test/${scene}`)
        await page.addStyleTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.css')).text })
        await page.addScriptTag({ content: bundle.outputFiles.find(file => file.path.endsWith('.js')).text })
        assert.equal(await page.title(), 'Возвраты Ведело')
      }
      const start = page.getByRole('button', { name: 'Вернуть платёж', exact: true })
      const retryFailed = page.getByRole('button', { name: 'Повторить возврат', exact: true })
      const platformStart = dark ? retryFailed : start
      const dialogTitle = page.getByText('Вернуть платёж?', { exact: true })
      const confirm = page.getByRole('button', { name: 'Вернуть 499,5 ₽' })
      const sync = page.getByRole('button', { name: 'Проверить возврат' })

      await open('operations')
      await page.getByRole('button', { name: /Оплата тарифа/ }).click()
      await platformStart.click()
      await dialogTitle.waitFor()
      await page.getByText(/Точка вернёт 499,5 ₽/).waitFor()
      assert.equal((await confirm.boundingBox()).height >= 40, true)
      await page.getByRole('button', { name: 'Отмена', exact: true }).click()
      await dialogTitle.waitFor({ state: 'hidden' })
      assert.deepEqual(platformCalls, [])
      await platformStart.click()
      await confirm.evaluate((button) => { button.click(); button.click() })
      await page.getByText(/Возврат требует сверки/).waitFor()
      await dialogTitle.waitFor({ state: 'hidden' })
      assert.deepEqual(platformCalls, [{ action: 'start', tenantId }])
      assert.equal(await start.count(), 0)
      assert.equal(await retryFailed.count(), 0)
      await sync.click()
      await page.getByText(/Деньги возвращены/).waitFor()
      await page.getByText('Проверьте баланс и тариф после возврата.').waitFor()
      assert.deepEqual(platformCalls, [{ action: 'start', tenantId }, { action: 'sync', tenantId }])
      await page.waitForFunction(() => window.invalidated().includes('paymentHistory'))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

      await open('event')
      const capture = async scene => {
        if (process.env.QA_SCREENSHOT_DIR) await page.screenshot({
          animations: 'disabled',
          path: path.join(process.env.QA_SCREENSHOT_DIR, `payment-${scene}-${width}-${dark ? 'dark' : 'light'}.png`),
        })
      }
      await page.getByRole('button', { name: 'Создать ссылку на оплату' }).click()
      assert.equal(await page.getByLabel('Email для чека').inputValue(), 'qa@example.test')
      assert.ok(await page.locator('form').evaluate(form => form.scrollWidth <= form.clientWidth))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await capture('link')
      await page.getByRole('button', { name: 'Отмена', exact: true }).click()
      await page.getByLabel('Email для чека').waitFor({ state: 'hidden' })
      assert.deepEqual(crmCalls, [])
      await start.click()
      await page.getByText(/Ozon Банк вернёт 499,5 ₽/).waitFor()
      await confirm.waitFor()
      await capture('refund')
      await confirm.click()
      await page.getByText(/Возврат ожидает подтверждения банка/).waitFor()
      await dialogTitle.waitFor({ state: 'hidden' })
      assert.deepEqual(crmCalls, [['start', 'POST', null]])
      assert.equal(await start.count(), 0)
      await page.evaluate(() => window.resetTracking())
      await sync.click()
      await page.getByText(/499,5 ₽ · Возврат/).waitFor()
      assert.equal(await page.getByText('Сверьте операции в разделе «Финансы».').count(), dark ? 1 : 0)
      assert.deepEqual(crmCalls, [['start', 'POST', null], ['sync', 'POST', null]])
      await page.waitForFunction(() => ['transactions', 'statistics', 'clientRelations'].every(key => window.invalidated().includes(key)))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      assert.deepEqual(errors, [], `${width}px и ${dark ? 'тёмная' : 'светлая'} тема`)
      await page.close()
    }
  } finally {
    await browser.close()
  }
})
