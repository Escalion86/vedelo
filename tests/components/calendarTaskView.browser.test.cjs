const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(require('node:os').tmpdir(), 'vedelo-calendar-tasks')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, capture } = require('./periodPickerHarness.cjs')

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
  window.actions = []
  let seq = 0
  const modalsFunc = {
    add: props => {
      window.actions.push(['modal', props.title, props.childrenProps?.row?.key])
      store.set(modalsAtom, current => [...current, { id: ++seq, props }])
    },
    event: { view: id => window.actions.push(['eventView', id]) },
    client: { view: id => window.actions.push(['clientView', id]) },
    transaction: { add: (...args) => window.actions.push(['transaction', ...args]) },
    confirm: props => window.actions.push(['confirm', props?.title]),
  }
  store.set(modalsFuncAtom, modalsFunc)
  store.set(itemsFuncAtom, { event: { set: async value => { window.actions.push(['save', value]); return value } } })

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
  if (innerWidth === 390) document.body.classList.add('theme-dark')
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
    label: 'заказ', labelCapitalized: 'Заказ', newLabel: 'Новый заказ',
    dative: 'заказу', genitive: 'заказа', plural: 'заказы', pluralCapitalized: 'Заказы',
    pluralAccusative: 'заказы', pluralGenitive: 'заказов', pluralInstrumental: 'заказами'
  })`,
  '@helpers/useClientsQuery': `export const useClientsQuery = () => ({ data: [
    { _id: 'c1', firstName: 'Анна', secondName: 'Петрова', phone: '79990000001' }
  ] })`,
  '@helpers/usePersonalItems': `
    const now = new Date(2026, 11, 30, 8, 0)
    const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
    const events = [
      { _id: 'wedding', clientId: 'c1', status: 'active', eventType: 'Свадьба Анны',
        eventDate: at(30, 15), dateEnd: at(30, 18),
        additionalEvents: [{ _id: 't1', title: 'Позвонить фотографу', date: at(30, 9, 30) },
          { _id: 'ev1', kind: 'event', title: 'Сценический выход', date: at(30, 18, 15), dateEnd: at(30, 18, 45) }] },
      { _id: 'archive', status: 'closed', eventType: 'Вечер', eventDate: at(29, 23),
        additionalEvents: [{ _id: 'archive-show', kind: 'event', title: 'Утренний выход', date: at(30, 7) }] },
      { _id: 'corp', clientId: 'c1', status: 'active', eventType: 'Корпоратив',
        eventDate: at(31, 12), dateEnd: at(31, 14),
        additionalEvents: [{ _id: 't2', title: 'Купить свечи', date: at(30, 11), description: 'Заехать в магазин' }] },
    ]
    const personal = [{ _id: 'p1', kind: 'task', title: 'Проверить технику', startAt: at(30, 8, 30) }]
    export const useAgendaNow = () => now
    export const useAgendaEvents = () => ({ data: { data: events }, isSuccess: true, isError: false, refetch(){} })
    export const usePersonalItems = () => ({ data: personal, isSuccess: true, isError: false, refetch(){} })
    export const usePersonalMutation = () => ({ mutateAsync: async () => ({}) })
    export const personalError = error => error?.message || 'Ошибка'
  `,
  '@helpers/useSnackbar': 'export default () => ({ success(){}, error(){} })',
  '@components/Tooltip': 'export default ({ children }) => children',
  '@components/NovofonCallButton': 'export default () => null',
  '@components/ContactsIconsButtons': 'export default () => null',
  '@components/FieldHelp': 'export default () => null',
  '@layouts/cards/EventCard': `export default ({ event }) => (
    <article data-testid="task-event-card">{event?.eventType}</article>
  )`,
  '@layouts/modals/modalsFunc/personalItemFunc': `export default () => {}
    export const openAgendaMove = () => {}`,

  '@layouts/modals/modalsFunc/receiveDepositFunc': 'export default () => ({})',
}

test('Календарь: сначала просмотр задачи или события, затем редактор с привязкой к заказу', { timeout: 180000 }, async (t) => {
  const harness = await startHarness(entry, mocks, '#root{height:calc(100dvh - 68px);margin:0}')
  t.after(() => harness.close())
  for (const width of [390, 1365]) {
    const page = await harness.browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 900 },
      timezoneId: 'Asia/Krasnoyarsk',
      hasTouch: width < 624,
    })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    try {
      await page.goto(harness.origin + '/cabinet/eventsUpcoming?view=calendar&date=2026-12-30')
      const row = page.locator('.vc-row[data-cal-kind="task"]').filter({ hasText: 'Купить свечи' })
      await row.waitFor()
      const text = (await row.innerText()).replace(/\s+/g, ' ')
      assert.match(text, /Купить свечи/)
      assert.match(text, /Анна Петрова/)
      assert.match(text, /Корпоратив\s*·\s*31 дек/i)
      assert.match(text, /Задача/)
      const eventLine = row.locator('.vc-event')
      assert.equal(await eventLine.count(), 1)
      assert.equal(await eventLine.locator('svg').count(), 1)
      const sameDay = page.locator('.vc-row[data-cal-kind="task"]').filter({ hasText: 'Позвонить фотографу' })
      assert.match((await sameDay.locator('.vc-event').innerText()).replace(/\s+/g, ' '), /Свадьба Анны\s*·\s*30 дек/i)
      const personalRow = page.locator('.vc-row[data-cal-kind="task"]').filter({ hasText: 'Проверить технику' })
      assert.equal(await personalRow.locator('.vc-event').count(), 0)
      const linkedEvent = page.locator('.vc-row[data-cal-kind="personal"]').filter({ hasText: 'Сценический выход' })
      await linkedEvent.waitFor()
      const history = page.locator('.vc-row').filter({ hasText: 'Утренний выход' })
      assert.match(await history.innerText(), /Прошло/)
      assert.doesNotMatch(await history.innerText(), /Выполнено|Просрочено/)
      const linkedEventText = (await linkedEvent.innerText()).replace(/\s+/g, ' ')
      assert.match(linkedEventText, /18:15\s+18:45/)
      assert.doesNotMatch(linkedEventText, /18:15\s+—/)
      assert.equal(await page.getByText(/Не указано время окончания/).count(), 0)

      await row.click()
      const dialog = page.locator('.cabinet-dialog')
      await dialog.waitFor()
      const dialogText = (await dialog.innerText()).replace(/\s+/g, ' ')
      assert.match(dialogText, /Задача по заказу/)
      assert.match(dialogText, /Купить свечи/)
      assert.match(dialogText, /Корпоратив/)
      assert.equal(await dialog.getByRole('button', { name: /Редактировать/ }).count(), 1)
      assert.ok(
        await page.evaluate(() => window.actions.some(([kind, title]) => kind === 'modal' && title === 'Задача')),
        JSON.stringify(await page.evaluate(() => window.actions))
      )
      assert.ok(await dialog.getByTestId('task-event-card').waitFor().then(() => true))

      const checkEditor = async (parent, when, title) => {
        await dialog.getByRole('button', { name: /Редактировать/ }).click()
        await page.locator('.cabinet-dialog[aria-modal="false"]').waitFor({ state: 'detached' })
        const context = dialog.getByLabel('Связанная запись', { exact: true })
        await context.waitFor()
        const text = await context.innerText()
        assert.match(text, parent)
        assert.match(text, when)
        assert.match(text, /Анна Петрова/)
        assert.equal(await dialog.locator('input').evaluateAll((fields, title) => fields.filter(field => field.value === title).length, title), 1)
        assert.equal(await context.evaluate(el => el.scrollWidth <= el.clientWidth), true)
        await capture(page, `editor-${width}-${title === 'Сценический выход' ? 'event' : 'task'}`)
        await dialog.getByRole('button', { name: 'Отмена', exact: true }).click()
        await dialog.waitFor({ state: 'detached' })
      }
      await checkEditor(/Корпоратив/, /31.*12:00/, 'Купить свечи')
      await linkedEvent.click()
      await dialog.waitFor()
      assert.match(await dialog.innerText(), /Событие по заказу/)
      assert.match(await dialog.innerText(), /18:15.*18:45/)
      assert.match(await dialog.getByTestId('task-event-card').innerText(), /Свадьба Анны/)
      await checkEditor(/Свадьба Анны/, /30.*15:00/, 'Сценический выход')
      assert.equal(await page.evaluate(() => window.actions.some(([kind]) => kind === 'save')), false)

      await personalRow.click()
      await page.locator('.cabinet-dialog').waitFor()
      const personalText = (await page.locator('.cabinet-dialog').innerText()).replace(/\s+/g, ' ')
      assert.match(personalText, /Личная задача/)
      assert.match(personalText, /Проверить технику/)
      assert.equal(await page.locator('.cabinet-dialog').getByTestId('task-event-card').count(), 0)
      await page.locator('.cabinet-dialog').getByRole('button', { name: 'Закрыть', exact: true }).click()
      await page.locator('.cabinet-dialog').waitFor({ state: 'detached' })
      await linkedEvent.click()
      await dialog.getByRole('button', { name: /Редактировать/ }).click()
      await page.locator('.cabinet-dialog[aria-modal="false"]').waitFor({ state: 'detached' })
      await dialog.getByLabel('Связанная запись').waitFor()
      await dialog.getByRole('button', { name: 'Сохранить', exact: true }).click()
      await dialog.waitFor({ state: 'detached' })
      const saves = await page.evaluate(() => window.actions.filter(([kind]) => kind === 'save'))
      assert.equal(saves.length, 1)
      assert.equal(saves[0][1]._id, 'wedding')
      assert.deepEqual(saves[0][1].additionalEvents.map(item => item._id), ['t1', 'ev1'])
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
})
