const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const test = require('node:test')
const { startHarness, capture } = require('./periodPickerHarness.cjs')

const entry = `
import {createRoot} from 'react-dom/client'
import {createStore,Provider} from 'jotai'
import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
import Settings,{useRadistStatus} from './components/RadistSettings'
import ClientChatButton from './components/ClientChatButton'
import RadistInbox from './components/RadistInbox'
import SectionsContent from './layouts/content/SectionsContent'
import AttentionWorkspace from './layouts/content/AttentionWorkspace'
import clientSelect from './layouts/modals/modalsFunc/clientSelectFunc'
import {useState} from 'react'
import chat from './layouts/modals/modalsFunc/clientMessengerFunc'
import Modal from './layouts/modals/Modal'
import ModalsPortal from './layouts/modals/ModalsPortal'
import confirm from './layouts/modals/confirmFunc'
import modalsAtom from '@state/atoms/modalsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import {useMessengerSummaryQuery} from '@helpers/useMessengerSummary'
import {bindQueryStore} from '@state/queryCollectionBridge'
const store=createStore(), cache=new QueryClient(), user={_id:'owner',role:'dev',tariffId:'plan'}
bindQueryStore(store,cache)
const initialTariffs=[{_id:'plan',allowTelephony:true,allowAvitoIntegration:true,allowVkIntegration:true,allowTelegramIntegration:!location.search.endsWith('-limited')}]
store.set(tariffsAtom,initialTariffs)
store.set(loggedUserAtom,user)
window.limitRadist=()=>store.set(tariffsAtom,[{_id:'plan',allowAvitoIntegration:true,allowVkIntegration:true,allowTelegramIntegration:false}])
window.restoreRadist=()=>store.set(tariffsAtom,initialTariffs)
window.confirmModal=(props)=>store.set(modalsAtom,items=>[...items,{id:1,props:confirm(props)}])
store.set(siteSettingsAtom,{timeZone:'Asia/Krasnoyarsk',custom:{novofonEnabled:location.search==='?channel-feed',telegramBusinessEnabled:false,avitoEnabled:false,vkGroupEnabled:false}})
const chatModal=chat('client')
const now=new Date()
function View(){
 const mode=location.search.slice(1)
 const [picker,setPicker]=useState(null)
 const [eventChat,setEventChat]=useState(null)
 window.selectClient=(callback,title,options)=>setPicker(clientSelect(callback,title,options))
 window.showEventChat=mode.startsWith('channel-')?(...args)=>store.set(modalsAtom,[{id:0,props:chat(...args)}]):mode==='event-chat'?(...args)=>setEventChat(chat(...args)):undefined
 return <main className="cabinet-canvas" style={{padding:12,maxWidth:650,margin:'auto',height:'88dvh',display:'flex',flexDirection:'column'}}>
 {location.pathname==='/cabinet/attention'?<Attention/>:mode.startsWith('menu')?<SectionsContent/>:mode.startsWith('channel-')?<ChannelEntry event={mode==='channel-event'}/>:mode==='event-chat'?(eventChat?<Modal {...eventChat} id={0}/>:<ClientChatButton clientId="client" avitoEventId="event-1" withTitle/>):mode==='chat'?<Modal {...chatModal} id={0}/>:mode.startsWith('discover')?<DiscoverDialog/>:mode==='button'?<ClientChatButton clientId="client"/>:mode.startsWith('inbox')?<RadistInbox enabled count={3} focusThreadId={mode==='inbox-event'?'thread-2':undefined}>Рабочие диалоги</RadistInbox>:<SettingsView/>}
 {picker&&<section aria-label="Выбор клиента"><picker.Children closeModal={()=>setPicker(null)}/></section>}
 </main>
}
function ChannelEntry({event}){
 return <><ClientChatButton clientId="client" avitoEventId={event?'event-1':undefined} withTitle/>
 <button onClick={()=>window.showEventChat('client',{radistThreadId:'new'})}>Открыть конкретную ветку</button>
 <button onClick={()=>window.showEventChat('client',{provider:'telegram',conversationId:'telegram',openLatest:true})}>Перейти из уведомления</button><ModalsPortal/></>
}
function DiscoverDialog(){
 const {data}=useMessengerSummaryQuery({refetchInterval:false})
 return <><button onClick={()=>store.set(modalsAtom,[{id:0,props:chat('client')}])}>Открыть диалог</button>
 <output aria-label="Сводка диалогов">{data?.byClientId?.client?.conversationCount}</output>
 <ModalsPortal/></>
}
function Attention(){
 const {data}=useMessengerSummaryQuery()
 return <AttentionWorkspace now={now} failures={[]} counts={{radistEnabled:data?.radistEnabled}} notices={{messages:<div id="attention-messages"><RadistInbox enabled={data?.radistEnabled} count={data?.radistUnassignedCount}/></div>}}/>
}
function SettingsView(){return <Settings status={useRadistStatus(user)}/>}
createRoot(document.querySelector('#root')).render(<Provider store={store}><QueryClientProvider client={cache}><View/></QueryClientProvider></Provider>)`
const seams = {
  '@state/atoms': `import {atom} from 'jotai'; export const modalsFuncAtom=atom({confirm:(props)=>window.confirmModal(props),client:{messenger:(...args)=>{window.opened=args;window.showEventChat?.(...args)},select:(...args)=>window.selectClient(...args),view:id=>{window.viewedClient=id}}})`,
  '@helpers/useSnackbar': 'const api={success(){},error(){},info(){}}; export default ()=>api',
  'next/link': 'export default ({prefetch,...props}) => <a {...props}/>',
  'next/navigation': 'export const useRouter=()=>({push:url=>location.assign(url)}),usePathname=()=>location.pathname,useSearchParams=()=>new URLSearchParams(location.search)',
  './WorkAgendaTools': 'export const useWorkAgenda=()=>({tasks:[],attentionTasks:[],leads:[],payments:[],jobs:[],modals:{}})',
  '@helpers/useEventCreateMenu': 'export default ()=>({items:[]})',
  '@helpers/usePersonalItems': 'export const useOverdueTaskCount=()=>0; export const useAgendaNow=()=>Date.now()',
  '@helpers/useSupportTickets': 'export const useSupportSummaryQuery=()=>({})',
  '@helpers/usePaymentOperationsQuery': 'export const useMissingPaymentReceiptsCountQuery=()=>({})',
  '@helpers/useExpiredProposalsQuery': 'export const useExpiredProposalsQuery=()=>({data:[]})',
  '@helpers/useClientReviews': 'export const useClientReviews=()=>({data:{total:0}})',
}
const rules = { preset: 'personal', autoClient: false, autoLead: false, keepUnknown: false, allowReply: true, history: true, notify: 'clients' }
const source = { id: 8, kind: 'max_personal', name: 'Рабочий', label: 'МАКС · Рабочий', allowReply: true, targets: [{ key: 'target-1', label: 'Тестовый контакт · …1234' }] }
const client = { _id: 'client', firstName: 'Тестовый', phone: 79000001234 }
const oldChat = { _id: 'old', provider: 'vk', providerLabel: 'ВК', canReply: true }
const start = { _id: 'new', provider: 'radist', source: 8, kind: 'max_personal', providerLabel: source.label, canReply: true, canLoadMore: true }
const runs = { skip: !process.env.ESBUILD_MODULE || !process.env.PLAYWRIGHT_MODULE }
const lostResponse = Symbol('Ответ потерян')

async function checkPage(page, errors, name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
  assert.deepEqual(errors, [])
  await capture(page, name)
}

async function prepare(h, mode, width, dark, handler, clock = false) {
  const height = ['channel-feed', 'discover-attach'].includes(mode) && width <= 390 ? (width === 320 ? 640 : 844) : 900
  const page = await h.browser.newPage({ viewport: { width, height }, timezoneId:'UTC' })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', item => { if (item.type() === 'error' && !item.text().startsWith('Failed to load resource:')) errors.push(item.text()) })
  page.setDefaultTimeout(2500)
  if (clock instanceof Date) await page.clock.setFixedTime(clock)
  else if (clock) await page.clock.install()
  await page.addInitScript(dark => document.addEventListener('DOMContentLoaded', () => document.body.classList.toggle('theme-dark', dark)), dark)
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== h.origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const req = route.request(), body = req.postDataJSON()
    const data = await handler(url, body, req.method())
    if (data === lostResponse) return route.abort('connectionreset')
    if (data instanceof Buffer) return route.fulfill({ contentType:'image/svg+xml', body:data })
    if (data?.error) return route.fulfill({ status: data.status || 409, json: { success: false, error: data.error } })
    if (data === undefined) { errors.push(url.pathname); return route.abort() }
    return route.fulfill({ json: { success: true, data } })
  })
  await page.goto(`${h.origin}?${mode}`)
  return { page, errors, button: name => page.getByRole('button', { name, exact: typeof name === 'string' }) }
}

const matrix = [320, 390, 1365].flatMap(width => [false, true].map(dark => [width, dark]))
const channelFrame = (page) => page.getByText('Канал ответа', {exact:true}).locator('..')
const channelField = (page) => page.getByRole('combobox', { name:'Канал ответа', exact:true })
const channelMenu = (page) => page.getByRole('listbox', { name:'Канал ответа', exact:true })
const channelOption = (page, key) => channelMenu(page).locator(`[role=option][data-value="${key}"]`)
const chooseChannel = async (page, key) => {
  await channelField(page).click()
  await channelOption(page, key).click()
}
const channelValue = (page) => channelField(page).evaluate((el) => el.nextElementSibling.value)

async function captureChannels(page, name) {
  const dir = process.env.CHANNEL_QA_DIR
  if (!dir) return
  await fs.mkdir(dir, { recursive:true })
  const html = await page.evaluate(() => {
    const snapshot = document.documentElement.cloneNode(true)
    snapshot.lang = 'ru'
    snapshot.querySelectorAll('script, link, style, iframe').forEach((el) => el.remove())
    const css = [...document.styleSheets].flatMap(sheet => {
      try { return [...sheet.cssRules].filter((rule) => rule.type !== CSSRule.IMPORT_RULE).map((rule) => rule.cssText) }
      catch { return [] }
    }).join('\n').replace(/url\(([^)]*)\)/gi, (token, url) => /^['"]?(?:data:|#)/i.test(url.trim()) ? token : 'url("data:,")')
    const style = document.createElement('style')
    style.textContent = css
    snapshot.querySelector('head').append(style)
    return '<!doctype html>' + snapshot.outerHTML
  })
  await fs.writeFile(path.join(dir, `${name}.html`), html)
  await page.screenshot({ path:path.join(dir, `${name}.png`), animations:'disabled' })
  const saved = await page.context().browser().newPage({ viewport:page.viewportSize() })
  try {
    const external = []
    await saved.route('**/*', route => { external.push(route.request().url()); return route.abort() })
    await saved.setContent(html)
    const open = name.endsWith('-open')
    assert.equal(await saved.locator('script').count(), 0)
    assert.equal(await saved.locator('[role=listbox]').count(), Number(open))
    if (open) assert.equal(await saved.getByRole('option').count(), 4)
    const field = (item) => channelFrame(item).locator('[role=combobox]').evaluate(el => {
      const { width, height } = el.getBoundingClientRect()
      return { width, height, color:getComputedStyle(el).color }
    })
    assert.deepEqual(await field(saved), await field(page))
    assert.deepEqual(external, [])
  } finally { await saved.close() }
}

test('Аккаунты: явное сохранение правил и подтверждение перехода', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix) {
      const calls = []
      let cfg = { configured: true, sources: [{ id: 8, kind: 'max_personal', name: 'Рабочий', active: false, directConflict: true }], threads: [{ id:'private-name', name:'Не показывать имя в настройках' }] }
      const { page, errors, button } = await prepare(h, 'settings', width, dark, (url, body) => {
        if (url.pathname !== '/api/integrations/radist') return
        if (body) calls.push(body)
        if (body?.action === 'enable' && body.switchDirect === true) cfg = { ...cfg, sources: [{ ...cfg.sources[0], active: true, directConflict: false, switched: true, rules: body.rules }] }
        return cfg
      })
      assert.equal(await page.getByRole('checkbox').count(), 0)
      await button('Настроить аккаунт').click()
      await page.getByLabel('Тип аккаунта').selectOption('work')
      assert.equal(await page.getByLabel('Сохранять диалоги неизвестных').isChecked(), true)
      await page.getByLabel('Создавать клиента автоматически').check()
      await page.getByLabel('Уведомления о новых сообщениях').selectOption('unknown')
      await button('Сохранить и включить').click()
      await button('Подтвердить переход').waitFor()
      assert.deepEqual(calls, [])
      await button('Отмена перехода').click()
      assert.deepEqual(calls, [])
      await checkPage(page, errors, `radist-settings-${width}-${dark}`)
      await button('Сохранить и включить').click()
      await button('Подтвердить переход').click()
      await page.getByRole('img', { name: 'Включён', exact: true }).waitFor()
      assert.deepEqual(calls, [{ action: 'enable', source:8, switchDirect:true, rules:{...rules, preset:'work', autoClient:true, keepUnknown:true, notify:'unknown'} }])
      assert.equal(await page.getByText('Не показывать имя в настройках').count(), 0)
      assert.equal(await button('Выбрать чат').count(), 0)
      await page.close()
    }
  } finally { await h.close() }
})

test('Карточка открывает пустой чат при доступной интеграции', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    const { page, button } = await prepare(h, 'button', 390, false, url =>
      url.pathname === '/api/clients/messenger-summary' ? { hasChatIntegration:true, byClientId:{}, unreadItems:[] } : undefined)
    await button('Открыть чат с клиентом').click()
    assert.deepEqual(await page.evaluate(() => window.opened), ['client', undefined])
  } finally { await h.close() }
})

const localMessage = (_id, text, n, thread = oldChat) => ({
  _id, text, provider:thread.provider, conversationId:thread._id,
  sentAt:new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(), direction:'outgoing', unread:false,
})
const discovered = localMessage('first', 'Первое сообщение из МАКСа', 45, start)
const searchBody = { action:'discover', clientId:'client' }
const summary = count => ({ byClientId:{ client:{ conversationCount:count } } })
const attachMenuLabel = 'Действия диалога'
const attachItemLabel = 'Добавить существующую переписку'
const attachItem = page => page.getByRole('menuitem', {name:attachItemLabel, exact:true})

const controlAvito = { _id:'listing', provider:'avito', eventId:'event-1', itemTitle:'Объявление №101', canReply:true }
const controlMax = { ...start, itemTitle:'Тестовый контакт', eventId:'event-1' }
const controlTelegram = { _id:'telegram', provider:'telegram', canReply:true }
const controlCall = { _id:'novofon-client', provider:'novofon' }
const controlVk = { id:9, kind:'vk_direct', allowReply:true, targets:[{key:'phone',label:'+79000001234'},{key:'username',label:'@test'}] }

const chooseHistory = async (page, key) => {
  await page.getByRole('combobox', {name:'История', exact:true}).click()
  await page.getByRole('listbox', {name:'История', exact:true}).locator(`[role=option][data-value="${key}"]`).click()
}
const photoPath = '/api/integrations/radist/media/test-photo'
const testPhoto = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="240" height="120" viewBox="0 0 240 120"><rect width="240" height="120" fill="#d5bb94"/><circle cx="175" cy="42" r="24" fill="#fad288"/><path d="M0 102l62-63 63 81H0m80 0l82-61 78 43v18" fill="#325d57"/></svg>')

async function captureFeed(page, name) {
  const dir = process.env.VMX_QA_DIR
  if (!dir) return
  await fs.mkdir(dir, {recursive:true})
  const html = await page.evaluate(({photoPath, image}) => {
    const snapshot = document.documentElement.cloneNode(true)
    snapshot.querySelectorAll('script, link, style, iframe').forEach(el => el.remove())
    const css = [...document.styleSheets].flatMap(sheet => {
      try { return [...sheet.cssRules].filter(rule => rule.type !== CSSRule.IMPORT_RULE).map(rule => rule.cssText) }
      catch { return [] }
    }).join('\n').replace(/url\(([^)]*)\)/gi, (token, url) => /^['"]?(?:data:|#)/i.test(url.trim()) ? token : 'url("data:,")')
    const style = document.createElement('style')
    style.textContent = css
    snapshot.querySelector('head').append(style)
    snapshot.querySelectorAll(`img[src="${photoPath}"]`).forEach(el => el.setAttribute('src', image))
    snapshot.querySelectorAll(`a[href="${photoPath}"]`).forEach(el => el.setAttribute('href', image))
    return '<!doctype html>' + snapshot.outerHTML
  }, {photoPath, image:`data:image/svg+xml;base64,${testPhoto.toString('base64')}`})
  assert.doesNotMatch(html, /<script\b/i)
  await fs.writeFile(path.join(dir, `${name}.html`), html)
  await page.screenshot({path:path.join(dir, `${name}.png`), animations:'disabled'})
}

test('Лента клиента: независимый фильтр, звонки, фото, время, статусы и чтение', runs, async (t) => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix) await t.test(`${width}/${dark ? 'тёмная' : 'светлая'}`, async () => {
      const max = {...start, unreadCount:1, itemTitle:'Длинное синтетическое имя собеседника из МАКСа'}
      const maxSecond = {...max, _id:'another', source:19, unreadCount:0}
      const tg = {...controlTelegram, unreadCount:1}
      const sameTime = '2026-12-22T18:20:00.000Z'
      const makeRow = (_id, thread, data) => ({...localMessage(_id, '', 0, thread), sentAt:sameTime, ...data})
      const rows = [
        makeRow('year', max, {text:'Год назад', sentAt:'2025-12-22T15:10:00.000Z'}),
        makeRow('prev', max, {text:'Предыдущий день', sentAt:'2026-12-22T15:10:00.000Z'}),
        makeRow('a-photo', max, {text:'[Фото]\nПодпись к фото', attachments:[{photoUrl:photoPath}], direction:'incoming', unread:true}),
        makeRow('b-incoming', tg, {text:'Сообщение в ту же минуту', direction:'incoming', unread:true}),
        makeRow('b-second', maxSecond, {text:'Другой аккаунт МАКСа', status:'unknown'}),
        makeRow('c-read', max, {text:'Статус прочтения', status:'read'}),
        makeRow('d-delivered', tg, {text:'Статус доставки', status:'delivered'}),
        makeRow('e-sent', max, {text:'Статус отправки', status:'sent'}),
        makeRow('f-pending', max, {text:'Ожидание', status:'pending'}),
        makeRow('g-failed', max, {text:'Ошибка', status:'failed'}),
        makeRow('h-old-photo', max, {text:'[Фото]', isPhoto:true}),
        makeRow('i-broken-photo', max, {text:'[Фото]\nПодпись к старому фото', attachments:[{photoUrl:photoPath + '-missing'}]}),
        makeRow('j-call', controlCall, {text:'Звонок Новофона'}),
        makeRow('k-photo-text', max, {text:'[Фото]', isPhoto:false, direction:'incoming'}),
        makeRow('l-photo-instruction', max, {text:'[Фото] инструкция', isPhoto:false, direction:'incoming'}),
      ]
      const marks = [], replies = []
      const {page, button, errors} = await prepare(h, 'channel-feed', width, dark, (url, body, method) => {
        if (url.pathname === photoPath) return testPhoto
        if (url.pathname === photoPath + '-missing') return {status:404,error:{message:'Фото отсутствует'}}
        if (url.pathname === '/api/clients/messenger-summary') return {hasChatIntegration:true, ...summary(3)}
        if (url.pathname === '/api/clients/client') return client
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname !== '/api/clients/client/messenger') return
        if (method === 'PATCH') { marks.push(body); return {} }
        if (method === 'POST') { replies.push(body); rows.push(makeRow('z-sent', max, {text:body.text})) }
        return {conversations:[max, maxSecond, tg, controlCall], messages:rows,
          radistSources:[source, {...source, id:19, name:'Второй рабочий'}], defaultProvider:'radist', defaultConversationId:max._id}
      }, new Date('2026-12-23T09:00:00.000Z'))
      try {
        await button('Открыть конкретную ветку').click()
        const stream = page.getByRole('log', {name:'Переписка'})
        const msg = id => stream.locator(`[data-message="${id}"]`)
        await stream.getByText('Подпись к фото', {exact:true}).waitFor()
        const cardTarget = await button('Открыть карточку клиента Тестовый').evaluate(el => {
          const {width, height} = el.getBoundingClientRect()
          return {width, height}
        })
        assert.ok(cardTarget.width >= 24 && cardTarget.height >= 40,
          `Кнопка карточки клиента: ${cardTarget.width}×${cardTarget.height}, минимум 24×40`)
        const history = page.getByRole('combobox', {name:'История', exact:true})
        assert.match(await history.innerText(), /МАКС/)
        assert.equal(await stream.getByText('Сообщение в ту же минуту').count(), 0)
        assert.equal(await stream.getByText('Звонок Новофона').count(), 0)
        const image = msg('radist:a-photo').getByRole('img', {name:'Фото',exact:true})
        await image.scrollIntoViewIfNeeded()
        await page.waitForFunction(() => document.querySelector('img[src$="test-photo"]')?.naturalWidth === 240)
        if (!marks.length) await page.waitForResponse(res => res.request().method()==='PATCH' && res.request().postDataJSON()?.messageIds?.includes('a-photo'))
        const opened = page.waitForEvent('popup')
        await msg('radist:a-photo').getByRole('link', {name:'Открыть фото',exact:true}).click()
        const preview = await opened
        assert.equal(new URL(preview.url()).pathname, photoPath)
        await preview.close()
        for (const [id, text] of [['k-photo-text', '[Фото]'], ['l-photo-instruction', '[Фото] инструкция']]) {
          const bubble = msg(`radist:${id}`)
          assert.equal(await bubble.getByText(text, {exact:true}).count(), 1, `Текст «${text}» показан целиком`)
          assert.equal(await bubble.getByText('Фото недоступно', {exact:true}).count(), 0)
        }
        assert.equal(await stream.getByText('[Фото]', {exact:true}).count(), 1)
        assert.equal(await msg('radist:a-photo').locator('[data-brand=max]').count(), 1)
        assert.match(await msg('radist:a-photo').locator('[title]').first().getAttribute('title'), /Рабочий/)
        assert.equal(await msg('radist:a-photo').locator('time').innerText(), '01:20')
        assert.equal(await stream.getByText('22 декабря', {exact:true}).count(), 1)
        assert.equal(await stream.getByText('22 декабря 2025 г.', {exact:true}).count(), 1)
        assert.equal(await stream.getByText('23 декабря', {exact:true}).count(), 0)
        for (const [id, label] of [['c-read','Прочитано'], ['e-sent','Отправлено']])
          assert.equal(await msg(`radist:${id}`).getByRole('img', {name:label,exact:true}).count(), 1)
        await stream.getByText('Ошибка отправки', {exact:true}).waitFor()
        await stream.getByText('Ожидает отправки', {exact:true}).waitFor()
        await msg('radist:i-broken-photo').scrollIntoViewIfNeeded()
        await msg('radist:i-broken-photo').getByText('Фото недоступно').waitFor()
        await msg('radist:h-old-photo').getByText('Фото недоступно').waitFor()
        assert.equal(await stream.getByText('Фото недоступно', {exact:true}).count(), 2)
        assert.equal(await msg('radist:i-broken-photo').getByRole('link').count(), 0)
        assert.ok(marks.every(mark => mark.conversationId === 'new'))

        const call = button('Выбрать способ звонка')
        assert.equal(await call.count(), 1)
        assert.equal(await page.getByRole('button', {name:/^Позвонить на /}).count(), 0)
        await call.click()
        await page.getByRole('menuitem', {name:'Позвонить',exact:true}).waitFor()
        await page.getByRole('menuitem', {name:'Позвонить через Novofon',exact:true}).waitFor()
        await page.keyboard.press('Escape')
        await page.getByRole('menu').waitFor({state:'hidden'})
        assert.ok(await call.isVisible())
        if (width === 390) {
          await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
          await call.click({delay:620})
          assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `+${client.phone}`)
          assert.equal(await page.getByRole('menu').count(), 0)
          await page.evaluate(() => { window.open = url => { window.called = url } })
          await call.click()
          await page.getByRole('menuitem', {name:'Позвонить',exact:true}).click()
          assert.equal(await page.evaluate(() => window.called), `tel:+${client.phone}`)
        }

        const text = page.getByRole('textbox',{name:'Написать клиенту'})
        await text.fill('Черновик только для МАКСа')
        await chooseHistory(page, 'all')
        assert.equal(await history.innerText(), 'Все чаты')
        await stream.getByText('Сообщение в ту же минуту').waitFor()
        await stream.getByText('Звонок Новофона').waitFor()
        assert.equal(await msg('telegram:b-incoming').locator('time').innerText(), '01:20')
        assert.notEqual(await msg('radist:a-photo').locator('[data-brand]').getAttribute('data-brand'), await msg('telegram:b-incoming').locator('[data-brand]').getAttribute('data-brand'))
        assert.match(await msg('radist:b-second').getByRole('img', {name:/Второй рабочий/}).innerText(), /Второй рабочий/)
        assert.equal(await msg('radist:b-second').locator('[data-status]').count(), 0)
        assert.equal(await msg('telegram:d-delivered').getByRole('img', {name:'Доставлено',exact:true}).count(), 1)
        assert.notEqual(await msg('radist:c-read').getByRole('img', {name:'Прочитано'}).evaluate(el => getComputedStyle(el).color),
          await msg('telegram:d-delivered').getByRole('img', {name:'Доставлено'}).evaluate(el => getComputedStyle(el).color))
        await chooseHistory(page, 'telegram:telegram')
        assert.equal(await msg('radist:a-photo').count(), 0)
        assert.equal(await text.inputValue(), 'Черновик только для МАКСа')
        assert.match(await channelField(page).innerText(), /МАКС/)
        await page.getByText('Ответ уйдёт в выбранный канал, а не в открытый чат.', {exact:true}).waitFor()
        if (!marks.some(mark => mark.conversationId === 'telegram'))
          await page.waitForRequest(req => req.method()==='PATCH' && req.postDataJSON()?.conversationId==='telegram')
        await button('Отправить').click()
        assert.deepEqual(replies, [{provider:'radist',conversationId:'new',text:'Черновик только для МАКСа'}])
        await chooseHistory(page, 'radist:new')
        await stream.getByText('Черновик только для МАКСа').waitFor()
        await image.scrollIntoViewIfNeeded()
        await page.waitForFunction(() => document.querySelector('img[src$="test-photo"]')?.naturalWidth === 240)
        await captureFeed(page, `lenta-${width}-${dark ? 'dark' : 'light'}`)
        await button('Закрыть окно').click()
        await button('Перейти из уведомления').click()
        await stream.getByText('Сообщение в ту же минуту').waitFor()
        assert.equal(await channelValue(page), 'telegram:telegram')
        assert.equal(await msg('radist:a-photo').count(), 0)
        assert.deepEqual(errors, [])
        assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      } finally { await page.close() }
    })
  } finally { await h.close() }
})

test('Каналы: один пункт для действующего МАКСа и один для двух адресов ВКонтакте', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix.filter(([width]) => width !== 320)) for (const event of [false, true]) {
      const conversations = [controlAvito, controlMax, controlTelegram, controlCall]
      const messages = [
        { ...localMessage('avito', 'Сообщение по объявлению', 10, controlAvito), direction:'incoming', unread:true },
        { ...localMessage('max', 'Только из МАКСа', 11, controlMax), direction:'incoming', unread:true },
        { ...localMessage('telegram', 'Только из Телеграма', 12, controlTelegram), direction:'incoming', unread:true },
        localMessage('call', 'Звонок Новофона', 13, controlCall),
      ]
      const row = messages[0], marks = [], replies = [], starts = []
      let refreshed = false
      const {page, button, errors} = await prepare(h, event ? 'channel-event' : 'channel-card', width, dark, (url, body, method) => {
        if (url.pathname === '/api/clients/messenger-summary') return {hasChatIntegration:true, ...summary(4)}
        if (url.pathname === '/api/clients/client') return client
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname === '/api/integrations/radist' && body?.action === 'start') {
          starts.push(body)
          const vk = { _id:'started-vk', provider:'radist', kind:'vk_direct', source:9, itemTitle:'Тестовый адресат' }
          conversations.push(vk)
          messages.push(localMessage('sent-vk', body.text, 16, vk))
          return {threadId:vk._id}
        }
        if (url.pathname !== '/api/clients/client/messenger') return
        if (method === 'PATCH') { marks.push(body); return {} }
        if (method === 'POST') {
          replies.push({eventId:url.searchParams.get('eventId'), ...body})
          messages.push(localMessage('sent-max', body.text, 15, controlMax))
        }
        const scoped = url.searchParams.has('eventId')
        return {conversations: (scoped ? [controlAvito] : conversations).map((c) => ({...c, unreadCount:1})),
          messages:scoped ? [row] : messages, radistSources:scoped ? [] : [{...source,history:event}, controlVk],
          defaultProvider:refreshed ? 'radist' : 'telegram', defaultConversationId:refreshed ? 'new' : 'telegram'}
      })
      const dialog = page.getByRole('dialog', { name:'Диалог с клиентом', exact:true })
      const stream = dialog.getByRole('log')
      const send = button('Отправить')
      const text = page.getByRole('textbox', { name:'Написать клиенту' })
      await button(event ? 'Открыть чат Авито по заявке' : 'Открыть чат с клиентом').click()
      await stream.getByText(row.text).waitFor().catch(async (error) => {
        throw new Error(`${width}/${dark}/${event}: ${await page.locator('body').innerText()}; ${errors.join('; ')}`, { cause:error })
      })
      assert.equal(await dialog.getByText(/Диалогов\s*·/).count(), 0)
      const expected = ['Авито — Объявление №101', 'МАКС — Тестовый контакт', 'Телеграм', 'ВКонтакте']
      assert.equal(await channelField(page).innerText(), expected[event ? 0 : 2])
      const brand = event ? 'avito' : 'telegram'
      assert.equal(await channelField(page).locator(`svg[data-brand=${brand}]`).count(), 1)
      if (event) {
        assert.equal(await stream.getByText(/Только из|Звонок Новофона/).count(), 0)
        if (!marks.length) await page.waitForResponse(res => res.request().method()==='PATCH')
        assert.deepEqual(marks, [{ provider:'avito', conversationId:'listing', messageIds:['avito'] }])
      } else {
        await stream.getByText('Звонок Новофона').waitFor()
      }
      if (event && width === 390) await captureChannels(page, `390-${dark ? 'dark' : 'light'}-closed`)
      await channelField(page).focus()
      await page.keyboard.press('ArrowDown')
      const menu = channelMenu(page)
      const options = menu.getByRole('option')
      await menu.waitFor()
      assert.deepEqual(await options.allTextContents(), expected)
      assert.deepEqual(await options.locator('svg[data-brand]').evaluateAll(nodes => nodes.map(n => n.dataset.brand)), ['avito', 'max', 'telegram', 'vk'])
      const bounds = await menu.boundingBox()
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= width && bounds.y + bounds.height <= 900)
      if (event && width === 390) await captureChannels(page, `390-${dark ? 'dark' : 'light'}-open`)
      await page.keyboard.press('Escape')
      await menu.waitFor({state:'hidden'})
      assert.equal(await dialog.isVisible(), true)
      assert.equal(await channelField(page).evaluate(el => el === document.activeElement), true)
      const outline = await channelField(page).evaluate(el => getComputedStyle(el).outlineStyle)
      assert.equal(outline, 'solid')
      assert.deepEqual(replies, [])
      assert.deepEqual(starts, [])
      assert.equal(await page.getByLabel('Получатель').count(), 0)

      await channelField(page).click()
      await menu.getByRole('option', {name:expected[1],exact:true}).click()
      if (event) {
        assert.equal(await stream.getByText(row.text).count(), 1)
        assert.equal(await stream.getByText('Только из МАКСа').count(), 0)
        await chooseHistory(page, 'radist:new')
      }
      await stream.getByText('Только из МАКСа').waitFor()
      if (event) {
        assert.equal(await stream.getByText(row.text).count(), 0)
        if (!marks.some((m) => m.conversationId === 'new')) await page.waitForResponse(res => res.request().postDataJSON()?.messageIds?.includes('max'))
      }
      await text.fill('Ответ в МАКС')
      await send.click()
      await stream.getByText('Ответ в МАКС', {exact:true}).waitFor()
      if (event) {
        assert.equal(marks.some((m) => m.conversationId === 'telegram'), false)
        assert.equal(marks.some((m) => m.conversationId === 'new'), true)
      }
      assert.deepEqual(replies, [{eventId:null, provider:'radist', conversationId:'new', text:'Ответ в МАКС'}])

      await channelField(page).focus()
      await page.keyboard.press('Enter')
      await menu.waitFor()
      await page.keyboard.press('End')
      await page.keyboard.press('Enter')
      const address = page.getByLabel('Получатель')
      await address.waitFor()
      assert.equal(await address.inputValue(), '')
      assert.equal(await send.isDisabled(), true)
      assert.equal(await text.isDisabled(), true)
      assert.deepEqual(starts, [])
      await address.selectOption('username')
      await page.getByText(/Кому: @test/).waitFor()
      await text.fill('Первое сообщение в ВКонтакте')
      refreshed = true
      await button('Обновить сообщения').click()
      await page.waitForFunction(() => !document.querySelector('[aria-label="Обновить сообщения"]').disabled)
      assert.equal(await channelField(page).innerText(), 'ВКонтакте')
      assert.equal(await address.inputValue(), 'username')
      assert.equal(await text.inputValue(), 'Первое сообщение в ВКонтакте')
      await send.click()
      if (event) {
        await page.waitForFunction(() => !document.querySelector('[aria-label="Обновить сообщения"]').disabled)
        await chooseHistory(page, 'all')
      }
      await stream.getByText('Первое сообщение в ВКонтакте').waitFor()
      assert.deepEqual(starts, [{ action:'start', clientId:'client', source:9, target:'username', text:'Первое сообщение в ВКонтакте', requestId:starts[0].requestId }])
      assert.equal(await channelField(page).innerText(), 'ВКонтакте — Тестовый адресат')
      assert.equal(await address.count(), 0)
      assert.equal(await text.inputValue(), '')
      await checkPage(page, errors, `channel-control-${event}-${width}-${dark}`)
      await page.close()
    }
  } finally { await h.close() }
})

test('Каналы: выбранное объявление видно целиком в закрытом поле', runs, async (t) => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix) for (const long of [false, true]) {
      const theme = dark ? 'dark' : 'light'
      const avito = long ? { ...controlAvito, itemTitle:'Объявление о семейном празднике №1234567890' } : controlAvito
      const expected = `Авито — ${avito.itemTitle}`
      await t.test(`${width}/${theme}: ${avito.itemTitle}`, async () => {
        const row = localMessage('avito', 'Сообщение по объявлению', 10, avito)
        const {page, button, errors} = await prepare(h, 'channel-event', width, dark, url => {
          if (url.pathname === '/api/clients/messenger-summary') return {hasChatIntegration:true, ...summary(4)}
          if (url.pathname === '/api/clients/client') return client
          if (url.pathname === '/api/clients') return [client]
          if (url.pathname !== '/api/clients/client/messenger') return
          if (url.searchParams.has('eventId')) return {conversations:[avito], messages:[row]}
          return {conversations:[avito, controlMax, controlTelegram], messages:[row], radistSources:[controlVk]}
        })
        try {
          await page.setViewportSize({width, height:width === 320 ? 640 : width === 390 ? 844 : 900})
          const dialog = page.getByRole('dialog', { name:'Диалог с клиентом', exact:true })
          await button('Открыть чат Авито по заявке').click()
          await dialog.getByRole('log').getByText(row.text).waitFor()
          const field = channelField(page)
          assert.equal(await field.getAttribute('aria-expanded'), 'false')
          const layout = await field.evaluate(el => {
            const root = el.parentElement
            const dialog = el.closest('[role=dialog]')
            const text = el.querySelector('span > span')
            const range = document.createRange()
            range.selectNodeContents(text)
            const bounds = node => node.getBoundingClientRect()
            const rects = [...range.getClientRects()]
            const arrow = bounds(root.querySelector('svg.MuiSelect-icon'))
            const limits = [el, text, dialog].map(bounds)
            const trigger = getComputedStyle(el), label = getComputedStyle(text), frame = getComputedStyle(root)
            return {
              text:text.textContent,
              lines:new Set(rects.map(rect => rect.top)).size,
              clipped:rects.filter(rect => rect.right > Math.min(arrow.left, innerWidth) + 1 ||
                rect.left < -1 || rect.top < -1 || rect.bottom > innerHeight + 1 ||
                limits.some(box => rect.left < box.left - 1 || rect.right > box.right + 1 ||
                  rect.top < box.top - 1 || rect.bottom > box.bottom + 1)).map(rect => rect.toJSON()),
              horizontalOverflow:[text, el, root, dialog, document.documentElement].map(node => node.scrollWidth - node.clientWidth),
              verticalOverflow:el.scrollHeight - el.clientHeight,
              touchHeight:bounds(el).height + parseFloat(frame.borderTopWidth) + parseFloat(frame.borderBottomWidth),
              styles:{ whiteSpace:trigger.whiteSpace, textOverflow:trigger.textOverflow, overflowX:trigger.overflowX,
                minHeight:trigger.minHeight, paddingRight:trigger.paddingRight, labelWhiteSpace:label.whiteSpace,
                overflowWrap:label.overflowWrap },
            }
          })
          const detail = JSON.stringify(layout)
          assert.equal(layout.text, expected)
          assert.ok(layout.lines > 0 && !layout.clipped.length, `Подпись обрезана или заходит на стрелку: ${detail}`)
          assert.ok(layout.horizontalOverflow.every(value => value <= 1) && layout.verticalOverflow <= 1, `Поле переполнено: ${detail}`)
          assert.ok(layout.touchHeight >= 44, `Зона касания ниже 44 px: ${detail}`)
          if (width === 1365 || (width === 390 && !long)) assert.equal(layout.lines, 1, detail)
          if (width === 320 && long) assert.ok(layout.lines > 1, detail)

          if (width === 320) {
            const name = `320-${theme}${long ? '-long' : ''}`
            await captureChannels(page, `${name}-closed`)
            await field.focus()
            await page.keyboard.press('Enter')
            const menu = channelMenu(page)
            await menu.waitFor()
            assert.equal(await menu.getByRole('option', {name:expected,exact:true}).getAttribute('aria-selected'), 'true')
            await captureChannels(page, `${name}-open`)
            await page.keyboard.press('Escape')
            await menu.waitFor({state:'hidden'})
            assert.ok(await dialog.isVisible())
            assert.ok(await field.evaluate(el => el === document.activeElement && getComputedStyle(el).outlineStyle === 'solid'))
          }
          assert.deepEqual(errors, [])
        } finally { await page.close() }
      })
    }
  } finally { await h.close() }
})

test('Каналы: одноимённые объявления, аккаунты и профили не сливаются', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    const title = 'Одинаковое объявление о длинной программе для зимнего праздника и вечера в кругу друзей'
    const own = {...controlAvito, itemTitle:title}
    const sibling = {...own, _id:'listing-2', eventId:'event-2'}
    const readOnly = {...controlMax, canReply:false}
    const second = {...controlMax, _id:'profile-2', source:12}
    const third = {...second, _id:'profile-3'}
    const otherChats = Array.from({length:8}, (_, i) => ({...controlTelegram, _id:`tg-${i}`}))
    const conversations = [own, sibling, readOnly, second, third, ...otherChats]
    const sources = [source, {...source,id:12}, {...source,id:18}, {...controlVk,id:8}, {...source,id:20,allowReply:false}]
    const messages = [own, sibling, readOnly, second, third].map((c, i) => localMessage(`row-${i}`, `Реплика №${i}`, i + 10, c))
    const sent = [], pages = []
    const {page, button, errors} = await prepare(h, 'channel-event', 320, true, (url, body, method) => {
      if (url.pathname === '/api/clients/messenger-summary') return {hasChatIntegration:true, ...summary(5)}
      if (url.pathname === '/api/clients/client') return client
      if (url.pathname === '/api/clients') return [client]
      if (url.pathname !== '/api/clients/client/messenger') return
      const eventId = url.searchParams.get('eventId')
      if (method === 'POST') {
        sent.push({eventId,...body})
        messages.push(localMessage('sent',body.text,20,sibling))
      }
      if (url.searchParams.has('before')) {
        pages.push([url.searchParams.get('provider'), eventId, url.searchParams.get('before')])
        return { messages:[localMessage('past','История другого объявления',1,sibling),localMessage('past-own','Скрытая история заявки',2,own)] }
      }
      if (eventId === 'event-1') return {conversations:[own], messages:[messages[0]]}
      return {conversations, messages, radistSources:sources, older:pages.length ? {} : {avito:'all-avito-cursor'}}
    })
    const stream = page.getByRole('log')
    await button('Открыть чат Авито по заявке').click()
    await stream.getByText('Реплика №0').waitFor()
    await channelField(page).click()
    const menu = channelMenu(page)
    const options = menu.getByRole('option')
    const optionLabels = await options.allTextContents()
    assert.equal(new Set(optionLabels).size, conversations.length + 2)
    assert.match(await channelOption(page, 'radist:new').innerText(), /аккаунт №8/)
    assert.match(await channelOption(page, 'radist:profile-2').innerText(), /аккаунт №12/)
    assert.notEqual(await channelOption(page, 'radist:profile-2').innerText(), await channelOption(page, 'radist:profile-3').innerText())
    assert.notEqual(await channelOption(page, 'avito:listing').innerText(), await channelOption(page, 'avito:listing-2').innerText())
    assert.deepEqual(await menu.locator('[data-value^="start:"]').evaluateAll(nodes => nodes.map(n => n.dataset.value)), ['start:max_personal:18','start:vk_direct:8'])
    assert.equal(await options.first().evaluate(el => getComputedStyle(el).cursor), 'pointer')
    assert.ok(await menu.evaluate(el => el.scrollWidth <= el.clientWidth + 1))
    await menu.hover()
    await page.mouse.wheel(0, 340)
    await page.waitForFunction(() => document.querySelector('[role=listbox]').parentElement.scrollTop > 0)
    await page.keyboard.press('Escape')

    await chooseChannel(page, 'radist:new')
    await chooseHistory(page, 'radist:new')
    await stream.getByText('Реплика №2').waitFor()
    await page.getByText(/Только чтение/).waitFor()
    assert.equal(await button('Отправить').isDisabled(), true)
    await chooseChannel(page, 'radist:profile-3')
    await chooseHistory(page, 'radist:profile-3')
    await stream.getByText('Реплика №4').waitFor()
    assert.equal(await stream.getByText('Реплика №3').count(), 0)
    await chooseChannel(page, 'avito:listing-2')
    await chooseHistory(page, 'avito:listing-2')
    await stream.getByText('Реплика №1').waitFor()
    assert.equal(await stream.getByText('Реплика №0').count(), 0)
    await button('Показать более ранние сообщения').click()
    await stream.getByText('История другого объявления').waitFor()
    assert.equal(await stream.getByText('Скрытая история заявки').count(), 0)
    assert.deepEqual(pages, [['avito',null,'all-avito-cursor']])
    await page.getByLabel('Написать клиенту').fill('Отвечаю по соседнему объявлению')
    await button('Отправить').click()
    await stream.getByText('Отвечаю по соседнему объявлению').waitFor()
    assert.deepEqual(sent, [{eventId:'event-2',provider:'avito',conversationId:'listing-2',text:'Отвечаю по соседнему объявлению'}])
    await button('Закрыть окно').click()
    await stream.waitFor({state:'detached'})
    await button('Открыть конкретную ветку').click()
    await stream.getByText('Реплика №2').waitFor()
    assert.equal(await stream.getByText('Реплика №0').count(), 0)
    await chooseHistory(page, 'all')
    await stream.getByText('Реплика №0').waitFor()
    await chooseHistory(page, 'radist:new')
    assert.equal(await channelValue(page), 'radist:new')
    await page.evaluate(() => window.limitRadist())
    await page.getByText('Выбранный канал недоступен').waitFor()
    assert.equal(await stream.getByText('Реплика №2').count(), 0)
    assert.equal(await page.getByText('Настройки рабочего чата', {exact:true}).count(), 0)
    await channelField(page).click()
    assert.equal(await menu.locator('[data-value^="radist:"], [data-value^="start:"]').count(), 0)
    await page.keyboard.press('Escape')
    await checkPage(page, errors, 'channel-duplicates')
  } finally { await h.close() }
})

test('Каналы: нет чата заявки, исчез получатель, закрытие отменяет запоздалое чтение', runs, async () => {
  const h = await startHarness(entry, seams)
  const {promise:late, resolve:finishLate} = Promise.withResolvers()
  try {
    const writes = []
    let stage = 'initial'
    const telegram = localMessage('tg','История Телеграма',10,controlTelegram)
    const payload = (radistSources) => ({conversations:[controlTelegram], messages:[telegram], radistSources, defaultProvider:'telegram', defaultConversationId:'telegram'})
    const {page, button, errors} = await prepare(h, 'channel-event', 390, false, (url, body, method) => {
      if (url.pathname === '/api/clients/messenger-summary') return {hasChatIntegration:true, ...summary(1)}
      if (url.pathname === '/api/clients/client') return client
      if (url.pathname === '/api/clients') return [client]
      if (method !== 'GET') { writes.push(body); return {} }
      if (url.pathname !== '/api/clients/client/messenger') return
      if (url.searchParams.has('eventId')) return {conversations:[], messages:[]}
      if (stage === 'late') return late
      return payload([{...controlVk,targets:stage === 'initial' ? controlVk.targets : [controlVk.targets[0]]}])
    })
    const dialog = page.getByRole('dialog', { name:'Диалог с клиентом',exact:true })
    const text = page.getByLabel('Написать клиенту')
    const opener = button('Открыть чат Авито по заявке')
    await opener.click()
    await dialog.getByText(/Чат Авито для этой заявки недоступен/).waitFor()
    assert.equal(await channelField(page).innerText(), 'Выберите канал')
    assert.equal(await dialog.getByText(telegram.text).count(), 0)
    assert.equal(await button('Отправить').isDisabled(), true)
    await chooseChannel(page, 'start:vk_direct:9')
    const address = page.getByLabel('Получатель')
    await address.selectOption('username')
    await text.fill('Черновик для ВКонтакте')
    stage = 'removed'
    await button('Обновить сообщения').click()
    await address.getByRole('option', {name:'Адрес недоступен. Выберите другой'}).waitFor({state:'attached'})
    assert.equal(await address.inputValue(), '')
    assert.equal(await text.inputValue(), 'Черновик для ВКонтакте')
    assert.equal(await button('Отправить').isDisabled(), true)
    await button('Закрыть').click()
    const warning = page.getByRole('dialog', {name:'Несохранённые изменения'})
    await warning.getByRole('button', {name:'Продолжить редактирование'}).click()
    await warning.waitFor({state:'detached'})
    assert.equal(await text.inputValue(), 'Черновик для ВКонтакте')
    assert.equal(await button('Отправить').isDisabled(), true)

    stage = 'late'
    const reading = page.waitForRequest(req => req.method()==='GET' && req.url().endsWith('/api/clients/client/messenger'))
    await button('Обновить сообщения').click()
    const req = await reading
    await button('Закрыть окно').click()
    const aborted = page.waitForEvent('requestfailed', {predicate:item => item === req})
    await warning.getByRole('button', {name:'Выйти без сохранения'}).click()
    await aborted
    await dialog.waitFor({state:'detached'})
    finishLate(payload([controlVk]))
    stage = 'removed'
    await opener.click()
    await dialog.getByText(/Чат Авито для этой заявки недоступен/).waitFor()
    assert.equal(await channelField(page).innerText(), 'Выберите канал')
    assert.equal(await text.inputValue(), '')
    await chooseChannel(page, 'telegram:telegram')
    await chooseHistory(page, 'telegram:telegram')
    await dialog.getByText(telegram.text).waitFor()
    assert.equal(await text.isEnabled(), true)
    assert.deepEqual(writes, [])
    await checkPage(page, errors, 'channel-missing')
  } finally {
    finishLate({conversations:[],messages:[]})
    await h.close()
  }
})

test('Диалог: тихий поиск один раз, с сохранением черновика, канала, страниц и прокрутки', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix.filter(([width]) => width !== 320)) {
      const recent = Array.from({length:25}, (_, i) => localMessage(`local-${i}`, `Местное сообщение №${i}`, i + 2))
      const old = localMessage('older', 'Сообщение из сохранённой страницы', 0)
      const {promise:discovery, resolve:finishDiscovery} = Promise.withResolvers()
      const {promise:paging, resolve:finishPage} = Promise.withResolvers()
      const posts = [], reads = []
      let found = false
      const {page, errors, button} = await prepare(h, 'discover', width, dark, (url, body, method) => {
        if (url.pathname === '/api/clients/messenger-summary') return summary(found ? 2 : 1)
        if (url.pathname === '/api/clients/client') return client
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname === '/api/integrations/radist' && method === 'POST') {
          posts.push(body)
          return body.action === 'discover' ? discovery : undefined
        }
        if (url.pathname !== '/api/clients/client/messenger' || method !== 'GET') return
        const before = url.searchParams.get('before')
        reads.push(before)
        if (before) return paging
        return { conversations:found ? [start, oldChat] : [oldChat], messages:found ? [...recent, discovered] : recent,
          radistSources:[{...source, history:true}], older:{vk:'local-page'},
          defaultProvider:found ? 'radist' : 'vk', defaultConversationId:found ? 'new' : 'old' }
      }, true)
      const dialog = page.getByRole('dialog', {name:'Диалог с клиентом'})
      const stream = dialog.getByRole('log', {name:'Переписка'})
      const text = dialog.getByLabel('Написать клиенту')
      await page.getByLabel('Сводка диалогов').getByText('1').waitFor()
      assert.deepEqual(reads, [])
      assert.deepEqual(posts, [])
      await button('Открыть диалог').click()
      await stream.getByText('Местное сообщение №24', {exact:true}).waitFor()
      assert.equal(await stream.getByText(discovered.text).count(), 0)
      await chooseChannel(page, 'start:max_personal:8')
      await text.fill('Незаконченный ответ')
      assert.equal(await button('Отправить').isEnabled(), true)
      await checkPage(page, errors, `radist-discover-pending-${width}-${dark}`)

      const pageRequested = page.waitForRequest(req => new URL(req.url()).searchParams.get('before') === 'local-page')
      await button('Показать более ранние сообщения').click()
      await pageRequested
      assert.deepEqual(posts, [searchBody], 'Открытие обычного диалога должно запустить поиск без ручной привязки')
      const received = page.waitForResponse(res => res.request().postDataJSON()?.action === 'discover')
      found = true
      finishDiscovery({changed:true})
      await (await received).finished()
      await page.getByLabel('Сводка диалогов').getByText('2').waitFor()
      assert.deepEqual(reads, [null, 'local-page'], 'Фоновое чтение ждёт завершения загрузки страницы')
      assert.equal(await button('Загружаем…').isDisabled(), true)
      const anchor = stream.getByText('Местное сообщение №4', {exact:true})
      await anchor.evaluate(el => el.scrollIntoView({block:'start'}))
      const offset = () => anchor.evaluate(el => el.getBoundingClientRect().top - el.closest('[role=log]').getBoundingClientRect().top)
      const beforeRefresh = await offset()
      finishPage({messages:[old], older:{}})
      await stream.getByText(old.text).waitFor()
      await stream.getByText(discovered.text).waitFor()
      assert.ok(Math.abs((await offset()) - beforeRefresh) <= 2, 'Прокрутка не прыгает к новому сообщению')
      assert.equal(await button('Обновить сообщения').isEnabled(), true)
      assert.equal(await button('Показать более ранние сообщения').count(), 0)
      assert.equal(await stream.getByText(old.text).count(), 1)
      assert.equal(await channelField(page).innerText(), 'Выбранный канал недоступен')
      assert.equal(await text.inputValue(), 'Незаконченный ответ')
      assert.equal(await button('Отправить').isDisabled(), true)
      assert.equal(await button(attachMenuLabel).isVisible(), true)
      assert.deepEqual(reads, [null, 'local-page', null])

      // Прокручиваем виртуальные часы, но опрос, запрос и отрисовка настоящие.
      const polled = page.waitForResponse(res => res.url().endsWith('/api/clients/client/messenger'))
      await page.clock.fastForward(30_001)
      await (await polled).finished()
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      assert.ok(Math.abs((await offset()) - beforeRefresh) <= 2)
      assert.equal(await text.inputValue(), 'Незаконченный ответ')
      assert.equal(await channelField(page).innerText(), 'Выбранный канал недоступен')
      await stream.getByText(discovered.text).scrollIntoViewIfNeeded()
      await checkPage(page, errors, `radist-discovered-${width}-${dark}`)
      const refreshed = page.waitForResponse(res => res.url().endsWith('/api/clients/client/messenger'))
      await button('Обновить сообщения').click()
      await (await refreshed).finished()
      await page.waitForFunction(() => !document.querySelector('[aria-label="Обновить сообщения"]').disabled)
      assert.deepEqual(posts, [searchBody])
      assert.equal(await text.inputValue(), 'Незаконченный ответ')
      assert.equal(await stream.getByText(old.text).count(), 1)
      await page.close()
    }
  } finally { await h.close() }
})

test('Диалог: успешный повтор первой загрузки запускает тихий поиск ровно один раз', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix.filter(([width]) => width !== 320)) {
      const row = localMessage('local', 'Локальная переписка после повтора', 10)
      const latest = localMessage('latest', 'Сообщение после ручного обновления', 46)
      const initial = {conversations:[oldChat],messages:[row],radistSources:[{...source,history:true}]}
      const posts = []
      let reads = 0
      const {promise:discovery, resolve:finishDiscovery} = Promise.withResolvers()
      try {
        const {page, errors, button} = await prepare(h, 'discover', width, dark, (url, body, method) => {
          if (url.pathname === '/api/clients/messenger-summary') return summary(1)
          if (url.pathname === '/api/clients/client') return client
          if (url.pathname === '/api/clients') return [client]
          if (url.pathname === '/api/integrations/radist' && method === 'POST') {
            posts.push(body)
            return body.action === 'discover' ? discovery : undefined
          }
          if (url.pathname !== '/api/clients/client/messenger' || method !== 'GET') return
          if (++reads === 1) return {status:503,error:{message:'Временная ошибка'}}
          if (reads === 2) return initial
          return {...initial,conversations:[oldChat,start],messages:[row,discovered,...(reads > 3 ? [latest] : [])]}
        })
        await button('Открыть диалог').click()
        const dialog = page.getByRole('dialog', {name:'Диалог с клиентом'})
        const stream = dialog.getByRole('log', {name:'Переписка'})
        await dialog.getByRole('alert').getByText('Не удалось загрузить переписку.').waitFor()
        assert.equal(reads, 1)
        assert.deepEqual(posts, [])

        const requested = page.waitForRequest(req => req.postDataJSON()?.action === 'discover')
          .catch(error => { if (error.name !== 'TimeoutError') throw error })
        await button('Повторить загрузку').click()
        await stream.getByText(row.text).waitFor()
        assert.equal(await dialog.getByRole('alert').count(), 0)
        assert.equal(await stream.getByText(discovered.text).count(), 0)
        assert.ok(await requested, 'Первое успешное чтение после ошибки должно запустить поиск Радиста')
        assert.equal(reads, 2)

        finishDiscovery({changed:true})
        await stream.getByText(discovered.text).waitFor()
        assert.equal(reads, 3)
        await button('Обновить сообщения').click()
        await stream.getByText(latest.text).waitFor()
        assert.equal(reads, 4)
        assert.deepEqual(posts, [searchBody])
        await checkPage(page, errors, `radist-discover-retry-${width}-${dark}`)
        await page.close()
      } finally { finishDiscovery({changed:false}) }
    }
  } finally { await h.close() }
})

test('Диалог: ограничения истории и тарифа, ошибка и отсутствие изменений не мешают переписке', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    const outcomes = [
      {sources:[]},
      {sources:[{...source,kind:'waba',history:true}]},
      {sources:[{...source,history:false}]},
      {sources:[source, {...source,id:9,history:'true'}, {...source,id:10,kind:'waba',history:true}]},
      {sources:[{...source,history:true}],mode:'discover-limited'},
      {sources:[{...source,history:true}],result:{status:503,error:{message:'Временная ошибка'}}},
      {sources:[{...source,history:true}],result:{changed:false}},
    ]
    for (const [i, {sources, mode = 'discover', result}] of outcomes.entries()) {
      const row = localMessage('only', 'Местная переписка', 10)
      const posts = []
      let reads = 0, summaries = 0
      const {page, errors, button} = await prepare(h, mode, 390, i % 2 === 1, (url, body, method) => {
        if (url.pathname === '/api/clients/messenger-summary') { summaries++; return summary(1) }
        if (url.pathname === '/api/clients/client') return client
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname === '/api/integrations/radist' && method === 'POST') { posts.push(body); return result }
        if (url.pathname !== '/api/clients/client/messenger' || method !== 'GET') return
        // Ручное обновление уже может вернуть включённую историю, но не запускает поиск.
        return {conversations:[oldChat],messages:[row],radistSources:++reads === 1 ? sources : [{...source,history:true}]}
      })
      const received = result && page.waitForResponse(res => res.request().postDataJSON()?.action === 'discover')
      await button('Открыть диалог').click()
      const text = page.getByLabel('Написать клиенту')
      await page.getByRole('log').getByText(row.text).waitFor()
      if (received) await (await received).finished()
      await text.fill('Черновик ответа')
      assert.equal(await button('Отправить').isEnabled(), true)
      assert.equal(await page.getByRole('alert').count(), 0)
      assert.equal(await page.getByText('Загружаем переписку…').count(), 0)
      await button(attachMenuLabel).click()
      assert.equal(await attachItem(page).count(),
        Number(mode !== 'discover-limited' && sources.some(item => item.kind === source.kind)))
      await page.keyboard.press('Escape')
      assert.equal(reads, 1)
      assert.equal(summaries, 1)
      const refreshed = page.waitForResponse(res => res.url().endsWith('/api/clients/client/messenger'))
      await button('Обновить сообщения').click()
      await (await refreshed).finished()
      await page.waitForFunction(() => !document.querySelector('[aria-label="Обновить сообщения"]').disabled)
      assert.equal(await text.inputValue(), 'Черновик ответа')
      assert.deepEqual(posts, result ? [searchBody] : [])
      assert.equal(reads, 2)
      await checkPage(page, errors, `radist-discover-limits-${i}`)
      await page.close()
    }
  } finally { await h.close() }
})

test('Диалог: поиск не мешает отправке, позднее фоновое чтение не отменяет ручное обновление', runs, async () => {
  const h = await startHarness(entry, seams)
  const {promise:discovery, resolve:finishDiscovery} = Promise.withResolvers()
  const {promise:sending, resolve:finishSend} = Promise.withResolvers()
  const {promise:stale, resolve:finishStaleRead} = Promise.withResolvers()
  try {
    const row = localMessage('only', 'Местная переписка', 10)
    const sent = localMessage('sent', 'Ответ из Ведело', 46)
    const latest = localMessage('latest', 'Сообщение из ручного обновления', 47)
    const initial = {conversations:[oldChat],messages:[row],radistSources:[{...source,history:true}]}
    const current = {...initial,conversations:[oldChat,start],messages:[row,discovered,sent,latest]}
    const posts = [], replies = []
    let reads = 0, found = false
    const isRead = req => req.method() === 'GET' && req.url().endsWith('/api/clients/client/messenger')
    const {page, errors, button} = await prepare(h, 'discover', 1365, false, (url, body, method) => {
      if (url.pathname === '/api/clients/messenger-summary') return summary(found ? 2 : 1)
      if (url.pathname === '/api/clients/client') return client
      if (url.pathname === '/api/clients') return [client]
      if (url.pathname === '/api/integrations/radist' && body?.action === 'discover') { posts.push(body); return discovery }
      if (url.pathname !== '/api/clients/client/messenger') return
      if (method === 'POST') { replies.push(body); return sending }
      if (method === 'GET') return ++reads === 1 ? initial : reads === 2 ? stale : current
    })
    const discoveryStarted = page.waitForRequest(req => req.postDataJSON()?.action === 'discover')
    await button('Открыть диалог').click()
    const stream = page.getByRole('log')
    const text = page.getByLabel('Написать клиенту')
    await stream.getByText(row.text).waitFor()
    await discoveryStarted
    const sentRequest = page.waitForRequest(req => req.postDataJSON()?.text === sent.text)
    await text.fill(sent.text)
    await button('Отправить').click()
    await sentRequest
    found = true
    finishDiscovery({changed:true})
    await page.getByLabel('Сводка диалогов').getByText('2').waitFor()
    assert.equal(reads, 1, 'Фоновое чтение ждёт подтверждения отправки')
    const backgroundRead = page.waitForRequest(isRead)
    finishSend({...initial,messages:[row,sent]})
    const pending = await backgroundRead
    await stream.getByText(sent.text).waitFor()
    assert.equal(await text.inputValue(), '')
    const aborted = page.waitForEvent('requestfailed', { predicate:req => req === pending })
    await button('Обновить сообщения').click()
    await aborted
    await stream.getByText(latest.text).waitFor()
    finishStaleRead({...current,messages:[row,discovered]})
    await page.waitForFunction(() => !document.querySelector('[aria-label="Обновить сообщения"]').disabled)
    assert.equal(await stream.getByText(sent.text).count(), 1)
    assert.equal(await stream.getByText(latest.text).count(), 1)
    assert.deepEqual(replies, [{provider:'vk',conversationId:'old',text:sent.text}])
    assert.deepEqual(posts, [searchBody])
    await checkPage(page, errors, 'radist-discover-newer-response')
  } finally {
    finishDiscovery({changed:false})
    finishSend({})
    finishStaleRead({})
    await h.close()
  }
})

test('Диалог: закрытие отменяет поиск, повторное открытие пустого диалога показывает найденное', runs, async () => {
  const h = await startHarness(entry, seams)
  const {promise:firstSearch, resolve:finishFirst} = Promise.withResolvers()
  const {promise:secondSearch, resolve:finishSecond} = Promise.withResolvers()
  try {
    const posts = []
    let found = false, summaries = 0, reads = 0
    const {page, errors, button} = await prepare(h, 'discover', 390, true, (url, body, method) => {
      if (url.pathname === '/api/clients/messenger-summary') { summaries++; return summary(found ? 1 : 0) }
      if (url.pathname === '/api/clients/client') return client
      if (url.pathname === '/api/clients') return [client]
      if (url.pathname === '/api/integrations/radist' && body?.action === 'discover') {
        posts.push(body)
        return posts.length === 1 ? firstSearch : secondSearch
      }
      if (url.pathname !== '/api/clients/client/messenger' || method !== 'GET') return
      reads++
      return {conversations:found ? [start] : [],messages:found ? [discovered] : [],radistSources:[{...source,history:true,targets:[]}]}
    })
    const dialog = page.getByRole('dialog', {name:'Диалог с клиентом'})
    const isDiscovery = req => req.postDataJSON()?.action === 'discover'
    let requested = page.waitForRequest(isDiscovery)
    await button('Открыть диалог').click()
    await dialog.getByText('Сообщений пока нет.').waitFor()
    const first = await requested
    const aborted = page.waitForEvent('requestfailed', { predicate:req => req === first })
    await button('Закрыть окно').click()
    await aborted
    finishFirst({changed:true})
    await dialog.waitFor({state:'detached'})
    assert.equal(summaries, 1)
    assert.equal(reads, 1)

    requested = page.waitForRequest(isDiscovery)
    await button('Открыть диалог').click()
    await dialog.getByText('Сообщений пока нет.').waitFor()
    await requested
    found = true
    finishSecond({changed:true})
    await dialog.getByRole('log').getByText(discovered.text).waitFor()
    assert.equal(await channelValue(page), 'radist:new')
    assert.equal(await dialog.getByLabel('Написать клиенту').isEnabled(), true)
    assert.deepEqual(posts, [searchBody, searchBody])
    assert.equal(reads, 3)
    await checkPage(page, errors, 'radist-discovered-empty-390-true')
  } finally {
    finishFirst({changed:false})
    finishSecond({changed:false})
    await h.close()
  }
})

test('Диалог: первый старт не перенаправляет ответ и не теряет текст при сбое', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width,dark] of matrix) {
      let conversations = [oldChat]
      const attempts = []
      const { page, errors, button } = await prepare(h, 'chat', width, dark, (url, body) => {
        if (url.pathname === '/api/clients/client') return client
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname === '/api/clients/client/messenger') return { conversations, messages:[], radistSources:[source], defaultProvider:'vk', defaultConversationId:'old' }
        if (url.pathname !== '/api/integrations/radist' || body?.action !== 'start') return
        attempts.push(body)
        if (attempts.length === 1) return { status: 503, error:{message:'Временная ошибка'} }
        conversations = [start, oldChat]
        return { threadId:'new' }
      })
      await chooseChannel(page, 'start:max_personal:8')
      await page.getByText(/Кому: Тестовый контакт/).waitFor()
      assert.equal(await page.getByLabel('Получатель').count(), 0)
      const text = page.getByLabel('Написать клиенту')
      await text.fill('Первое сообщение')
      await checkPage(page, errors, `radist-chat-${width}-${dark}`)
      assert.deepEqual(attempts, [])
      await button('Отправить').click()
      await page.getByRole('alert').getByText(/Проверьте переписку/).waitFor()
      assert.equal(await text.inputValue(), 'Первое сообщение')
      assert.equal(attempts.length, 1)
      await button('Отправить').click()
      await page.waitForFunction(input => input.value === 'radist:new', await channelFrame(page).locator('input').elementHandle())
      assert.equal(await text.inputValue(), '')
      assert.equal(attempts.length, 2)
      assert.match(attempts[0].requestId, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i)
      assert.deepEqual(attempts[0], { action:'start', clientId:'client', source:8, target:'target-1', text:'Первое сообщение', requestId:attempts[1].requestId })
      assert.deepEqual(attempts[0], attempts[1])
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await h.close() }
})

const firstText = 'Первое сообщение с потерянным подтверждением'

async function prepareLostStart(h, width, dark) {
  const attempts = [], outgoing = [], replies = []
  let visibleThread = start
  let visibleSources = [source]
  const browser = await prepare(h, 'chat', width, dark, (url, body, method) => {
    if (url.pathname === '/api/clients/client') return client
    if (url.pathname === '/api/clients') return [client]
    if (url.pathname === '/api/integrations/radist' && body?.action === 'start') {
      attempts.push(body)
      if (attempts.length === 1) {
        outgoing.push(localMessage('first-start', body.text, 45, start))
        return lostResponse
      }
      assert.deepEqual(body, attempts[0])
      return { threadId:start._id }
    }
    if (url.pathname !== '/api/clients/client/messenger') return
    if (method === 'POST') {
      replies.push(body)
      outgoing.push(localMessage('reply', body.text, 46, start))
    }
    return { conversations:outgoing.length ? [visibleThread] : [], messages:outgoing.slice(), radistSources:visibleSources }
  })
  const { page, button } = browser
  const text = page.getByLabel('Написать клиенту')
  await chooseChannel(page, 'start:max_personal:8')
  await text.fill(firstText)
  await button('Отправить').click()
  await page.getByRole('alert').getByText(/Проверьте переписку/).waitFor()
  return { ...browser, text, attempts, outgoing, replies, setSources: value => { visibleSources = value },
    setThread: value => { visibleThread = value } }
}

test('Диалог: первый старт после потери ответа и появления ветки повторяется без дубля', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix.filter(([width]) => width !== 320)) {
      const { page, button, errors, text, attempts, outgoing, replies, setSources } = await prepareLostStart(h, width, dark)
      const stream = page.getByRole('log')
      if (dark) setSources([{ ...source, targets:[{ key:'target-2', label:'Другой профиль' }, ...source.targets] }])
      await button('Обновить сообщения').click()
      await stream.getByText(firstText, { exact:true }).waitFor()
      assert.equal(await text.inputValue(), firstText)
      assert.equal(attempts.length, 1)
      await channelField(page).click()
      assert.deepEqual(await channelMenu(page).getByRole('option').evaluateAll(nodes => nodes.map(n => n.dataset.value)), ['radist:new'])
      if (dark) await channelOption(page, 'radist:new').click()
      else await page.keyboard.press('Escape')
      assert.equal(attempts.length, 1)
      assert.deepEqual(replies, [])
      assert.equal(await button('Проверить отправку').count(), 1, 'Нужен явный повтор исходной отправки вместо обычного ответа')
      assert.equal(await page.getByText('Кому: Тестовый контакт · …1234 · Аккаунт: МАКС · Рабочий', { exact:true }).count(), 1)
      await button('Проверить отправку').click()
      await page.waitForFunction(input => document.querySelector('textarea').value === '' && input.value === 'radist:new', await channelFrame(page).locator('input').elementHandle())
      assert.equal(attempts.length, 2)
      assert.match(attempts[0].requestId, /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i)
      assert.deepEqual(attempts[1], { action:'start', clientId:'client', source:8, target:'target-1', text:firstText, requestId:attempts[0].requestId })
      assert.deepEqual(replies, [])
      assert.equal(outgoing.length, 1)
      assert.equal(await stream.getByText(firstText, { exact:true }).count(), 1)

      // Тот же текст после подтверждения — уже новое действие пользователя.
      await text.fill(firstText)
      await button('Отправить').click()
      await stream.locator('[data-message]').nth(1).waitFor()
      assert.deepEqual(replies, [{ provider:'radist', conversationId:'new', text:firstText }])
      assert.equal(attempts.length, 2)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await h.close() }
})

test('Диалог: первый старт с исчезнувшим адресом или отозванным правом не превращается в ответ', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const reason of ['адрес', 'аккаунт', 'ветка']) {
      const { page, button, errors, text, attempts, outgoing, replies, setSources, setThread } = await prepareLostStart(h, 390, false)
      if (reason === 'адрес') setSources([{ ...source, targets:[{ key:'target-2', label:source.targets[0].label }] }])
      if (reason === 'аккаунт') setSources([{ ...source, allowReply:false }])
      if (reason === 'ветка') setThread({ ...start, canReply:false })
      await button('Обновить сообщения').click()
      await page.getByRole('log').getByText(firstText, { exact:true }).waitFor()
      await chooseChannel(page, 'radist:new')
      assert.equal(await text.inputValue(), firstText)
      const action = page.getByRole('button', { name:/^(Отправить|Проверить отправку)$/ })
      assert.equal(await action.isDisabled(), true, reason)
      await action.evaluate(el => el.click())
      assert.equal(attempts.length, 1)
      assert.deepEqual(replies, [])
      assert.equal(outgoing.length, 1)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await h.close() }
})

for (const [first, close] of [[true, false], [false, false], [true, true]]) {
  const scenario = close ? 'закрытие до запоздалого подтверждения первого сообщения' :
    `отзыв доступа во время подтверждения ${first ? 'первого сообщения' : 'обычного ответа'}`
  test(`Диалог: ${scenario}`, runs, async () => {
    const h = await startHarness(entry, seams)
    const { promise: confirmation, resolve: confirmSend } = Promise.withResolvers()
    try {
      const attempts = [], replies = [], outgoing = []
      const sentText = first ? firstText : 'Подтверждённый обычный ответ'
      const payload = () => ({ conversations:!first || outgoing.length ? [start] : [],
        messages:[...outgoing], radistSources:[source] })
      let limited = false, reads = 0, summaries = 0
      const { page, button, errors } = await prepare(h, 'discover', 390, false, (url, body, method) => {
        if (url.pathname === '/api/clients/messenger-summary') { summaries++; return summary(outgoing.length ? 1 : 0) }
        if (url.pathname === '/api/clients/client') return client
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname === '/api/integrations/radist' && body?.action === 'start') {
          attempts.push(body)
          if (attempts.length > 1) return confirmation
          outgoing.push(localMessage('start', body.text, 45, start))
          return lostResponse
        }
        if (url.pathname !== '/api/clients/client/messenger') return
        if (method === 'POST') {
          replies.push(body)
          outgoing.push(localMessage(`reply-${replies.length}`, body.text, 46, start))
          if (!first && replies.length === 1) return confirmation
        } else {
          reads++
          if (limited) return { conversations:[], messages:[], radistSources:[] }
        }
        return payload()
      })
      const dialog = page.getByRole('dialog', { name:'Диалог с клиентом' })
      const text = dialog.getByLabel('Написать клиенту')
      const stream = dialog.getByRole('log')
      const refresh = button('Обновить сообщения')
      await button('Открыть диалог').click()
      await chooseChannel(page, first ? 'start:max_personal:8' : 'radist:new')
      await text.fill(sentText)
      if (first) {
        await button('Отправить').click()
        await dialog.getByRole('alert').getByText(/Проверьте переписку/).waitFor()
        await refresh.click()
        await stream.getByText(sentText, { exact:true }).waitFor()
        await chooseChannel(page, 'radist:new')
      }

      const pending = page.waitForRequest(req => req.method() === 'POST' && req.postDataJSON()?.text === sentText)
      await button(first ? 'Проверить отправку' : 'Отправить').click()
      const req = await pending
      if (first) assert.deepEqual(attempts[1], { action:'start', clientId:'client', source:8,
        target:'target-1', text:sentText, requestId:attempts[0].requestId })

      if (close) {
        await button('Закрыть окно').click()
        await button('Выйти без сохранения').click()
        await dialog.waitFor({ state:'detached' })
        await button('Открыть диалог').click()
        await chooseChannel(page, 'radist:new')
        const newDraft = 'Черновик в повторно открытом окне'
        await text.fill(newDraft)
        const before = { reads, summaries }
        const finished = page.waitForEvent('requestfinished', { predicate:item => item === req })
        confirmSend({ threadId:start._id })
        assert.equal((await (await finished).response()).ok(), true)
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
        assert.deepEqual({ reads, summaries }, before, 'Закрытый диалог не должен запускать чтение')
        assert.equal(await text.inputValue(), newDraft)
        assert.equal(await channelValue(page), 'radist:new')
        assert.equal(outgoing.length, 1)
        assert.deepEqual(replies, [])
        assert.deepEqual(errors, [])
        return
      }

      limited = true
      const restrictedRead = page.waitForEvent('requestfinished', { predicate:item =>
        item.method() === 'GET' && item.url().endsWith('/api/clients/client/messenger') })
      await page.evaluate(() => window.limitRadist())
      await restrictedRead
      await dialog.getByText('Выбранный канал недоступен', { exact:true }).waitFor()
      assert.equal(await stream.getByText(sentText, { exact:true }).count(), 0)
      assert.equal(await text.isDisabled(), true)
      assert.equal(await text.inputValue(), sentText, 'До подтверждения черновик должен сохраниться')
      const restrictedReads = { reads, summaries }

      const response = page.waitForResponse(item => item.request() === req)
      const staleRow = localMessage('stale-reply', 'История из устаревшего ответа', 48)
      confirmSend(first ? { threadId:start._id } : { ...payload(), conversations:[start, oldChat],
        messages:[...outgoing, staleRow] })
      assert.equal((await response).ok(), true)
      await button('Отправить').waitFor()
      assert.equal(await stream.getByText(staleRow.text).count(), 0)
      const readsAfterConfirmation = { reads, summaries }

      limited = false
      await page.evaluate(() => window.restoreRadist())
      await chooseChannel(page, 'radist:new')
      await stream.getByText(sentText, { exact:true }).waitFor()
      assert.deepEqual({ draft:await text.inputValue(), canSend:await button('Отправить').isEnabled() },
        { draft:'', canSend:false }, 'Подтверждённый текст остался в открытом окне и доступен для повторной отправки')
      assert.deepEqual(readsAfterConfirmation, restrictedReads, 'Ответ не должен запускать чтение с прежними правами')
      assert.equal(outgoing.length, 1)

      // Тот же текст можно отправить отдельно, заново введя его после подтверждения.
      await text.fill(sentText)
      await button('Отправить').click()
      await stream.locator('[data-message]').nth(1).waitFor()
      assert.equal(await text.inputValue(), '')
      assert.equal(attempts.length, first ? 2 : 0)
      assert.deepEqual(replies, Array.from({ length:first ? 1 : 2 }, () => ({
        provider:'radist', conversationId:'new', text:sentText,
      })))
      assert.deepEqual(errors, [])
    } finally {
      confirmSend({})
      await h.close()
    }
  })
}

test('Неразобранные: загрузка по запросу, существующий и новый клиент, личное исключение', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix) {
      const actions = []
      const threads = [1, 2, 3].map(n => ({ id:`thread-${n}`, source:8, chatId:100+n, kind:'max_personal', name:`Чат ${n}`, label:source.label, unreadCount:n, lastMessageText:`Сообщение ${n}` }))
      const { page, errors, button } = await prepare(h, 'inbox', width, dark, (url, body) => {
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname !== '/api/integrations/radist' || !body) return
        actions.push(body)
        if (body.action === 'inbox') return { threads }
        if (body.action === 'private') return { configured:true, sources:[], threads:[] }
        if (body.action === 'bind') return { clientId:body.clientId || 'created', threadId:body.id }
      })
      assert.deepEqual(actions, [])
      await button('Неразобранные · 3').focus()
      await page.keyboard.press('Enter')
      await page.getByText('Сообщение 3').waitFor()
      await checkPage(page, errors, `radist-inbox-${width}-${dark}`)
      const article = n => page.getByRole('article').filter({ hasText: `Чат ${n}` })
      await article(1).getByRole('button', { name:'Личная переписка' }).click()
      await article(1).getByRole('button', { name:'Отмена' }).click()
      assert.deepEqual(actions, [{action:'inbox'}])
      await article(1).getByRole('button', { name:'Личная переписка' }).click()
      await article(1).getByRole('button', { name:'Пометить как личную' }).click()
      await article(1).waitFor({ state:'detached' })
      await article(2).getByRole('button', { name:'Выбрать клиента' }).click()
      await page.getByRole('region', { name:'Выбор клиента' }).getByRole('button', { name:/Тестовый/ }).click()
      await article(2).waitFor({ state:'detached' })
      assert.deepEqual(await page.evaluate(() => window.opened), ['client', {radistThreadId:'thread-2'}])
      await article(3).getByRole('button', { name:'Создать клиента' }).click()
      assert.equal(actions.length, 3)
      await article(3).getByRole('button', { name:'Подтвердить создание' }).click()
      await page.getByText('Неразобранных диалогов нет.').waitFor()
      assert.deepEqual(actions, [{action:'inbox'}, {action:'private', id:'thread-1'}, {action:'bind', id:'thread-2', clientId:'client'}, {action:'bind', id:'thread-3', createClient:true}])
      assert.deepEqual(await page.evaluate(() => window.opened), ['created', {radistThreadId:'thread-3'}])
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally { await h.close() }
})

const dialogTitle = 'Диалог с клиентом'
const dialogHeader = page => page.getByText(dialogTitle, {exact:true}).locator('..')

const headerLayout = page => dialogHeader(page).evaluate(header => {
  const [title, ...buttons] = [header.querySelector('.cabinet-dialog-title'), ...header.querySelectorAll('button')]
  const measure = el => {
    const {x, y, width, height} = el.getBoundingClientRect()
    const {color, backgroundColor} = getComputedStyle(el)
    return {x, y, width, height, color, backgroundColor}
  }
  return {title:measure(title), buttons:buttons.map(measure)}
})

async function captureDialogHeader(page, name, menuOpen) {
  const dir = process.env.QA_SCREENSHOT_DIR
  if (!dir) return
  await fs.mkdir(dir, {recursive:true})
  const html = await page.evaluate(() => {
    const snapshot = document.documentElement.cloneNode(true)
    snapshot.querySelectorAll('script, link, style, iframe').forEach(el => el.remove())
    snapshot.querySelectorAll('textarea').forEach((el, index) => {
      el.textContent = document.querySelectorAll('textarea')[index].value
    })
    const css = [...document.styleSheets].flatMap(sheet => {
      try { return [...sheet.cssRules].filter(rule => rule.type !== CSSRule.IMPORT_RULE).map(rule => rule.cssText) }
      catch { return [] }
    }).join('\n').replace(/url\(([^)]*)\)/gi, (token, url) => /^['"]?(?:data:|#)/i.test(url.trim()) ? token : 'url("data:,")')
    const style = document.createElement('style')
    style.textContent = css
    snapshot.querySelector('head').append(style)
    return '<!doctype html>' + snapshot.outerHTML
  })
  await fs.writeFile(path.join(dir, `${name}.html`), html)
  await page.screenshot({path:path.join(dir, `${name}.png`), animations:'disabled'})
  const saved = await page.context().browser().newPage({viewport:page.viewportSize()})
  try {
    const external = []
    await saved.route('**/*', route => { external.push(route.request().url()); return route.abort() })
    await saved.setContent(html)
    assert.equal(await saved.locator('script').count(), 0)
    assert.equal(await saved.getByRole('menu', {name:attachMenuLabel}).count(), Number(menuOpen))
    assert.deepEqual(await headerLayout(saved), await headerLayout(page))
    assert.deepEqual(external, [])
  } finally { await saved.close() }
}

test('Шапка диалога: контакты, привязка, клавиатура и закрытие без потери черновика', runs, async (t) => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix) await t.test(`${width}/${dark ? 'тёмная' : 'светлая'}`, async () => {
      const contact = {...client, firstName:'Синтетическое длинное имя клиента для проверки узкой шапки',
        whatsapp:79000004567, viber:79000007654, telegramPhone:79000008901, max:'https://max.ru/u/test-user',
        instagram:'test-ig', avitoUrl:'https://www.avito.ru/user/test/profile', vk:'test-vk', email:'test@example.invalid'}
      let refreshes = 0
      const {page, errors, button} = await prepare(h, 'discover-attach', width, dark, (url, body, method) => {
        if (url.pathname === '/api/clients/messenger-summary') return summary(2)
        if (url.pathname === '/api/clients/client') return contact
        if (url.pathname === '/api/clients') return [contact]
        if (url.pathname === '/api/clients/client/messenger' && method === 'GET') {
          refreshes++
          return {conversations:[start, oldChat], messages:[localMessage('local', 'Локальная переписка', 10)], radistSources:[source]}
        }
      })
      try {
        await button('Открыть диалог').click()
        const dialog = page.getByRole('dialog', {name:'Диалог с клиентом', exact:true})
        await dialog.getByRole('log').getByText('Локальная переписка').waitFor()
        await dialog.getByText('Настройки рабочего чата', {exact:true}).waitFor()
        await chooseChannel(page, 'vk:old')
        const draft = dialog.getByLabel('Написать клиенту')
        await draft.fill('Черновик для ВКонтакте')
        assert.equal(await button('Привязать чат').count(), 0, 'Привязка не должна оставаться отдельной кнопкой')
        const trigger = dialog.getByRole('button', {name:attachMenuLabel, exact:true})
        const refresh = dialog.getByRole('button', {name:'Обновить сообщения', exact:true})
        const menu = page.getByRole('menu', {name:attachMenuLabel, exact:true})
        const item = attachItem(page)
        const search = dialog.getByLabel('Имя собеседника')
        const close = dialog.getByRole('button', {name:'Закрыть привязку', exact:true})
        const header = dialogHeader(page)
        const callLabel = `Позвонить на +${contact.phone}`
        assert.deepEqual(await header.getByRole('button').evaluateAll(nodes => nodes.map(el => el.getAttribute('aria-label'))),
          [callLabel, 'Обновить сообщения', attachMenuLabel, 'Закрыть окно'], 'В шапке ровно звонок, обновление, меню и крестик')
        const {title, buttons:positions} = await headerLayout(page)
        assert.ok(title.width > 0 && title.height > 0)
        let edge = title.x + title.width
        for (const target of positions) {
          assert.ok(target.width >= 40 && target.height >= 40 && target.x >= edge &&
            target.y < title.y + title.height && target.y + target.height > title.y && target.x + target.width <= width)
          edge = target.x + target.width
        }
        const clientCard = dialog.getByRole('button', {name:`Открыть карточку клиента ${contact.firstName}`, exact:true})
        assert.ok((await clientCard.boundingBox()).y >= Math.max(...positions.map(el => el.y + el.height)))
        await clientCard.click()
        assert.equal(await page.evaluate(() => window.viewedClient), 'client')
        for (const pattern of [/\+79000004567/, /\+79000007654/, /\+79000008901/, /открыть контакт в MAX/i,
          /test-ig/, /профиль в Avito/i, /test-vk/, /test@example\.invalid/]) {
          assert.equal(await dialog.getByRole('button', {name:pattern}).count(), 0)
        }
        for (const action of [header.getByRole('button', {name:callLabel, exact:true}), refresh, trigger]) {
          assert.equal(await action.evaluate(el => {
            const r = el.getBoundingClientRect()
            return getComputedStyle(el).cursor === 'pointer' && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
          }), true)
        }
        assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
        const refreshBox = await refresh.boundingBox()
        const artifact = `dialog-header-${width}-${dark ? 'dark' : 'light'}`
        await captureDialogHeader(page, `${artifact}-closed`, false)

        await trigger.click()
        await menu.waitFor()
        assert.equal(await menu.getByRole('menuitem').count(), 10)
        for (const name of [/WhatsApp.*79000004567/, /Viber.*79000007654/, /Telegram.*79000008901/,
          /MAX/, /Instagram.*test-ig/, /Avito/, /ВКонтакте.*test-vk/, /test@example\.invalid/, 'Добавить контакт', attachItemLabel]) {
          assert.equal(await menu.getByRole('menuitem', {name, exact:typeof name === 'string'}).count(), 1)
        }
        assert.equal(await menu.evaluate(el => {
          const trigger = document.getElementById(el.getAttribute('aria-labelledby'))
          return trigger?.getAttribute('aria-expanded') === 'true' && trigger.getAttribute('aria-controls') === el.id
        }), true)
        await page.mouse.click(refreshBox.x + refreshBox.width / 2, refreshBox.y + refreshBox.height / 2)
        await menu.waitFor({state:'hidden'})
        assert.equal(await search.count(), 0)
        await dialog.waitFor()
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true)
        assert.equal(refreshes, 1, 'Нажатие вне меню не запускает действие под ним')

        await trigger.focus()
        await page.keyboard.press('ArrowDown')
        const whatsapp = menu.getByRole('menuitem', {name:/WhatsApp/})
        await whatsapp.waitFor()
        assert.equal(await whatsapp.evaluate(el => el === document.activeElement), true)
        const panel = await menu.boundingBox()
        assert.ok(panel.y >= positions[2].y + positions[2].height && panel.x >= 0 && panel.x + panel.width <= width)
        await captureDialogHeader(page, `${artifact}-open`, true)
        await page.keyboard.press('End')
        assert.equal(await item.evaluate(el => el === document.activeElement), true)
        const layout = await item.evaluate(el => {
          const box = el.getBoundingClientRect()
          const range = document.createRange()
          range.selectNodeContents(el)
          const content = range.getBoundingClientRect()
          const style = getComputedStyle(el)
          return {
            inside:box.left >= 0 && box.right <= innerWidth && box.top >= 0 && box.bottom <= innerHeight &&
              content.left >= box.left && content.right <= box.right && content.top >= box.top && content.bottom <= box.bottom,
            targetFits:box.height >= 40, cursor:style.cursor, outline:style.outlineStyle,
            pageFits:document.documentElement.scrollWidth <= innerWidth,
            panelBackground:getComputedStyle(el.closest('.MuiPaper-root')).backgroundColor,
          }
        })
        assert.deepEqual(layout, {inside:true, targetFits:true, cursor:'pointer', outline:'solid', pageFits:true,
          panelBackground:dark ? 'rgb(43, 41, 38)' : 'rgb(244, 241, 235)'})
        await page.keyboard.press('Escape')
        await menu.waitFor({state:'hidden'})
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true)
        assert.equal(await trigger.getAttribute('aria-expanded'), 'false')
        assert.equal(await search.count(), 0)
        await page.keyboard.press('Space')
        await item.waitFor()
        await page.keyboard.press('Tab')
        await menu.waitFor({state:'hidden'})
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true)
        await page.keyboard.press('ArrowUp')
        await page.keyboard.press('End')
        await page.waitForFunction(label => document.activeElement?.textContent.trim() === label, attachItemLabel)
        await page.keyboard.press('Enter')
        await menu.waitFor({state:'hidden'})
        await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Имя собеседника')
        await search.fill('Другой собеседник')
        await close.click()
        await search.waitFor({state:'detached'})
        assert.equal(await trigger.evaluate(el => el === document.activeElement), true)
        assert.equal(await draft.inputValue(), 'Черновик для ВКонтакте')
        assert.equal(await channelValue(page), 'vk:old')

        await page.evaluate(() => {
          window.openedContacts = []
          window.copiedContacts = []
          window.open = url => { window.openedContacts.push(url) }
          Object.defineProperty(navigator, 'clipboard', {value:{writeText:async text => { window.copiedContacts.push(text) }}})
        })
        const call = header.getByRole('button', {name:callLabel, exact:true})
        await call.click({delay:600})
        await trigger.click()
        await whatsapp.click({delay:600})
        assert.equal(await menu.isVisible(), true, 'Копирование не открывает контакт и не закрывает меню')
        assert.deepEqual(await page.evaluate(() => window.copiedContacts), [`+${contact.phone}`, `+${contact.whatsapp}`])
        assert.deepEqual(await page.evaluate(() => window.openedContacts), [])
        await whatsapp.press('Enter')
        await menu.waitFor({state:'hidden'})
        await call.click()
        assert.deepEqual(await page.evaluate(() => window.openedContacts), [`https://wa.me/${contact.whatsapp}`, `tel:+${contact.phone}`])
        assert.equal(await draft.inputValue(), 'Черновик для ВКонтакте')
        assert.equal(await channelValue(page), 'vk:old')
        const refreshed = page.waitForResponse(res => res.url().endsWith('/api/clients/client/messenger'))
        await refresh.click()
        assert.equal((await refreshed).ok(), true)
        assert.equal(refreshes, 2)
        assert.equal(await draft.inputValue(), 'Черновик для ВКонтакте')
        assert.equal(await channelValue(page), 'vk:old')

        await draft.fill('')
        await header.getByRole('button', {name:'Закрыть окно', exact:true}).click()
        await dialog.waitFor({state:'detached'})
        assert.equal(await button('Открыть диалог').evaluate(el => el === document.activeElement), true)
        assert.deepEqual(errors, [])
      } finally { await page.close() }
    })
  } finally { await h.close() }
})

test('Шапка диалога без телефона и права привязки', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const email of ['', 'test@example.invalid']) {
      const contact = {_id:'client', firstName:'Без телефона', email}
      const row = localMessage('local', 'Локальная переписка', 10)
      const {page, errors, button} = await prepare(h, 'discover-limited', 320, true, (url, body, method) => {
        if (url.pathname === '/api/clients/messenger-summary') return summary(1)
        if (url.pathname === '/api/clients/client') return contact
        if (url.pathname === '/api/clients') return [contact]
        if (url.pathname === '/api/clients/client/messenger' && method === 'GET') return {
          conversations:[oldChat], messages:[row], radistSources:[source],
        }
      })
      try {
        await button('Открыть диалог').click()
        await page.getByRole('log').getByText(row.text).waitFor()
        const header = dialogHeader(page)
        assert.deepEqual(await header.getByRole('button').evaluateAll(nodes => nodes.map(el => el.getAttribute('aria-label'))),
          ['Обновить сообщения', attachMenuLabel, 'Закрыть окно'])
        const trigger = header.getByRole('button', {name:attachMenuLabel, exact:true})
        assert.equal(await trigger.isEnabled(), Boolean(email))
        if (email) {
          await page.evaluate(() => { window.open = url => { window.contactUrl = url } })
          await trigger.click()
          const menu = page.getByRole('menu', {name:attachMenuLabel})
          assert.equal(await menu.getByRole('menuitem').count(), 1)
          assert.equal(await attachItem(page).count(), 0)
          await menu.getByRole('menuitem', {name:/test@example\.invalid/}).click()
          await menu.waitFor({state:'hidden'})
          assert.equal(await page.evaluate(() => window.contactUrl), `mailto:${email}`)
        }
        assert.deepEqual(errors, [])
      } finally { await page.close() }
    }
  } finally { await h.close() }
})

test('Привязка: форма откладывает фоновое чтение и подтверждение сохраняет черновик', runs, async () => {
  const h = await startHarness(entry, seams)
  const {promise:discovery, resolve:finishDiscovery} = Promise.withResolvers()
  const {promise:stale, resolve:finishStaleRead} = Promise.withResolvers()
  try {
    const row = localMessage('only', 'Местная переписка', 10)
    const initial = {conversations:[oldChat],messages:[row],radistSources:[{...source,history:true}]}
    const calls = []
    let reads = 0, attached = false
    const {page, errors, button} = await prepare(h, 'discover', 390, false, (url, body, method) => {
      if (url.pathname === '/api/clients/messenger-summary') return summary(attached ? 2 : 1)
      if (url.pathname === '/api/clients/client') return client
      if (url.pathname === '/api/clients') return [client]
      if (url.pathname === '/api/integrations/radist') {
        calls.push(body)
        if (body?.action === 'discover') return discovery
        if (body?.action === 'chats') return {chats:[{id:52,name:'Собеседник'}]}
        if (body?.action === 'attach') {
          attached = true
          return {threads:[{id:start._id,source:8,chatId:52,clientId:'client'}]}
        }
      }
      if (url.pathname !== '/api/clients/client/messenger' || method !== 'GET') return
      if (++reads === 2) return stale
      return attached ? {...initial,conversations:[start, oldChat],messages:[row, discovered]} : initial
    }, true)
    const stream = page.getByRole('log')
    const draft = page.getByLabel('Написать клиенту')
    await button('Открыть диалог').click()
    await stream.getByText(row.text).waitFor()
    await draft.fill('Черновик в прежнем канале')
    const backgroundRead = page.waitForRequest(req => req.method()==='GET' && req.url().endsWith('/api/clients/client/messenger'))
    finishDiscovery({changed:true})
    const pending = await backgroundRead
    const aborted = page.waitForEvent('requestfailed', {predicate:req => req === pending})
    await button(attachMenuLabel).click()
    await attachItem(page).click()
    await aborted
    finishStaleRead(initial)
    await page.clock.fastForward(30_001)
    assert.equal(reads, 2, 'Пока форма открыта, перечитывание и опрос не возобновляются')

    await page.getByLabel('Имя собеседника').fill('Собеседник')
    await button('Найти чаты').click()
    await button('Собеседник').click()
    assert.deepEqual(calls, [searchBody, {action:'chats',source:8,query:'Собеседник'}])
    await button('Подтвердить привязку').click()
    await stream.getByText(discovered.text).waitFor()
    assert.equal(await button('Закрыть привязку').count(), 0)
    assert.equal(await draft.inputValue(), 'Черновик в прежнем канале')
    assert.equal(await channelValue(page), 'vk:old')
    assert.deepEqual(errors, [])
  } finally {
    finishDiscovery({changed:false})
    finishStaleRead({conversations:[],messages:[]})
    await h.close()
  }
})

test('Привязка: поиск из карточки, продолжение списка и действия ветки', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    const calls = []
    let active = true
    let conversations = []
    const configThread = () => ({ id:'new', clientId:'client', source:8, chatId:52, active, allowReply:false })
    const { page, errors, button } = await prepare(h, 'chat', 320, true, (url, body) => {
      if (url.pathname === '/api/clients/client') return client
      if (url.pathname === '/api/clients') return [client]
      if (url.pathname === '/api/clients/client/messenger') return { conversations, messages:[], radistSources:[{ ...source, allowReply:false, targets:[] }], defaultProvider:'radist', defaultConversationId:'new' }
      if (url.pathname !== '/api/integrations/radist') return
      if (!body) return { configured:true, sources:[{id:8, active:true, rules}], threads:[configThread()] }
      calls.push(body)
      if (body.action === 'chats') return body.cursor ? { chats:[{id:52,name:'Собеседник'}] } : { chats:[{id:51,name:'Другой'}], cursor:'следующая' }
      if (body.action === 'attach') conversations = [{ ...start, canReply:false }]
      if (body.action === 'pause') active = false
      if (body.action === 'update') active = true
      if (body.action === 'private') conversations = []
      return { configured:true, sources:[{id:8, active:true, rules}], threads:conversations.length ? [configThread()] : [] }
    })
    await button(attachMenuLabel).click()
    await page.getByRole('menuitem', {name:'Добавить контакт', exact:true}).waitFor()
    await attachItem(page).click()
    assert.deepEqual(calls, [])
    await page.getByLabel('Имя собеседника').fill('Собеседник')
    await button('Найти чаты').click()
    await button('Показать ещё чаты').click()
    await button('Собеседник').click()
    assert.equal(calls.length, 2)
    await button('Подтвердить привязку').click()
    await button('Закрыть привязку').waitFor({state:'detached'})
    await page.getByText('Настройки рабочего чата', {exact:true}).click()
    await button('Пауза').click()
    await button('Снять с паузы').click()
    await button('Возобновить').click()
    await button('Загрузить последние 20 сообщений').click()
    await page.getByText('История обновлена.', {exact:true}).waitFor()
    await button('Личная переписка').click()
    await button('Пометить как личную').click()
    await page.getByText('Настройки рабочего чата', {exact:true}).waitFor({state:'detached'})
    assert.deepEqual(calls, [
      {action:'chats',source:8,query:'Собеседник'},
      {action:'chats',source:8,query:'Собеседник',cursor:'следующая'},
      {action:'attach',source:8,chatId:52,clientId:'client',allowReply:false,autoLead:false,loadHistory:true},
      {action:'pause',id:'new'}, {action:'update',id:'new',allowReply:false,autoLead:false}, {action:'sync',id:'new'}, {action:'private',id:'new'},
    ])
    assert.deepEqual(errors, [])
  } finally { await h.close() }
})

test('Заявка Авито: после переключения доступны ответ, архив и история только своей заявки', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix.filter(([width]) => width !== 320)) {
      const eventId = 'event-1'
      const archive = { _id:'archive', eventId, provider:'avito', archived:true, canReply:false }
      const active = { ...start, kind:'avito', eventId, providerLabel:'Авито', unreadCount:1 }
      const alternate = { ...active, _id:'alternate', source:12 }
      const sibling = { ...active, _id:'sibling', eventId:'event-2' }
      const wrongKind = { ...active, _id:'wrong-kind', kind:'vk_direct' }
      const row = (thread, _id, text, n, extras = {}) => ({ _id, provider:thread.provider, conversationId:thread._id, text,
        sentAt:new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(), direction:'incoming', unread:false, ...extras })
      const current = row(active, 'current', 'Входящее после переключения', 10, {unread:true})
      const initial = { conversations:[archive, active, alternate, sibling, wrongKind], defaultProvider:'avito', defaultConversationId:'archive',
        radistSources:[{...source,history:true}], older:{avito:'archive-cursor',radist:'radist-cursor'}, messages:[
        row(archive, 'archive-now', 'Входящее до переключения', 9), current, row(sibling, 'sibling-now', 'Соседнее объявление', 12),
        row(alternate, 'alternate-now', 'Другой аккаунт Авито', 11, {unread:true}),
        row(wrongKind, 'wrong-kind-now', 'Другой мессенджер', 13), row({...active,provider:'vk'}, 'wrong-provider', 'Совпавший идентификатор', 14),
      ] }
      const pages = [], replies = [], marks = [], history = []
      const local = row(active, 'radist-local', 'Локальная история Авито', 3)
      const sent = row(active, 'sent', 'Ответ из заявки', 20, {direction:'outgoing',status:'sent'})
      const { page, errors, button } = await prepare(h, 'event-chat', width, dark, (url, body, method) => {
        if (url.pathname === '/api/clients/messenger-summary') return {hasChatIntegration:true,radistEnabled:true,byClientId:{client:{conversationCount:3,unreadCount:1}}}
        if (url.pathname === '/api/clients/client') return client
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname === '/api/integrations/radist' && body?.action === 'older') {
          history.push(body)
          return {hasMore:false,added:1}
        }
        if (url.pathname !== '/api/clients/client/messenger') return
        const [provider, event, before] = ['provider','eventId','before'].map(key => url.searchParams.get(key))
        if (method === 'PATCH') { marks.push(body); return {} }
        if (method === 'POST') {
          replies.push({event, body})
          return { conversations:[active], messages:[current,sent], sentMessageId:sent._id }
        }
        if (!event && !before) return initial
        if (event !== eventId) return
        if (!before) return replies.length ? {...initial,messages:[...initial.messages,sent]} : initial
        pages.push([provider,event,before])
        if (provider === 'avito') return { messages:[row(archive,'archive-old','Старая страница архива',1)], older:{} }
        if (provider === 'radist') return { messages:[before === 'radist-cursor' ? local : row(active,'radist-remote','Догруженная история Авито',2), row(sibling,'sibling-old','Старая страница соседа',0)], older:{} }
      })
      await button('Открыть чат Авито по заявке').click()
      assert.deepEqual(await page.evaluate(() => window.opened), ['client',{avitoEventId:eventId}])
      const stream = page.getByRole('log', {name:'Переписка'})
      await stream.getByText(current.text, {exact:true}).waitFor()
      await button(attachMenuLabel).click()
      assert.equal(await attachItem(page).count(), 0)
      await page.keyboard.press('Escape')
      assert.equal(await channelValue(page), 'radist:new')
      await stream.getByText('Входящее до переключения', {exact:true}).waitFor()
      if (!marks.length) await page.waitForRequest(req => req.method()==='PATCH' && req.postDataJSON()?.conversationId==='new')
      await chooseChannel(page, 'avito:archive')
      await page.getByText(/Это архив прямого подключения/).waitFor()
      assert.equal(await page.getByLabel('Написать клиенту').isDisabled(), true)
      await button('Обновить сообщения').click()
      await page.waitForFunction(() => !document.querySelector('[aria-label="Обновить сообщения"]').disabled)
      assert.equal(await channelValue(page), 'avito:archive')
      await chooseChannel(page, 'radist:new')
      await button('Показать более ранние сообщения').click()
      await stream.getByText('Старая страница архива').waitFor()
      await stream.getByText(local.text).waitFor()
      assert.deepEqual(history, [])
      await button('Загрузить ещё').click()
      await stream.getByText('Догруженная история Авито').waitFor()
      await page.getByLabel('Написать клиенту').fill(sent.text)
      await button('Отправить').click()
      await stream.getByText(sent.text, {exact:true}).waitFor()
      await stream.getByRole('img', {name:'Отправлено', exact:true}).waitFor()
      await stream.getByText('Старая страница архива').waitFor()
      await stream.getByText('Догруженная история Авито').waitFor()
      await channelField(page).click()
      assert.deepEqual(await channelMenu(page).getByRole('option').evaluateAll(options => options.map(o => o.dataset.value)), ['avito:archive','radist:new','radist:alternate','radist:sibling','radist:wrong-kind','start:max_personal:8'])
      await page.keyboard.press('Escape')
      assert.equal(await stream.getByText(/Соседнее объявление|Другой аккаунт Авито|Другой мессенджер|Совпавший идентификатор|Старая страница соседа/).count(), 0)
      assert.deepEqual(pages.slice(0,2).sort(), [['avito',eventId,'archive-cursor'],['radist',eventId,'radist-cursor']])
      assert.deepEqual(pages.slice(2), [['radist',eventId,`${Date.parse(local.sentAt)}:${local._id}`]])
      assert.deepEqual(history, [{action:'older',id:'new'}])
      assert.deepEqual(replies, [{event:eventId,body:{provider:'radist',conversationId:'new',text:sent.text}}])
      assert.deepEqual(marks, [{provider:'radist',conversationId:'new',messageIds:['current']}])
      await checkPage(page, errors, `radist-event-${width}-${dark}`)
      await page.close()
    }
  } finally { await h.close() }
})

test('Меню: только Радист, без «Переписки», переход к неразобранным через «Важное» и прямую ссылку', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix.filter(([width]) => width !== 320)) {
      const calls = []
      const { page, errors, button } = await prepare(h, 'menu', width, dark, (url, body) => {
        calls.push(url.pathname)
        if (url.pathname === '/api/clients/messenger-summary') return {hasChatIntegration:true,radistEnabled:true,radistUnassignedCount:1}
        if (url.pathname === '/api/integrations/radist' && body?.action === 'inbox') return {threads:[{id:'one',name:'Новый собеседник',kind:'avito',label:'Авито'}]}
      })
      await page.getByRole('heading', {name:'Меню',exact:true}).waitFor()
      const link = page.locator('a[href="/cabinet/attention#attention-messages"]')
      assert.equal(await link.count(), 0)
      assert.equal(await page.getByRole('link',{name:'Переписка',exact:true}).count(), 0)
      await button('Поиск раздела').click()
      const search = page.getByRole('searchbox', {name:'Поиск раздела'})
      await search.fill('переписка')
      await page.getByRole('status').filter({hasText:'Раздел не найден'}).waitFor()
      assert.equal(await link.count(), 0)
      assert.equal(await page.getByRole('link',{name:'Переписка',exact:true}).count(), 0)
      assert.deepEqual(calls, [])
      await search.fill('Важное')
      await page.getByRole('link',{name:'Важное',exact:true}).press('Enter')
      await page.waitForURL('**/cabinet/attention')
      await button('Переписки').click()
      await button('Неразобранные · 1').waitFor()
      assert.ok(calls.every(path => path === '/api/clients/messenger-summary'))
      await button('Неразобранные · 1').click()
      await page.getByText('Новый собеседник',{exact:true}).waitFor()
      await checkPage(page, errors, `radist-menu-${width}-${dark}`)
      assert.deepEqual(calls, ['/api/clients/messenger-summary', '/api/integrations/radist'])
      await page.goto(h.origin + '/cabinet/menu?menu')
      await page.getByRole('heading', {name:'Меню',exact:true}).waitFor()
      calls.length = 0
      await page.goto(h.origin + '/cabinet/attention#attention-messages')
      await button('Неразобранные · 1').waitFor()
      assert.deepEqual(calls, ['/api/clients/messenger-summary'])
      await button('Неразобранные · 1').click()
      await page.getByText('Новый собеседник',{exact:true}).waitFor()
      assert.deepEqual(calls, ['/api/clients/messenger-summary', '/api/integrations/radist'])
      assert.deepEqual(errors, [])
      await page.close()
    }
    const calls = []
    const {page, errors, button} = await prepare(h, 'menu-limited', 390, false, url => { calls.push(url.pathname) })
    await page.getByRole('heading', {name:'Меню',exact:true}).waitFor()
    assert.equal(await page.getByRole('link',{name:'Переписка',exact:true}).count(), 0)
    assert.equal(await page.locator('a[href="/cabinet/attention#attention-messages"]').count(), 0)
    await button('Поиск раздела').click()
    const search = page.getByRole('searchbox', {name:'Поиск раздела'})
    await search.fill('переписка')
    await page.getByRole('status').filter({hasText:'Раздел не найден'}).waitFor()
    assert.equal(await page.getByRole('link',{name:'Переписка',exact:true}).count(), 0)
    assert.equal(await page.locator('a[href="/cabinet/attention#attention-messages"]').count(), 0)
    await search.fill('Важное')
    await page.getByRole('link',{name:'Важное',exact:true}).waitFor()
    assert.deepEqual(calls, [])
    assert.deepEqual(errors, [])
    await page.close()
  } finally { await h.close() }
})

test('Отзыв права скрывает неразобранные при уже загруженной сводке, без новых запросов', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    const calls = []
    const {page, errors, button} = await prepare(h, 'inbox', 390, true, (url, body) => {
      calls.push(body)
      if (url.pathname === '/api/integrations/radist' && body?.action === 'inbox') return {threads:[]}
    })
    await button('Неразобранные · 3').waitFor()
    await page.evaluate(()=>window.limitRadist())
    await button('Неразобранные · 3').waitFor({state:'detached'})
    await page.getByText('Рабочие диалоги',{exact:true}).waitFor()
    assert.deepEqual(calls,[])
    await checkPage(page,errors,'radist-access-revoked')
  } finally { await h.close() }
})

test('Активный чат с выключенной историей не предлагает фиктивную загрузку', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const dark of [false,true]) {
      const actions = []
      const { page, errors, button } = await prepare(h, 'chat', 390, dark, (url, body) => {
        if (url.pathname === '/api/clients/client') return client
        if (url.pathname === '/api/clients') return [client]
        if (url.pathname === '/api/clients/client/messenger') return {conversations:[{...start,canLoadMore:false}],messages:[],defaultProvider:'radist',defaultConversationId:'new'}
        if (url.pathname !== '/api/integrations/radist') return
        actions.push(body)
        return {configured:true,sources:[{id:8,active:true,rules:{...rules,history:false}}],threads:[{id:'new',source:8,clientId:'client',active:true}]}
      })
      await page.getByText('Настройки рабочего чата',{exact:true}).click()
      await button('Пауза').waitFor()
      assert.equal(await button('Загрузить последние 20 сообщений').count(), 0)
      await page.getByText('Загрузка истории выключена в настройках аккаунта.',{exact:true}).waitFor()
      assert.deepEqual(actions, [null])
      await checkPage(page, errors, `radist-history-off-${dark}`)
      await page.close()
    }
  } finally { await h.close() }
})
