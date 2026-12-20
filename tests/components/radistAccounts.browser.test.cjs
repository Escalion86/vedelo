const assert = require('node:assert/strict')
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
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import {useMessengerSummaryQuery} from '@helpers/useMessengerSummary'
const store=createStore(), cache=new QueryClient(), user={_id:'owner',role:location.search==='?menu-user'?'user':'dev'}
store.set(loggedUserAtom,user)
store.set(siteSettingsAtom,{custom:{telegramBusinessEnabled:false,avitoEnabled:false,vkGroupEnabled:false}})
const Chat=chat('client').Children
const now=new Date()
function View(){
 const mode=location.search.slice(1)
 const [picker,setPicker]=useState(null)
 const [eventChat,setEventChat]=useState(null)
 window.selectClient=(callback,title,options)=>setPicker(clientSelect(callback,title,options))
 window.showEventChat=mode==='event-chat'?(...args)=>setEventChat(chat(...args)):undefined
 return <main className="cabinet-canvas" style={{padding:12,maxWidth:650,margin:'auto',height:'88dvh',display:'flex',flexDirection:'column'}}>
 {location.pathname==='/cabinet/attention'?<Attention/>:mode.startsWith('menu')?<SectionsContent/>:mode==='event-chat'?(eventChat?<eventChat.Children/>:<ClientChatButton clientId="client" avitoEventId="event-1" withTitle/>):mode==='chat'?<Chat/>:mode==='button'?<ClientChatButton clientId="client"/>:mode.startsWith('inbox')?<RadistInbox enabled count={3} focusThreadId={mode==='inbox-event'?'thread-2':undefined}>Рабочие диалоги</RadistInbox>:<SettingsView/>}
 {picker&&<section aria-label="Выбор клиента"><picker.Children closeModal={()=>setPicker(null)}/></section>}
 </main>
}
function Attention(){
 const {data}=useMessengerSummaryQuery()
 return <AttentionWorkspace now={now} failures={[]} counts={{radistEnabled:data?.radistEnabled}} notices={{messages:<div id="attention-messages"><RadistInbox enabled={data?.radistEnabled} count={data?.radistUnassignedCount}/></div>}}/>
}
function SettingsView(){return <Settings status={useRadistStatus(user)}/>}
createRoot(document.querySelector('#root')).render(<Provider store={store}><QueryClientProvider client={cache}><View/></QueryClientProvider></Provider>)`
const seams = {
  '@state/atoms': `import {atom} from 'jotai'; export const modalsFuncAtom=atom({client:{messenger:(...args)=>{window.opened=args;window.showEventChat?.(...args)},select:(...args)=>window.selectClient(...args)}})`,
  '@helpers/useSnackbar': 'const api={success(){},error(){},info(){}}; export default ()=>api',
  'next/link': 'export default ({prefetch,...props}) => <a {...props}/>',
  'next/navigation': 'export const useRouter=()=>({push:url=>location.assign(url)}),usePathname=()=>location.pathname,useSearchParams=()=>new URLSearchParams(location.search)',
  './WorkAgendaTools': 'export const useWorkAgenda=()=>({tasks:[],leads:[],payments:[],jobs:[],modals:{}})',
  '@helpers/useEventCreateMenu': 'export default ()=>({items:[]})',
  '@helpers/usePersonalItems': 'export const useOverdueTaskCount=()=>0',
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

async function checkPage(page, errors, name) {
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
  assert.deepEqual(errors, [])
  await capture(page, name)
}

async function prepare(h, mode, width, dark, handler) {
  const page = await h.browser.newPage({ viewport: { width, height: 900 } })
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', item => { if (item.type() === 'error' && !item.text().startsWith('Failed to load resource:')) errors.push(item.text()) })
  page.setDefaultTimeout(2500)
  await page.addInitScript(dark => document.addEventListener('DOMContentLoaded', () => document.body.classList.toggle('theme-dark', dark)), dark)
  await page.route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin !== h.origin) return route.abort()
    if (!url.pathname.startsWith('/api/')) return route.continue()
    const req = route.request(), body = req.postDataJSON()
    const data = handler(url, body, req.method())
    if (data?.error) return route.fulfill({ status: data.status || 409, json: { success: false, error: data.error } })
    if (data === undefined) { errors.push(url.pathname); return route.abort() }
    return route.fulfill({ json: { success: true, data } })
  })
  await page.goto(`${h.origin}?${mode}`)
  return { page, errors, button: name => page.getByRole('button', { name, exact: typeof name === 'string' }) }
}

const matrix = [320, 390, 1365].flatMap(width => [false, true].map(dark => [width, dark]))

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
      await page.getByText('Включён', { exact: true }).waitFor()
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
      await page.getByLabel('Ответить через').selectOption({ label: 'Начать · МАКС · Рабочий · Тестовый контакт · …1234' })
      const text = page.getByLabel('Написать клиенту')
      await text.fill('Первое сообщение')
      await checkPage(page, errors, `radist-chat-${width}-${dark}`)
      assert.deepEqual(attempts, [])
      await button('Отправить').click()
      await page.getByRole('alert').getByText(/Проверьте переписку/).waitFor()
      assert.equal(await text.inputValue(), 'Первое сообщение')
      assert.equal(attempts.length, 1)
      await button('Отправить').click()
      await page.waitForFunction(() => document.querySelector('select').value === 'radist:new')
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
    await button('Привязать чат').click()
    assert.deepEqual(calls, [])
    await page.getByLabel('Имя собеседника').fill('Собеседник')
    await button('Найти чаты').click()
    await button('Показать ещё чаты').click()
    await button('Собеседник').click()
    assert.equal(calls.length, 2)
    await button('Подтвердить привязку').click()
    await page.getByText('Действия чата', {exact:true}).click()
    await button('Пауза').click()
    await button('Снять с паузы').click()
    await button('Возобновить').click()
    await button('Загрузить последние 20 сообщений').click()
    await page.getByText('История обновлена.', {exact:true}).waitFor()
    await button('Личная переписка').click()
    await button('Пометить как личную').click()
    await page.getByText('Действия чата', {exact:true}).waitFor({state:'detached'})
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
      const sibling = { ...active, _id:'sibling', eventId:'event-2' }
      const wrongKind = { ...active, _id:'wrong-kind', kind:'vk_direct' }
      const row = (thread, _id, text, n, extras = {}) => ({ _id, provider:thread.provider, conversationId:thread._id, text,
        sentAt:new Date(Date.UTC(2026, 11, 1, 0, n)).toISOString(), direction:'incoming', unread:false, ...extras })
      const current = row(active, 'current', 'Входящее после переключения', 10, {unread:true})
      const initial = { conversations:[archive, active, sibling, wrongKind], defaultProvider:'avito', defaultConversationId:'archive', older:{avito:'archive-cursor',radist:'radist-cursor'}, messages:[
        row(archive, 'archive-now', 'Входящее до переключения', 9), current, row(sibling, 'sibling-now', 'Соседнее объявление', 12),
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
        if (event !== eventId) return
        if (!before) return replies.length ? {...initial,messages:[...initial.messages,sent]} : initial
        pages.push([provider,event,before])
        if (provider === 'avito') return { messages:[row(archive,'archive-old','Старая страница архива',1)], older:{} }
        if (provider === 'radist') return { messages:[before === 'radist-cursor' ? local : row(active,'radist-remote','Догруженная история Авито',2), row(sibling,'sibling-old','Старая страница соседа',0)], older:{} }
      })
      await button('Открыть чат Авито по заявке').click()
      assert.deepEqual(await page.evaluate(() => window.opened), ['client',{avitoEventId:eventId}])
      const select = page.getByLabel('Ответить через')
      const stream = page.getByRole('log', {name:'Переписка'})
      await stream.getByText(current.text, {exact:true}).waitFor()
      assert.equal(await select.inputValue(), 'radist:new')
      await stream.getByText('Входящее до переключения', {exact:true}).waitFor()
      if (!marks.length) await page.waitForRequest(req => req.method()==='PATCH' && req.postDataJSON()?.conversationId==='new')
      await select.selectOption('avito:archive')
      await page.getByText(/Это архив прямого подключения/).waitFor()
      assert.equal(await page.getByLabel('Написать клиенту').isDisabled(), true)
      await button('Обновить сообщения').click()
      await page.waitForFunction(() => !document.querySelector('[aria-label="Обновить сообщения"]').disabled)
      assert.equal(await select.inputValue(), 'avito:archive')
      await select.selectOption('radist:new')
      await button('Показать более ранние сообщения').click()
      await stream.getByText('Старая страница архива').waitFor()
      await stream.getByText(local.text).waitFor()
      assert.deepEqual(history, [])
      await button('Загрузить ещё').click()
      await stream.getByText('Догруженная история Авито').waitFor()
      await page.getByLabel('Написать клиенту').fill(sent.text)
      await button('Отправить').click()
      await stream.getByText(sent.text, {exact:true}).waitFor()
      await stream.getByText('принято к отправке', {exact:false}).waitFor()
      await stream.getByText('Старая страница архива').waitFor()
      await stream.getByText('Догруженная история Авито').waitFor()
      assert.deepEqual(await select.locator('option').evaluateAll(options => options.map(o => o.value)), ['avito:archive','radist:new'])
      assert.equal(await stream.getByText(/Соседнее объявление|Другой мессенджер|Совпавший идентификатор|Старая страница соседа/).count(), 0)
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

test('Меню: только Радист, переход к неразобранным через «Переписку»', runs, async () => {
  const h = await startHarness(entry, seams)
  try {
    for (const [width, dark] of matrix.filter(([width]) => width !== 320)) {
      const calls = []
      const { page, errors, button } = await prepare(h, 'menu', width, dark, (url, body) => {
        calls.push(url.pathname)
        if (url.pathname === '/api/clients/messenger-summary') return {hasChatIntegration:true,radistEnabled:true,radistUnassignedCount:1}
        if (url.pathname === '/api/integrations/radist' && body?.action === 'inbox') return {threads:[{id:'one',name:'Новый собеседник',kind:'avito',label:'Авито'}]}
      })
      await page.getByRole('link',{name:'Переписка',exact:true}).press('Enter')
      await page.waitForURL('**/cabinet/attention#attention-messages')
      await button('Неразобранные · 1').waitFor()
      assert.ok(calls.every(path => path === '/api/clients/messenger-summary'))
      await button('Неразобранные · 1').click()
      await page.getByText('Новый собеседник',{exact:true}).waitFor()
      await checkPage(page, errors, `radist-menu-${width}-${dark}`)
      await page.close()
    }
    const calls = []
    const {page} = await prepare(h, 'menu-user', 390, false, url => { calls.push(url.pathname) })
    await page.getByRole('heading', {name:'Меню',exact:true}).waitFor()
    assert.equal(await page.getByRole('link',{name:'Переписка',exact:true}).count(), 0)
    assert.deepEqual(calls, [])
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
      await page.getByText('Действия чата',{exact:true}).click()
      await button('Пауза').waitFor()
      assert.equal(await button('Загрузить последние 20 сообщений').count(), 0)
      await page.getByText('Загрузка истории выключена в настройках аккаунта.',{exact:true}).waitFor()
      assert.deepEqual(actions, [null])
      await checkPage(page, errors, `radist-history-off-${dark}`)
      await page.close()
    }
  } finally { await h.close() }
})
