const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const { tmpdir } = require('node:os')

// Реальные формы транзакции и выбора, стек модалок и Query, без обращения к БД.
const app = `
  import { createRoot } from 'react-dom/client'
  import { Provider, createStore } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import transactionFunc from './layouts/modals/modalsFunc/transactionFunc'
  import selectEventsFunc from './layouts/modals/modalsFunc/selectEventsFunc'
  import { modalsFuncAtom } from '@state/atoms'
  import addModalSelector from '@state/selectors/addModalSelector'
  import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
  import servicesAtom from '@state/atoms/servicesAtom'
  import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'
  import { queryKeys } from '@helpers/queryKeys'
  const params = new URLSearchParams(location.search)
  const store = createStore()
  const query = new QueryClient({defaultOptions:{queries:{retry:false, staleTime:Infinity}}})
  const clients = [
    { _id:'a', firstName:'Мария', secondName:'Иванова' },
    { _id:'b', firstName:'Павел', secondName:'Соколов' },
  ]
  const events = [
    { _id:'one', clientId:'a', status:'active', eventType:'Свадьба', servicesIds:['s'],
      eventDate:'2099-06-02T18:00', dateEnd:'2099-06-02T22:00', address:{town:'Красноярск',street:'Мира',house:'10'} },
    { _id:'two', clientId:'b', status:'active', eventType:'Выпускной', isTransferred:true,
      eventDate:'2099-06-09T20:00', dateEnd:'2099-06-10T02:00', address:{town:'Зеленогорск'} },
    { _id:'three', clientId:'b', status:'active', eventType:'Конференция', eventDate:'2020-03-08T17:00' },
    { _id:'four', clientId:'a', status:'canceled', eventType:'Фестиваль' },
    { _id:'draft', status:'draft', eventType:'Черновик' },
    { _id:'closed', status:'closed', eventType:'Закрытая работа' },
    ...Array.from({length:200}, (_, i) => ({
      _id:'work'+i, status:'active', eventType:'Юбилей №'+(i+1), clientId:'a',
      eventDate:'2011-11-24T08:00', dateEnd:'2011-11-25T08:00',
      address:{town:'Красноярск', street:i ? 'Лесная' : 'Оченьдлинныйадрес'.repeat(5)},
    })),
  ]
  query.setQueryData(queryKeys.clients(), clients)
  if (!params.has('load')) query.setQueryData(queryKeys.events({scope:'all'}), {data:events})
  window.closeOrder = (id) => query.setQueryData(queryKeys.events({scope:'all'}), {
    data: events.map(event => event._id === id ? {...event, status: 'closed'} : event),
  })
  store.set(servicesAtom, [{_id:'s', title:'Ведущий'}])
  store.set(windowDimensionsAtom, {width:innerWidth, height:innerHeight})
  store.set(siteSettingsAtom, {custom:{primaryEntityTerminology:params.has('orders')?'orders':'events'}})
  const selectEvents = (...args) => store.set(addModalSelector, selectEventsFunc(...args))
  store.set(modalsFuncAtom, { selectEvents, event:{}, client:{} })
  if (params.has('multi')) {
    selectEvents([], null, ids => window.selection=ids, ['four'], null, 2, false, undefined, true)
  } else {
    store.set(addModalSelector, transactionFunc())
  }
  document.body.classList.toggle('theme-dark', params.has('dark'))
  createRoot(document.getElementById('root')).render(
    <Provider store={store}><QueryClientProvider client={query}><ModalsPortal/></QueryClientProvider></Provider>
  )
`

let harness
test.before(async () => {
  process.env.PERIOD_QA_DIR ||= path.join(tmpdir(), 'vedelo-select-events')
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
    '@components/DateTimePicker': 'export default ({label, value}) => <input aria-label={label} value={value} readOnly />',
  })
})
test.after(async () => harness?.close())

async function openPage(t, width = 390, height = 844) {
  const page = await harness.browser.newPage({ viewport: { width, height } })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error' && !m.text().includes('status of 503'))
      errors.push(m.text())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  return page
}

for (const width of [320, 390, 1365])
  for (const theme of ['light', 'dark']) {
    test(`Выбор для транзакции, ${width} px, ${theme}`, async (t) => {
      const page = await openPage(t, width, width === 320 ? 568 : 844)
      const orders = width === 1365
      await page.goto(harness.origin + '?' + theme + (orders ? '&orders' : ''))
      const button = (name) => page.getByRole('button', { name, exact: true })
      const open = button(orders ? 'Выбрать заказ' : 'Выбрать мероприятие')
      await open.click()
      const search = page.getByRole('searchbox', {
        name: orders ? 'Поиск заказа' : 'Поиск мероприятия',
      })
      const row = (text) =>
        page.getByRole('listitem').filter({ hasText: text }).getByRole('button')
      const apply = button('Применить')
      await page.getByText('Найдено 204').waitFor()
      await page.getByText(/Заявку нужно подтвердить/).waitFor()
      assert.ok(await apply.isDisabled())
      await row('Свадьба').press('Enter')
      await page
        .locator('button[aria-pressed=true]')
        .filter({ hasText: 'Свадьба' })
        .waitFor()
      assert.match(await row('Выпускной').innerText(), /02:00/)
      if (process.env.QA_SCREENSHOT_DIR) {
        await page.screenshot({
          path: path.join(
            process.env.QA_SCREENSHOT_DIR,
            `select-${width}-${theme}.png`
          ),
          animations: 'disabled',
        })
      }
      const fits = await page.getByRole('listitem').evaluateAll((items) => {
        const positions = items.map((el) => el.getBoundingClientRect())
        return items.every(
          (el, i) =>
            el.scrollWidth <= el.clientWidth &&
            positions[i].left >= 0 &&
            positions[i].right <= innerWidth &&
            (!i || positions[i].top >= positions[i - 1].bottom - 1)
        )
      })
      assert.ok(fits)
      await page.getByRole('button', { name: /^Фильтры/ }).click()
      await page.getByRole('menu').waitFor()
      assert.equal(await page.getByRole('checkbox').count(), 4)
      await page.getByLabel('Включать переданные').uncheck()
      await page.getByText('Найдено 203').waitFor()
      await page.getByLabel('Завершённые').uncheck()
      await page.getByText('Найдено 2', { exact: true }).waitFor()
      await button('Сбросить').click()
      await page.keyboard.press('Escape')
      // При прокрутке react-window уточняет фактическую высоту многострочных записей.
      const list = page.getByRole('list')
      await list.hover()
      for (let i = 0; i < 5; i++) {
        await page.mouse.wheel(0, 30000)
        await list.evaluate(
          () =>
            new Promise((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(resolve))
            )
        )
        if (await row('Фестиваль').isVisible()) break
      }
      await row('Фестиваль').click()
      assert.equal(await row('Фестиваль').getAttribute('aria-pressed'), 'true')
      await search.fill('Фестиваль')
      await row('Отменено').waitFor()
      await search.fill('Черновик')
      await page.getByText(/не найдены/).waitFor()
      await button('Сбросить поиск и фильтры').click()
      await page.getByText('Найдено 204').waitFor()
      assert.equal(await search.inputValue(), '')
      await search.fill('ИВАНОВА 02.06.2099 мира ведущий')
      await row('Свадьба').waitFor()
      await search.fill('08.03.2020')
      await row('Конференция').click()
      await apply.click()
      await search.waitFor({ state: 'detached' })
      await open.getByText(/Конференция/).waitFor()
      await button('Выбрать клиента').getByText(/Павел/).waitFor()
      await open.click()
      await page
        .locator('button[aria-pressed=true]')
        .filter({ hasText: 'Конференция' })
        .waitFor()
      await row('Свадьба').click()
      await button('Отмена').last().click()
      await search.waitFor({ state: 'detached' })
      await open.getByText(/Конференция/).waitFor()
    })
  }

test('если работа закрылась во время выбора, подтвердить её нельзя', async (t) => {
  const page = await openPage(t)
  await page.goto(harness.origin + '?orders')
  const button = name => page.getByRole('button', { name, exact: true })
  await button('Выбрать заказ').click()
  await page.getByRole('listitem').filter({ hasText: 'Свадьба' }).getByRole('button').click()
  await page.evaluate(() => window.closeOrder('one'))
  await page.getByText(/Выбор больше недоступен/).waitFor()
  assert.ok(await button('Применить').isDisabled())
  await page.getByRole('listitem').filter({ hasText: 'Выпускной' }).getByRole('button').click()
  await button('Применить').click()
  await button('Выбрать заказ').getByText(/Выпускной/).waitFor()
})

test('тип операции, назначение, способы и плановая дата доступны с клавиатуры', async (t) => {
  const page = await openPage(t, 390)
  await page.goto(harness.origin + '?orders')
  const button = name => page.getByRole('button', { name, exact: true })
  const methods = page.getByRole('group', { name: 'Способ оплаты' }).getByRole('button')
  assert.deepEqual(await methods.allTextContents(), [
    'Перевод', 'Расчетный счет', 'Наличка', 'Бартер', 'Обязательство',
  ])
  await page.getByLabel('Дата и время', { exact: true }).waitFor()
  await button('Задаток').press('Enter')
  assert.equal(await button('Задаток').getAttribute('aria-pressed'), 'true')
  await button('Расход').press('Enter')
  assert.equal(await button('Задаток').count(), 0)
  await button('Другое').press('Enter')
  await page.getByText('Уточните назначение в комментарии.').waitFor()
  await page.getByPlaceholder('Комментарий').fill('Такси')
  await button('Обязательство').press('Enter')
  await page.getByLabel('Плановая дата и время', { exact: true }).waitFor()
  assert.equal(await page.getByPlaceholder('Комментарий').inputValue(), 'Такси')
})

test('Несколько записей, исключения и ограничение количества', async (t) => {
  const page = await openPage(t)
  await page.goto(harness.origin + '?multi')
  await page.getByText('Найдено 205').waitFor()
  const rows = page.getByRole('listitem').getByRole('button')
  for (const index of [1, 0, 2]) await rows.nth(index).click()
  await page.getByText(/Можно выбрать не больше/).waitFor()
  await page.getByRole('button', { name: 'Применить' }).click()
  assert.deepEqual(await page.evaluate(() => window.selection), ['two', 'one'])
})

test('Загрузка по запросу, сообщение об ошибке и повтор', async (t) => {
  const page = await openPage(t)
  let attempts = 0
  await page.route('**/api/events?scope=all', async (route) => {
    if (++attempts === 1) {
      await page.getByText('Загрузка мероприятий').waitFor()
      return route.fulfill({ status: 503, json: { success: false } })
    }
    return route.fulfill({
      json: {
        data: [{ _id: 'retry', eventType: 'Премьера', status: 'active' }],
      },
    })
  })
  await page.goto(harness.origin + '?load')
  await page.getByRole('button', { name: 'Выбрать мероприятие' }).click()
  await page.getByRole('alert').getByText('Повторить').click()
  await page.getByText('Премьера').waitFor()
  assert.equal(attempts, 2)
})
