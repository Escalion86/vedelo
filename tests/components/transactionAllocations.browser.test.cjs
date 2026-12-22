const assert = require('node:assert/strict')
const test = require('node:test')
const os = require('node:os')
const path = require('node:path')

const app = `
  import {createRoot} from 'react-dom/client'
  import {Provider, createStore} from 'jotai'
  import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import transactionFunc from './layouts/modals/modalsFunc/transactionFunc'
  import {modalsAtom, modalsFuncAtom} from '@state/atoms'
  import addModalSelector from '@state/selectors/addModalSelector'
  import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
  import {bindQueryStore} from '@state/queryCollectionBridge'
  const store = createStore()
  const client = new QueryClient({defaultOptions:{queries:{retry:false, staleTime:0}}})
  bindQueryStore(store, client)
  const add = props => store.set(addModalSelector, props)
  store.set(modalsFuncAtom, {add, client:{select:fn=>fn('client')}})
  const terms = new URLSearchParams(location.search).get('terms') || 'orders'
  store.set(siteSettingsAtom, {custom:{primaryEntityTerminology:terms}})
  window.cardCallbacks = []
  const open = options => add(transactionFunc({
    ...options,
    ...(options.eventId && {
      onPaymentSaved: payment => window.cardCallbacks.push(payment),
      onCurrentClosed: () => window.cardCallbacks.push('closed'),
    }),
  }))
  window.hasModal = () => store.get(modalsAtom).length > 0
  window.closedEvents = () => client.getQueryData(['clientRelations', 'client'])?.events
    .filter(event => event.status === 'closed').map(event => event._id)
  window.edit = t => open({eventId:'second',transactionId:t._id,initialTransaction:t})
  window.editById = id => open({transactionId:id})
  document.title = 'Транзакции'
  createRoot(document.getElementById('root')).render(
    <Provider store={store}>
      <QueryClientProvider client={client}>
        <button onClick={()=>open({eventId:'first'})}>Оплата заказа</button>
        <button onClick={()=>open({})}>Новый доход</button>
        <ModalsPortal/>
      </QueryClientProvider>
    </Provider>
  )
`
const mocks = {
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom=atom({})`,
  '@state/storeHelpers': 'export const setAtomValue = () => {}',
  'next/navigation': 'export const useRouter = () => ({})',
  'next/image': 'export default () => null',
  '@components/Tooltip': 'export default ({children}) => children',
  '@components/DateTimePicker': 'export default () => null',
}
const active = {
  eventDate: '2026-12-20T14:00:00Z',
  status: 'active',
  clientId: 'client',
  contractSum: 30000,
  eventType: 'Корпоратив',
}
const events = [
  { ...active, _id: 'first' },
  {
    ...active,
    _id: 'second',
    eventType: 'Банкет',
    waitDeposit: true,
    depositExpectedAmount: 5000,
  },
  { ...active, _id: 'third', eventType: 'Праздник', contractSum: 10000 },
  { ...active, _id: 'draft', status: 'draft' },
  { ...active, _id: 'closed', status: 'closed' },
  { ...active, _id: 'other', clientId: 'other' },
]
const previous = [
  {
    _id: 'a',
    type: 'income',
    amount: 5500,
    allocations: [
      { eventId: 'first', category: 'deposit', amount: 5000 },
      { eventId: 'third', category: 'deposit', amount: 500 },
    ],
  },
  {
    _id: 'b',
    type: 'income',
    eventId: 'second',
    amount: 2000,
    category: 'deposit',
    paymentMethod: 'obligation',
  },
  { _id: 'c', type: 'income', eventId: 'first', amount: 200, category: 'tips' },
]
const reply = (route, data) => route.fulfill({ json: { success: true, data } })

async function paymentPage(t, harness, width, dark, expectedErrors, terms = 'orders') {
  const page = await harness.browser.newPage({ viewport: { width, height: 900 } })
  page.setDefaultTimeout(7500)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (['error', 'warning'].includes(m.type()) && !expectedErrors?.test(m.text()))
      errors.push(m.text())
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.route('**/api/clients', (route) =>
    reply(route, [{ _id: 'client', firstName: 'Анна' }])
  )
  await page.goto(harness.origin + '/cabinet/transactions?terms=' + terms)
  if (dark) await page.evaluate(() => document.body.classList.add('theme-dark'))
  return page
}

const closingCases = [
  {
    name: 'из карточки заказа можно закрыть все оплаченные заказы',
    width: 390, dark: false, fromCard: true,
    eligible: ['first', 'second'], action: 'Закрыть все',
  },
  {
    name: 'после редактирования можно закрыть только текущее мероприятие, второе в платеже',
    width: 390, dark: true, edit: true, fromCard: true, terms: 'events',
    eligible: ['first', 'second', 'third'], action: 'Только текущее мероприятие',
  },
  {
    name: 'из общего списка нет текущего заказа, отмена сохраняет платёж и все статусы',
    width: 1365, dark: true,
    eligible: ['first', 'second'], action: 'Не закрывать',
  },
  {
    name: 'при отказе из карточки сообщаем о платеже и оставляем карточку открытой',
    width: 390, dark: true, fromCard: true,
    eligible: ['first', 'second'], action: 'Не закрывать',
  },
  {
    name: 'если текущий заказ не подходит, можно закрыть только доступные',
    width: 1365, dark: false, edit: true, fromCard: true,
    eligible: ['first', 'third'], action: 'Закрыть доступные',
  },
  {
    name: 'для одного подходящего заказа доступно одно подтверждение',
    width: 390, dark: true, edit: true,
    eligible: ['third'], action: 'Закрыть заказ',
  },
  {
    name: 'после частичного сбоя проверяем остаток без повторной оплаты и закрытия',
    width: 1365, dark: false, retry: 'close',
    eligible: ['first', 'second'], action: 'Закрыть все',
  },
  {
    name: 'при ошибке проверки повторяем только получение списка после оплаты',
    width: 390, dark: false, retry: 'check',
    eligible: ['first', 'second'], action: 'Не закрывать',
  },
]

async function checkClosingChoice(t, harness, scenario) {
  const { width, dark, edit, fromCard, terms, eligible, action, retry } = scenario
  const expectedError = { check: /503/, close: /409/ }[retry]
  const page = await paymentPage(t, harness, width, dark, expectedError, terms)
  const button = (name) => page.getByRole('button', { name, exact: true })
  const currentId = fromCard ? (edit ? 'second' : 'first') : null
  const work = events.slice(0, edit ? 3 : 2).map((event, index) => ({
    ...event,
    eventDate: '2020-12-20T14:00:00Z',
    contractSum: 10000,
    waitDeposit: false,
    syncVersion: index + 10,
  }))
  const allocations = work.map(({ _id }) => ({
    eventId: _id, amount: 10000, category: 'final_payment',
  }))
  let payment = edit ? {
    _id: 'payment', clientId: 'client', eventId: null, syncVersion: 7,
    type: 'income', category: 'other', paymentMethod: 'transfer', amount: 29000,
    allocations: allocations.map((part, i) => i === 1 ? { ...part, amount: 9000 } : part),
  } : null
  const paymentVersion = edit ? 8 : 1
  const payments = []
  const checks = []
  const updates = []
  const title = (event) => event.eventType + ' в загородном клубе'
  const transactions = () => payment ? [payment] : []
  await page.route('**/api/clients/client/relations', (route) =>
    reply(route, { events: work, transactions: transactions() })
  )
  await page.route('**/api/transactions**', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.pathname.endsWith('/close-candidates')) {
      checks.push(request.method() + ' ' + url.pathname + url.search)
      if (retry === 'check' && checks.length === 1)
        return route.fulfill({ status: 503, json: { error: 'Ошибка загрузки' } })
      const candidates = work
        .filter((event) => eligible.includes(event._id) && event.status === 'active')
        .map((event) => ({
          _id: event._id, title: title(event), eventDate: event.eventDate,
          dateEnd: null, syncVersion: event.syncVersion,
        }))
      return reply(route, candidates)
    }
    if (request.method() === 'GET') return reply(route, transactions())
    const data = request.postDataJSON()
    payments.push({ method: request.method(), allocations: data.allocations })
    payment = { ...data, _id: 'payment', syncVersion: paymentVersion }
    return reply(route, payment)
  })
  await page.route('**/api/events/*', (route) => {
    const request = route.request()
    const id = new URL(request.url()).pathname.split('/').pop()
    const event = work.find((item) => item._id === id)
    if (request.method() === 'GET') return reply(route, event)
    updates.push({ method: request.method(), id, body: request.postDataJSON() })
    if (retry === 'close' && id === 'second' && event.syncVersion === 11) {
      event.syncVersion++
      return route.fulfill({ status: 409, json: { error: 'Версия заказа изменилась' } })
    }
    event.status = 'closed'
    event.syncVersion++
    return reply(route, event)
  })

  if (edit) {
    if (fromCard) await page.evaluate((tx) => window.edit(tx), payment)
    else await page.evaluate((id) => window.editById(id), payment._id)
    const label = terms === 'events' ? 'мероприятие' : 'заказ'
    await page.getByLabel('Сумма, ' + label + ' 2', { exact: true }).fill('10000')
  } else {
    await button(fromCard ? 'Оплата заказа' : 'Новый доход').click()
    await button('Распределить по нескольким заказам').click()
    if (!fromCard)
      await page.getByRole('combobox', { name: 'Заказ 1' }).selectOption('first')
    await page.getByRole('combobox', { name: 'Заказ 2' }).selectOption('second')
  }
  await page.getByLabel('Общая сумма', { exact: true }).fill(edit ? '30000' : '20000')
  const save = button(edit ? 'Сохранить' : 'Создать')
  await save.click()
  await button('Не закрывать').waitFor()
  await save.waitFor({ state: 'detached' })
  if (retry === 'check') {
    await page.getByText(/Платёж сохранён/).waitFor()
    await button('Проверить ещё раз').click()
  }
  await button(action).waitFor()
  await page.getByRole('listitem').first().waitFor()
  assert.deepEqual(updates, [])
  for (const event of work)
    assert.equal(await page.getByText(title(event), { exact: true }).count(),
      eligible.includes(event._id) ? 1 : 0)
  const currentLabel = terms === 'events' ? 'Текущее мероприятие' : 'Текущий заказ'
  assert.equal(await page.getByText(currentLabel, { exact: true }).count(),
    eligible.includes(currentId) ? 1 : 0)
  const confirm = eligible.length === 1
    ? 'Закрыть заказ'
    : eligible.length === work.length ? 'Закрыть все' : 'Закрыть доступные'
  const choices = [confirm, 'Не закрывать']
  if (eligible.length > 1 && eligible.includes(currentId))
    choices.push(terms === 'events' ? 'Только текущее мероприятие' : 'Только текущий заказ')
  const visible = await page.getByRole('button', {
    name: /^(Закрыть|Только текущ|Не закрывать)/,
  }).allTextContents()
  assert.deepEqual(visible.sort(), choices.sort())
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  if (process.env.QA_SCREENSHOT_DIR)
    await page.screenshot({
      animations: 'disabled',
      path: path.join(process.env.QA_SCREENSHOT_DIR,
        `split-close-${width}-${dark ? 'dark' : 'light'}-${retry || eligible.length}.png`),
    })
  await button(action).click()
  if (retry === 'close') {
    await page.getByText(/Закрыто — 1/).waitFor()
    assert.equal(await page.getByText('Корпоратив').count(), 0)
    await button('Проверить ещё раз').click()
    await button('Закрыть заказ').waitFor()
    assert.equal(await page.getByText('Корпоратив').count(), 0)
    await page.getByText('Банкет').waitFor()
    await button('Закрыть заказ').click()
  }
  await page.waitForFunction(() => !window.hasModal())
  assert.deepEqual(payments, [{ method: edit ? 'PUT' : 'POST', allocations }])
  const check = 'GET /api/transactions/payment/close-candidates?syncVersion=' + paymentVersion
  assert.deepEqual(checks, retry ? [check, check] : [check])
  const closed = action === 'Не закрывать' ? [] : action === confirm ? eligible : [currentId]
  const expectedUpdate = (id, eventSyncVersion) => ({
    method: 'PUT', id,
    body: {
      _id: id, status: 'closed',
      afterPayment: { paymentId: 'payment', paymentSyncVersion: paymentVersion, eventSyncVersion },
    },
  })
  const expected = closed.map((id) =>
    expectedUpdate(id, 10 + work.findIndex((event) => event._id === id))
  )
  if (retry === 'close') expected.push(expectedUpdate('second', 12))
  assert.deepEqual(updates, expected)
  assert.deepEqual(await page.evaluate(() => window.closedEvents()), closed)
  const callbacks = currentId ? [payment] : []
  if (closed.includes(currentId)) callbacks.push('closed')
  assert.deepEqual(await page.evaluate(() => window.cardCallbacks), callbacks)
}

test(
  'один перевод на несколько заказов, редактирование и защита закрытых заказов',
  { timeout: 180000 },
  async (t) => {
    process.env.ESBUILD_MODULE ||= require.resolve('../../mobile/node_modules/esbuild')
    process.env.PLAYWRIGHT_MODULE ||= require.resolve('playwright')
    process.env.PERIOD_QA_DIR ||= os.tmpdir()
    if (process.platform === 'win32')
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
    const { startHarness } = require('./periodPickerHarness.cjs')
    const harness = await startHarness(app, mocks)
    t.after(() => harness.close())
    for (const [terms, label, date] of [
      ['orders', 'Заказ', active.eventDate],
      ['events', 'Мероприятие', null],
    ]) {
      await t.test(`Создание из карточки · ${label}, привязка и ширина окна`, async (t) => {
        const page = await paymentPage(t, harness, 1365, !date, null, terms)
        const work = { ...events[0], eventDate: date }
        await page.route('**/api/events/first', (route) => reply(route, work))
        await page.route('**/api/clients/client/relations', (route) =>
          reply(route, { events: [work, events[1]], transactions: [] })
        )
        await page.getByRole('button', { name: 'Оплата заказа' }).click()
        const dialog = page.getByRole('dialog')
        const link = dialog.getByRole('group', { name: label, exact: true })
        await link.getByText('Корпоратив').waitFor()
        if (date) {
          assert.equal(await link.locator('time').getAttribute('datetime'), new Date(date).toISOString())
          assert.match(await link.locator('time').innerText(), /\d\d\.12\.2026.*\d\d:\d\d/)
        } else await link.getByText('Без даты').waitFor()
        assert.equal(await dialog.getByRole('button', {name: /Выбрать (заказ|мероприятие)/i}).count(), 0)
        const checkWidth = async (rem) => {
          // При переходе между формами меняется max-width оболочки.
          await page.waitForFunction((rem) => {
            const form = document.querySelector('.cabinet-dialog-body > div')
            return form?.clientWidth === rem * parseFloat(getComputedStyle(document.documentElement).fontSize)
          }, rem)
          assert.ok(await dialog.evaluate((el) => {
            const form = el.querySelector('.cabinet-dialog-body > div')
            const inset = parseFloat(getComputedStyle(el).getPropertyValue('--form-inset'))
            return el.clientWidth === form.clientWidth + 2 * inset
          }))
        }
        await checkWidth(36)
        await dialog.getByRole('button', { name: /Распределить по нескольким/ }).click()
        await dialog.getByRole('combobox', { name: label + ' 1' }).waitFor()
        assert.equal(await link.count(), 0)
        await checkWidth(48)
        await dialog.getByRole('button', { name: 'Отменить распределение' }).click()
        await link.getByText('Корпоратив').waitFor()
        await checkWidth(36)
      })
    }
    for (const width of [390, 1365])
      for (const dark of [false, true]) {
        await t.test(`${width} px, ${dark ? 'тёмная' : 'светлая'} тема`, async (t) => {
          const page = await paymentPage(t, harness, width, dark, /503|net::ERR_FAILED/)
          let failed = false
          let transaction
          let firstStatus = 'active'
          let reads = 0
          const writes = []
          let checks = 0
          await page.route('**/api/events/first', (route) => reply(route, events[0]))
          await page.route('**/api/clients/client/relations', (route) => {
            if (!failed) {
              failed = true
              return route.fulfill({ status: 503, json: { error: 'Ошибка загрузки' } })
            }
            return reply(route, {
              events: [{ ...events[0], status: firstStatus }, ...events.slice(1)],
              transactions: transaction ? [...previous, transaction] : previous,
            })
          })
          await page.route('**/api/transactions**', (route) => {
            const request = route.request()
            if (request.url().includes('/close-candidates')) {
              checks++
              return reply(route, [])
            }
            if (request.method() === 'GET') {
              reads++
              return reply(route, transaction ? [...previous, transaction] : previous)
            }
            const data = request.postDataJSON()
            writes.push({ method: request.method(), data })
            transaction = { ...data, _id: 'tx', syncVersion: 7 }
            if (writes.length === 1) return route.abort('failed')
            return reply(route, transaction)
          })
          assert.equal(await page.title(), 'Транзакции')
          assert.match(page.url(), /cabinet\/transactions/)
          const button = (name) => page.getByRole('button', { name, exact: true })
          const select = (name) => page.getByRole('combobox', { name, exact: true })
          const input = (name) => page.getByLabel(name, { exact: true })
          await button(width === 390 ? 'Оплата заказа' : 'Новый доход').click()
          await button('Распределить по нескольким заказам').press('Enter')
          await button('Повторить').click()
          await select('Заказ 1').waitFor()
          if (width === 390) assert.equal(await select('Заказ 1').isDisabled(), true)
          else await select('Заказ 1').selectOption('first')
          await input('Общая сумма').fill('30000,05')
          assert.equal(await input('Сумма, заказ 1').inputValue(), '25000')
          const second = select('Заказ 2')
          assert.deepEqual(
            await second
              .locator('option')
              .evaluateAll((options) => options.map((o) => o.value)),
            ['', 'second', 'third']
          )
          await second.selectOption('second')
          assert.equal(await input('Сумма, заказ 2').inputValue(), '5000')
          assert.equal(await select('Категория').nth(1).inputValue(), 'deposit')
          await page.getByText('Осталось распределить — 0,05 ₽').waitFor()
          assert.equal(await button('Создать').isDisabled(), true)
          await button('Добавить заказ').click()
          await select('Заказ 3').selectOption('third')
          await page.getByText(/Сверх суммы платежа/).waitFor()
          assert.equal(await button('Создать').isDisabled(), true)
          await button('Убрать заказ 3 из распределения').click()
          await input('Сумма, заказ 2').fill('5000,05')
          await page.getByText('Вся сумма распределена').waitFor()
          assert.equal(await button('Обязательство').count(), 0)
          assert.equal(await page.locator('nextjs-portal').count(), 0)
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
            false
          )
          await page.waitForFunction(() =>
            [...document.querySelectorAll('button')].some(
              (button) => button.textContent === 'Создать' && !button.disabled
            )
          )
          if (process.env.QA_SCREENSHOT_DIR)
            await page.screenshot({
              animations: 'disabled',
              path: path.join(
                process.env.QA_SCREENSHOT_DIR,
                `split-${width}-${dark ? 'dark' : 'light'}.png`
              ),
            })
          await button('Создать').click()
          await page.getByText(/Нет ответа от сервера/).waitFor()
          assert.equal(checks, 0)
          await button('Создать').click()
          await button('Создать').waitFor({ state: 'detached' })
          await page.waitForFunction(() => !window.hasModal())
          assert.equal(checks, 1)
          assert.equal(await button('Не закрывать').count(), 0)
          assert.equal(writes.length, 2)
          assert.equal(writes[0].method, 'POST')
          assert.ok(writes[0].data.requestId)
          assert.deepEqual(writes[0], writes[1])
          assert.equal(transaction.eventId, null)
          assert.equal(transaction.clientId, 'client')
          assert.equal(transaction.amount, 30000.05)
          assert.equal(transaction.category, 'other')
          assert.deepEqual(transaction.allocations, [
            { eventId: 'first', amount: 25000, category: 'final_payment' },
            { eventId: 'second', amount: 5000.05, category: 'deposit' },
          ])
          await page.evaluate((id) => window.editById(id), transaction._id)
          await select('Заказ 1').waitFor()
          assert.ok(reads > 0)
          assert.equal(await input('Общая сумма').inputValue(), '30000.05')
          await select('Заказ 1').selectOption('third')
          await select('Заказ 1').selectOption('first')
          assert.equal(await input('Сумма, заказ 1').inputValue(), '25000')
          await input('Сумма, заказ 1').fill('24000')
          await input('Сумма, заказ 2').fill('6000.05')
          await button('Сохранить').click()
          await button('Сохранить').waitFor({ state: 'detached' })
          await page.waitForFunction(() => !window.hasModal())
          assert.equal(checks, 2)
          assert.equal(writes.length, 3)
          assert.equal(writes[2].method, 'PUT')
          assert.equal(writes[2].data.syncVersion, 7)
          assert.equal(writes[2].data.allocations[0].amount, 24000)
          const saved = transaction
          firstStatus = 'canceled'
          await page.evaluate((tx) => window.edit(tx), transaction)
          await page.getByText(/Выберите другой вариант/).waitFor()
          assert.equal(await button('Сохранить').isDisabled(), true)
          await button('Вся сумма по одному заказу').click()
          await select('Заказ 1').selectOption('second')
          await button('Сохранить').click()
          await button('Сохранить').waitFor({ state: 'detached' })
          assert.equal(writes[3].data.eventId, 'second')
          assert.equal(writes[3].data.category, 'final_payment')
          assert.deepEqual(writes[3].data.allocations, [])
          assert.equal(writes[3].data.amount, 30000.05)
          assert.equal(checks, 2)
          transaction = saved
          firstStatus = 'closed'
          await page.evaluate((tx) => window.edit(tx), transaction)
          await page.getByText(/только для просмотра/).waitFor()
          assert.equal(await input('Общая сумма').isDisabled(), true)
          assert.equal(await select('Заказ 1').isDisabled(), true)
        })
      }
    for (const scenario of closingCases)
      await t.test(scenario.name, (t) => checkClosingChoice(t, harness, scenario))
  }
)
