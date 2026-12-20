const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(require('node:os').tmpdir(), 'vedelo-calendar-transferred')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
  import { useSyncExternalStore } from 'react'
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import { SnackbarProvider } from 'notistack'
  import CalendarContent from '@layouts/content/CalendarContent'
  import ModalsPortal from '@layouts/modals/ModalsPortal'
  import { modalsFuncAtom } from '@state/atoms'
  import modalsAtom from '@state/atoms/modalsAtom'
  import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import settingsAtom from '@state/atoms/siteSettingsAtom'
  import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'

  const store = createStore()
  store.set(windowDimensionsAtom, { width: innerWidth, height: innerHeight })
  store.set(loggedUserAtom, { _id: 'owner', tenantId: 'company', role: 'user' })
  store.set(settingsAtom, { custom: { primaryEntityTerminology: 'orders' } })
  store.set(modalsFuncAtom, { event: { view() {} }, client: { view() {} } })
  store.set(itemsFuncAtom, {})

  const replace = history.replaceState.bind(history)
  history.replaceState = (...args) => {
    replace(...args)
    window.dispatchEvent(new Event('calendar-date'))
  }
  const subscribe = fn => {
    window.addEventListener('calendar-date', fn)
    return () => window.removeEventListener('calendar-date', fn)
  }
  const selectedDate = () => new URLSearchParams(location.search).get('date')
  function Page() {
    const date = useSyncExternalStore(subscribe, selectedDate)
    return <main className="cabinet-canvas" style={{ height: '100%' }}><CalendarContent selectedDate={date} /></main>
  }
  createRoot(document.querySelector('#root')).render(
    <Provider store={store}><QueryClientProvider client={new QueryClient()}>
      <SnackbarProvider><Page /><ModalsPortal /></SnackbarProvider>
    </QueryClientProvider></Provider>
  )
`

const mocks = {
  'next/link': 'export default props => <a {...props} />',
  'next/navigation': `export const useRouter = () => ({ push(){}, refresh(){}, prefetch(){} })
    export const usePathname = () => location.pathname
    export const useSearchParams = () => new URLSearchParams(location.search)`,
  '@state/atoms': `import { atom } from 'jotai'
    export { default as modalsAtom } from '@state/atoms/modalsAtom'
    export const modalsFuncAtom = atom({})`,
  '@helpers/useWorkItemTerminology': `export default () => ({
    label: 'мероприятие', labelCapitalized: 'Мероприятие', newLabel: 'Новое мероприятие',
    dative: 'заказу', genitive: 'заказа', plural: 'заказы', pluralCapitalized: 'Заказы',
    pluralAccusative: 'заказы', pluralGenitive: 'заказов', pluralInstrumental: 'заказами'
  })`,
  '@helpers/useClientsQuery': `export const useClientsQuery = () => ({ data: [
    { _id: 'c1', firstName: 'Наталья', secondName: 'Клиентова', phone: '79990000001' },
    { _id: 'colleague', firstName: 'Платон', secondName: 'Коллегов', phone: '79990000002' }
  ] })`,
  '@helpers/usePersonalItems': `
    const now = new Date(2026, 11, 30, 8, 0)
    const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
    const events = [
      { _id: 'transferred-lead', clientId: 'c1', status: 'draft', eventType: 'Переданная заявка',
        isTransferred: true, colleagueId: 'colleague', eventDate: at(30, 16), dateEnd: at(30, 17) },
      { _id: 'active-event', clientId: 'c1', status: 'active', eventType: 'Корпоратив',
        eventDate: at(30, 16, 30), dateEnd: at(30, 20) },
    ]
    export const useAgendaNow = () => now
    export const useAgendaEvents = () => ({ data: { data: events }, isSuccess: true, isError: false, refetch(){} })
    export const usePersonalItems = () => ({ data: [
      { _id: 'personal-task', kind: 'task', title: 'Проверить технику', startAt: at(30, 10) }
    ], isSuccess: true, isError: false, refetch(){} })
    export const usePersonalMutation = () => ({ mutateAsync: async () => ({}) })
    export const personalError = error => error?.message || 'Ошибка'
  `,
  '@helpers/useSnackbar': 'export default () => ({ success(){}, error(){} })',
  '@components/Tooltip': 'export default ({ children }) => children',
  '@components/NovofonCallButton': 'export default () => null',
  '@components/ContactsIconsButtons': 'export default () => null',
  '@components/FieldHelp': 'export default () => null',
  '@layouts/cards/EventCard': 'export default () => null',
  '@layouts/modals/modalsFunc/personalItemFunc': `export default () => {}
    export const openAgendaMove = () => {}`,
  '@layouts/modals/modalsFunc/eventAdditionalEventEditorModal': 'export default () => {}',
  '@layouts/modals/modalsFunc/receiveDepositFunc': 'export default () => ({})',
}

test('transferred request is marked in month, week and day cards of the calendar', { timeout: 180000 }, async (t) => {
  const harness = await startHarness(entry, mocks, '#root{height:calc(100dvh - 68px);margin:0}')
  t.after(() => harness.close())
  for (const width of [320, 390, 1365]) {
    const page = await harness.browser.newPage({
      viewport: { width, height: width < 624 ? 844 : 900 },
      timezoneId: 'Asia/Krasnoyarsk',
      hasTouch: width < 624,
      reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    try {
      await page.goto(harness.origin + '/cabinet/eventsUpcoming?view=calendar&date=2026-12-30')
      const selected = page.locator('.vc-day[aria-pressed="true"]')
      await selected.waitFor()
      assert.match(await selected.getAttribute('aria-label'), /передано коллеге/i)

      const legend = page.locator('.vc-key')
      await legend.waitFor()
      assert.equal(await legend.getByText('Событие', { exact: true }).count(), 1)
      assert.equal(await legend.getByText('Передано', { exact: true }).count(), 1)
      const legendButton = (name) =>
        legend.getByRole('button', { name, exact: true })
      for (const name of ['Мероприятие', 'Заявка', 'Событие', 'Задача', 'Передано']) {
        const button = legendButton(name)
        await button.waitFor()
        assert.equal(await button.getAttribute('aria-pressed'), 'true', name)
      }
      assert.equal(await page.getByRole('button', { name: /Скрыть переданные/ }).count(), 0)

      const row = page.locator('.vc-row[data-cal-kind="lead"][data-transferred="true"]')
      await row.waitFor()
      assert.match((await row.innerText()).replace(/\s+/g, ' '), /Переданная заявка/)
      const badge = row.locator('.vc-transfer')
      await badge.waitFor()
      assert.match(await badge.innerText(), /Передано коллеге/)
      assert.equal(await badge.locator('svg').count(), 1)
      assert.equal(await badge.isVisible(), true)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

      // Переданная заявка пересекается с активным заказом, но не должна давать накладку.
      assert.equal(await page.locator('.vc-busy').count(), 0)
      assert.equal(await page.locator('.kc-danger').count(), 0)
      assert.equal(await page.locator('.vc-conflict').count(), 0)
      assert.equal(await page.locator('.vc-overlap').count(), 0)
      assert.equal(await page.locator('.vc-row[data-cal-kind="book"]').count(), 1)
      assert.equal(await page.locator('.vc-row[data-cal-kind="lead"]').count(), 1)

      // В линейном графике заявка выделена своим цветом, отличным от заказа.
      const track = page.locator('.vc-track')
      const transferredTrack = track.locator('i[data-transferred="true"]')
      const activeTrack = track.locator('i[data-cal-kind="book"]:not([data-transferred])')
      await transferredTrack.waitFor()
      await activeTrack.waitFor()
      const transferredStyle = await transferredTrack.evaluate((el) => {
        const style = getComputedStyle(el)
        return style.backgroundColor + '|' + style.backgroundImage
      })
      const activeStyle = await activeTrack.evaluate((el) => {
        const style = getComputedStyle(el)
        return style.backgroundColor + '|' + style.backgroundImage
      })
      assert.notEqual(transferredStyle, activeStyle)

      // Свободное время ищется без учёта переданной заявки: 16:00–16:30 свободно.
      await page.locator('.vc-slots').click()
      const sheet = page.getByRole('dialog', { name: 'Найти время' })
      await sheet.waitFor()
      const gaps = (await sheet.locator('.vc-check strong').allInnerTexts()).map((text) => text.trim())
      assert.deepEqual(gaps, ['09:00–16:30', '20:00–21:00'])
      await sheet.getByRole('button', { name: 'Закрыть' }).click()
      await sheet.waitFor({ state: 'hidden' })

      if (width === 1365) {
        const stamp = page.locator('.kc-mark[data-transferred="true"] .kc-transfer')
        await stamp.waitFor()
        assert.equal(await stamp.isVisible(), true)
        const ruler = page.locator('.kc-ruler i[data-transferred="true"]')
        await ruler.waitFor()
        const transferredRulerStyle = await ruler.evaluate((el) => getComputedStyle(el).backgroundColor)
        const activeRulerStyle = await page.locator('.kc-ruler i:not([data-transferred])').first().evaluate((el) => getComputedStyle(el).backgroundColor)
        assert.notEqual(transferredRulerStyle, activeRulerStyle)
        await page.getByRole('button', { name: 'Неделя', exact: true }).click()
        const period = page.locator('.kc-period[data-transferred="true"]')
        await period.waitFor()
        assert.equal(await period.getAttribute('title'), 'Передано коллеге')
        await period.locator('.kc-transfer').waitFor()
        assert.equal(await page.locator('.kc-over').count(), 0)
        const periodStyle = await period.evaluate((el) => getComputedStyle(el).color)
        const activePeriodStyle = await page.locator('.kc-period[data-cal-kind="book"]').first().evaluate((el) => getComputedStyle(el).color)
        assert.notEqual(periodStyle, activePeriodStyle)
      }

      // Клик по подписям легенды скрывает и возвращает соответствующие записи.
      const taskRow = page.locator('.vc-row[data-cal-kind="task"]')
      await taskRow.waitFor()
      await legendButton('Задача').click()
      assert.equal(await legendButton('Задача').getAttribute('aria-pressed'), 'false')
      assert.equal(await taskRow.count(), 0)
      await legendButton('Задача').click()
      await taskRow.waitFor()

      await legendButton('Мероприятие').click()
      assert.equal(await page.locator('.vc-row[data-cal-kind="book"]').count(), 0)
      assert.equal(await page.locator('.vc-row[data-transferred="true"]').count(), 1)
      await legendButton('Мероприятие').click()
      await page.locator('.vc-row[data-cal-kind="book"]').waitFor()

      await legendButton('Заявка').click()
      assert.equal(await page.locator('.vc-row[data-transferred="true"]').count(), 0)
      assert.equal(await page.locator('.vc-row[data-cal-kind="book"]').count(), 1)
      await legendButton('Заявка').click()
      await page.locator('.vc-row[data-transferred="true"]').waitFor()

      await legendButton('Событие').click()
      assert.equal(await legendButton('Событие').getAttribute('aria-pressed'), 'false')
      await legendButton('Событие').click()
      assert.equal(await legendButton('Событие').getAttribute('aria-pressed'), 'true')

      await legendButton('Передано').click()
      assert.equal(await legendButton('Передано').getAttribute('aria-pressed'), 'false')
      assert.equal(await page.locator('.vc-row[data-transferred="true"]').count(), 0)
      assert.equal(await page.locator('.kc-mark[data-transferred="true"]').count(), 0)
      assert.equal(await page.locator('.vc-row[data-cal-kind="book"]').count(), 1)
      assert.equal(await page.locator('.vc-row[data-cal-kind="task"]').count(), 1)
      assert.doesNotMatch(
        await page.locator('.vc-day[aria-pressed="true"]').getAttribute('aria-label'),
        /передано коллеге/i
      )
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await legendButton('Передано').click()
      await page.locator('.vc-row[data-transferred="true"]').waitFor()
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
})
