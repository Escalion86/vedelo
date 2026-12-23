const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { tmpdir } = require('node:os')
process.env.PERIOD_QA_DIR ||= path.join(tmpdir(), 'vedelo-history-services-qa')
const { startHarness } = require('./periodPickerHarness.cjs')

// History has neither an initial event nor a services payload. Use the real
// query hooks, modal stack and editor with synthetic API responses.
const app = `
  import { useEffect } from 'react'
  import { createRoot } from 'react-dom/client'
  import { Provider, createStore } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import { bindQueryStore } from './state/queryCollectionBridge'
  import HistoryContent from './layouts/content/HistoryContent'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import eventViewFunc from './layouts/modals/modalsFunc/eventViewFunc'
  import eventFunc from './layouts/modals/modalsFunc/eventFunc'
  import { useEventActions } from './helpers/useEventsQuery'
  import itemsFuncAtom from './state/atoms/itemsFuncAtom'
  import modalsAtom from './state/atoms/modalsAtom'
  import modalsFuncAtom from './state/atoms/modalsFuncAtom'
  import siteSettingsAtom from './state/atoms/siteSettingsAtom'
  const params = new URLSearchParams(location.search)
  const css = document.querySelector('style').textContent
  const store = createStore()
  const client = new QueryClient({defaultOptions:{queries:{retry:false,staleTime:30000}}})
  bindQueryStore(store, client)
  const add = props => store.set(modalsAtom, stack => [...stack, {id:crypto.randomUUID(),props}])
  store.set(siteSettingsAtom, {custom:{eventFormVariant:params.get('form')}})
  store.set(modalsFuncAtom, {add,event:{view:id=>add(eventViewFunc(id)),edit:id=>add(eventFunc(id))}})
  function App() {
    const event = useEventActions()
    useEffect(() => { store.set(itemsFuncAtom, {event}) }, [event])
    return <><HistoryContent/><ModalsPortal/></>
  }
  // Next mounts at document. The actions menu also listens for document clicks.
  createRoot(document).render(
    <html lang="ru"><head>
      <title>История действий</title>
      <meta name="viewport" content="width=device-width,initial-scale=1"/>
      <style>{css}</style>
    </head><body className={params.has('dark') ? 'theme-dark' : ''}>
      <div id="root"><Provider store={store}><QueryClientProvider client={client}><App/></QueryClientProvider></Provider></div>
    </body></html>
  )
`

let harness
test.before(async () => {
  process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
  process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
  if (process.platform === 'win32') {
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  }
  harness = await startHarness(app, {
    '@state/atoms': 'export {default as modalsFuncAtom} from "./state/atoms/modalsFuncAtom"; export {default as modalsAtom} from "./state/atoms/modalsAtom"',
    '@state/atoms/loggedUserAtom': `
      import {atom} from "jotai"
      const createdAt = new URLSearchParams(location.search).get('createdAt')
      export default atom({_id:"user",role:"user",createdAt})
    `,
    '@state/selectors/windowDimensionsTailwindSelector': 'import {atom} from "jotai"; export default atom(innerWidth<600?"phoneV":"desktop")',
    '@helpers/useSnackbar': 'const notify={success(){},error:console.error}; export default ()=>notify',
    'next/navigation': 'export const useRouter=()=>({refresh(){}}); export const usePathname=()=>"/cabinet/history"',
  })
})
test.after(async () => harness?.close())

for (const [saved, createdAt, form] of [
  ['compact', '2026-12-14T16:59:59Z', 'compact'],
  ['classic', '2026-12-14T16:59:59Z', 'classic'],
  ['classic', '2026-12-14T17:00:00Z', 'compact'],
]) {
  test(`История → мероприятие → услуги → сохранение (${saved} → ${form})`, { timeout: 120000 }, async () => {
    for (const width of [390, 1365]) for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 850 } })
      page.setDefaultTimeout(7500)
      const errors = []
      page.on('pageerror', error => errors.push(error.message))
      page.on('console', message => {
        if (message.type() === 'error') errors.push(message.text())
      })
      try {
        const event = {
          _id: 'evt', clientId: 'client', eventType: 'Юбилей', servicesIds: ['show'],
          ...(width === 390 ? { status: 'draft' } : { status: 'active', eventDate: '2099-12-01T10:00:00Z' }),
        }
        const responses = {
          '/api/histories': [{ id: 'change', entityType: 'event', entityId: event._id, entityLabel: 'Юбилей',
            summary: 'Изменено мероприятие', operation: 'update', occurredAt: '2026-12-01T10:00:00Z', entityExists: true }],
          '/api/clients': [{ _id: 'client', firstName: 'Анна' }],
          '/api/events/evt': event,
          '/api/services': [{ _id: 'show', title: 'Выступление' }, { _id: 'music', title: 'Музыка' }],
        }
        const writes = []
        let catalogRequests = 0
        await page.route('**/icons/check.svg', route =>
          route.fulfill({ path: path.resolve('public/icons/check.svg') })
        )
        await page.route('**/api/**', route => {
          const req = route.request()
          const url = new URL(req.url()).pathname
          if (url === '/api/services' && req.method() === 'GET') catalogRequests++
          if (req.method() === 'PUT' && url === '/api/events/evt') {
            writes.push(req.postDataJSON())
            Object.assign(event, writes.at(-1))
          }
          return route.fulfill({ json: { success: true, data: responses[url] ?? [] } })
        })
        const url = `${harness.origin}/cabinet/history?form=${saved}&createdAt=${createdAt}${dark ? '&dark' : ''}`
        await page.goto(url)
        const record = page.getByRole('button', { name: /Юбилей/ })
        await record.waitFor()
        assert.equal(page.url(), url)
        assert.equal(await page.title(), 'История действий')
        const button = name => page.getByRole('button', { name, exact: true }).last()
        await record.click()
        assert.equal(catalogRequests, 0)
        await button('Открыть карточку').click()
        const dialog = page.getByRole('dialog', { name: 'Мероприятие' })
        await dialog.getByText('Выступление', { exact: true }).first().waitFor()
        await button('Редактировать мероприятие').click()
        const picker = button('Выбрать услуги')
        const checkbox = title => page.getByRole('checkbox', { name: title, exact: true })
        if (form === 'compact') {
          await page.locator('summary').filter({ hasText: 'Выступление' }).click()
          await picker.click()
          await checkbox('Музыка').click()
          await button('Отмена').click()
          await page.getByText('Выбор услуг', { exact: true }).waitFor({ state: 'detached' })
          assert.equal(writes.length, 0)
          await picker.click()
        }
        assert.equal(await checkbox('Выступление').isChecked(), true)
        assert.equal(await checkbox('Музыка').isChecked(), false)
        await checkbox('Музыка').click()
        assert.equal(await checkbox('Музыка').isChecked(), true)
        if (process.env.QA_SCREENSHOT_DIR) {
          // Дождаться окончания появления вложенной модалки перед снимком.
          await page.waitForFunction(() => [...document.querySelectorAll('.fixed.inset-0.z-50')]
            .every(el => Number(getComputedStyle(el).opacity) >= 0.99))
          await page.screenshot({
            animations: 'disabled',
            path: path.join(process.env.QA_SCREENSHOT_DIR, `services-${form}-${width}-${dark ? 'dark' : 'light'}.png`),
          })
        }
        if (form === 'compact') {
          await button('Применить').click()
          await page.locator('summary').filter({ hasText: 'Выступление, Музыка' }).waitFor()
        }
        await button('Сохранить').click()
        await dialog.getByText('Музыка', { exact: true }).first().waitFor()
        assert.equal(catalogRequests, 1)
        assert.deepEqual(writes.map(item => item.servicesIds), [['show', 'music']])
        assert.deepEqual(errors, [])
      } catch (error) {
        if (errors.length) console.error(errors)
        console.error((await page.locator('body').ariaSnapshot()).slice(-1800))
        throw error
      } finally {
        await page.close()
      }
    }
  })
}
