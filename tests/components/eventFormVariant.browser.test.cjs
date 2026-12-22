const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const { tmpdir } = require('node:os')

// Даже если локально сохранилась классическая форма, доступ зависит от пользователя.
const app = `
  import { createRoot } from 'react-dom/client'
  import { Provider, createStore } from 'jotai'
  import { bindQueryStore } from './state/queryCollectionBridge'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import { queryKeys } from '@helpers/queryKeys'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
  import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'
  import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
  import EventCard from './layouts/cards/EventCard'
  import SettingsContent from './layouts/content/SettingsContent'

  const params = new URLSearchParams(location.search)
  localStorage.setItem('theme', params.get('theme'))
  const store = createStore()
  const query = new QueryClient({defaultOptions:{queries:{enabled:false, staleTime:Infinity}}})
  bindQueryStore(store, query)
  const settings = {custom:{eventFormVariant:'classic', primaryEntityTerminology:'orders'}}
  const event = {_id:'one', status:'active', eventType:'Юбилей', eventDate:'2099-06-02T18:00'}
  query.setQueryData(queryKeys.siteSettings, settings)
  query.setQueryData(queryKeys.clients(), [])
  store.set(windowDimensionsAtom, {width:innerWidth, height:innerHeight})
  store.set(siteSettingsAtom, settings)
  store.set(loggedUserAtom, {_id:'demo', createdAt:params.get('createdAt') || undefined})
  store.set(modalsFuncAtom, {event:{edit:(_, options) => window.editTab = options.initialTab}})
  createRoot(document.getElementById('root')).render(
    <Provider store={store}><QueryClientProvider client={query}>
      <EventCard eventId={event._id} event={event}/>
      <SettingsContent/>
    </QueryClientProvider></Provider>
  )
`

let harness
test.before(async () => {
  process.env.PERIOD_QA_DIR ||= path.join(tmpdir(), 'vedelo-event-form')
  process.env.ESBUILD_MODULE ||=
    require.resolve('../../mobile/node_modules/esbuild')
  process.env.PLAYWRIGHT_MODULE ||= require.resolve('playwright')
  if (process.platform === 'win32') {
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  }
  const { startHarness } = require('./periodPickerHarness.cjs')
  harness = await startHarness(app, {
    '@state/atoms': `export {default as modalsAtom} from '@state/atoms/modalsAtom'
      export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom'`,
    '@state/storeHelpers': 'export const setAtomValue = () => {}',
    'next/navigation': 'export const useRouter = () => ({})',
    'next/image': 'export default () => null',
  })
})
test.after(async () => harness?.close())

for (const width of [390, 1365])
  for (const theme of ['light', 'dark']) {
    test(`Настройка формы и меню заказа, ${width} px, ${theme}`, async (t) => {
      const page = await harness.browser.newPage({
        viewport: { width, height: 844 },
      })
      t.after(() => page.close())
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      await page.route('**/*', (route) =>
        route.request().url().startsWith(harness.origin + '/?')
          ? route.continue()
          : route.abort()
      )
      for (const [createdAt, classic] of [
        ['2026-12-14T16:59:59Z', true],
        ['2026-12-14T17:00:00Z', false],
        ['', false],
      ]) {
        const params = new URLSearchParams({ theme, createdAt })
        await page.goto(harness.origin + '/?' + params)
        if (width < 688) await page.getByRole('button', {name: /Рабочее пространство/}).click()
        await page.getByRole('combobox', { name: 'Часовой пояс' }).waitFor()
        if (width < 688) await page.getByRole('button', { name: 'Назад', exact: true }).click()
        await page.getByRole('button', { name: /^Внешний вид/ }).click()
        await page.getByRole('region', { name: 'Внешний вид' })
          .getByRole('heading', { name: 'Внешний вид', exact: true }).waitFor()
        await page
          .locator(theme === 'dark' ? 'body.theme-dark' : 'body:not(.theme-dark)')
          .waitFor()
        const choice = page.getByRole('combobox', {
          name: 'Форма создания и редактирования заказа',
        })
        assert.equal(await choice.isVisible(), classic, createdAt)
        if (classic) assert.equal(await choice.inputValue(), 'classic')

        await page
          .getByRole('button', { name: 'Открыть меню действий', exact: true })
          .click()
        const finance = page.getByRole('menuitem', {
          name: classic ? 'Финансы и документы' : 'Финансы',
          exact: true,
        })
        await finance.waitFor()
        const contacts = page.getByRole('menuitem', { name: 'Клиент и контакты' })
        assert.equal(await contacts.isVisible(), classic)
        await finance.click()
        assert.equal(
          await page.evaluate(() => window.editTab),
          classic ? 'Финансы и Документы' : 'Финансы'
        )
        assert.deepEqual(errors, [])
      }
    })
  }
