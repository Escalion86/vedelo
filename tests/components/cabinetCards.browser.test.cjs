const assert = require('node:assert/strict')
const test = require('node:test')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { startHarness } = require('./periodPickerHarness.cjs')

const client = {
  _id: 'client',
  firstName: 'Александра',
  secondName: 'Александрова',
  phone: '79990000001',
  telegram: 'qa_contact',
  preferredContactChannel: 'telegram',
  comment: 'Перезвонить после выступления. '.repeat(5),
  lastRequestStatus: 'active',
  requestsCount: 12,
  eventsCount: 8,
  canceledEventsCount: 2,
  completedEventsCount: 11,
}
const titles = [
  'Ведущий',
  'Диджей',
  'Свет и звук',
  'Оформление зала',
  'Дополнительная программа',
]
const entry = `
  import { useState } from 'react'
  import { createRoot } from 'react-dom/client'
  import AppQueryProvider from './components/AppQueryProvider'
  import EventCard from './layouts/cards/EventCard'
  import { IMPORTANT_NOTE_ROW_HEIGHT } from './components/ImportantNote'
  import ClientCard from './layouts/cards/ClientCard'
  import TransactionCard from './layouts/cards/TransactionCard'
  import CardListSearch from './components/CardListSearch'
  const client = {...${JSON.stringify(client)}, lastRequest: new Date('2026-12-10')}
  const event = {
    _id: 'work', status: 'active', clientId: client._id, eventDate:'2099-12-10T12:15',
    eventType: 'Очень длинное название праздника '.repeat(4),
    contractSum: 250000, servicesIds: ['0','1','2','3','4'], calendarImportChecked:true,
    address: {street:'Проспект Мира', house:'29'},
    additionalEvents: [{ title: 'Связаться с клиентом', date:'2099-10-25T10:00' }],
  }
  const payment = {
    _id:'tx', amount:14500, eventId:event._id, paymentMethod:'cash', type:'income',
    category:'deposit', comment:'Задаток за выступление', date:'2026-12-14T11:30',
  }
  window.actions = []
  function App() {
    const [search, setSearch] = useState('')
    if (location.search === '?important') return <main className="cabinet-canvas">
      <EventCard eventId="work" inList event={{...event,
        importantNote: 'Взять белый костюм. ' + 'Согласовать детали с организатором. '.repeat(8),
        description: '<p>Забрать ключ на ресепшене</p>'
      }} style={{height:236 + IMPORTANT_NOTE_ROW_HEIGHT, padding:'5px 8px'}} transactions={[payment]} />
      <EventCard eventId="plain" inList event={{...event, _id:'plain', description:'<p><br></p>'}}
        style={{height:236, padding:'5px 8px'}} transactions={[]} />
    </main>
    if (location.search === '?contact') return <main className="cabinet-canvas">
      <EventCard eventId="work" inList event={{
        ...event,
        contractSum: 3650000,
        additionalEvents: [
          { title: 'Связаться с клиентом', date:'2099-09-25T10:00' },
          { title: 'Сверить состав услуг', date:'2099-10-01T10:00' },
        ],
      }} style={{height:236, padding:'5px 8px'}} transactions={[{...payment,amount:1234567}]} />
    </main>
    return <main className="cabinet-canvas">
      <CardListSearch value={search} onChange={setSearch} label="Поиск" placeholder="Поиск" />
      <EventCard eventId="work" event={event} style={{height:194, padding:'5px 8px'}} transactions={[payment]} />
      <EventCard eventId="closed" event={{...event,_id:'closed',status:'closed'}} style={{height:194, padding:'5px 8px'}}
        transactions={[{...payment,eventId:'closed'}]} />
      <ClientCard client={client} style={{height:178}} onEdit={()=>actions.push('edit')} onView={()=>actions.push('view')} onDelete={()=>actions.push('delete')} />
      <TransactionCard transaction={payment} client={client} event={event} style={{height:116}}
        onEdit={()=>actions.push('tx')} onDelete={()=>actions.push('tx.delete')} />
    </main>
  }
  createRoot(document.querySelector('#root')).render(<AppQueryProvider><App /></AppQueryProvider>)
`
const empty = 'export default () => null'
const mocks = {
  jotai: 'export const useAtomValue=value=>value',
  '@state/atoms':
    'export const modalsFuncAtom={custom:modal=>actions.push(modal.title),event:{view:()=>actions.push("view"),edit:()=>actions.push("edit"),statusEdit:()=>actions.push("status")}}',
  '@state/atoms/itemsFuncAtom': 'export default {}',
  '@state/atoms/siteSettingsAtom': 'export default {}',
  '@state/atoms/servicesAtom': `export default ${JSON.stringify(titles.map((title, i) => ({ title, _id: String(i) })))}`,
  '@state/atoms/loadingAtom': 'export default ()=>false',
  '@state/atoms/errorAtom': 'export default ()=>false',
  '@state/atoms/loggedUserAtom': 'export default null',
  '@state/atoms/tariffsAtom': 'export default []',
  '@state/selectors/windowDimensionsTailwindSelector':
    'export default "phoneV"',
  '@helpers/useClientsQuery': `export const useClientsQuery=()=>({data:[${JSON.stringify(client)}]})`,
  '@helpers/useEventsQuery': 'export const useEventQuery=()=>({})',
  '@helpers/useTransactionsQuery':
    'export const useTransactionsQuery=()=>({data:[]})',
  '@helpers/useSnackbar': 'export default ()=>({})',
  '@helpers/switchImpersonation': empty,
  '@components/ClientChatButton': empty,
  '@components/EventProposalStatus': empty,
  '@components/EventClientReviewStatus': empty,
  'next/image': empty,
}

let harness
test.before(async () => {
  process.env.PERIOD_QA_DIR ||= path.join(tmpdir(), 'vedelo-cards')
  process.env.ESBUILD_MODULE ||=
    require.resolve('../../mobile/node_modules/esbuild')
  process.env.PLAYWRIGHT_MODULE ||= require.resolve('playwright')
  if (process.platform === 'win32') {
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
      'C:/Program Files/Google/Chrome/Application/chrome.exe'
  }
  harness = await startHarness(entry, mocks)
})
test.after(() => harness?.close())

async function checkCardTargets(card, width) {
  if (width <= 390) await card.getByRole('button', { name: /Все услуги/ }).waitFor()
  const targets = await card.locator('a[href], button').evaluateAll((buttons) =>
    buttons.map((button) => {
      const { width, height } = button.getBoundingClientRect()
      return { label: button.title || button.getAttribute('aria-label'), width, height }
    }).filter((button) => button.width || button.height)
  )
  assert.ok(targets.some(({ label }) => label === 'Открыть в 2ГИС'))
  assert.deepEqual(targets.filter((button) => button.width < 24 || button.height < 24), [],
    `Маленькие зоны касания на ширине ${width} px`)
}

test('Важная заметка оставляет место для контактов, комментарий открывается отдельно', async t => {
  const page = await harness.browser.newPage({ locale: 'ru-RU' })
  t.after(() => page.close())
  page.setDefaultTimeout(4500)
  await page.goto(harness.origin + '?important')
  const cards = page.locator('.event-card-shell')
  const note = cards.first().getByRole('button', { name: /Взять белый костюм/ })
  const comment = page.getByRole('button', { name: 'Показать комментарий' })
  await note.waitFor()
  assert.equal(await comment.count(), 1)
  assert.equal(await cards.last().getByText('Важно', {exact:true}).count(), 0)
  for (const width of [320, 390, 600]) {
    await page.setViewportSize({width, height:800})
    await checkCardTargets(cards.first(), width)
    const sizes = await note.evaluate(button => {
      const card = button.closest('.event-card-shell')
      return {
        height: button.offsetHeight,
        below: button.nextElementSibling.getBoundingClientRect().top - button.getBoundingClientRect().bottom,
        overflow: card.scrollWidth - card.clientWidth,
      }
    })
    assert.ok(sizes.height <= 44 && sizes.below >= 0 && sizes.overflow <= 1, JSON.stringify(sizes))
  }
  await comment.click()
  await note.click()
  assert.deepEqual(await page.evaluate(() => window.actions), ['Комментарий', 'view'])
})

test('Ближайший контакт не обрезается рядом с двумя крупными суммами', async (t) => {
  const page = await harness.browser.newPage({ locale: 'ru-RU' })
  t.after(() => page.close())
  page.setDefaultTimeout(4000)
  await page.goto(harness.origin + '?contact')
  const card = page.locator('.event-card-shell')
  await card.getByText('Связаться с клиентом').waitFor()
  await card.locator('.status-chip').filter({ hasText: /^\+1$/ }).waitFor()
  await card.getByRole('button', { name: 'Открыть меню действий' }).waitFor()
  for (const width of [280, 320, 360, 375, 390, 430, 1365]) {
    await page.setViewportSize({ width, height: 800 })
    await checkCardTargets(card, width)
    const geometry = await card.evaluate((element) => {
      const chip = element.querySelector('.event-additional-status-chip')
      const date = chip.querySelector('time')
      const amount = element.querySelector('[aria-label^="Получено"]')
      const bounds = chip.getBoundingClientRect()
      return {
        label: date.textContent,
        visible: [...date.children].every((part) => {
          const box = part.getBoundingClientRect()
          return box.width > 0 && box.left >= bounds.left && box.right <= bounds.right &&
            box.top >= bounds.top && box.bottom <= bounds.bottom
        }),
        visibleAmount: amount.scrollWidth <= amount.clientWidth + 1 &&
          amount.getBoundingClientRect().left >= bounds.right,
        fitsRow: element.scrollHeight <= element.clientHeight + 1 &&
          chip.parentElement.parentElement.scrollHeight <= chip.parentElement.parentElement.clientHeight + 1,
      }
    })
    assert.match(geometry.label, /25\s+сент.*99\s+10:00/)
    assert.ok(geometry.visible && geometry.visibleAmount && geometry.fitsRow,
      JSON.stringify({ width, ...geometry }))
  }
})

for (const width of [320, 390, 1365])
  for (const dark of [false, true]) {
    test(`Карточки, поиск и меню, ${width}px, ${dark ? 'тёмная' : 'светлая'} тема`, async (t) => {
      const page = await harness.browser.newPage({
        viewport: { width, height: 900 },
        locale: 'ru-RU',
      })
      t.after(() => page.close())
      page.setDefaultTimeout(4000)
      const errors = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      await page.goto(harness.origin)
      await page.evaluate(
        (dark) => document.body.classList.toggle('theme-dark', dark),
        dark
      )
      const work = page.locator('.event-card-shell').first()
      await work.waitFor()
      await checkCardTargets(work, width)
      await checkCardTargets(page.locator('.event-card-shell').nth(1), width)
      const rows = page.locator('.ui-surface-card--interactive')
      assert.equal(await rows.count(), 4)
      const geometry = await rows.evaluateAll((items) =>
        items.map((el) => {
          const box = el.getBoundingClientRect()
          const menu = el
            .querySelector('[aria-label="Открыть меню действий"]')
            .getBoundingClientRect()
          return [
            el.scrollWidth - el.clientWidth,
            el.scrollHeight - el.clientHeight,
            Math.abs(menu.right - box.right),
            Math.abs(menu.top - box.top),
          ]
        })
      )
      assert.ok(
        geometry.flat().every((overflow) => overflow <= 2),
        JSON.stringify(geometry)
      )
      assert.ok(
        await work
          .locator('.card-title')
          .first()
          .evaluate(
            (el) => el.scrollWidth > el.clientWidth || innerWidth > 1000
          )
      )
      assert.match(await work.innerText(), /12:15/)
      assert.match(
        await page.locator('.event-profit-badge').innerText(),
        /14\s500 ₽/
      )
      assert.match(await rows.nth(2).innerText(), /Перезвонить/)
      assert.doesNotMatch(await rows.nth(2).innerText(), /Предпочитает/)
      await rows.nth(2).locator('[data-preferred-contact]').waitFor()
      assert.match(await rows.nth(3).innerText(), /11:30/)
      const count = work.getByRole('button', { name: /Все услуги/ })
      if (width < 400) {
        const hidden = Number((await count.innerText()).substring(1))
        const text = await work.innerText()
        assert.equal(
          titles.filter((title) => text.includes(title)).length + hidden,
          titles.length
        )
        await count.click()
        assert.deepEqual(
          await page.locator('[role="menu"] li').allTextContents(),
          titles
        )
        await page.keyboard.press('Escape')
      } else {
        assert.equal(await count.count(), 0)
      }
      const search = page.getByRole('textbox', { name: 'Поиск' })
      await search.fill('Анна')
      assert.equal(
        await search.evaluate((el) => getComputedStyle(el).outlineStyle),
        'none'
      )
      assert.equal(
        await page
          .getByRole('search')
          .evaluate((el) => getComputedStyle(el).outlineStyle),
        'solid'
      )
      await page.getByRole('button', { name: 'Очистить поиск' }).click()
      assert.equal(await search.inputValue(), '')
      const menuButton = work.getByRole('button', {
        name: 'Открыть меню действий',
      })
      await menuButton.focus()
      await page.keyboard.press('Enter')
      await page.waitForSelector('[role=menuitem]:focus')
      await page.keyboard.press('End')
      assert.match(
        await page.locator('[role=menuitem]:focus').innerText(),
        /Удалить/
      )
      await page.keyboard.press('Escape')
      await page.locator('[role=menu]').waitFor({ state: 'detached' })
      assert.ok(
        await menuButton.evaluate((el) => el === document.activeElement)
      )
      await menuButton.click()
      await page
        .getByRole('menuitem', { name: 'Редактирование', exact: true })
        .click()
      assert.deepEqual(await page.evaluate(() => window.actions), ['edit'])
      assert.deepEqual(errors, [])
    })
  }
