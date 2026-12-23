const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-coach-line')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { bindQueryStore } from './state/queryCollectionBridge'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import IntegrationsContent from './layouts/content/IntegrationsContent'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import tariffsAtom from '@state/atoms/tariffsAtom'
  import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
  const store = createStore()
  const client = new QueryClient()
  bindQueryStore(store, client)
  store.set(tariffsAtom, [
    { _id: 'plan', allowCallCoach: true, allowAi: true, allowTelephony: true },
    { _id: 'coach', allowCallCoach: true },
    { _id: 'disabled', allowCallCoach: false, allowAi: true, allowTelephony: true },
    { _id: 'legacy', allowAi: true, allowTelephony: true },
    { _id: 'phone', allowAi: false, allowTelephony: true },
    { _id: 'ai', allowAi: true, allowTelephony: false },
  ])
  window.setUser = ({syncOff, aiOff, ...overrides} = {}) => {
    store.set(siteSettingsAtom, { custom: { disableServerSync: !!syncOff, aiIntegrationEnabled: !aiOff } })
    store.set(loggedUserAtom, {
      _id: 'owner', role: 'user', tenantId: 'owner', tariffId: 'coach', ...overrides
    })
    return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
  }
  window.setUser({tariffId: 'legacy'})
  createRoot(document.getElementById('root')).render(
    <Provider store={store}><QueryClientProvider client={client}>
      <IntegrationsContent />
    </QueryClientProvider></Provider>
  )
`
const mocks = {
  '@state/atoms':
    "import { atom } from 'jotai'; export const modalsFuncAtom = atom({})",
  '@helpers/useSnackbar': 'export default () => ({success() {}, error() {}})',
  '@helpers/CRUD': 'export const postData = () => {}',
  'next/image': 'export default () => null',
  '@components/OzonPaySettings':
    'export const useOzonPaySettings = () => ({}); export default () => null',
  ...Object.fromEntries(
    [
      'GoogleCalendarSettings',
      'LocalAiSettings',
      'TelegramPushAudience',
      'TelegramQuestionnaireSettings',
    ].map((name) => ['@components/' + name, 'export default () => null'])
  ),
}

const empty = {
  enabled: false,
  did: '',
  mobile: '',
  callerId: '',
  displayMode: 'company',
  status: 'off',
}

test(
  'Интеграции → линия Novofon, подтверждение, отключение и смена владельца',
  { timeout: 240000 },
  async (t) => {
    const harness = await startHarness(entry, mocks)
    t.after(() => harness.close())
    for (const width of [360, 1280]) {
      const page = await harness.browser.newPage({
        viewport: { width, height: 840 },
      })
      const errors = []
      const requests = []
      const puts = []
      const did = '74950000001'
      const mobile = '79000000002'
      const callerId = '74950000003'
      let line = empty
      let hold = false
      let fail = true
      let release
      const paused = new Promise((resolve) => {
        release = resolve
      })
      const button = (name) => page.getByRole('button', { name })
      const coach = button('Помощник разговора')
      const incoming = page.getByLabel('Входящий номер Novofon')
      const company = page.getByLabel('Номер компании (АОН)')
      const mode = page.getByLabel('Какой номер виден на мобильном')
      const login = (data) =>
        page.evaluate((user) => window.setUser(user), data)
      page.setDefaultTimeout(6000)
      page.on('pageerror', (err) => errors.push(err.message))
      page.on('console', (msg) => {
        if (['error', 'warning'].includes(msg.type())) errors.push(msg.text())
      })
      await page.route('**/api/**', async (route) => {
        const request = route.request()
        if (!request.url().endsWith('/api/calls/coach/line'))
          return route.fulfill({ json: { success: true, data: {} } })
        const owner = request.headers()['x-coach-owner']
        requests.push(owner)
        if (owner === 'other')
          return route.fulfill({ json: { success: true, line: empty } })
        if (fail) {
          fail = false
          return route.fulfill({
            json: { success: false, error: 'Настройки временно недоступны' },
          })
        }
        if (request.method() === 'PUT') {
          const submitted = request.postDataJSON()
          puts.push(submitted)
          if (hold) await paused
          line = {
            ...line,
            ...submitted,
            status: submitted.enabled ? 'pending' : 'off',
          }
        }
        await route.fulfill({ json: { success: true, line } })
      })
      await page.goto(harness.origin)
      await button('Novofon IP-телефония').waitFor()
      assert.equal(await coach.count(), 0)
      for (const blocked of [
        { tariffId: 'disabled' },
        { role: 'dev', tariffId: 'disabled' },
        { role: 'admin', tariffId: 'legacy' },
        { tariffId: 'phone' },
        { tariffId: 'ai' },
        { tariffId: null },
        { role: 'dev', tariffId: null },
        { registrationOffer: { tariffId: 'coach', endsAt: '2020-01-01' } },
        { tenantId: 'other' },
        { registrationType: 'demo' },
        { archive: true },
        { impersonation: { active: true } },
        { syncOff: true },
      ]) {
        await login(blocked)
        assert.equal(await coach.count(), 0, JSON.stringify(blocked))
      }
      for (const role of ['user', 'dev', 'admin']) {
        await login({ role, tariffId: 'plan' })
        assert.equal(await coach.count(), 1, role)
      }
      await login({ aiOff: true })
      assert.equal(await coach.count(), 1)
      assert.equal(await button('Novofon IP-телефония').count(), 0)
      assert.equal(await button('ИИ-провайдер').count(), 0)
      assert.deepEqual(requests, [])
      await coach.click()
      await page.getByText(/ИИ отключён/).waitFor()
      await login({})
      assert.equal(await page.getByText(/ИИ отключён/).count(), 0)
      await page.getByText('Настройки временно недоступны').waitFor()
      await button('Повторить').click()
      assert.equal(await incoming.inputValue(), '')
      assert.equal(await mode.inputValue(), 'company')
      await incoming.fill(did)
      await page.getByLabel('Мобильный для переадресации').fill(mobile)
      assert.equal(await company.getAttribute('placeholder'), did)
      await button('Включить помощника').click()
      await page.getByText(/Линия ждёт подтверждения/).waitFor()
      assert.deepEqual(puts[0], {
        enabled: true,
        did,
        mobile,
        callerId: did,
        displayMode: 'company',
      })
      for (const dark of [false, true]) {
        await page.evaluate(
          (value) => document.body.classList.toggle('theme-dark', value),
          dark
        )
        await page.screenshot({
          path: path.join(artifactDir, 'line-' + width + '-' + dark + '.png'),
        })
        assert.equal(
          await page.evaluate(
            () => document.documentElement.scrollWidth > innerWidth
          ),
          false
        )
        assert.equal(
          await page
            .locator('form')
            .evaluate((el) => el.scrollWidth > el.clientWidth),
          false
        )
      }
      line = { ...line, status: 'ready' }
      await button('Проверить статус').click()
      await page.getByText(/Маршрут подтверждён/).waitFor()
      await company.fill(callerId)
      await mode.selectOption('caller')
      await button('Сохранить изменения').click()
      await page.getByText(/Линия ждёт подтверждения/).waitFor()
      assert.deepEqual(puts[1], {
        enabled: true,
        did,
        mobile,
        callerId,
        displayMode: 'caller',
      })
      await button('Отключить помощника').click()
      await button('Включить помощника').waitFor()
      assert.deepEqual(puts[2], { enabled: false })
      hold = true
      const requestSent = page.waitForRequest((req) => req.method() === 'PUT')
      await button('Включить помощника').click()
      await requestSent
      await login({ _id: 'other', tenantId: 'other' })
      assert.equal(await incoming.count(), 0)
      await coach.click()
      assert.equal(await incoming.inputValue(), '')
      const saved = page.waitForResponse(
        (res) => res.request().method() === 'PUT'
      )
      release()
      await saved
      await page.evaluate(
        () => new Promise((resolve) => requestAnimationFrame(() => resolve()))
      )
      assert.equal(await incoming.inputValue(), '')
      assert.equal(await mode.inputValue(), 'company')
      assert.deepEqual(requests, [
        'owner',
        'owner',
        'owner',
        'owner',
        'owner',
        'owner',
        'owner',
        'other',
      ])
      assert.equal(
        await page
          .evaluate(() => JSON.stringify(localStorage))
          .then((data) => data.includes(mobile)),
        false
      )
      await login({ _id: 'other', tenantId: 'other', tariffId: 'disabled' })
      assert.equal(await coach.count(), 0)
      assert.equal(await incoming.count(), 0)
      assert.deepEqual(errors, [])
      await page.close()
    }
  }
)
