const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const atom = value => `import {atom} from 'jotai'; export default atom(${JSON.stringify(value)})`
const mocks = {
  'next/image': 'export default () => null',
  'next/navigation': `export const useRouter = () => ({push(){}, refresh(){}})
    export const useSearchParams = () => new URLSearchParams(location.search)`,
  'next/dynamic': "import React from 'react'; export default load => React.lazy(load)",
  '@state/atoms/loggedUserAtom': atom({
    _id: 'demo', role: 'user', balance: 780, tariffId: 'basic',
    registrationOffer: {
      tariffId: 'basic', tariffTitle: 'Старт', startedAt: new Date().toISOString(),
      endsAt: new Date(Date.now() + 14 * 86400000).toISOString(),
      welcomeMessage: 'Добро пожаловать в Ведело!', featureLabels: ['Документы', 'Статистика'],
    },
  }),
  '@state/atoms/tariffsAtom': atom([{ _id: 'basic', title: 'Старт' }]),
  '@state/atoms/siteSettingsAtom': atom({}),
  '@state/atoms/modalsFuncAtom': atom({}),
  '@state/selectors/userEditSelector': atom(null),
  '@helpers/useSnackbar': 'export default () => ({ success(){}, error(){}, warning(){} })',
  '@helpers/tariffAccess': 'export const getUserTariffAccess = () => ({ allowAi:true, allowStatistics:true })',
  '@helpers/useStatisticsQuery': 'export const useStatisticsQuery = () => ({data:{}})',
  '@helpers/useWorkItemTerminology': "export default () => ({pluralCapitalized:'Заказы',pluralGenitive:'заказов'})",
  '@components/ManualBalanceChargeForm': 'export default () => null',
  '@components/PromoCodeRedeem': 'export default () => <label>Ввод кода<input/></label>',
  '@components/PaymentReceiptControl': 'export default () => null',
  '@components/GoogleCalendarImportSettings': 'export default () => <p>Период календаря</p>',
  '@components/FileImportSettings': 'export default () => <label>Выбор файла<input type="file"/></label>',
  '@helpers/usePaymentHistoryQuery': `const items = [
    {id:'p1', title:'Оплата тарифа', direction:'out', status:'succeeded', amount:499, occurredAt:'2026-10-11'},
    {id:'p2', title:'Новое пополнение', direction:'in', status:'pending', amount:500, occurredAt:'2026-10-10', management:{syncProvider:'ozon-pay'}},
  ]; export const usePaymentHistoryQuery = () => ({data:{pages:[{data:{items}}]}})`,
}

const responses = {
  '/api/referrals': { percent: 15, referrals: [
    {user: {_id:'guest', firstName:'Демо'}, rewardsCount:1, rewardsTotal:140},
    {user: {_id:'other', firstName:'Пример'}, rewardsCount:0, rewardsTotal:0},
  ] },
  '/api/ai/settings': { markupCoefficient: 1.5, platformConfigured: true },
  '/api/ai/usage': { summary:{providerCost:100, charged:150, operations:10, margin:50},
    breakdown: [
      {feature:'voice_transcription',providerCost:70,charged:105,operations:7},
      {feature:'file_import',providerCost:30,charged:45,operations:3},
    ], users:[], recent:[] },
}
const entry = `import React from 'react'
  import {createRoot} from 'react-dom/client'
  import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
  import billing from './layouts/content/BillingHistoryContent'
  import referrals from './layouts/content/ReferralsContent'
  import transfer from './layouts/content/ImportExportContent'
  import ai from './layouts/content/AiUsageAdminContent'
  const params = new URLSearchParams(location.search)
  const Page = {billing, referrals, transfer, ai}[params.get('page')]
  document.body.classList.toggle('theme-dark', params.get('theme')==='dark')
  createRoot(document.querySelector('#root')).render(<QueryClientProvider client={new QueryClient()}>
    <React.Suspense fallback="Загрузка"><Page/></React.Suspense>
  </QueryClientProvider>)`

test('История операций, приглашения, импорт и расходы ИИ на телефоне и компьютере', {
  timeout: 240000,
  skip: !process.env.ESBUILD_MODULE || !process.env.PLAYWRIGHT_MODULE,
}, async t => {
  const harness = await startHarness(entry, mocks)
  t.after(() => harness.close())
  for (const width of [390, 1365]) for (const theme of ['light', 'dark']) {
    const page = await harness.browser.newPage({ viewport: {width, height:840}, colorScheme:theme })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.setDefaultTimeout(15000)
    await page.route('**/*', route => {
      const url = new URL(route.request().url())
      if (url.origin !== harness.origin) return route.abort()
      if (responses[url.pathname]) return route.fulfill({ json:{ success:true, data:responses[url.pathname] } })
      if (url.pathname !== '/') return route.abort()
      return route.continue()
    })
    const open = name => page.goto(harness.origin + '/?page=' + name + '&theme=' + theme)
    const button = name => page.getByRole('button', {name})
    const check = async name => {
      assert.deepEqual(errors, [], name)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
      if (process.env.PERIOD_QA_DIR && !process.env.PERIOD_QA_NO_CAPTURE)
        await page.screenshot({path:path.join(artifactDir, 'service-' + name + '-' + width + '-' + theme + '.png')})
    }
    await open('billing')
    const trial = page.getByRole('region', {name:'Пробный доступ'})
    await trial.waitFor()
    await button(/Бесплатно до/).waitFor()
    const welcome = trial.getByText('Добро пожаловать в Ведело!', {exact:true})
    assert.equal(await welcome.isVisible(), false)
    await trial.getByText(/14 дней/).click()
    await welcome.waitFor()
    await trial.getByText('Документы', {exact:true}).waitFor()
    await check('trial')
    await trial.getByText(/14 дней/).click()
    await button(/Новое пополнение/).click()
    await button('Проверить платёж').waitFor()
    assert.equal(await page.getByLabel('Ввод кода').isVisible(), false)
    await check('billing')
    if (width === 390) await button('К операциям').click()
    await button('Промокод').click()
    await page.getByLabel('Ввод кода').waitFor()
    await open('referrals')
    await button(/Демо/).click()
    await page.getByText('Начислений', {exact:true}).waitFor()
    await check('referrals')
    if (width === 390) await button('К приглашениям').click()
    await button(/Пример/).click()
    await page.getByText('Без бонуса', {exact:true}).first().waitFor({state:'attached'})
    await open('transfer')
    await button(/Из файла/).click()
    await page.getByLabel('Выбор файла').waitFor()
    await check('import')
    await page.getByRole('tab', {name:'Экспорт'}).click()
    await page.getByText('Какие данные нужны?').waitFor()
    const orders = page.getByRole('checkbox', {name:'Заказы'})
    assert.ok(await orders.isChecked())
    await orders.uncheck()
    assert.equal(await page.locator('dl dt').count(), 2)
    await check('export')
    await open('ai')
    await button(/Импорт из файла/).click()
    assert.equal(await page.getByRole('progressbar').getAttribute('value'), '0.3')
    await check('ai')
    await page.close()
  }
})
