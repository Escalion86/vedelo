const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-tariff-select')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

// Реальные выбор тарифа, диалог подтверждения и загрузка расчётов. Без БД и банка.
const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import TariffSelectContent from './layouts/content/TariffSelectContent'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
  import modalsAtom from '@state/atoms/modalsAtom'
  import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
  const store = createStore()
  store.set(loggedUserAtom, { _id: 'owner', tariffId: 'start', balance: 0 })
  window.currentTariff = () => store.get(loggedUserAtom)?.tariffId
  store.set(modalsFuncAtom, { add: (props) => store.set(modalsAtom, [{ id: 'buy', props }]) })
  window.purchases = []
  store.set(itemsFuncAtom, { user: { set: async (body) => {
    window.purchases.push(body)
    return { _id: 'owner', tariffId: body.tariffId }
  } } })
  createRoot(document.getElementById('root')).render(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <TariffSelectContent />
        <ModalsPortal />
      </QueryClientProvider>
    </Provider>
  )
`
const mocks = {
  '@state/atoms': "export { default as modalsFuncAtom } from '@state/atoms/modalsFuncAtom'",
  '@state/selectors/loggedUserActiveRoleSelector': "import { atom } from 'jotai'; export default atom({})",
  'next/navigation': 'export const useRouter = () => ({push() {}, refresh() { window.refreshed = true }}), useSearchParams = () => new URLSearchParams(location.search)',
  '@helpers/metrikaGoals': 'export const reachGoal = () => {}',
  '@helpers/useSnackbar': 'export default () => ({ error(text) { window.errorText = text }, success() {} })',
  '@helpers/useWorkItemTerminology': "export default () => ({ pluralDative: 'заказам', pluralGenitive: 'заказов' })",
  '@components/Tooltip': 'export default ({children}) => children',
  '@components/ComboBox': 'export default () => null',
}

const preferences = {
  balance: 1500,
  tariffId: 'start',
  tariffActiveUntil: '2099-12-01T00:00:00Z',
  pendingTariffChange: { tariffId: 'free', title: 'Базовый', startsAt: '2099-12-01T00:00:00Z' },
  tariffDiscounts: { 3: 5, 6: 10, 12: 20 },
  tariffs: [
    { _id: 'free', title: 'Базовый', price: 0, quotes: { 1: { blockedReason: 'Можно перейти только после окончания срока' } } },
    { _id: 'start', title: 'Старт', price: 100, quotes: {
      3: { months: 3, quoteKey: 'extendQuarter', current: true, discountPercent: 5,
        chargeAmount: 285, creditAmount: 0, balanceAfter: 1215, missingAmount: 0 },
      6: { months: 6, quoteKey: 'extend', current: true, discountPercent: 10,
        chargeAmount: 540, creditAmount: 0, balanceAfter: 960, missingAmount: 0 },
      12: { months: 12, quoteKey: 'extendAnnual', current: true, discountPercent: 20,
        chargeAmount: 960, creditAmount: 0, balanceAfter: 540, missingAmount: 0 },
    } },
    { _id: 'pro', title: 'Максимум', price: 200, allowCalendarSync: true, quotes: {
      1: { months: 1, quoteKey: 'monthly', chargeAmount: 200, creditAmount: 400, balanceAfter: 1700, missingAmount: 0 },
      3: { months: 3, quoteKey: 'quarter', discountPercent: 5,
        chargeAmount: 570, creditAmount: 400, balanceAfter: 1330, missingAmount: 0 },
      6: { months: 6, quoteKey: 'half', discountPercent: 10,
        chargeAmount: 1080, creditAmount: 400, balanceAfter: 820, missingAmount: 0 },
      12: { months: 12, quoteKey: 'annual', discountPercent: 20,
        chargeAmount: 1920, creditAmount: 400, balanceAfter: 80, missingAmount: 20, paymentAmount: 100 },
    } },
  ],
}

const refund = { refundAmount: 330, bonusAmount: 50, manualAmount: 20 }
const special = {
  _id: 'six', title: 'На полгода', price: 200, allowedMonths: [6],
  quotes: { 6: { months: 6, quoteKey: 'six-only', discountPercent: 10,
    chargeAmount: 1080, creditAmount: 0, balanceAfter: 420, missingAmount: 0 } },
}
const paidSubscription = (shortage = false) => ({
  ...preferences,
  balance: shortage ? 100 : 1500,
  subscription: {
    ownBalance: shortage ? 60 : 1460, bonusBalance: 30, untrackedBalance: 10,
    prepaidAmount: 400, activeUntil: preferences.tariffActiveUntil, autoRenew: true,
    cancellation: { ...refund, quoteKey: 'refund' },
  },
  tariffs: preferences.tariffs.map((tariff) => tariff._id !== 'pro' ? tariff : {
    ...tariff,
    upgrade: {
      upgrade: true, quoteKey: shortage ? 'pay-upgrade' : 'upgrade', activeUntil: preferences.tariffActiveUntil,
      chargeAmount: 534, creditAmount: 400, balanceAfter: shortage ? 66 : 1366,
      missingAmount: shortage ? 34 : 0, paymentAmount: shortage ? 100 : 0,
    },
  }),
})

test('Подписка на 3, 6 и 12 месяцев, продление, зачёт, доплата и повтор при смене цены', { timeout: 120000 }, async () => {
  const harness = await startHarness(entry, mocks)
  try {
    for (const width of [390, 1365]) for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 844 } })
      const errors = []
      const payments = []
      const actions = []
      let data = preferences
      let reads = 0
      page.setDefaultTimeout(5000)
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error' && !m.text().includes('409')) errors.push(m.text())
      })
      await page.route('**/api/billing/config', (route) => route.fulfill({
        json: { data: { paymentProvider: 'tochka', paymentProviderConfigured: true } }
      }))
      await page.route('**/api/billing/preferences', (route) => {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON()
          actions.push(body)
          if (body.action === 'cancel') data.pendingTariffChange = null
          if (body.action === 'autoRenew') data.subscription.autoRenew = body.enabled
          if (body.action === 'terminate') {
            data.tariffId = 'free'
            data.tariffActiveUntil = data.subscription.activeUntil = null
            data.subscription.lastCancellation = { ...refund, status: 'requested' }
          }
        } else reads++
        return route.fulfill({ json: { data } })
      })
      await page.route('**/api/billing/tochka/create', (route) => {
        payments.push(route.request().postDataJSON())
        return route.fulfill({ status: 409, json: { error: 'Стоимость изменилась' } })
      })
      const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' })
      const select = page.getByRole('article').filter({ hasText: 'Максимум' }).getByText('Выбрать тариф')
      const checkWidth = async () => {
        assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll('body, .overflow-auto, article, .ui-btn')]
          .filter((node) => node.scrollWidth > node.clientWidth + 1).map((node) => node.innerText.slice(0, 60))), [])
      }
      await page.goto(harness.origin)
      await page.evaluate((value) => document.body.classList.toggle('theme-dark', value), dark)
      await page.getByText('Можно перейти только после окончания срока').waitFor()
      assert.equal(await button('Выбрать тариф').count(), 1)
      assert.equal(await button('1 месяц').getAttribute('aria-pressed'), 'true')
      const six = button(/6 месяцев.*10%/)
      await six.press('Enter')
      assert.equal(await six.getAttribute('aria-pressed'), 'true')
      await checkWidth()
      await button('Продлить на 6 месяцев').click()
      await page.getByText(/Новый срок начнётся после окончания/).waitFor()
      await page.getByText(/Запланированный переход на «Базовый» отменится/).waitFor()
      await button('Отмена').click()
      assert.deepEqual(await page.evaluate(() => window.purchases), [])
      await button(/12 месяцев.*20%/).click()
      await select.click()
      await page.getByText(/За 12 месяцев со скидкой 20%/).waitFor()
      await page.getByText(/Минимальный платёж — 100 ₽/).waitFor()
      await page.getByText('80 ₽', { exact: true }).waitFor()
      await checkWidth()
      await button('Оплатить через Точку').click()
      await page.waitForFunction(() => window.errorText === 'Стоимость изменилась')
      await button('Оплатить через Точку').waitFor({ state: 'detached' })
      assert.equal(reads, 2)
      assert.equal(payments.length, 1)
      const { idempotenceKey, ...payment } = payments[0]
      assert.ok(idempotenceKey)
      assert.deepEqual(payment, { purpose: 'tariff', tariffId: 'pro', months: 12, quoteKey: 'annual', amount: 100 })
      await six.click()
      await select.click()
      await page.getByText('400 ₽', { exact: true }).waitFor()
      await page.getByText('680 ₽', { exact: true }).waitFor()
      await button('Подключить').click()
      await button('Подключить').waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => window.purchases), [
        { _id: 'owner', tariffId: 'pro', months: 6, quoteKey: 'half' },
      ])
      assert.equal(reads, 3)
      const quarter = button(/3 месяца.*5%/)
      await quarter.press('Enter')
      assert.equal(await quarter.getAttribute('aria-pressed'), 'true')
      await page.getByText('Для выбранного срока оплата сразу за 3 месяца.').waitFor()
      await page.getByRole('article').getByText(/190 ₽ в месяц · экономия 30 ₽/).waitFor()
      await select.click()
      await page.getByText('За 3 месяца со скидкой 5%').waitFor()
      await page.getByText('170 ₽', { exact: true }).waitFor()
      await checkWidth()
      await button('Подключить').click()
      await page.waitForFunction(() => window.purchases.length === 2)
      assert.deepEqual(await page.evaluate(() => window.purchases[1]), {
        _id: 'owner', tariffId: 'pro', months: 3, quoteKey: 'quarter',
      })
      const provider = width === 390 ? (dark ? 'yookassa' : 'tochka') : 'ozon-pay'
      const paymentId = '1234567890abcdefabcdef12'
      await page.route(`**/api/billing/${provider}/sync`, (route) => {
        assert.deepEqual(route.request().postDataJSON(), { paymentId })
        return route.fulfill({ json: { success: true, data: { status: 'succeeded' } } })
      })
      await page.goto(`${harness.origin}/?payment=${provider}&paymentId=${paymentId}`)
      await page.getByText('Платёж подтверждён').waitFor()
      await page.waitForFunction(() => window.refreshed)

      data = paidSubscription(true)
      await page.goto(harness.origin)
      await page.evaluate((value) => document.body.classList.toggle('theme-dark', value), dark)
      await page.getByText('Остаток предоплаты').waitFor()
      assert.equal(await button('1 месяц').count(), 0)
      assert.equal(await button('Выбрать тариф').count(), 0)
      assert.equal(await button('Отключить автопродление').count(), 0)
      const upgrade = page.getByRole('article').getByText('Повысить тариф')
      assert.equal(await quarter.getAttribute('aria-pressed'), 'true')
      await button('Продлить на 3 месяца').click()
      await page.getByText(/Новый срок начнётся после окончания/).waitFor()
      await page.getByText('За 3 месяца со скидкой 5%').waitFor()
      await button('Продлить').click()
      await button('Продлить').waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => window.purchases[0]), {
        _id: 'owner', tariffId: 'start', months: 3, quoteKey: 'extendQuarter',
      })
      await page.getByText(/Доплата до .*134 ₽/).waitFor()
      await button(/12 месяцев.*20%/).click()
      await page.getByText(/Доплата до .*134 ₽/).waitFor()
      await button('Продлить на 12 месяцев').waitFor()
      await upgrade.click()
      await page.getByText('Доплата за переход').waitFor()
      await page.getByText(/Запланированный переход на «Базовый» сохранится/).waitFor()
      await page.getByText(/Не хватает 34 ₽/).waitFor()
      await checkWidth()
      data = paidSubscription()
      await button('Оплатить через Точку').click()
      await button('Оплатить через Точку').waitFor({ state: 'detached' })
      await page.getByText('1 460 ₽', { exact: true }).waitFor()
      const { idempotenceKey: upgradeKey, ...upgradePayment } = payments[1]
      assert.ok(upgradeKey)
      assert.deepEqual(upgradePayment, { purpose: 'tariff', tariffId: 'pro', upgrade: true, quoteKey: 'pay-upgrade', amount: 100 })
      await upgrade.click()
      await page.getByText(/Остаток зачтём по цене покупки/).waitFor()
      await button('Повысить тариф').last().click()
      await page.getByText('Доплата за переход').waitFor({ state: 'detached' })
      assert.deepEqual(await page.evaluate(() => window.purchases[1]), {
        _id: 'owner', tariffId: 'pro', upgrade: true, quoteKey: 'upgrade',
      })
      await button('Отменить переход').click()
      await button('Отключить автопродление').click()
      await page.getByText(/Затем подключится бесплатный тариф/).waitFor()
      await button('Отключить').click()
      await button('Включить автопродление').click()
      await button('Включить').click()
      await button('Отключить автопродление').waitFor()
      await button('Завершить подписку досрочно').click()
      await page.getByText(/Платные функции отключатся сразу/).waitFor()
      for (const amount of [330, 50, 20]) await page.getByText(`${amount} ₽`, { exact: true }).waitFor()
      await checkWidth()
      await button('Отмена').click()
      assert.equal(actions.length, 3)
      await button('Завершить подписку досрочно').click()
      await button('Завершить подписку').click()
      await page.getByText('Заявка на возврат принята').waitFor()
      await page.waitForFunction(() => window.refreshed)
      assert.equal(await page.evaluate(() => window.currentTariff()), 'free')
      assert.equal(await button('Завершить подписку досрочно').count(), 0)
      assert.deepEqual(actions, [
        { action: 'cancel' }, { action: 'autoRenew', enabled: false }, { action: 'autoRenew', enabled: true },
        { action: 'terminate', quoteKey: 'refund' },
      ])
      const revisit = async () => {
        await page.goto(harness.origin)
        await page.evaluate((value) => document.body.classList.toggle('theme-dark', value), dark)
        const plan = page.getByRole('button', { name: /^На полгода / })
        await plan.click()
        assert.equal(await plan.getAttribute('aria-pressed'), 'true')
        await page.getByRole('article').first().getByText('На полгода', { exact: true }).waitFor()
      }
      data = {
        ...preferences, tariffId: 'free', tariffActiveUntil: null, pendingTariffChange: null,
        tariffs: [...preferences.tariffs, special],
      }
      await revisit()
      const specialCard = page.getByRole('article').filter({ hasText: 'На полгода' })
      assert.equal(await button('1 месяц').getAttribute('aria-pressed'), 'true')
      await specialCard.getByText('1 080 ₽', { exact: true }).waitFor()
      await specialCard.getByText('Этот тариф можно оплатить только на 6 месяцев.').waitFor()
      await button(/12 месяцев.*20%/).click()
      await checkWidth()
      await button('Подключить на 6 месяцев').click()
      await page.getByText('За 6 месяцев со скидкой 10%').waitFor()
      await page.getByText(/Продление только вручную/).waitFor()
      assert.equal(await page.getByText(/будет продлеваться на месяц/).count(), 0)
      await button('Подключить').click()
      await page.waitForFunction(() => window.purchases.length === 1)
      assert.deepEqual(await page.evaluate(() => window.purchases[0]), {
        _id: 'owner', tariffId: 'six', months: 6, quoteKey: 'six-only',
      })
      data = paidSubscription()
      data.pendingTariffChange = null
      data.tariffs.push({ ...special, quotes: { 6: { ...special.quotes[6], blockedReason: 'Покупка только после окончания срока' } } })
      await revisit()
      await specialCard.getByText(/Купить этот тариф можно после окончания текущей подписки/).waitFor()
      assert.equal(await specialCard.getByRole('button', { name: /Подключить|Повысить|Перейти/ }).count(), 0)
      data.tariffId = 'six'
      data.subscription.autoRenew = false
      data.subscription.autoRenewAvailable = false
      data.tariffs = [{ ...special, quotes: { 6: { ...special.quotes[6], current: true } } }]
      await revisit()
      await button('Продлить на 6 месяцев').waitFor()
      assert.equal(await page.getByRole('group', { name: 'Срок продления' }).count(), 0)
      assert.equal(await button(/автопродление/).count(), 0)
      await button('Продлить на 6 месяцев').click()
      assert.equal(await page.getByText(/При оплате включится автопродление/).count(), 0)
      await button('Отмена').click()
      data.tariffs = [{ ...special, allowedMonths: [1, 6], quotes: {
        1: { months: 1, quoteKey: 'one', current: true, chargeAmount: 200, creditAmount: 0, balanceAfter: 1300, missingAmount: 0 },
        6: { ...special.quotes[6], current: true },
      } }]
      data.subscription.autoRenewAvailable = true
      await revisit()
      await button('Продлить на 1 месяц').waitFor()
      assert.equal(await quarter.count(), 0)
      assert.equal(await button(/12 месяцев.*20%/).count(), 0)
      await button(/6 месяцев.*10%/).click()
      await button('Продлить на 6 месяцев').waitFor()
      await checkWidth()
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await harness.close()
  }
})

test('Ограниченный тариф на главной и в ручном назначении', { timeout: 120000 }, async (t) => {
  const harness = await startHarness(`
    import { createRoot } from 'react-dom/client'
    import HomePage from './app/page'
    import userTariffChange from './layouts/modals/modalsFunc/userTariffChangeFunc'
    const root = createRoot(document.getElementById('root'))
    if (location.pathname === '/admin') {
      const { Children } = userTariffChange('owner')
      root.render(<Children />)
    } else {
      HomePage().then(page => root.render(page))
    }
  `, {
    ...mocks,
    'next-auth': 'export const getServerSession = async () => null',
    'next/navigation': 'export const redirect = () => {}',
    './api/auth/[...nextauth]/_options': 'export default {}',
    '@server/dbConnect': 'export default async () => {}',
    '@server/aiIncludedEstimate': 'export const withAiIncludedEstimates = list => list',
    '@server/billingConfig': 'export const getBillingConfig = async () => ({ tariffDiscounts: { 3: 5, 6: 10, 12: 20 } })',
    '@server/billingCalculations': "export { calculateTariffChangeQuote } from './server/billingCalculations.js'",
    '@models/Tariffs': `export default { find(filter) {
      if (filter?.hidden?.$ne !== true) throw Error('Must exclude hidden tariffs')
      return { sort: () => ({lean: async () => [
        { _id: 'quarter', title: 'Профи', price: 200, allowedMonths: [3] },
        ${JSON.stringify(special)}
      ]}) }
    } }`,
    '@components/FieldHelp': 'export default () => null',
    '@components/MetrikaLink': 'export default ({ children, href }) => <a href={href}>{children}</a>',
    '@components/home/HomeLanding': 'export default ({children, schemas}) => { window.offers = schemas[2].offers; return <main className="landing-page">{children}</main> }',
    '@state/selectors/userSelector': "import { atom } from 'jotai'; const user = atom({ _id: 'owner', tariffId: 'start' }); export default () => user",
    '@state/selectors/userEditSelector': "import { atom } from 'jotai'; export default atom(null)",
    '@components/ComboBox': 'export default ({items, label}) => <select aria-label={label}>{items.map(({name, value}) => <option key={value} value={value}>{name}</option>)}</select>',
  })
  t.after(() => harness.close())
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await harness.browser.newPage({ viewport: { width, height: 844 } })
    const errors = []
    page.setDefaultTimeout(5000)
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
    await page.route('**/api/billing/preferences*', (route) => route.fulfill({
      json: { data: {
        ...preferences, allowedTariffIds: [],
        tariffs: [...preferences.tariffs, { ...special, hidden: true }],
      } },
    }))
    await page.goto(harness.origin)
    await page.evaluate((value) => document.body.classList.toggle('theme-dark', value), dark)
    await page.getByText('570 ₽ за 3 мес.', { exact: true }).filter({ visible: true }).first().waitFor()
    await page.getByText('1 080 ₽ за 6 мес.', { exact: true }).filter({ visible: true }).first().waitFor()
    assert.deepEqual(await page.evaluate(() => window.offers), [
      { '@type': 'Offer', name: 'Профи на 3 месяца', price: 570, priceCurrency: 'RUB' },
      { '@type': 'Offer', name: 'На полгода на 6 месяцев', price: 1080, priceCurrency: 'RUB' },
    ])
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    await page.goto(harness.origin + '/admin')
    await page.evaluate((value) => document.body.classList.toggle('theme-dark', value), dark)
    await page.getByRole('checkbox', { name: /На полгода/ }).waitFor()
    assert.equal(await page.locator('select').count(), 2)
    assert.equal(await page.locator('option[value="six"]').count(), 0)
    assert.equal(await page.locator('option[value="pro"]').count(), 2)
    assert.deepEqual(errors, [])
    await page.close()
  }
})
