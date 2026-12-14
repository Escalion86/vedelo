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
  import useEventCreateMenu from '@helpers/useEventCreateMenu'
  import CreateEventFab from '@components/CreateEventFab'
  import { modalsFuncAtom, modalsAtom } from '@state/atoms'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  const store = createStore()
  let id = 0
  const add = props => store.set(modalsAtom, current => [...current, {id: ++id, props}])
  store.set(loggedUserAtom, {_id: 'owner', tenantId: 'company'})
  store.set(modalsFuncAtom, { add, confirm: ({onConfirm}) => add({title:'Отмена изменений',onConfirm}),
    event: { create() {}, additionalEvents: id => { window.openedEvent = id } },
    client: { select: callback => callback('client') } })
  document.title = 'Ведело · Задачи и события'
  function Menu() {
    const { items } = useEventCreateMenu()
    return <CreateEventFab items={items} />
  }
  createRoot(document.querySelector('#root')).render(
    <Provider store={store}><QueryClientProvider client={new QueryClient()}>
      <SnackbarProvider autoHideDuration={800}>
        <TasksContent /><ModalsPortal />{location.search === '?menu' && <Menu />}
      </SnackbarProvider>
    </QueryClientProvider></Provider>)
`

const mocks = {
  '@components/PhotoDraftModal': 'export default () => null',
  '@helpers/tariffAccess': 'export const getUserTariffAccess = () => ({})',
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom = atom({})`,
  'next/navigation': `export const useRouter = () => ({refresh(){}})
    export const useSearchParams = () => new URLSearchParams(location.search)`,
}

test('Задачи и события без привязки и задачи мероприятия в общем списке', { timeout: 180000 }, async () => {
  const harness = await startHarness(entry, mocks)
  try {
    for (const width of [390, 1365]) for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 850 } })
      const suffix = width + (dark ? '-dark' : '-light')
      page.setDefaultTimeout(5000)
      const errors = []
      const date = new Date()
      date.setDate(date.getDate() + 1)
      date.setHours(14, 0, 0, 0)
      const owner = { tenantId: 'company', ownerUserId: 'owner' }
      const personal = [{ ...owner, _id: 'p', title: 'Встреча в студии', kind: 'event', startAt: date.toISOString(),
        endAt: new Date(+date + 3600000).toISOString(), status: 'open', syncVersion: 1 }]
      const event = { _id: 'work', eventType: 'Конференция', eventDate: date.toISOString(),
        additionalEvents: [{_id: 'p', title: 'Уточнить число гостей', date: date.toISOString()}] }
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
      const shot = name => page.screenshot({path: path.join(artifactDir, name + '-' + suffix + '.png')})
      try {
        await page.goto(harness.origin + '/cabinet/tasks')
        await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
        assert.match(page.url(), /\/cabinet\/tasks$/)
        assert.match(await page.title(), /Задачи и события/)
        await button('Уточнить число гостей').click()
        assert.equal(await page.evaluate(() => window.openedEvent), 'work')
        await button('Без привязки').click()
        assert.equal(await button('Уточнить число гостей').count(), 0)
        await button('+ Событие').click()
        await button('Сохранить').click()
        await page.getByText('Введите название').waitFor()
        await button('Отмена').click()
        await button('Сохранить').waitFor({ state: 'detached' })
        await button('+ Задача').click()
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
        await button('Все').click()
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
        await button('Выполненные').click()
        await button('Встреча в студии').waitFor({ state: 'detached' })
        await button('Все статусы').click()
        await button('Вернуть в работу «' + name + '»').click()
        await button('Удалить «' + name + '»').click()
        await button('Удалить').click()
        await button(name).waitFor({ state: 'detached' })
        assert.equal(personal.length, 1)
        if (width > 1000) {
          await page.goto(harness.origin + '/cabinet/tasks?menu')
          await button('Добавить заявку, мероприятие, задачу или событие').click()
          const menu = page.getByRole('group', {name: 'Задачи и события', exact: true})
          await menu.getByRole('button', {name: 'События', exact: true}).waitFor()
          await menu.getByRole('button', {name: 'Задачи', exact: true}).click()
          await button('Сохранить').waitFor()
          await button('Отмена').click()
          await button('Сохранить').waitFor({ state: 'detached' })
        }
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
