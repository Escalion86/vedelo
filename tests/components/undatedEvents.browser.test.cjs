const assert = require('node:assert/strict')
const { tmpdir } = require('node:os')
const path = require('node:path')
const test = require('node:test')

const app = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import AppQueryProvider from './components/AppQueryProvider'
  import EventsContent from './layouts/content/EventsContent'
  import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'
  import { modalsFuncAtom } from '@state/atoms'

  const params = new URLSearchParams(location.search)
  document.body.classList.toggle('theme-dark', params.get('theme') === 'dark')
  const store = createStore()
  store.set(windowDimensionsAtom, {width: innerWidth, height: innerHeight})
  store.set(modalsFuncAtom, {event: {view(id) { window.openedEvent = id }}})
  createRoot(document.querySelector('#root')).render(
    <Provider store={store}><AppQueryProvider>
      <EventsContent filter={params.get('scope')} />
    </AppQueryProvider></Provider>
  )
`

// Оба раздела получают один набор, чтобы проверить фильтрацию в самом списке.
// Даты поступления заявок и даты работ намеренно идут в разном порядке.
const events = [
  { _id: 'open', status: 'draft', eventType: 'Открытая заявка' },
  { _id: 'old', status: 'canceled', eventType: 'Портрет', createdAt: '2025-03-07T10:00' },
  {
    _id: 'dated', status: 'canceled', eventType: 'Банкет',
    eventDate: '2025-03-10T12:15', dateEnd: '2025-03-25T13:15',
  },
  {
    _id: 'new', status: 'canceled', eventType: 'Репортаж',
    eventDate: null, dateEnd: null, requestCreatedAt: '2025-03-19T11:00',
    createdAt: '2025-03-01T11:00',
  },
  {
    _id: 'end', status: 'canceled', eventType: 'Конференция',
    dateEnd: '2025-03-12T20:00', requestCreatedAt: '2025-03-02T10:00',
  },
  { _id: 'future', status: 'canceled', eventType: 'Гастроли', eventDate: '2099-01-21T18:00' },
]
const empty = 'export default () => null'
const mocks = {
  '@layouts/modals/modalsFunc/eventViewFunc': 'export default id => ({Children: () => <div data-selection={id}/>})',
  '@state/atoms': `export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom'`,
  '@state/storeHelpers': 'export const setAtomValue = () => {}',
  'next/navigation': `export const useRouter = () => ({refresh(){}})
    export const usePathname = () => location.pathname
    export const useSearchParams = () => new URLSearchParams(location.search)`,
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

let harness
test.before(async () => {
  process.env.PERIOD_QA_DIR ||= path.join(tmpdir(), 'vedelo-undated-events')
  process.env.ESBUILD_MODULE ||= require.resolve('../../mobile/node_modules/esbuild')
  process.env.PLAYWRIGHT_MODULE ||= require.resolve('playwright')
  if (process.platform === 'win32') {
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
  }
  const { startHarness } = require('./periodPickerHarness.cjs')
  harness = await startHarness(app, mocks, '#root{height:100dvh;margin:0}')
})
test.after(async () => harness?.close())

async function checkDate(card, expectedDate) {
  const label = card.getByText('Без даты', { exact: true })
  await label.waitFor()
  const block = label.locator('..')
  if (expectedDate) {
    assert.match(await block.innerText(), /Заявка/)
    assert.equal(await block.locator('time').innerText(), expectedDate)
  } else {
    assert.equal(await block.innerText(), 'Без даты')
  }
  const fits = await block.evaluate((el) => {
    const card = el.closest('.event-card-shell')
    const box = card.getBoundingClientRect()
    return box.left >= 0 && box.right <= innerWidth &&
      card.scrollWidth <= card.clientWidth + 1 &&
      [el, ...el.querySelectorAll('*')].every((part) => {
        const r = part.getBoundingClientRect()
        return r.left >= box.left && r.right <= box.right &&
          r.top >= box.top && r.bottom <= box.bottom &&
          part.scrollWidth <= part.clientWidth + 1
      })
  })
  assert.ok(fits, 'Блок даты должен помещаться в карточку')
}

for (const width of [390, 1365]) {
  for (const theme of ['light', 'dark']) {
    test(`Заявка и отмены без даты, ${width} px, ${theme}`, async (t) => {
      const page = await harness.browser.newPage({
        viewport: { width, height: 844 },
        hasTouch: width === 390,
      })
      t.after(() => page.close())
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url())
        if (url.origin !== harness.origin) return route.abort()
        if (url.pathname === '/') return route.continue()
        if (url.pathname === '/api/events')
          return route.fulfill({ json: { success: true, data: events } })
        return route.abort()
      })
      const enter = (scope) => page.goto(harness.origin + '/?' + new URLSearchParams({ scope, theme }))
      const cards = page.locator('.event-card-shell')
      const card = (name) => cards.filter({ hasText: name })
      const titles = () => cards.evaluateAll((items) =>
        items.map((el) => el.querySelector('.card-title').textContent.split(' • ')[0])
      )
      await enter('upcoming')
      await checkDate(card('Открытая заявка'))
      assert.deepEqual(await titles(), ['Открытая заявка'])
      await page.getByRole('button', { name: /^Фильтры/ }).click()
      await page.getByRole('button', { name: 'Отменены', exact: true }).click()
      await page.keyboard.press('Escape')
      await card('Гастроли').waitFor()
      assert.deepEqual(await titles(), ['Гастроли', 'Открытая заявка'])

      await enter('past')
      const canceled = page.getByRole('button', { name: 'Отмененные', exact: true })
      await canceled.click()
      await card('Портрет').waitFor()
      if (process.env.QA_SCREENSHOT_DIR) {
        await page.screenshot({
          path: path.join(process.env.QA_SCREENSHOT_DIR, `undated-${width}-${theme}.png`),
          animations: 'disabled',
        })
      }
      assert.equal(await canceled.getAttribute('aria-pressed'), 'true')
      assert.deepEqual(await titles(), ['Репортаж', 'Конференция', 'Банкет', 'Портрет'])
      await checkDate(card('Репортаж'), '19.03.25')
      await checkDate(card('Портрет'), '07.03.25')
      await card('Конференция').getByText('До', { exact: true }).waitFor()
      assert.match(await card('Конференция').innerText(), /20:00/)
      assert.doesNotMatch(await card('Конференция').innerText(), /Без даты/)
      assert.match(await card('Банкет').innerText(), /12:15/)
      assert.doesNotMatch(await card('Банкет').innerText(), /Без даты/)
      await page.getByRole('button', { name: 'Показать календарь' }).click()
      await page.getByRole('button', { name: 'Банкет', exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Репортаж', exact: true }).count(), 0)
      await page.getByRole('button', { name: 'Записи без даты — в списке' }).click()
      await card('Репортаж').getByText('Без даты').click()
      assert.equal(await page.evaluate(() => window.openedEvent), 'new')
      assert.deepEqual(errors, [])
    })
  }
}

test('фильтр находит старую отмену, сброс сохраняет границу общей истории', async (t) => {
  const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } })
  t.after(() => page.close())
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) })
  const cursor = '2025-03-20T08:00:00.000Z|012345678901234567890123'
  const first = { _id: 'first', status: 'closed', eventType: 'Встреча', eventDate: '2025-03-20T08:00Z' }
  const next = { _id: 'next', status: 'closed', eventType: 'Концерт', eventDate: '2025-03-15T08:00Z' }
  const canceled = events.find((event) => event._id === 'old')
  const pages = []
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== harness.origin) return route.abort()
    if (url.pathname === '/') return route.continue()
    const send = (data, meta = {}) => route.fulfill({ json: { success: true, data, meta } })
    if (url.pathname === '/api/transactions') return send([])
    if (url.pathname !== '/api/events') return route.abort()
    const params = url.searchParams
    if (params.get('countOnly')) return send([], { totalCount: 2 })
    if (!params.has('before')) return send([first], { hasMore: true, nextBefore: cursor })
    const onlyCanceled = params.get('statusCanceled') === 'true'
    pages.push([params.get('before'), onlyCanceled])
    return send(onlyCanceled ? [canceled] : [next, canceled], { hasMore: false })
  })
  await page.goto(harness.origin + '/?scope=past')
  const cards = page.locator('.event-card-shell')
  await cards.filter({ hasText: 'Встреча' }).waitFor()
  const filter = page.getByRole('button', { name: 'Отмененные', exact: true })
  await filter.click()
  await checkDate(cards.filter({ hasText: 'Портрет' }), '07.03.25')
  await filter.click()
  await page.getByRole('button', { name: 'Загрузить еще прошедшие' }).click()
  await cards.filter({ hasText: 'Концерт' }).waitFor()
  assert.equal(await cards.count(), 2)
  await filter.click()
  await cards.filter({ hasText: 'Портрет' }).waitFor()
  assert.equal(await cards.count(), 1)
  assert.deepEqual(pages, [[cursor, true], [cursor, false]])
  assert.deepEqual(errors, [])
})
