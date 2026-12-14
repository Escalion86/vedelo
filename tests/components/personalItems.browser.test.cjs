const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-personal-items')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import { SnackbarProvider } from 'notistack'
  import ModalsPortal from '@layouts/modals/ModalsPortal'
  import TasksContent from '@layouts/content/TasksContent'
  import MobileBottomNav from '@components/MobileBottomNav'
  import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'
  import { modalsFuncAtom, modalsAtom } from '@state/atoms'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  const store = createStore()
  store.set(windowDimensionsAtom, {width: innerWidth, height: innerHeight})
  let id = 0
  const add = props => store.set(modalsAtom, current => [...current, {id: ++id, props}])
  store.set(loggedUserAtom, {_id: 'owner', tenantId: 'company'})
  store.set(modalsFuncAtom, { add, confirm: ({onConfirm}) => add({title:'Отмена изменений',onConfirm}),
    event: { create() {}, additionalEvents: id => { window.openedEvent = id } },
    client: { select: callback => callback('client') } })
  document.title = 'Ведело · Задачи и события'
  createRoot(document.querySelector('#root')).render(
    <Provider store={store}><QueryClientProvider client={new QueryClient()}>
      <SnackbarProvider autoHideDuration={800}>
        <main className="cabinet-canvas min-h-0"><TasksContent /></main>
        <MobileBottomNav /><ModalsPortal />
      </SnackbarProvider>
    </QueryClientProvider></Provider>)
`

const mocks = {
  '@components/PhotoDraftModal': 'export default () => null',
  '@helpers/useSupportTickets': 'export const useSupportSummaryQuery = () => ({})',
  '@helpers/tariffAccess': 'export const getUserTariffAccess = () => ({})',
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom = atom({})`,
  'next/navigation': `export const useRouter = () => ({refresh(){}, prefetch(){}})
    export const usePathname = () => location.pathname
    export const useSearchParams = () => new URLSearchParams(location.search)`,
}

test('Задачи и события без привязки и задачи мероприятия в общем списке', { timeout: 180000 }, async () => {
  const harness = await startHarness(entry, mocks, `
    #root{height:100dvh;margin:0;display:grid;grid-template-rows:minmax(0,1fr) auto;grid-template-areas:"main" "bottomnav"}
    main{grid-area:main}
  `)
  try {
    for (const width of [390, 320, 1365]) for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 850 } })
      const suffix = width + (dark ? '-dark' : '-light')
      page.setDefaultTimeout(5000)
      const errors = []
      const now = new Date()
      now.setHours(10, 0, 0, 0)
      await page.clock.setFixedTime(now)
      const date = new Date(+now)
      date.setDate(date.getDate() + 1)
      date.setHours(14)
      const owner = { tenantId: 'company', ownerUserId: 'owner' }
      const personal = [{ ...owner, _id: 'p', title: 'Встреча в студии', kind: 'event', startAt: date.toISOString(),
        endAt: new Date(+date + 3600000).toISOString(), status: 'open', syncVersion: 1 }]
      const event = { _id: 'work', eventType: 'Конференция', eventDate: date.toISOString(),
        additionalEvents: [
          {_id: 'past', title: 'Что решили клиенты', date: new Date(+now - 3600000).toISOString()},
          {_id: 'today', title: 'Связаться с клиентом', date: new Date(+now + 3600000).toISOString()},
          {_id: 'p', title: 'Уточнить число гостей', date: date.toISOString()},
        ] }
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', msg => {
        if (['error', 'warning'].includes(msg.type())) errors.push(msg.text())
      })
      await page.route('**/api/**', route => {
        const req = route.request()
        const url = new URL(req.url())
        const body = req.postDataJSON()
        let data = personal
        if (url.pathname === '/api/events') data = [event]
        else if (url.pathname === '/api/clients') data = [{_id: 'client', firstName: 'Алексей'}]
        else if (req.method() === 'POST') {
          data = { ...body, ...owner, _id: 'new', status: 'open', syncVersion: 1 }
          personal.push(data)
        } else if (body) {
          const index = personal.findIndex(item => url.pathname.endsWith('/' + item._id))
          assert.equal(body.syncVersion, personal[index].syncVersion)
          data = { ...personal[index], ...body, syncVersion: body.syncVersion + 1 }
          if (req.method() === 'DELETE') {
            data.deletedAt = new Date().toISOString()
            personal.splice(index, 1)
          } else personal[index] = data
        }
        return route.fulfill({ json: { success: true, data } })
      })
      const button = name => page.getByRole('button', { name, exact: true })
      const shot = name => page.screenshot({path: path.join(artifactDir, name + '-' + suffix + '.png'), animations: 'disabled'})
      const filters = page.getByRole('button', { name: /^Фильтры задач и событий/ })
      const plus = page.getByRole('button', { name: /^Добавить .*задачу или событие$/ })
      const create = async kind => {
        await plus.click()
        const menu = page.getByRole('group', {name: 'Задачи и события', exact: true})
        if (kind === 'События') {
          await menu.waitFor()
          assert.equal(await menu.getByRole('button').count(), 2)
          assert.equal(await button('Форма').count(), width < 640 ? 1 : 0)
          await shot('create')
        }
        await menu.getByRole('button', {name: kind, exact: true}).click()
        await button('Сохранить').waitFor()
      }
      const selectFilter = async name => {
        await filters.click()
        await button(name).click()
        await page.keyboard.press('Escape')
        await button(name).waitFor({state: 'detached'})
      }
      try {
        await page.goto(harness.origin + '/cabinet/tasks')
        await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
        assert.match(page.url(), /\/cabinet\/tasks$/)
        assert.match(await page.title(), /Задачи и события/)
        await button('Уточнить число гостей').waitFor()
        assert.equal(await button('+ Задача').count() + await button('+ Событие').count(), 0)
        assert.equal(await plus.count(), 1)
        assert.equal(await page.locator('.create-event-fab').count(), width < 640 ? 0 : 1)
        assert.equal(await page.locator('.mobile-bottomnav').count(), width < 640 ? 1 : 0)
        assert.equal(await filters.getAttribute('aria-expanded'), 'false')
        assert.equal(await button('Без привязки').count() + await button('Все статусы').count(), 0)
        for (const [group, accent] of [['overdue', 'rgb(220, 38, 38)'], ['today', 'rgb(217, 119, 6)'], ['tomorrow', 'rgb(37, 99, 235)']]) {
          const section = page.locator('.attention-section--' + group)
          assert.equal(await section.evaluate(el => getComputedStyle(el).borderLeftColor), accent)
          assert.equal(await section.locator('.status-chip--' + group).innerText(), group === 'tomorrow' ? '2' : '1')
        }
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        await shot('groups')
        await button('Уточнить число гостей').click()
        assert.equal(await page.evaluate(() => window.openedEvent), 'work')
        await filters.press('Enter')
        await button('Без привязки').waitFor()
        assert.equal(await filters.getAttribute('aria-expanded'), 'true')
        await page.keyboard.press('Tab')
        assert.ok(await button('Все').evaluate(el => document.activeElement === el))
        assert.ok(await page.locator('.filter-menu').evaluate(el => {
          const rect = el.getBoundingClientRect()
          return rect.left >= 0 && rect.right <= innerWidth && el.scrollWidth <= el.clientWidth
        }))
        await button('Без привязки').click()
        await button('Открытые').click()
        assert.equal(await filters.innerText(), 'Фильтры (2)')
        await shot('filters')
        await page.keyboard.press('Escape')
        assert.equal(await filters.evaluate(el => document.activeElement === el), true)
        assert.equal(await button('Уточнить число гостей').count(), 0)
        await filters.click()
        assert.equal(await button('Открытые').getAttribute('aria-pressed'), 'true')
        await button('Сбросить').click()
        await page.keyboard.press('Escape')
        await button('Без привязки').waitFor({ state: 'detached' })
        assert.equal(await filters.innerText(), 'Фильтры')
        await button('Уточнить число гостей').waitFor()
        await selectFilter('Без привязки')
        await create('События')
        await button('Сохранить').click()
        await page.getByText('Введите название').waitFor()
        await button('Отмена').click()
        await button('Сохранить').waitFor({ state: 'detached' })
        await create('Задачи')
        await button('Сохранить').click()
        await page.getByText('Введите название').waitFor()
        const name = 'Забрать материалы'
        await page.getByRole('textbox').first().fill(name)
        await page.locator('textarea').first().fill('Бумага и конверты')
        await page.getByText('Не выбрано', { exact: true }).click()
        await page.getByText('Алексей', {exact:true}).waitFor()
        await shot('form')
        await button('Сохранить').click()
        await button(name).waitFor()
        assert.equal(personal[1].clientId, 'client')
        assert.equal(personal[1].startAt, null)
        assert.ok(personal[1].requestId)
        await selectFilter('Все')
        await button('Уточнить число гостей').waitFor()
        await page.getByText('Задача сохранена').waitFor({ state: 'detached' })
        await shot('list')
        await button('Перенести').click()
        await button('Послезавтра').click()
        await page.getByText('Позднее', {exact:true}).waitFor()
        assert.equal(Date.parse(personal[0].endAt) - Date.parse(personal[0].startAt), 3600000)
        await button('Редактировать «' + name + '»').click()
        await button('Завтра').click()
        await page.getByRole('combobox', { name: 'Напоминание' }).selectOption('15')
        await button('Сохранить').click()
        await page.getByText(/^Напоминание ·/).waitFor()
        assert.equal(Date.parse(personal[1].startAt) - Date.parse(personal[1].remindAt), 900000)
        await button('Отметить выполненным «' + name + '»').click()
        await selectFilter('Выполненные')
        await button('Встреча в студии').waitFor({ state: 'detached' })
        await selectFilter('Все статусы')
        await button('Вернуть в работу «' + name + '»').click()
        await button('Удалить «' + name + '»').click()
        await button('Удалить').click()
        await button(name).waitFor({ state: 'detached' })
        assert.equal(personal.length, 1)
        await page.goto(harness.origin + '/cabinet/tasks?personalItemId=p')
        await button('Сохранить').waitFor()
        assert.equal(await page.getByRole('textbox').first().inputValue(), 'Встреча в студии')
        assert.equal(await page.locator('nextjs-portal').count(), 0)
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        assert.deepEqual(errors, [])
      } catch (error) {
        await shot('failure')
        throw new Error([error.message, ...errors.slice(0, 3), (await page.locator('body').innerText()).slice(0, 750)].join('\n'))
      } finally {
        await page.close()
      }
    }
  } finally {
    await harness.close()
  }
})
