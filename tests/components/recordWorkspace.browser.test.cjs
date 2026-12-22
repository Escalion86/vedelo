const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { startHarness } = require('./periodPickerHarness.cjs')

const app = `
  import { createRoot } from 'react-dom/client'
  import AppQueryProvider from './components/AppQueryProvider'
  import EventsContent from './layouts/content/EventsContent'
  import ClientsContent from './layouts/content/ClientsContent'
  const params = new URLSearchParams(location.search)
  document.body.classList.toggle('theme-dark', params.has('dark'))
  window.actions = []
  createRoot(document.querySelector('#root')).render(<AppQueryProvider>
    <div className="cabinet-canvas h-full">
      {params.has('clients') ? <ClientsContent/> : <EventsContent filter="upcoming"/>}
    </div>
  </AppQueryProvider>)
`
const empty = 'export default () => null'
const mocks = {
  'next/image': empty,
  'next/navigation': `const params = new URLSearchParams(location.search)
    export const useRouter = () => ({push:url=>window.actions.push(url)})
    export const useSearchParams = () => params
    export const usePathname = () => location.pathname`,
  '@state/atoms': `import { atom } from 'jotai'
    export const modalsAtom=atom([])
    const log = key => id => window.actions.push(key+':'+id)
    export const modalsFuncAtom=atom({
      event:{view:log('event'),edit:log('edit'),statusEdit:log('status'),additionalEvents:log('task')},
      client:{view:log('client'),edit:log('change'),events:log('history'),add:log('new'),createEvent:log('work'),
        messenger:(id, options)=>window.actions.push([id,options])},
      transaction:{add:log('payment')}
    })`,
  '@state/atoms/siteSettingsAtom': `import {atom} from 'jotai'
    export default atom({custom:{primaryEntityTerminology:'orders'}})`,
  '@state/atoms/servicesAtom': `import {atom} from 'jotai'
    export default atom([{_id:'a',title:'Ведущий'},{_id:'b',title:'Диджей'}])`,
  '@helpers/useClientsQuery': `import { data } from '@helpers/useEventsQuery'
    const clients = [
      {_id:'one',firstName:'Яна',secondName:'Орлова',phone:'79990000001',preferredContactChannel:'phone'},
      {_id:'two',firstName:'Алиса',secondName:'Мирова',phone:'79990000002',telegram:'example',comment:'Позвонить завтра'}
    ]
    export const useClientsQuery=()=>({data:clients})
    export const useClientQuery=id=>({data:clients.find(c=>c._id===id)})
    export const useClientActions=()=>({})
    export const useClientRelationsQuery=id=>({data:{events:data.filter(e=>e.clientId===id),transactions:[]}})`,
  '@helpers/useEventsQuery': `export const data = [
    {_id:'banquet',status:'active',clientId:'one',eventType:'Банкет',eventDate:'2099-12-01T14:30',contractSum:5000,servicesIds:['a','b'],
      additionalEvents:[{title:'Проверить звуковое оборудование',date:'2099-12-01T12:15'}]},
    {_id:'draft',status:'draft',clientId:'two',eventType:'Фотосессия',requestCreatedAt:'2026-10-12'},
    {_id:'closed',status:'closed',clientId:'one',eventType:'Конференция',eventDate:'2020-12-01T14:30'},
    {_id:'old',status:'canceled',clientId:'one',eventType:'Выставка',cancelReason:'Не договорились'}
  ]
  if (new URLSearchParams(location.search).has('many')) {
    for (let i=0; i<120; i++) data.push({...data[1], _id:'draft-'+i})
    for (let i=0; i<12; i++) data.push({...data[0], _id:'active-'+i})
    data.push({...data[1], _id:'dated-draft', eventDate:'2099-12-02T10:00'})
  }
  export const useEventQuery=id=>({data:data.find(e=>e._id===id)})
  export const useEventsQuery=()=>({data:{data}})
  export const useLoadMorePastEventsMutation=()=>({})`,
  '@helpers/useTransactionsQuery': `const data = [{_id:'tx',eventId:'banquet',type:'income',paymentMethod:'cash',category:'deposit',amount:1500}]
    export const useTransactionsQuery=()=>({data})
    export const useEventTransactionsQuery=()=>({data})`,
  '@helpers/usePersonalItems': 'export const usePersonalItems=()=>({data:[]})',
  '@helpers/useEventCalendarSync': 'export default ()=>({})',
  '@helpers/useEventServices':
    'export default ()=>({services:[{_id:"a",title:"Ведущий"},{_id:"b",title:"Диджей"}]})',
  '@helpers/useSnackbar': 'export default ()=>({})',
  '@helpers/useEventCreateMenu': 'export default ()=>({items:[]})',
  '@helpers/useUiDensity': 'export default ()=>({isCompact:true})',
  '@helpers/switchImpersonation': empty,
  '@components/PersonalItemCard': empty + ';export const personalTime=()=>""',
  '@layouts/modals/modalsFunc/personalItemFunc': empty,
  '@components/EventProposalStatus': empty,
  '@components/EventClientReviewStatus': empty,
  '@components/EventClientReview': empty,
  '@components/ClientReviewsList': empty,
  '@components/EventPublishedProposals': empty,
  '@components/EventOzonPayments': empty,
  '@components/DocumentsEditor': empty,
  '@components/ClientChatButton': empty,
  './eventAdditionalEventEditorModal': empty,
  './eventAdditionalEventViewModal': empty,
}
let harness
test.before(async () => {
  process.env.PERIOD_QA_DIR ||= path.join(tmpdir(), 'vedelo-workspace')
  process.env.ESBUILD_MODULE ||=
    require.resolve('../../mobile/node_modules/esbuild')
  process.env.PLAYWRIGHT_MODULE ||= require.resolve('playwright')
  if (process.platform === 'win32')
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
      'C:/Program Files/Google/Chrome/Application/chrome.exe'
  harness = await startHarness(app, mocks, '#root{height:100dvh;margin:0}')
})
test.after(() => harness?.close())

test('Ссылка из уведомления открывает указанный чат только у доступного клиента', async () => {
  const page = await harness.browser.newPage()
  try {
    await page.goto(harness.origin + '/cabinet/clients?clients&openMessenger=one&messengerProvider=telegram&messengerConversationId=thread-1')
    await page.waitForFunction(() => window.actions?.length === 1)
    assert.deepEqual(await page.evaluate(() => window.actions), [['one', {
      provider:'telegram', conversationId:'thread-1', radistThreadId:'', openLatest:true,
    }]])
    await page.goto(harness.origin + '/cabinet/clients?clients&openMessenger=two')
    await page.waitForFunction(() => window.actions?.length === 1)
    assert.deepEqual(await page.evaluate(() => window.actions), [['two', {
      provider:'', conversationId:'', radistThreadId:'', openLatest:true,
    }]])
    await page.goto(harness.origin + '/cabinet/clients?clients&openMessenger=absent&radistThreadId=private')
    await page.getByText('Клиенты не найдены', {exact:true}).waitFor()
    assert.deepEqual(await page.evaluate(() => window.actions), [])
  } finally { await page.close() }
})

const checkCounts = async (page, counts) => {
  const filters = page.getByRole('group', { name: 'Быстрые фильтры' })
  for (const [i, name] of ['Заявки', 'В работе', 'Без даты'].entries()) {
    const button = filters.getByRole('button', { name, exact: true })
    const number = button.locator('small')
    assert.equal(await number.innerText(), String(counts[i]))
    assert.equal(
      await button.getAttribute('aria-describedby'),
      await number.getAttribute('id')
    )
    assert.ok(await button.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
}

test('На узком экране видны трёхзначные счётчики и результаты поиска', async (t) => {
  const page = await harness.browser.newPage({ viewport: { width: 320, height: 640 } })
  t.after(() => page.close())
  await page.goto(harness.origin + '/?many&dark')
  await checkCounts(page, [122, 13, 121])
  await page.getByRole('button', { name: 'В работе', exact: true }).click()
  await checkCounts(page, [122, 13, 121])
  assert.equal(await page.locator('header output').innerText(), '13')
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  await page.locator('header [role="search"] input').fill('Банкет')
  await checkCounts(page, [0, 13, 0])
})

for (const width of [320, 390, 688, 1260])
  test(`Заказы и клиенты, переходы и реальные панели, ${width}px`, async (t) => {
    const page = await harness.browser.newPage({
      viewport: { width, height: 820 },
      locale: 'ru-RU',
    })
    t.after(() => page.close())
    page.setDefaultTimeout(4500)
    const errors = []
    page.on('pageerror', (e) => {
      errors.push(e.message)
      t.diagnostic(e.message)
    })
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text())
    })
    await page.route('**/*', (route) =>
      new URL(route.request().url()).origin === harness.origin
        ? route.continue()
        : route.abort()
    )
    const layout = async () => {
      const overflow = await page
        .locator('header, aside, .ui-surface-card--interactive')
        .evaluateAll((elements) =>
          elements.map((el) => el.scrollWidth - el.clientWidth)
        )
      assert.ok(
        overflow.every((n) => n < 3),
        JSON.stringify(overflow)
      )
    }
    const desktop = width >= 688
    const panel = page.getByRole('complementary')
    const action = () => page.evaluate(() => actions.at(-1))
    await page.goto(
      harness.origin + (width === 320 || width === 1260 ? '/?dark' : '/')
    )
    await page.getByRole('heading', { name: 'Заказы', exact: true }).waitFor()
    const rows = page.locator('.ui-surface-card--interactive')
    await rows.nth(1).waitFor()
    const list = page.getByRole('list').filter({ has: rows })
    const checkList = async (count) => {
      const items = list.getByRole('listitem')
      assert.deepEqual(
        await items.evaluateAll((elements) =>
          elements.map((el) => [
            el.getAttribute('aria-posinset'),
            el.getAttribute('aria-setsize'),
          ])
        ),
        Array.from({ length: count }, (_, i) => [String(i + 1), String(count)])
      )
      if (count < 2) return
      // Двух карточек достаточно для прокрутки в короткой области списка.
      const moved = await list.evaluate((el) => {
        const height = el.style.maxHeight
        el.style.maxHeight = '175px'
        const card = el.querySelector('.ui-surface-card--interactive')
        const top = card.getBoundingClientRect().top
        el.scrollTop = 90
        const delta = top - card.getBoundingClientRect().top
        el.scrollTop = 0
        el.style.maxHeight = height
        return delta
      })
      assert.equal(moved, 90)
    }
    const openFromKeyboard = async (name) => {
      const card = list.getByRole('group').filter({ hasText: name }).and(rows)
      const open = card.locator('button[data-card-open]')
      assert.match(await open.innerText(), name)
      await open.press('Enter')
    }
    await checkList(2)
    const checkRows = async () => {
      const boxes = await page
        .locator('.event-card-shell')
        .evaluateAll((cards) =>
          cards
            .filter((card) => !card.closest('aside'))
            .map((card) => {
              const row = card
                .closest('.card-swipe-row')
                .parentElement.getBoundingClientRect()
              const rect = card.getBoundingClientRect()
              return [
                Math.round(rect.top - row.top),
                Math.round(row.bottom - rect.bottom),
                card.scrollHeight - card.clientHeight,
              ]
            })
        )
      assert.ok(
        boxes.length >= 2 &&
          boxes.every(
            ([top, bottom, overflow]) =>
              top >= 4 && bottom >= 4 && overflow <= 1
          ),
        JSON.stringify(boxes)
      )
    }
    await checkRows()
    if (desktop) {
      await panel.getByRole('heading', { name: 'Банкет' }).waitFor()
      assert.equal(
        await panel.getByRole('progressbar').getAttribute('aria-valuenow'),
        '1500'
      )
      const amount = panel.getByRole('button', {
        name: /Стоимость.*Получено.*Осталось/,
      })
      assert.match(await amount.innerText(), /3\s500/)
      await amount.click()
      assert.equal(await amount.getAttribute('aria-expanded'), 'true')
      await panel.getByText('Осталось получить', { exact: true }).waitFor()
      await amount.click()
      assert.equal(await amount.getAttribute('aria-expanded'), 'false')
      await panel.getByRole('button', { name: 'Оплата', exact: true }).click()
      assert.equal(await action(), 'payment:banquet')
      await openFromKeyboard(/Фотосессия/)
      await panel.getByRole('heading', { name: 'Фотосессия' }).waitFor()
      await panel.getByRole('button', { name: 'Редактировать заказ' }).click()
      assert.equal(await action(), 'edit:draft')
    } else {
      assert.equal(await panel.count(), 0)
      await rows.first().getByText('Банкет').click()
      assert.equal(await action(), 'event:banquet')
      await openFromKeyboard(/Фотосессия/)
      assert.equal(await action(), 'event:draft')
    }
    await layout()
    await checkCounts(page, [1, 1, 1])
    await page.getByRole('button', { name: 'Без даты', exact: true }).click()
    await rows.first().getByText('Фотосессия').waitFor()
    await checkCounts(page, [1, 1, 1])
    assert.equal(await rows.count(), 1)
    await checkList(1)
    await rows
      .first()
      .getByRole('button', { name: 'Назначить контакт' })
      .click()
    assert.equal(await action(), 'task:draft')
    await page.getByRole('button', { name: 'Показать календарь' }).click()
    assert.equal(await action(), '/cabinet/eventsUpcoming?view=calendar')

    await page.goto(
      harness.origin +
        '/?clients' +
        (width === 390 || width === 688 ? '&dark' : '')
    )
    await rows.nth(1).waitFor()
    await checkList(2)
    const first = rows.filter({ hasText: 'Яна' }).first()
    await first.getByRole('button', { name: /Заявки и заказы/ }).click()
    if (desktop) {
      await panel.getByRole('heading', { name: 'Заявки и заказы' }).waitFor()
      await panel.getByRole('button', { name: /Отмены/ }).click()
      await panel.getByText('Не договорились').waitFor()
      await panel.getByRole('button', { name: 'К клиенту' }).click()
      await panel
        .getByRole('button', { name: /^Проверить звуковое оборудование/ })
        .click()
      assert.equal(await action(), 'task:banquet')
      await openFromKeyboard(/Алиса.*Мирова|Мирова.*Алиса/)
      await panel
        .getByRole('heading', { name: /Алиса.*Мирова|Мирова.*Алиса/ })
        .waitFor()
    } else {
      assert.equal(await action(), 'history:one')
      await openFromKeyboard(/Алиса.*Мирова|Мирова.*Алиса/)
      assert.equal(await action(), 'client:two')
    }
    await layout()
    await page.getByRole('textbox', { name: 'Поиск клиента' }).fill('example')
    await page
      .getByText(/Яна.*Орлова|Орлова.*Яна/)
      .first()
      .waitFor({ state: 'hidden' })
    await checkList(1)
    assert.deepEqual(errors, [])
  })
