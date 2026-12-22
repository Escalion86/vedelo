const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-work-agenda')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
import { createRoot } from 'react-dom/client'
import { createStore, Provider } from 'jotai'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SnackbarProvider } from 'notistack'
import CabinetDock from '@components/CabinetDock'
import AttentionWorkspace from '@layouts/content/AttentionWorkspace'
import { modalsFuncAtom } from '@state/atoms'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import settingsAtom from '@state/atoms/siteSettingsAtom'
import ModalsPortal from '@layouts/modals/ModalsPortal'
import modalsAtom from '@state/atoms/modalsAtom'
import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'
import { bindQueryStore } from '@state/queryCollectionBridge'
const store = createStore()
const queryClient = new QueryClient()
bindQueryStore(store, queryClient)
store.set(windowDimensionsAtom, {width: innerWidth, height: innerHeight})
store.set(loggedUserAtom, {_id: 'owner', tenantId: 'company'})
store.set(settingsAtom, {custom:{primaryEntityTerminology:'orders'}})
let seq = 0
window.log = []
const mark = (...args) => window.log.push(args)
store.set(itemsFuncAtom, { event:{ set: async obj => {mark('save', obj);return obj} } })
store.set(modalsFuncAtom, {
  add:props=>store.set(modalsAtom, current=>[...current, {id: ++seq, props}]),
  event:{view:id=>mark('view',id),create:status=>mark('create',status)},
  transaction:{add:(id,params)=>mark('transaction',id,params.initialValues)},
})
const now = new Date(2026,11,16,9,0)
const at = (hours, minutes=0, day=16) => new Date(2026,11,day,hours,minutes).toISOString()
const clients = ['Анна Белова','Олег Миронов','Дарья Никитина','Максим Лебедев','Мария Волкова','Ирина Соколова','Кирилл Орлов'].map((firstName,i)=>({
  _id:String(i), firstName, phone:70000000001+i, preferredContactChannel:'phone'
}))
const lead = (n, eventType) => ({_id:'lead'+n,clientId:String(n),status:'draft',eventType})
const events = [
  {...lead(0,'Фотопрогулка'),additionalEvents:[{title:'Перезвонить',description:'Уточнить, какой день удобен для фотопрогулки.', date:at(16,0,15)}]},
  lead(1,'Деловой портрет'), {...lead(2,'Семейная съёмка'),eventDate:at(11,30),dateEnd:at(13),address:{street:'Парк «Остров»'}},
  {...lead(3,'Фотопрогулка'),eventDate:at(9,0,19)},
  ...[4,5,6].map(n=>({...lead(n,'Фотосессия'),eventDate:at(10,0,20)})),
  {_id:'day',clientId:'4',eventType:'День рождения',importantNote:'Взять белый костюм',status:'active',contractSum:15000,eventDate:at(10),dateEnd:at(12),address:{street:'Студия «Свет», пр. Мира, 12'}},
  {_id:'portrait',clientId:'3',eventType:'Деловой портрет',status:'active',eventDate:at(18,30),dateEnd:at(19,30),address:{street:'Студия «Лофт», ул. Ленина, 8'}},
  {_id:'money',clientId:'5',eventType:'Свадьба',eventDate:at(15,0,20),status:'active',waitDeposit:true,depositDueAt:at(14),depositExpectedAmount:8000,additionalEvents:[{title:'Отправить договор',date:at(10,30)}]},
  {_id:'old',clientId:'1',eventType:'Свадьба',status:'active',contractSum:32000,eventDate:at(10,0,10)},
  {_id:'contact',clientId:'4',eventType:'Семейная фотосессия на выезде с печатью альбома',status:'active',
    eventDate:at(13,0,17),additionalEvents:[{title:'Уточнить детали',date:at(10,30,15)}]},
  {_id:'advance',clientId:'6',eventType:'Юбилей',status:'active',waitDeposit:true,
    eventDate:new Date(2027,0,23,12).toISOString(),depositDueAt:at(19,45,15),depositExpectedAmount:4500},
]
const personal = [
  {_id:'late',kind:'task',title:'Проверить технику',startAt:at(8,15)},
  {_id:'meeting',kind:'event',title:'Встреча в студии',clientId:'6',startAt:at(13),endAt:at(13,45)},
  {_id:'task',kind:'task',title:'Забрать объектив',startAt:at(17)},
  {_id:'next',kind:'task',title:'Распечатать фотографии',startAt:at(10,0,17)},
]
const props = {
  now,clients,personal,events,failures:[],openTasks:()=>mark('tasks'),
  transactions:[{eventId:'day',type:'income',amount:7000,category:'deposit'}],
  counts:{messages:1,dates:1,close:1,past:1,sync:1},
  notices:{messages:<div id="attention-messages">Одно сообщение</div>,past:<div>Две заявки</div>},
}
createRoot(document.querySelector('#root')).render(
  <Provider store={store}><QueryClientProvider client={queryClient}>
  <SnackbarProvider autoHideDuration={800}>
    <main className="cabinet-canvas"><AttentionWorkspace {...props} /></main>
    <CabinetDock mobile={innerWidth<604}/><ModalsPortal />
  </SnackbarProvider>
  </QueryClientProvider></Provider>
)
`

const mocks = {
  '@components/PhotoDraftModal': 'export default () => null',
  '@components/FieldHelp': 'export default () => null',
  '@helpers/useSupportTickets': 'export const useSupportSummaryQuery = () => ({})',
  '@helpers/tariffAccess': 'export const getUserTariffAccess = () => ({})',
  '@helpers/proposalAccess': 'export const canUseProposalBuilder = () => true',
  '@helpers/useExpiredProposalsQuery': 'export const useExpiredProposalsQuery = () => ({data:[{}]})',
  '@helpers/useClientReviews': 'export const useClientReviews = () => ({data:{total:0}})',
  '@layouts/UserMenu': 'export default () => null',
  '@layouts/cards/EventCard': 'export default ({event}) => <article>{event.eventType}</article>',
  '@layouts/modals/modalsFunc/receiveDepositFunc': 'export default row => ({title:row.eventType})',
  '@layouts/modals/modalsFunc/eventAdditionalEventEditorModal': 'export default params => window.log.push(["schedule",params.sourceItem.title])',
  '@components/NovofonCallButton': 'import Icon from "@components/CabinetIcon"; export default ({className,phoneIcon,preferred}) => <button type="button" aria-label="Позвонить" className={className} data-preferred-contact={preferred || undefined}>{phoneIcon || <Icon name="phone" />}</button>',
  'next/link': 'export default ({href,children,className}) => <a className={className} href={href}>{children}</a>',
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom = atom({})`,
  'next/navigation': `export const useRouter = () => ({push:url=>window.log.push(['push',url]), refresh(){}, prefetch(){}})
    export const usePathname = () => location.pathname
    export const useSearchParams = () => new URLSearchParams(location.search)`,
}

async function checkTaskDates(page) {
  const late = page.getByRole('region', {name:'Просрочено'})
  await late.getByRole('button', {name:/^Показать ещё/}).click()
  for (const [title, deadline, eventDate] of [
    ['Уточнить детали', 'Вчера, 10:30', /^17\s+дек\.?$/i],
    ['Перезвонить', 'Вчера, 16:00', /^Без даты$/],
    [/^Задаток\s+4\s?500\s*₽/, 'Вчера, 19:45', /^23\s+янв\.?\s+2027(?:\s*г\.?)?$/i],
    ['Проверить технику', 'Сегодня, 08:15', null],
  ]) {
    const card = late.getByRole('article').filter({has:page.getByText(title,{exact:true})})
    await card.waitFor()
    const text = (await card.innerText()).replace(/\s+/g,' ')
    assert.ok(text.includes(deadline), 'Пропал срок задачи «' + title + '» в ' + text)
    const date = card.locator('[data-agenda-event-date]')
    assert.equal(await date.count(),eventDate ? 1 : 0,text)
    if (!eventDate) {
      assert.doesNotMatch(text,/Без даты/)
      continue
    }
    assert.match((await date.innerText()).trim(),eventDate)
    assert.ok(await date.isVisible(),text)
    assert.ok(await card.evaluate(el => {
      const channels = el.querySelector('[data-compact="true"]')
      return el.scrollWidth <= el.clientWidth + 1 &&
        (!channels || channels.scrollWidth <= channels.clientWidth + 1)
    }), 'Действия или контакты не помещаются на карточке «' + title + '»')
    assert.ok(await date.evaluate(el => {
      const bounds = el.getBoundingClientRect()
      const parent = el.closest('article').getBoundingClientRect()
      return bounds.left >= parent.left - 1 && bounds.right <= parent.right + 1 &&
        el.scrollWidth <= el.clientWidth + 1
    }), 'Дата заказа не помещается на карточке «' + title + '»')
  }
}

test('Важное различает сроки задач и даты заказов, показывает пересечения, поиск, перенос и оплату', {timeout:180000}, async()=>{
  const harness = await startHarness(entry,mocks,`
    ${await readFile('fonts/InterTight.css','utf8')}
    #root{height:100dvh;margin:0;display:grid;grid-template-rows:minmax(0,1fr) auto;grid-template-areas:"main" "bottomnav"}
    main{grid-area:main;min-height:0;min-width:0}
    @media(min-width:604px){#root{grid-template-areas:"nav main";grid-template-rows:minmax(0,1fr);grid-template-columns:auto minmax(0,1fr)}}
  `)
  try {
    for(const width of [390,1365,320,768]) for(const dark of [false,true]) {
      const page = await harness.browser.newPage({viewport:{width,height:width>600?810:844}})
      page.setDefaultTimeout(5500)
      await page.clock.setFixedTime(new Date(2026,11,16,9,0))
      const errors = []
      const shot = name => page.screenshot({path:path.join(artifactDir,'agenda-'+name+'-'+width+(dark?'-dark':'-light')+'.png'),animations:'disabled'})
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', msg => {if(['error','warning'].includes(msg.type())) errors.push(msg.text())})
      await page.route('**/api/**',route=>route.fulfill({ json:{success:true,data:[]} }))
      await page.route('**/fonts/InterTight-*.woff2',route=>route.fulfill({
        path:path.resolve('public/fonts',path.basename(new URL(route.request().url()).pathname)),
        contentType:'font/woff2',
      }))
      const button = name => page.getByRole('button',{name,exact:typeof name==='string'})
      const last = () => page.evaluate(()=>window.log.at(-1))
      const phone = width<688
      try {
        await page.goto(harness.origin+'/cabinet/attention')
        await page.evaluate(value=>document.body.classList.toggle('theme-dark',value),dark)
        await button('Все задачи').waitFor()
        await page.evaluate(() => document.fonts.ready)
        await shot('inbox')
        await checkTaskDates(page)
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
        await button('Все важные уведомления').click()
        await button(/Прошедшие заявки/).click()
        await page.getByText('Две заявки').waitFor()
        await button('Закрыть').click()
        await button('Показать ещё 3').click()
        await button(/Назначить следующий контакт · Кирилл Орлов/).click()
        assert.deepEqual(await last(),['schedule','Связаться с клиентом'])
        await button('Записать оплату · Мария Волкова').click()
        assert.deepEqual(await last(),['transaction','day',{type:'income',category:'final_payment',amount:8000}])
        await button('Выполнить · Перезвонить').click()
        const change = await last()
        assert.equal(change[0],'save')
        assert.equal(change[1].additionalEvents[0].done,true)
        await button('Перенести · Перезвонить').click()
        await page.getByRole('group',{name:'Быстрый выбор даты'}).getByRole('button',{name:'Завтра'}).click()
        await button('Сохранить').click()
        await button('Сохранить').waitFor({state:'detached'})
        assert.equal(new Date((await last())[1].additionalEvents[0].date).getDate(),17)
        if(phone) await button('План на день').click()
        const warning = button('Пересечение · 11:30–12:00')
        await warning.waitFor()
        for (const label of [/^10:30 · Отправить договор/, /^14:00 · Жду задаток/]) {
          const item = button(label)
          assert.match(await item.getAttribute('aria-label'), /Дата заказа · 20\s+дек\.?$/i)
          const date = item.locator('[data-agenda-event-date]')
          assert.ok(await date.isVisible())
          assert.match((await date.innerText()).trim(), /^20\s+дек\.?$/i)
        }
        assert.equal(await button(/^17:00 · Забрать объектив/).locator('[data-agenda-event-date]').count(),0)
        await shot('plan')
        const beforeCancel = await last()
        await button(/^14:00 · Жду задаток/).click()
        await button('Внести задаток').waitFor()
        await button('Отменить ожидание').waitFor()
        await shot('deposit')
        await button('Отменить ожидание').click()
        await button('Оставить').click()
        assert.deepEqual(await last(), beforeCancel)
        await button('Отменить ожидание').click()
        await button('Да, отменить').click()
        await page.locator('.cabinet-dialog').waitFor({state:'detached'})
        assert.deepEqual(await last(), ['save', {
          _id:'money', waitDeposit:false, depositDueAt:null, depositExpectedAmount:null,
        }])
        await button(/Взять белый костюм/).click()
        assert.deepEqual(await last(),['view','day'])
        await warning.click()
        await button('Семейная съёмка').click()
        assert.deepEqual(await last(),['view','lead2'])
        await button(/^Завтра/).click()
        await button(/Распечатать фотографии/).first().waitFor()
        assert.equal(await warning.count(),0)
        await button('Календарь').click()
        assert.deepEqual(await last(),['push','/cabinet/eventsUpcoming?view=calendar&date=2026-12-17'])
        if(phone) await button('Поиск').click()
        const search = page.getByRole('searchbox',{name:'Поиск в Важном'})
        await search.fill('объектив')
        assert.equal(await search.evaluate(el=>getComputedStyle(el).outlineStyle),'none')
        await button(/^Сегодня/).click()
        await button(/17:00 · Забрать объектив/).waitFor()
        assert.equal(await warning.count(),0)
        await search.press('Escape')
        await warning.waitFor()
        await button(/13:00 · Встреча в студии/).click()
        await button('Редактировать «Встреча в студии»').waitFor()
        await button('Закрыть').click()
        // Личная запись закрывает модалку через history.back() и может затереть новый hash.
        await button('Редактировать «Встреча в студии»').waitFor({state:'detached'})
        await page.waitForFunction(() => window.history.state?.modal !== true)
        await page.goto(harness.origin+'/cabinet/attention#attention-messages')
        await page.reload()
        await page.locator('#attention-messages').waitFor()
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
        assert.deepEqual(errors,[])
      } catch(e) {
        await shot('failure')
        throw new Error([width,dark,e.stack,...errors.slice(0,2),(await page.locator('body').innerText()).slice(0,390)].join('\n'))
      } finally {await page.close()}
    }
  } finally { await harness.close() }
})
