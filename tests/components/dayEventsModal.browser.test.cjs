const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(require('node:os').tmpdir(), 'vedelo-day-modal')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import AppQueryProvider from './components/AppQueryProvider'
  import EventsContent from './layouts/content/EventsContent'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'
  import { modalsFuncAtom, modalsAtom } from '@state/atoms'
  const store = createStore()
  store.set(windowDimensionsAtom, {width: innerWidth, height: innerHeight})
  store.set(modalsFuncAtom, {
    add: props => store.set(modalsAtom, [{id: 'day', props}]),
    event: {view(id) { window.openedEvent = id }}
  })
  createRoot(document.querySelector('#root')).render(
    <Provider store={store}><AppQueryProvider>
      <EventsContent/><ModalsPortal/>
    </AppQueryProvider></Provider>)
`
const empty = 'export default () => null'
const mocks = {
  '@layouts/modals/modalsFunc/eventViewFunc': 'export default id => ({Children: () => <div data-selection={id}/>})',
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom = atom({})`,
  'next/navigation': `export const useRouter = () => ({refresh(){}})
    export const usePathname = () => location.pathname
    export const useSearchParams = () => new URLSearchParams(location.search)`,
  '@helpers/useEventsQuery': `
    const date = new Date().toISOString()
    const data = Array.from({length: 8}, (_, i) => ({
      _id: 'work-' + i, status: 'active', eventType: 'Встреча ' + (i + 1), eventDate: date,
      additionalEvents: i ? [] : [{title: 'Позвонить клиенту', date}],
    }))
    export const useEventsQuery = () => ({data:{data}})
    export const useEventQuery = () => ({})
    export const useLoadMorePastEventsMutation = () => ({})`,
  '@helpers/usePersonalItems': 'export const usePersonalItems = () => ({data:[]})',
  '@helpers/useClientsQuery': 'export const useClientsQuery = () => ({data:[]})',
  '@helpers/useTransactionsQuery': 'export const useTransactionsQuery = () => ({data:[]})',
  '@helpers/useSnackbar': 'export default () => ({})',
  '@helpers/useEventCreateMenu': 'export default () => ({items:[]})',
  '@helpers/switchImpersonation': empty,
  '@components/CreateEventFab': empty,
  '@components/PersonalItemCard': empty + '; export const personalTime = () => ""',
  '@layouts/modals/modalsFunc/personalItemFunc': empty,
  '@components/EventProposalStatus': empty,
  '@components/EventClientReviewStatus': empty,
  '@components/ContactsIconsButtons': empty,
  'next/image': empty,
}

test('План на день использует всю высоту до кнопки закрытия и одну область прокрутки', { timeout: 120000 }, async () => {
  const harness = await startHarness(entry, mocks, '#root{height:100dvh;margin:0}')
  try {
    for (const width of [390, 1365]) for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 850 }, hasTouch: width === 390 })
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
      page.setDefaultTimeout(5000)
      await page.goto(harness.origin)
      await page.evaluate(dark => document.body.classList.toggle('theme-dark', dark), dark)
      await page.getByRole('button', { name: 'Показать календарь' }).click()
      const day = page.locator('.event-month-calendar__day--interactive .event-month-calendar__day-number')
      if (width === 390) await day.tap()
      else await day.click()
      const title = page.getByText(/^План на день/)
      const close = page.getByRole('button', { name: 'Закрыть', exact: true })
      const task = page.getByRole('button', { name: 'Открыть мероприятие' })
      await title.waitFor()
      await task.waitFor({ state: 'attached' })
      const body = page.locator('.overflow-y-auto').filter({ has: task }).last()
      const bounds = await body.boundingBox()
      const footer = await close.boundingBox()
      const header = await title.boundingBox()
      const gap = footer.y - bounds.y - bounds.height
      assert.ok(gap >= 0 && gap < 18)
      assert.ok(await body.evaluate(el => el.scrollHeight > el.clientHeight))
      await page.mouse.move(width / 2, bounds.y + bounds.height - 15)
      await page.mouse.wheel(0, 4000)
      await page.waitForFunction(el => {
        return el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 1
      }, await body.elementHandle())
      const lastAction = await task.boundingBox()
      assert.ok(lastAction.y >= bounds.y && lastAction.y + lastAction.height <= footer.y)
      assert.equal((await title.boundingBox()).y, header.y)
      assert.equal((await close.boundingBox()).y, footer.y)
      await close.focus()
      await page.keyboard.press('Shift+Tab')
      assert.ok(await task.evaluate(el => document.activeElement === el))
      await page.keyboard.press('Enter')
      assert.equal(await page.evaluate(() => window.openedEvent), 'work-0')
      await close.click()
      await title.waitFor({ state: 'hidden' })
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await harness.close()
  }
})
