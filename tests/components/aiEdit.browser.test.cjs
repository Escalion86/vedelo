const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const http = require('node:http')

// Один случайный номер на открытие помощника: не часть запроса к модели.
const seenDialogs = new Set()
function checkDialog(ids, count) {
  assert.equal(ids.length, count)
  assert.match(ids[0] || '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu)
  assert.equal(new Set(ids).size, 1)
  assert.ok(!seenDialogs.has(ids[0]))
  seenDialogs.add(ids[0])
}

let browser, server

test.before(async () => {
  const installed = (configured, fallback) => configured && require('node:fs').existsSync(configured) ? configured : fallback
  const esbuild = require(installed(process.env.ESBUILD_MODULE, '/home/escalion/projects/vedelo-qa-c911b02c/tools/mobile/node_modules/esbuild'))
  const { chromium } = require(installed(process.env.PLAYWRIGHT_MODULE, '/home/escalion/projects/vedelo-qa-c911b02c/reports/integration-deps/node_modules/playwright'))
  const mocks = {
    'next-auth/react': 'export const signOut=async()=>{},signIn=async()=>{};',
    'next/link': 'export default ({href,children,...props})=><a href={href} {...props}>{children}</a>;',
    '@components/YandexProfileSection': 'export default ()=>null;',
    '@components/InputImages': 'export default ()=>null;',
    '@helpers/usePersonalItems': 'export const useOverdueTaskCount=()=>0;export const useAgendaEvents=()=>({data:{data:[]}});export const usePersonalItems=()=>({data:[]});export const usePersonalMutation=()=>({mutateAsync:async arg=>{window.personalSaved=arg.fields;return {_id:"task"}}});export const personalError=()=>"";',
    '@state/atoms': 'import {atom} from "jotai"; export const modalsFuncAtom=atom({});export {default as modalsAtom} from "./state/atoms/modalsAtom";',
  '@state/atoms/loggedUserAtom': 'import {atom} from "jotai"; export default atom({_id:"user",role:"dev",createdAt:"2026-12-01T00:00:00Z"});',
    '@state/atoms/tariffsAtom': 'import {atom} from "jotai"; export default atom([]);',
    '@state/selectors/windowDimensionsTailwindSelector': 'import {atom} from "jotai"; export default atom(window.innerWidth<600?"phoneV":"desktop");',
    '@state/selectors/additionalEventsOverdueCountAtom': 'import {atom} from "jotai"; export const additionalEventsOverdueCountAtom=atom(0);',
    '@helpers/useSupportTickets': 'export const useSupportSummaryQuery=()=>({data:{data:{unreadCount:0}}});',
    '@helpers/tariffAccess': 'export const getUserTariffAccess=()=>({allowAi:true});',
    '@helpers/constants': 'export * from "./helpers/constants.js";',
    '@helpers/useSnackbar': 'const s={warning:(message)=>{window.aiNotice=message},error:(message)=>{window.aiNotice=message},success(){},info(){}};export default ()=>s;',
    '@helpers/useEventsQuery': 'const empty={data:[]};export const useEventQuery=(id)=>({data:id?window.fixtureEvent:null,isPending:false});export const useEventsQuery=()=>({data:empty});',
    '@helpers/useClientsQuery': 'const clients=[{_id:"client",firstName:"Анна",phone:79992222222}];export const useClientsQuery=()=>({data:clients});export const useClientQuery=(id)=>({data:clients.find(c=>c._id===id)});',
    '@helpers/useTransactionsQuery': 'const items=[];export const useTransactionsQuery=()=>({data:window.fixtureTransactions||items});export const useEventTransactionsQuery=useTransactionsQuery;export const useDeleteTransactionMutation=()=>({mutateAsync:async()=>{}});',
    'next/navigation': 'const router={refresh(){},prefetch(){},push(){}};export const useRouter=()=>router;export const usePathname=()=>"/cabinet/eventsUpcoming";',
    '@components/Tooltip': 'export default function Tooltip({children,title}){return <span title={title}>{children}</span>}',
  }
  const bundled = await esbuild.build({
    stdin: {
      contents: `
        import React from 'react'; import {createRoot} from 'react-dom/client';
        import {Provider,createStore} from 'jotai';
        import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
        import {bindQueryStore} from './state/queryCollectionBridge';
        import MobileBottomNav from './components/MobileBottomNav';
        import AiEditAssistant from './components/AiEditAssistant';
        import ProfileContent from './layouts/content/ProfileContent';
        import VoiceDraftButton from './components/VoiceDraftButton';
        import VoiceDraftOverlay from './components/VoiceDraftOverlay';
        import loggedUserAtom from '@state/atoms/loggedUserAtom';
        import CreateEventFab from './components/CreateEventFab';
        import eventFunc from './layouts/modals/modalsFunc/eventFunc';
        import {aiEventEditorOptions} from './helpers/aiEventEditor.mjs';
        import itemsFuncAtom from './state/atoms/itemsFuncAtom';
        import useEventCreateMenu from './helpers/useEventCreateMenu';
        function DesktopCreate(){const {items,draftModals}=useEventCreateMenu();return <><CreateEventFab items={items}/>{draftModals}</>}
        import ModalsPortal from './layouts/modals/ModalsPortal';
        import modalsAtom from './state/atoms/modalsAtom';
        import siteSettingsAtom from './state/atoms/siteSettingsAtom';
        import {modalsFuncAtom} from '@state/atoms';
        const store=createStore();
        const client=new QueryClient();
        bindQueryStore(store,client);
        window.fixtureEvent={_id:'event',clientId:'client',status:'active',eventDate:'2026-12-20T10:00:00Z',dateEnd:'2026-12-20T11:00:00Z',contractSum:30000,eventType:'Свадьба',description:'Исходное описание',servicesIds:[],additionalEvents:[],address:{}};
        const openEditor=(id,options)=>{store.set(siteSettingsAtom,current=>({...current,custom:{...current.custom,eventFormVariant:window.formVariant||'compact'}}));store.set(modalsAtom,current=>[...current,{id:crypto.randomUUID(),props:eventFunc(id,false,null,options)}]);};
        window.openEditor=openEditor;
        window.openTaskPlan=(patch)=>openEditor('event',aiEventEditorOptions({planId:'task-plan',eventId:'event',eventPatch:patch,steps:[]},window.fixtureEvent));
        window.openPastDateEditor=()=>openEditor(null,{initialEvent:{clientId:'client',status:'active',contractSum:5000,eventDate:'2025-10-15T12:00:00',dateEnd:'2025-10-15T13:00:00'}});
        window.openCommentEditor=()=>openEditor('event',{aiFilledFields:['description']});
        store.set(itemsFuncAtom,{user:{set:async()=>{}},event:{set:async(payload)=>{const res=await fetch('/api/events/'+payload._id,{method:'PUT',body:JSON.stringify(payload),headers:{'Content-Type':'application/json'}});return (await res.json()).data}}});
        store.set(siteSettingsAtom,{custom:{primaryEntityTerminology:new URLSearchParams(location.search).get('terms')||'orders'}});
        window.openAi=(id=null,mode='text',options={})=>store.set(modalsAtom,[{id:crypto.randomUUID(),props:{
          title:options.unified?'Создать / редактировать заказ':'Редактировать заказ с ИИ',Children:AiEditAssistant,frameless:mode==='voice',childrenProps:{eventId:id,mode,...options,standaloneVoice:mode==='voice'},
          onlyCloseButtonShow:true,crossActsAsDecline:false,closeButtonName:'Закрыть'}}]);
        store.set(modalsFuncAtom,{
          client:{add(_onSuccess,options){window.clientForm=options.initialClientDraft}},
          transaction:{add(id,options){window.transactionForm={id,...options.initialValues}}},
          event:{create(status,options){window.createdDraft={status,...options};if(window.renderCreatedDraft)openEditor(null,options)},edit(id,options){window.editedDraft={id,options};openEditor(id,options)},aiEdit:window.openAi},add(props){store.set(modalsAtom,current=>[...current,{id:crypto.randomUUID(),props}])},confirm:({onConfirm})=>onConfirm()});
        window.invalidated=[]
        const invalidate=client.invalidateQueries.bind(client)
        client.invalidateQueries=(options)=>{window.invalidated.push(options.queryKey[0]);return invalidate(options)}
        function Screen(){const [view,setView]=React.useState('assistant');window.showView=setView;window.changeAccount=()=>store.set(loggedUserAtom,{_id:'other',tenantId:'other-tenant',role:'dev'});return view==='profile'?<ProfileContent/>:view==='quick'?<VoiceDraftButton onDraft={()=>{window.quickDone=true}}/>:view==='overlay'?<VoiceDraftOverlay onClose={()=>setView('assistant')} onDraft={()=>{window.quickDone=true}}/>:<>
          <main style={{padding:24}}><h1>Заказы</h1><button onClick={()=>window.openAi('event')}>Изменить с ИИ</button></main>
          <MobileBottomNav/><DesktopCreate/><ModalsPortal/>
        </>}
        createRoot(document.getElementById('root')).render(<Provider store={store}><QueryClientProvider client={client}><Screen/></QueryClientProvider></Provider>);
      `, resolveDir: process.cwd(), loader: 'jsx',
    },
    bundle: true, write: false, outfile: path.join(require('node:os').tmpdir(), 'vedelo-ai-review.js'), format: 'iife', jsx: 'automatic', loader: { '.js': 'jsx' },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [{
      name: 'test-boundaries',
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) => {
          if (Object.hasOwn(mocks, args.path)) return { path: args.path, namespace: 'mock' }
          if (/^@(state|layouts|components|helpers)\//.test(args.path))
            return { path: path.resolve(args.path.slice(1) + (path.extname(args.path) ? '' : '.js')) }
        })
        build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({ contents: mocks[args.path], loader: 'jsx', resolveDir: process.cwd() }))
      },
    }],
  })
  const css = (await require('postcss')([require('@tailwindcss/postcss')()]).process(
    await fs.readFile('app/globals.css', 'utf8'), { from: path.resolve('app/globals.css') }
  )).css + (bundled.outputFiles.find(file=>file.path.endsWith('.css'))?.text || '')
  server = http.createServer((req, res) => {
    if (req.url === '/api/ai/diagnostics-consent') {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      return res.end(JSON.stringify({ available:true,status:'denied',version:'1',revision:'fixture',decidedAt:'2026-12-24T00:00:00Z',audioEligible:false,audioUntil:null }))
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html><head><meta charset="utf-8"><title>AI editor QA</title><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css} #root{height:100dvh;display:grid;grid-template-rows:1fr auto;grid-template-areas:"main" "bottomnav"}main{grid-area:main}</style></head><body><div id="root"></div><script>${bundled.outputFiles.find(file=>file.path.endsWith('.js')).text.replaceAll('</script','<\\/script')}</script></body></html>`)
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
  browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : { channel: 'msedge' }) })
})

test.after(async () => {
  await browser?.close()
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
})

const consentFixture = (patch = {}) => ({ available: true, status: 'unknown', version: '1', revision: 'r1', decidedAt: null, audioEligible: false, audioUntil: null, ...patch })
const consentUrl = '**/api/ai/diagnostics-consent'
async function saveConsentScreen(page, name) {
  if (!process.env.QA_SCREENSHOT_DIR) return
  const dir = process.env.QA_SCREENSHOT_DIR
  await fs.mkdir(dir, { recursive: true })
  await page.screenshot({ path: path.join(dir, `web-consent-${name}.png`), fullPage: true })
  const html = await page.evaluate(() => {
    const clone = document.documentElement.cloneNode(true)
    clone.querySelectorAll('script,style,link[rel="stylesheet"]').forEach(node => node.remove())
    const style = document.createElement('style')
    style.textContent = Array.from(document.styleSheets).flatMap(sheet => {
      try { return Array.from(sheet.cssRules, rule => rule.cssText) } catch { return [] }
    }).join('\n')
    clone.querySelector('head').append(style)
    return '<!doctype html>' + clone.outerHTML
  })
  await fs.writeFile(path.join(dir, `web-consent-${name}.html`), html)
  console.log('Снимки согласия:', dir)
}
function mockMicrophone(page) {
  return page.addInitScript(() => {
    window.microphoneCalls = 0
    window.AudioContext = window.webkitAudioContext = undefined
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => {
      window.microphoneCalls++
      return { getTracks: () => [{ stop() {} }] }
    } } })
    window.MediaRecorder = class {
      static isTypeSupported() { return true }
      start() { this.state = 'recording' }
      stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['fixture'], { type: 'audio/webm' }) }); this.onstop?.() }
    }
  })
}

async function checkConsentContrast(locator) {
  const ratios = await locator.evaluate(root => {
    const rgba = text => (text.match(/[\d.]+/g) || []).map(Number)
    const blend = (front, back) => front.slice(0, 3).map((v, i) => v * (front[3] ?? 1) + back[i] * (1 - (front[3] ?? 1)))
    const background = el => {
      const stack = []; for (let node = el; node; node = node.parentElement) stack.unshift(rgba(getComputedStyle(node).backgroundColor))
      return stack.reduce((back, front) => blend(front, back), [255, 255, 255])
    }
    const luminance = color => color.slice(0, 3).map(v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
    return Array.from(root.querySelectorAll('h2,p,button:not(:disabled)')).filter(el => el.getClientRects().length).map(el => {
      const bg = background(el), fg = blend(rgba(getComputedStyle(el).color), bg)
      const a = luminance(bg), b = luminance(fg)
      return { text: el.textContent, ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) }
    })
  })
  for (const result of ratios) assert.ok(result.ratio >= 4.5, JSON.stringify(result))
}

test('Согласие: реальные входы ждут выбор, отказ не мешает, клавиатура и обе темы', { timeout: 120000 }, async () => {
  for (const width of [320, 390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    page.setDefaultTimeout(4500)
    const writes = [], requests = [], errors = []
    let state = consentFixture()
    page.on('pageerror', e => errors.push(e.message))
    try {
      await mockMicrophone(page)
      await page.route(consentUrl, async route => {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON(); writes.push(body)
          state = consentFixture({ status: body.action === 'allow' ? 'allowed' : 'denied', revision: 'r2', decidedAt: '2026-12-24T00:00:00Z' })
        }
        await route.fulfill({ json: state })
      })
      await page.route('**/api/events/ai-edit', route => { requests.push(route.request().postDataJSON()); return route.fulfill({ json: { intent: 'question', question: 'Готово' } }) })
      await page.goto(`http://127.0.0.1:${server.address().port}/`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      assert.deepEqual(writes, [])
      assert.equal(await page.getByText('Разрешить сохранение диалогов?', { exact: true }).count(), 0)
      await page.evaluate(dark => { document.body.classList.toggle('theme-dark', dark); window.openAi('event') }, dark)
      const dialog = page.getByRole('dialog', { name: 'Разрешить сохранение диалогов?', exact: true })
      await dialog.waitFor()
      const deny = dialog.getByRole('button', { name: 'Не разрешать', exact: true })
      const allow = dialog.getByRole('button', { name: 'Разрешить', exact: true })
      await page.waitForFunction(() => document.activeElement?.textContent === 'Не разрешать')
      assert.deepEqual(requests, [])
      assert.equal(await page.evaluate(() => window.microphoneCalls), 0)
      for (const button of [deny, allow]) {
        const box = await button.boundingBox(); assert.ok(box.height >= 44 && box.width >= 44)
        assert.equal(await button.evaluate(el => getComputedStyle(el).cursor), 'pointer')
      }
      assert.deepEqual(await deny.evaluate(el => ({ color: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor })), await allow.evaluate(el => ({ color: getComputedStyle(el).color, bg: getComputedStyle(el).backgroundColor })))
      await deny.press('Shift+Tab'); assert.equal(await allow.evaluate(el => document.activeElement === el), true)
      await allow.press('Tab'); assert.equal(await deny.evaluate(el => document.activeElement === el), true)
      await checkConsentContrast(dialog)
      await saveConsentScreen(page, `request-${width}-${dark ? 'dark' : 'light'}`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      await deny.click()
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(writes, [{ action: 'deny', version: '1', revision: 'r1' }])
      const text = page.getByRole('textbox').first()
      await text.fill('Проверочный запрос')
      await page.getByRole('button', { name: 'Подготовить изменения ИИ', exact: true }).click()
      await page.getByText('Готово', { exact: true }).waitFor()
      assert.equal(requests.length, 1)
      assert.equal(requests[0].text, 'Проверочный запрос')
      await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
      await page.getByRole('textbox').waitFor({ state: 'hidden' })
      const outside = page.getByRole('button', { name: 'Изменить с ИИ', exact: true })
      await outside.focus(); await outside.press('Tab')
      assert.equal(await outside.evaluate(el => document.activeElement === el), false)
      await page.evaluate(() => window.openAi('event'))
      await page.getByRole('textbox').waitFor()
      assert.equal(await dialog.count(), 0)
      assert.equal(writes.length, 1)
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
})

test('Согласие: быстрый голос и оверлей не открывают микрофон до выбора, Escape отменяет', { timeout: 60000 }, async () => {
  for (const view of ['quick', 'overlay', 'voice']) {
    const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
    page.setDefaultTimeout(4500)
    const posts = []
    try {
      await mockMicrophone(page)
      await page.route(consentUrl, route => {
        if (route.request().method() === 'POST') posts.push(route.request().postDataJSON())
        return route.fulfill({ json: consentFixture({ status: posts.length ? 'allowed' : 'unknown' }) })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(view => view === 'voice' ? window.openAi(null, 'voice', { unified: true }) : window.showView(view), view)
      if (view === 'quick') await page.getByRole('button', { name: 'Голосовой ввод ИИ', exact: true }).click()
      const dialog = page.getByRole('dialog', { name: 'Разрешить сохранение диалогов?', exact: true })
      await dialog.waitFor()
      assert.equal(await page.evaluate(() => window.microphoneCalls), 0)
      await dialog.getByRole('button', { name: 'Не разрешать', exact: true }).press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      assert.deepEqual(posts, [])
      assert.equal(await page.evaluate(() => window.microphoneCalls), 0)
      // Повторное открытие: явное разрешение запускает только одну запись.
      await page.reload(); await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(view => view === 'voice' ? window.openAi(null, 'voice', { unified: true }) : window.showView(view), view)
      if (view === 'quick') await page.getByRole('button', { name: 'Голосовой ввод ИИ', exact: true }).click()
      await dialog.getByRole('button', { name: 'Разрешить', exact: true }).click()
      await page.waitForFunction(() => window.microphoneCalls === 1)
      assert.deepEqual(posts, [{ action: 'allow', version: '1', revision: 'r1' }])
    } finally { await page.close() }
  }
})

test('Согласие: профиль меняет выбор, удаляет отдельно историю и звук только выделенной пары', { timeout: 120000 }, async () => {
  for (const width of [320, 390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 900 } })
    page.setDefaultTimeout(5000)
    const writes = [], errors = []
    let state = consentFixture({ status: 'allowed', audioEligible: true, decidedAt: '2026-12-24T00:00:00Z' })
    page.on('pageerror', e => errors.push(e.message))
    try {
      await page.route(consentUrl, route => {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON(); writes.push(body)
          assert.deepEqual(Object.keys(body).sort(), ['action', 'revision', 'version'])
          assert.equal(body.revision, state.revision)
          state = { ...state, revision: `r${writes.length + 1}`, status: body.action === 'allow' ? 'allowed' : body.action === 'deny' ? 'denied' : state.status,
            audioUntil: body.action === 'audio-on' ? '2099-12-25T00:00:00Z' : ['deny','audio-off'].includes(body.action) ? null : state.audioUntil }
        }
        return route.fulfill({ json: state })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(dark => { document.body.classList.toggle('theme-dark', dark); window.showView('profile') }, dark)
      await page.getByRole('button', { name: /Конфиденциальность ИИ/ }).click()
      const click = name => page.getByRole('button', { name, exact: true }).click()
      await page.getByText('Сохранение диалогов разрешено', { exact: true }).waitFor()
      await saveConsentScreen(page, `profile-${width}-${dark ? 'dark' : 'light'}`)
      const region = page.getByRole('region', { name: 'Настройки конфиденциальности ИИ' })
      await checkConsentContrast(region)
      for (const button of await region.getByRole('button').all()) assert.ok((await button.boundingBox()).height >= 44)
      await click('Удалить сохранённые диалоги')
      assert.equal(writes.length, 0)
      await page.getByRole('dialog', { name: 'Удалить сохранённые диалоги?' }).getByRole('button', { name: 'Удалить', exact: true }).click()
      await page.getByText('Диалоги удалены; дальнейшее сохранение не изменено', { exact: true }).waitFor()
      assert.equal(state.status, 'allowed')
      await click('Разрешить аудио на 24 часа')
      await page.getByText(/Аудио разрешено до/).waitFor()
      await click('Отключить и удалить звук')
      await page.getByText('Аудио отключено и удалено', { exact: true }).waitFor()
      await click('Не разрешать и удалить данные')
      await page.getByText('Сохранение диалогов запрещено', { exact: true }).waitFor()
      await click('Разрешить сохранение диалогов')
      await page.getByText('Сохранение диалогов разрешено', { exact: true }).waitFor()
      assert.deepEqual(writes.map(item => item.action), ['clear', 'audio-on', 'audio-off', 'deny', 'allow'])
      state = consentFixture({ status: 'allowed', audioEligible: false })
      await page.evaluate(() => window.changeAccount())
      await page.getByText('Сохранение диалогов разрешено', { exact: true }).waitFor()
      assert.equal(await page.getByRole('button', { name: 'Разрешить аудио на 24 часа' }).count(), 0)
      assert.equal(await page.getByText('Аудио на 24 часа', { exact: true }).count(), 0)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
})

test('Согласие: старый сервер, выключение, отказ сети и таймаут не блокируют помощник', { timeout: 60000 }, async () => {
  for (const scenario of ['old', 'invalid', 'off', 'denied', 'allowed', 'timeout', 'post-error', 'post-timeout']) {
    const page = await browser.newPage()
    page.setDefaultTimeout(6000)
    const writes = [], requests = []
    try {
      await page.route(consentUrl, async route => {
        const post = route.request().method() === 'POST'
        if (post) writes.push(route.request().postDataJSON())
        if (scenario === 'timeout' || (post && scenario === 'post-timeout')) return
        if (scenario === 'old') return route.fulfill({ status: 404, json: {} })
        if (post && scenario === 'post-error') return route.fulfill({ status: 503, json: {} })
        return route.fulfill({ json: scenario === 'invalid' ? {} : consentFixture({ available: scenario !== 'off', status: ['denied','allowed'].includes(scenario) ? scenario : 'unknown' }) })
      })
      await page.route('**/api/events/ai-edit', route => { requests.push(route.request().postDataJSON()); return route.fulfill({ json: { question: 'Работает', intent: 'question' } }) })
      await page.goto(`http://127.0.0.1:${server.address().port}/`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(() => window.openAi('event'))
      if (scenario.startsWith('post-')) {
        await page.getByRole('button', { name: 'Не разрешать', exact: true }).click()
        await page.getByText(/Сохранение не подтверждено/).waitFor()
      }
      const text = page.getByRole('textbox').first()
      await text.fill('Не потерять текст')
      assert.equal(await page.getByRole('dialog', { name: 'Разрешить сохранение диалогов?', exact: true }).count(), 0)
      await page.getByRole('button', { name: 'Подготовить изменения ИИ', exact: true }).dblclick()
      await page.getByText('Работает', { exact: true }).waitFor()
      assert.equal(requests.length, 1)
      assert.equal(await text.inputValue(), 'Не потерять текст')
      assert.equal(writes.length, scenario.startsWith('post-') ? 1 : 0)
    } finally { await page.close() }
  }
})

test('Согласие: конфликт обновляет revision без повтора, смена аккаунта отбрасывает поздний ответ', { timeout: 45000 }, async () => {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  let state = consentFixture(), gets = 0, release
  const writes = []
  try {
    await mockMicrophone(page)
    await page.route(consentUrl, async route => {
      if (route.request().method() === 'GET') { gets++; return route.fulfill({ json: state }) }
      writes.push(route.request().postDataJSON())
      if (writes.length === 1) { state = consentFixture({ revision: 'r2' }); return route.fulfill({ status: 409, json: {} }) }
      await new Promise(resolve => { release = resolve })
      await route.fulfill({ json: consentFixture({ status: 'allowed' }) }).catch(() => {})
    })
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.getByRole('heading', { name: 'Заказы' }).waitFor()
    await page.evaluate(() => window.openAi(null, 'voice', { unified: true }))
    const allow = page.getByRole('button', { name: 'Разрешить', exact: true })
    await allow.click()
    await page.getByText(/Настройка изменилась/).waitFor()
    assert.equal(gets, 2); assert.equal(writes.length, 1)
    assert.equal(await page.evaluate(() => window.microphoneCalls), 0)
    await allow.click()
    while (!release) await new Promise(resolve => setTimeout(resolve, 10))
    state = consentFixture({ revision: 'other-account' })
    await page.evaluate(() => window.changeAccount())
    await page.waitForFunction(() => document.activeElement?.textContent === 'Не разрешать')
    release()
    await page.waitForTimeout(100)
    assert.equal(await page.evaluate(() => window.microphoneCalls), 0)
    assert.equal(await page.getByRole('dialog', { name: 'Разрешить сохранение диалогов?', exact: true }).isVisible(), true)
    assert.deepEqual(writes, [{ action: 'allow', version: '1', revision: 'r1' }, { action: 'allow', version: '1', revision: 'r2' }])
  } finally { release?.(); await page.close() }
})

test('Согласие: профиль не выдаёт сбой за успех, при available=false остаются отзыв и удаление', { timeout: 45000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 900 } })
  page.setDefaultTimeout(5000)
  let state = consentFixture({ available: false, status: 'allowed', audioEligible: true, audioUntil: '2099-12-25T00:00:00Z' }), conflict = true, gets = 0
  const writes = []
  try {
    await page.route(consentUrl, route => {
      if (route.request().method() === 'GET') { gets++; return route.fulfill({ json: state }) }
      writes.push(route.request().postDataJSON())
      if (conflict) { conflict = false; state = { ...state, revision: 'r2' }; return route.fulfill({ status: 409, json: {} }) }
      return route.fulfill({ status: 503, json: {} })
    })
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.getByRole('heading', { name: 'Заказы' }).waitFor()
    await page.evaluate(() => window.showView('profile'))
    await page.getByRole('button', { name: /Конфиденциальность ИИ/ }).click()
    const region = page.getByRole('region', { name: 'Настройки конфиденциальности ИИ' })
    await region.getByText('Сохранение диалогов разрешено', { exact: true }).waitFor()
    for (const name of ['Разрешить сохранение диалогов', 'Разрешить аудио на 24 часа']) assert.equal(await region.getByRole('button', { name, exact: true }).isDisabled(), true)
    await region.getByRole('button', { name: 'Не разрешать и удалить данные', exact: true }).click()
    await region.getByRole('alert').getByText(/Настройка изменилась/).waitFor()
    assert.equal(gets, 2); assert.equal(writes.length, 1)
    await region.getByRole('button', { name: 'Не разрешать и удалить данные', exact: true }).click()
    await region.getByRole('alert').getByText(/Изменение не подтверждено/).waitFor()
    assert.equal(writes.at(-1).revision, 'r2')
    assert.equal(await region.getByText('Сохранение диалогов разрешено', { exact: true }).isVisible(), true)
    await region.getByRole('button', { name: 'Отключить и удалить звук', exact: true }).click()
    await region.getByRole('alert').getByText(/Изменение не подтверждено/).waitFor()
    assert.equal(await page.getByText('Аудио отключено и удалено', { exact: true }).count(), 0)
    await region.getByRole('button', { name: 'Удалить сохранённые диалоги', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Удалить сохранённые диалоги?' })
    await dialog.getByRole('button', { name: 'Отмена', exact: true }).press('Escape')
    assert.equal(writes.length, 3)
    await region.getByRole('button', { name: 'Удалить сохранённые диалоги', exact: true }).click()
    await dialog.getByRole('button', { name: 'Удалить', exact: true }).click()
    await region.getByRole('alert').getByText(/Изменение не подтверждено/).waitFor()
    assert.equal(await page.getByText('Диалоги удалены; дальнейшее сохранение не изменено', { exact: true }).count(), 0)
    assert.deepEqual(writes.map(item => item.action), ['deny','deny','audio-off','clear'])
  } finally { await page.close() }
})

test('Согласие: быстрый голос закрывает поздний микрофон после смены аккаунта', { timeout: 20000 }, async () => {
  const page = await browser.newPage()
  page.setDefaultTimeout(5000)
  try {
    await page.addInitScript(() => {
      window.recordings = 0; window.stops = 0
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: () => new Promise(resolve => {
        window.releaseMicrophone = () => resolve({ getTracks: () => [{ stop() { window.stops++ } }] })
      }) } })
      window.MediaRecorder = class {
        static isTypeSupported() { return true }
        start() { window.recordings++; this.state = 'recording' }
        stop() { this.state = 'inactive'; this.onstop?.() }
      }
    })
    await page.goto(`http://127.0.0.1:${server.address().port}/`)
    await page.getByRole('heading', { name: 'Заказы' }).waitFor()
    await page.evaluate(() => window.showView('quick'))
    await page.getByRole('button', { name: 'Голосовой ввод ИИ', exact: true }).click()
    await page.waitForFunction(() => !!window.releaseMicrophone)
    await page.evaluate(() => { window.changeAccount(); window.showView('profile') })
    await page.getByRole('button', { name: /Конфиденциальность ИИ/ }).waitFor()
    await page.evaluate(() => window.releaseMicrophone())
    await page.waitForFunction(() => window.stops === 1)
    assert.equal(await page.evaluate(() => window.recordings), 0)
  } finally { await page.close() }
})

test('Отдельное создание открывает свою форму, задача сохраняется только по подтверждению', { timeout: 90000 }, async () => {
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    try {
      const drafts = [
        { entity: 'client', fields: { firstName: 'Анна' } },
        { entity: 'transaction', fields: { type: 'expense', amount: 4000, paymentMethod: 'cash', category: 'travel', date: '2026-12-18T13:00:00Z' } },
        { entity: 'personalItem', fields: { kind: 'task', title: 'Купить батарейки', description: 'Для микрофона', startAt: null, endAt: null, remindAt: null } },
      ]
      let n = 0
      await page.route('**/api/events/ai-edit', route => route.fulfill({ json: { intent: 'record', recordDraft: drafts[n++] } }))
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(dark => document.body.classList.toggle('theme-dark', dark), dark)
      for (const text of ['Создай клиента Анна', 'Внеси расход', 'Напомни купить батарейки']) {
        await page.evaluate(() => window.openAi(null, 'text', { unified: true }))
        await page.getByRole('textbox').fill(text)
        await page.getByRole('button', { name: 'Разобрать запрос ИИ' }).click()
        if (text.startsWith('Создай')) await page.waitForFunction(() => window.clientForm?.firstName === 'Анна')
        if (text.startsWith('Внеси')) await page.waitForFunction(() => window.transactionForm?.amount === 4000)
      }
      await page.getByPlaceholder('Например, отправить смету').waitFor()
      assert.equal(await page.getByPlaceholder('Например, отправить смету').inputValue(), 'Купить батарейки')
      assert.equal(await page.evaluate(() => !!(window.personalSaved || window.createdDraft)), false)
      await page.getByRole('button', { name: 'Сохранить', exact: true }).click()
      await page.waitForFunction(() => window.personalSaved?.title === 'Купить батарейки')
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
})

test('ИИ: метки клиента, дат и Задач без свечения, независимые правки строк', { timeout: 120000 }, async () => {
  for (const width of [320, 390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    try {
      await page.route('**/api/google-calendar/status', route => route.fulfill({ json: { success: true, data: { connected: false } } }))
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(dark => {
        document.body.classList.toggle('theme-dark', dark)
        window.openEditor(null, {
          initialEvent: { status: 'draft', clientId: 'client', eventDate: '2099-12-30T12:00:00Z', additionalEvents: [
            { title: 'Отправить смету', date: null }, { title: 'Уточнить площадку', date: null }, { title: 'Заказать реквизит', date: null },
          ] }, aiFilledFields: ['clientId', 'eventDate', 'additionalEvents'],
        })
      }, dark)
      const clientLabel = page.locator('[data-primary-client] > .input-label')
      await clientLabel.waitFor()
      assert.equal(await clientLabel.locator('.ai-badge').isVisible(), true, 'Метка клиента должна быть в видимой подписи')
      const section = name => page.locator('details').filter({ has: page.locator('summary', { hasText: name }) })
      const dates = section('Дата и время')
      const tasks = section('Задачи и события')
      for (const target of [dates, tasks]) {
        assert.equal(await target.evaluate(el => el.open), false)
        assert.equal(await target.locator('summary .ai-badge').isVisible(), true)
        assert.equal(await target.getAttribute('data-ai-filled'), 'true')
      }
      assert.equal(await section('Место проведения').getAttribute('data-ai-filled'), null)
      const helpGeometry = async () => tasks.locator('summary').evaluate(el => {
        const arrow = el.querySelector('.compact-event-chevron').getBoundingClientRect()
        const help = el.parentElement.nextElementSibling.querySelector('button').getBoundingClientRect()
        return { arrow: arrow.right, help: help.right, separate: help.right <= arrow.left }
      })
      const before = await helpGeometry()
      assert.equal(before.separate, true)
      await tasks.locator('summary').click()
      const row = title => tasks.locator('.rounded-xl').filter({ has: page.getByText(title, { exact: false }) })
      const first = row('Отправить смету'), second = row('Уточнить площадку'), third = row('Заказать реквизит')
      for (const target of [first, second, third]) assert.equal(await target.locator('.ai-badge').isVisible(), true)
      await tasks.locator('summary').click()
      await tasks.locator('summary').press('Enter')
      assert.equal(await tasks.locator('[data-ai-filled="true"]').count(), 3)
      assert.equal(await page.locator('.ai-field-highlight, .compact-event-section--ai-highlighted').count(), 0)
      assert.equal(await tasks.locator('summary').evaluate(el => getComputedStyle(el).boxShadow), 'none')
      assert.equal(await page.locator('.ai-filled-hint').evaluate(el => {
        const css = getComputedStyle(el)
        return css.boxShadow === 'none' && css.backgroundColor === 'rgba(0, 0, 0, 0)'
      }), true)
      const edit = async target => target.getByRole('button', { name: 'Редактировать задачу', exact: true }).click()
      await edit(first)
      await page.getByRole('button', { name: 'Отмена', exact: true }).last().click()
      assert.equal(await first.locator('.ai-badge').count(), 1)
      await edit(first)
      await page.getByRole('button', { name: 'Сохранить', exact: true }).last().click()
      assert.equal(await first.locator('.ai-badge').count(), 1, 'Подтверждение без изменений не снимает метку')
      await tasks.getByRole('button', { name: 'Добавить задачу/событие', exact: true }).click()
      await page.getByPlaceholder('Например, отправить смету').fill('Ручная задача')
      await page.getByRole('button', { name: 'Сохранить', exact: true }).last().click()
      assert.equal(await row('Ручная задача').locator('.ai-badge').count(), 0)
      assert.equal(await tasks.locator('[data-ai-filled="true"]').count(), 3)
      await edit(first)
      await page.getByPlaceholder('Например, отправить смету').fill('Отправить новую смету')
      await page.getByRole('button', { name: 'Сохранить', exact: true }).last().click()
      assert.equal(await row('Отправить новую смету').locator('.ai-badge').count(), 0)
      assert.equal(await second.locator('.ai-badge').count(), 1)
      await row('Отправить новую смету').getByRole('button', { name: 'Удалить задачу', exact: true }).click()
      assert.equal(await second.locator('.ai-badge').count(), 1, 'Удаление соседней строки не сдвигает метки')
      await second.getByRole('button', { name: 'Отметить как выполнено', exact: true }).click()
      assert.equal(await third.locator('.ai-badge').count(), 1)
      await tasks.getByRole('checkbox', { name: 'Показывать выполненные', exact: true }).check()
      assert.equal(await second.locator('.ai-badge').count(), 0)
      await second.getByRole('button', { name: 'Отметить как не выполнено', exact: true }).click()
      assert.equal(await second.locator('.ai-badge').count(), 0)
      assert.equal(await third.locator('.ai-badge').count(), 1)
      await third.getByRole('button', { name: 'Удалить задачу', exact: true }).click()
      assert.equal(await tasks.getAttribute('data-ai-filled'), null)
      assert.equal(await tasks.locator('.ai-badge').count(), 0)
      assert.equal(await clientLabel.locator('.ai-badge').count(), 1)
      assert.equal(await dates.getAttribute('data-ai-filled'), 'true')
      const after = await helpGeometry()
      assert.equal(after.separate, true)
      assert.equal(after.arrow, before.arrow)
      assert.equal(after.help, before.help)
      await dates.locator('summary').click()
      assert.equal(await dates.locator('.input-label .ai-badge').count(), 1)
      assert.equal(await dates.locator('.input-label').filter({ hasText: 'Окончание' }).locator('.ai-badge').count(), 0)
      await tasks.locator('summary').click()
      await tasks.locator('summary').press('Enter')
      assert.equal(await row('Ручная задача').isVisible(), true)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
})

test('ИИ: метки полного плана задач не помечают старые строки, пустые и ручные списки', { timeout: 90000 }, async () => {
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    page.setDefaultTimeout(5000)
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(dark => {
        document.body.classList.toggle('theme-dark', dark)
        window.fixtureEvent.additionalEvents = [{ _id: 'old', title: 'Старая задача' }, { _id: 'changed', title: 'Прежний текст' }]
        window.openTaskPlan({ additionalEvents: [
          { _id: 'old', title: 'Старая задача', kind: 'task', description: '', date: null, done: false },
          { _id: 'changed', title: 'Изменено ИИ' }, { title: 'Новая задача ИИ' },
        ] })
      }, dark)
      const tasks = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Задачи и события' }) })
      await tasks.locator('summary').waitFor()
      assert.equal(await tasks.locator('summary .ai-badge').count(), 1)
      await tasks.locator('summary').click()
      const row = text => tasks.locator('.rounded-xl').filter({ hasText: text })
      assert.equal(await row('Старая задача').locator('.ai-badge').count(), 0)
      for (const text of ['Изменено ИИ', 'Новая задача ИИ']) assert.equal(await row(text).locator('.ai-badge').count(), 1)
      await row('Изменено ИИ').getByRole('button', { name: 'Удалить задачу', exact: true }).click()
      assert.equal(await row('Новая задача ИИ').locator('.ai-badge').count(), 1)
      await row('Новая задача ИИ').getByRole('button', { name: 'Удалить задачу', exact: true }).click()
      assert.equal(await tasks.getAttribute('data-ai-filled'), null)
      assert.equal(await page.locator('.ai-filled-hint').count(), 0)
      await page.reload()
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(() => window.openEditor(null, { initialEvent: { status: 'draft', additionalEvents: [] }, aiFilledFields: ['additionalEvents'] }))
      await tasks.locator('summary').waitFor()
      assert.equal(await tasks.locator('.ai-badge').count(), 0)
      assert.equal(await page.locator('.ai-filled-hint').count(), 0)
      await page.reload()
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(() => window.openEditor(null, { initialEvent: { status: 'draft', additionalEvents: [{ title: 'Ручная' }] } }))
      await tasks.locator('summary').waitFor()
      assert.equal(await tasks.locator('.ai-badge').count(), 0)
    } finally { await page.close() }
  }
})

test('ИИ: метки нескольких полей обеих форм снимаются без потери фокуса и соседних значений', { timeout: 90000 }, async () => {
  for (const variant of ['compact', 'classic']) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width: variant === 'compact' ? 390 : 1365, height: 850 } })
    page.setDefaultTimeout(5000)
    try {
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(({ variant, dark }) => {
        document.body.classList.toggle('theme-dark', dark)
        window.formVariant = variant
        window.fixtureEvent.additionalEvents = [{ title: 'Проверить подсказку' }]
        window.openEditor('event', {
          aiFilledFields: ['description', 'eventType', 'eventDate', 'dateEnd', 'additionalEvents'],
        })
      }, { variant, dark })
      if (variant === 'compact') await page.locator('summary').filter({ hasText: 'Другие детали' }).click()
      const comment = page.getByRole('textbox', { name: 'Комментарий', exact: true })
      await comment.waitFor()
      const field = comment.locator('xpath=ancestor::div[@data-ai-filled="true"][1]')
      assert.equal(await field.locator('.input-label .ai-badge').count(), 1)
      await comment.evaluate(el => { window.originalCommentField = el })
      await comment.fill('Проверено вручную')
      assert.equal(await comment.evaluate(el => el === window.originalCommentField && el === document.activeElement), true)
      await comment.press('End')
      await comment.press('!')
      assert.equal(await comment.inputValue(), 'Проверено вручную!')
      if (variant === 'compact') {
        await page.locator('summary').filter({ hasText: 'Свадьба' }).click()
        await page.locator('summary').filter({ hasText: 'Дата и время' }).click()
      }
      const labels = page.locator('.input-label')
      for (const text of [variant === 'compact' ? 'Начало' : 'Дата начала', variant === 'compact' ? 'Окончание' : 'Дата окончания', 'Тип заказа']) {
        assert.equal(await labels.filter({ hasText: text }).locator('.ai-badge').count(), 1)
      }
      assert.equal(await page.locator('.ai-field-highlight, .compact-event-section--ai-highlighted').count(), 0)
      if (variant === 'classic') await page.getByRole('tab', { name: 'Клиент и Контакты', exact: true }).click()
      const taskHelp = page.getByRole('button', { name: 'Подсказка: Задачи и события', exact: true })
      await taskHelp.waitFor()
      assert.equal(await page.getByRole('button', { name: /Подсказка: \[object Object\]/ }).count(), 0)
      const taskLabel = variant === 'classic'
        ? page.locator('.input-label').filter({ hasText: 'Задачи и события' })
        : page.locator('summary').filter({ hasText: 'Задачи и события' })
      const badge = taskLabel.locator('.ai-badge')
      assert.equal(await badge.isVisible(), true)
      const badgeBox = await badge.boundingBox(), helpBox = await taskHelp.boundingBox()
      assert.ok(badgeBox.x + badgeBox.width <= helpBox.x || helpBox.x + helpBox.width <= badgeBox.x)
      await taskHelp.click()
      assert.equal(await taskHelp.getAttribute('aria-expanded'), 'true')
      await taskHelp.press('Escape')
      assert.equal(await taskHelp.getAttribute('aria-expanded'), 'false')
    } finally { await page.close() }
  }
})

test('Комментарий в других деталях сохраняет текст и снимает подсветку ИИ после правки', { timeout: 90000 }, async () => {
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => {
      if (['error', 'warning'].includes(message.type())) errors.push(message.text())
    })
    try {
      let saved
      await page.route('**/api/events/event', async route => {
        saved = route.request().postDataJSON()
        await route.fulfill({ json: { data: saved } })
      })
      const url = `http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`
      await page.goto(url)
      assert.equal(page.url(), url)
      assert.equal(await page.title(), 'AI editor QA')
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(dark => {
        document.body.classList.toggle('theme-dark', dark)
        window.openCommentEditor()
      }, dark)
      const details = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Другие детали' }) })
      const summary = details.locator('summary').first()
      await summary.waitFor()
      assert.equal(await details.getAttribute('data-ai-filled'), 'true')
      assert.equal(await page.locator('details[data-ai-filled="true"]').count(), 1)
      await summary.click()
      const comment = details.getByRole('textbox', { name: 'Комментарий', exact: true })
      assert.equal(await comment.inputValue(), 'Исходное описание')
      await comment.fill('Приехать за полчаса')
      assert.equal(await details.getAttribute('data-ai-filled'), null)
      await summary.click()
      await summary.press('Enter')
      assert.equal(await comment.inputValue(), 'Приехать за полчаса')
      await comment.focus()
      assert.equal(await comment.evaluate(el => {
        const bounds = el.getBoundingClientRect()
        return bounds.left >= 0 && bounds.right <= innerWidth && el === document.activeElement
      }), true)
      assert.equal(await page.locator('nextjs-portal, vite-error-overlay').count(), 0)
      if (process.env.QA_SCREENSHOT_DIR) await page.screenshot({
        path: path.join(process.env.QA_SCREENSHOT_DIR, `comment-${width}-${dark ? 'dark' : 'light'}.png`),
      })
      const apply = page.getByRole('button', { name: 'Сохранить', exact: true })
      await apply.click()
      await apply.waitFor({ state: 'hidden' })
      assert.equal(saved.description, 'Приехать за полчаса')
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
})

test('Saving a past event date requires a second confirmation', { timeout: 90000 }, async () => {
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    try {
      let pastDateSaves = 0
      await page.route('**/api/events/null', async (route) => {
        pastDateSaves++
        await route.fulfill({ json: { data: { ...route.request().postDataJSON(), _id: 'past-event' } } })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      if (dark) await page.evaluate(() => document.body.classList.add('theme-dark'))
      await page.evaluate(() => window.openPastDateEditor())
      const createWithPastDate = page.getByRole('button', { name: 'Создать заказ', exact: true })
      const pastDateNotice = page.getByText('Дата начала 15.10.2025 уже прошла. Проверьте день, месяц и год.')
      assert.equal(await pastDateNotice.isVisible(), false)
      await createWithPastDate.click()
      await pastDateNotice.waitFor()
      assert.equal(pastDateSaves, 0)
      assert.equal(await pastDateNotice.evaluate((notice) => {
        const bounds = notice.getBoundingClientRect()
        return bounds.left >= 0 && bounds.right <= innerWidth
      }), true)
      await page.getByRole('button', { name: 'Вернуться', exact: true }).click()
      await pastDateNotice.waitFor({ state: 'hidden' })
      assert.equal(pastDateSaves, 0)
      await createWithPastDate.click()
      await page.getByRole('button', { name: 'Всё равно сохранить', exact: true }).click()
      await createWithPastDate.waitFor({ state: 'hidden' })
      assert.equal(pastDateSaves, 1)
      assert.deepEqual(errors, [])
    } finally {
      await page.close()
    }
  }
})

const paymentRequest = 'Добавь две транзакции к свадьбе Анны. Получили 10 000, потратили 2 000 на дорогу.'
const methodQuestion = 'Как получена оплата и как оплачивали дорогу?'
const methodAnswer = 'Оплата переводом, дорога наличными'
const paymentCandidates = [
  { id: 'event', title: 'Свадьба', client: 'Анна', date: '2026-12-20T10:00:00Z', localDateLabel: '20.12.2026, 17:00' },
  { id: 'other-event', title: 'Свадьба', client: 'Анна', date: '2026-12-20T12:00:00Z', localDateLabel: '20.12.2026, 19:00' },
]
const paymentPlan = {
  planId: 'payment-plan', eventId: 'event', clientName: 'Анна', eventTitle: 'Свадьба', completed: [], timeZone: 'Asia/Krasnoyarsk',
  transactionSummary: { count: 2, income: 10000, expense: 2000, net: 8000 },
  steps: [
    { entity: 'transaction', operation: 'create', changes: [
      { field: 'type', label: 'Доход / расход', after: 'income' },
      { field: 'amount', label: 'Сумма', after: 10000 },
      { field: 'paymentMethod', label: 'Способ оплаты', after: 'transfer' },
      { field: 'date', label: 'Дата', after: '2026-12-20T13:00:00Z' },
    ] },
    { entity: 'transaction', operation: 'create', changes: [
      { field: 'type', label: 'Доход / расход', after: 'expense' },
      { field: 'amount', label: 'Сумма', after: 2000 },
      { field: 'paymentMethod', label: 'Способ оплаты', after: 'cash' },
      { field: 'date', label: 'Дата', after: '2026-12-20T13:00:00Z' },
    ] },
  ],
}

test('Голосом: полная оплата и расход в 20:00 для мероприятия в 19:00', { timeout: 60000 }, async () => {
  const prompt = 'за мероприятие 18 декабря в 19:00 Полная оплата; вторая транзакция на 4000 рублей — расход. Обе транзакции указаны на 18 декабря в 20:00.'
  const question = 'Каким способом прошли обе транзакции?'
  const answer = 'обе наличными'
  const eventDate = '2026-12-18T12:00:00Z'
  const transactionDate = '2026-12-18T13:00:00Z'
  const candidates = [
    { id: 'other-event', title: 'Свадьба', client: 'Анна', date: transactionDate, localDateLabel: '18.12.2026, 20:00' },
    { id: 'event', title: 'Свадьба', client: 'Анна', date: eventDate, localDateLabel: '18.12.2026, 19:00' },
  ]
  const plan = {
    planId: 'voice-payments', eventId: 'event', eventTitle: 'Свадьба', clientName: 'Анна', eventDate,
    eventPatch: {}, clientPatch: null, canRevise: true, completed: [],
    // Договор на 30 000 ₽, задаток 10 000 ₽: сервер возвращает только остаток.
    transactionSummary: { count: 2, income: 20000, expense: 4000, net: 16000 },
    steps: [['income', 'final_payment', 20000], ['expense', 'expense', 4000]].map(([type, category, amount]) => ({
      entity: 'transaction', operation: 'create', changes: [
        { field: 'type', label: 'Доход / расход', after: type },
        { field: 'category', label: 'Категория', after: category },
        { field: 'amount', label: 'Сумма', after: amount },
        { field: 'date', label: 'Дата', after: transactionDate },
        { field: 'paymentMethod', label: 'Способ оплаты', after: 'cash' },
      ],
    })),
  }

  for (const [width, terms, work, dark] of [[1365, 'orders', 'заказ', false], [390, 'events', 'мероприятие', true]]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, locale: 'ru-RU', timezoneId: 'Asia/Krasnoyarsk' })
    page.setDefaultTimeout(5000)
    const errors = [], requests = [], writes = [], eventReads = [], recordings = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    try {
      await page.clock.setFixedTime(new Date('2026-12-23T06:00:00Z'))
      await page.addInitScript(() => {
        window.AudioContext = window.webkitAudioContext = undefined
        Object.defineProperty(window, 'speechSynthesis', { value: undefined })
        Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } })
        window.MediaRecorder = class {
          static isTypeSupported() { return true }
          start() { this.state = 'recording' }
          stop() {
            this.state = 'inactive'
            this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) })
            this.onstop?.()
          }
        }
      })
      await page.route('**/api/**', route => {
        const request = route.request()
        if (request.method() === 'GET') return route.fallback()
        writes.push([request.method(), new URL(request.url()).pathname])
        return route.abort()
      })
      await page.route('**/api/events/event', async route => {
        if (route.request().method() !== 'GET') return route.fallback()
        eventReads.push('event')
        await route.fulfill({ json: { success: true, data: await page.evaluate(() => window.fixtureEvent) } })
      })
      await page.route('**/api/events/voice-transcript', route => {
        recordings.push(route.request().method())
        const transcript = [prompt, answer][recordings.length - 1]
        return route.fulfill({ json: { transcript } })
      })
      await page.route('**/api/events/ai-voice/tts', route => route.fulfill({ status: 204 }))
      await page.route('**/api/events/ai-edit', route => {
        const body = route.request().postDataJSON()
        requests.push(body)
        if (body.mode === 'apply') {
          writes.push(body)
          return route.fulfill({ json: { ...plan, canRevise: false, done: true, completed: [0, 1] } })
        }
        return route.fulfill({ json: !body.eventId ? { candidates }
          : body.text === prompt ? { intent: 'clarify', question } : plan })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming?terms=${terms}`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(({ dark, eventDate }) => {
        document.body.classList.toggle('theme-dark', dark)
        Object.assign(window.fixtureEvent, { eventDate, dateEnd: '2026-12-18T15:00:00Z' })
        window.fixtureTransactions = [{
          _id: 'deposit', eventId: 'event', date: '2026-12-01T10:00:00Z',
          type: 'income', category: 'deposit', amount: 10000, paymentMethod: 'cash',
        }]
      }, { dark, eventDate })
      const button = name => page.getByRole('button', { name, exact: true })
      const finishRecording = async () => {
        await page.getByText('Говорите', { exact: true }).waitFor()
        await button('Завершить запись').click()
      }
      await page.getByRole('button', { name: /^(Создать запись|Добавить заявку)/ }).click()
      await button('Создать/Ред. голосом ИИ').click()
      await finishRecording()
      const selectedLabel = 'Анна · Свадьба · 18.12.2026, 19:00'
      const candidate = button(`${selectedLabel} ИИ`)
      await candidate.waitFor()
      assert.equal(await page.getByRole('dialog', { name: `Выберите ${work}`, exact: true }).isVisible(), true,
        `Выбор в настроенной терминологии: ${await page.getByRole('dialog').filter({ has: candidate }).ariaSnapshot()}`)
      assert.deepEqual(writes, [])
      await candidate.click()

      const clarification = page.getByRole('dialog', { name: 'Уточните запрос голосом' })
      await clarification.getByText(question, { exact: true }).waitFor()
      assert.equal(await clarification.getByText(prompt, { exact: true }).isVisible(), true)
      assert.equal(await clarification.getByRole('textbox').count(), 0)
      assert.deepEqual(writes, [])
      await button('Ответить голосом').click()
      await finishRecording()

      const preview = page.getByLabel('Предлагаемые изменения', { exact: true })
      await preview.getByText(selectedLabel, { exact: true }).waitFor()
      assert.deepEqual(recordings, ['POST', 'POST'])
      const selected = { text: prompt, eventId: 'event', supportsActionPlan: true, inputSource: 'voice' }
      const prepared = [
        { ...selected, eventId: null, mode: 'auto', deferClientCreation: true },
        selected,
        { ...selected, text: `${prompt}\nВопрос помощника: ${question}\nУточнение: ${answer}` },
      ]
      assert.deepEqual(requests, prepared)
      const steps = preview.locator('section')
      assert.equal(await steps.count(), 2)
      for (const [index, type, amount] of [[0, 'Доход', /20\s000/], [1, 'Расход', /4\s000/]]) {
        const step = steps.nth(index)
        for (const text of ['Новая транзакция', `Доход / расход · ${type}`, 'Способ оплаты · Наличные', 'Дата · 18.12.2026, 20:00:00']) {
          assert.equal(await step.getByText(text, { exact: true }).isVisible(), true, text)
        }
        assert.equal(await step.getByText(new RegExp(`^Сумма · ${amount.source} ₽$`)).isVisible(), true)
      }
      assert.equal(await steps.nth(0).getByText('Категория · Остаток оплаты', { exact: true }).isVisible(), true)
      assert.equal(await preview.getByText(/Итого без обязательств 16\s000 ₽/).isVisible(), true)
      assert.deepEqual(writes, [])

      await button('Открыть в редакторе').click()
      const editorPreview = page.getByLabel('Изменения ИИ перед сохранением', { exact: true })
      await editorPreview.getByText(/До сохранения изменения не применяются/).waitFor()
      const dates = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Дата и время' }) })
      const finance = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Финансы' }) })
      const financeSummary = finance.locator('summary')
      assert.match(await dates.locator('summary').innerText(), /18 дек\. ПТ 19:00 - 22:00/)
      assert.match(await financeSummary.innerText(), /Оплачено: 10\s000 ₽.*Договорная сумма: 30\s000 ₽/)
      assert.equal(await dates.locator('.ai-badge, [data-ai-filled="true"]').count(), 0)
      assert.equal(await finance.locator('.ai-badge, [data-ai-filled="true"]').count(), 0)
      assert.equal(await dates.getAttribute('data-ai-filled'), null)
      assert.equal(await finance.getAttribute('data-ai-filled'), null)
      assert.deepEqual(eventReads, ['event'])
      assert.deepEqual(writes, [])
      assert.deepEqual(requests, prepared)
      const confirmation = { mode: 'apply', planId: plan.planId }
      await button('Сохранить').click()
      await editorPreview.waitFor({ state: 'detached' })
      assert.deepEqual(requests, [...prepared, confirmation])
      assert.deepEqual(writes, [confirmation])
      assert.deepEqual(eventReads, ['event', 'event'])
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
})

test('Голосом: сумма и время операций уточняются без потери выбранного мероприятия', { timeout: 60000 }, async () => {
  const original = 'Создай в мероприятии 18 декабря, которое было в 19 часов 20 минут, две транзакции. Первая транзакция — полная оплата 20 тысяч, ой, прошу прощения, 40 тысяч рублей. А вторая транзакция — расход 4 тысячи рублей за рекомендацию. Обе транзакции переводом.'
  const amountTurn = ['Сколько вы перевели за рекомендацию?', '4 тысячи']
  const dateTurn = ['Когда прошли обе операции? Укажите дату и время.', '18 декабря в 20:00']
  const eventDate = '2026-12-18T12:20:00Z'
  const transactionDate = '2026-12-18T13:00:00Z'
  const selectedLabel = 'Анна · Свадьба · 18.12.2026, 19:20'
  const pickerName = 'Выберите мероприятие'
  const candidates = [
    { id: 'other-event', title: 'Свадьба', client: 'Анна', date: transactionDate, localDateLabel: '18.12.2026, 20:00' },
    { id: 'event', title: 'Свадьба', client: 'Анна', date: eventDate, localDateLabel: '18.12.2026, 19:20' },
  ]
  const plan = {
    planId: 'referral-plan', eventId: 'event', eventTitle: 'Свадьба', clientName: 'Анна', eventDate,
    canRevise: true, completed: [], timeZone: 'Asia/Krasnoyarsk',
    transactionSummary: { count: 2, income: 40000, expense: 4000, net: 36000 },
    steps: [['income', 'final_payment', 40000], ['expense', 'referral_out', 4000]].map(([type, category, amount]) => ({
      entity: 'transaction', operation: 'create', changes: [
        { field: 'type', label: 'Доход / расход', after: type },
        { field: 'category', label: 'Категория', after: category },
        { field: 'amount', label: 'Сумма', after: amount },
        { field: 'date', label: 'Дата', after: transactionDate },
        { field: 'paymentMethod', label: 'Способ оплаты', after: 'transfer' },
      ],
    })),
  }

  for (const [width, prompt, turns] of [
    [1365, original, [dateTurn]],
    // Вариант расшифровки с неясной суммой расхода: доход уточнять не нужно.
    [390, original.replace('расход 4 тысячи рублей', 'расход 4 или 5 тысяч рублей'), [amountTurn, dateTurn]],
  ]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, locale: 'ru-RU', timezoneId: plan.timeZone,
      permissions: ['clipboard-read', 'clipboard-write'] })
    page.setDefaultTimeout(5000)
    const requests = [], unexpected = [], recordings = [], errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    try {
      await page.addInitScript(() => {
        window.AudioContext = window.webkitAudioContext = undefined
        Object.defineProperty(window, 'speechSynthesis', { value: undefined })
        Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } })
        window.MediaRecorder = class {
          static isTypeSupported() { return true }
          start() { this.state = 'recording' }
          stop() {
            this.state = 'inactive'
            this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) })
            this.onstop?.()
          }
        }
      })
      const dialogIds = []
      const transcripts = [prompt, ...turns.map(([, answer]) => answer)]
      await page.route('**/api/**', route => {
        unexpected.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`)
        return route.abort()
      })
      await page.route(consentUrl, route => route.fulfill({ json: consentFixture({ status: 'denied' }) }))
      await page.route('**/api/events/voice-transcript', route => {
        dialogIds.push(route.request().headers()['x-vedelo-dialog'])
        recordings.push(route.request().method())
        return route.fulfill({ json: { transcript: transcripts[recordings.length - 1] } })
      })
      await page.route('**/api/events/ai-voice/tts', route => route.fulfill({ status: 204 }))
      await page.route('**/api/events/ai-edit', route => {
        dialogIds.push(route.request().headers()['x-vedelo-dialog'])
        const body = route.request().postDataJSON()
        requests.push(body)
        if (body.mode === 'apply') return route.fallback()
        const turn = turns[requests.length - 2]
        return route.fulfill({ json: !body.eventId ? { intent: 'edit', candidates }
          : turn ? { intent: 'edit', question: turn[0] } : { intent: 'edit', ...plan } })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming?terms=events`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      if (width === 390) await page.evaluate(() => document.body.classList.add('theme-dark'))
      const button = name => page.getByRole('button', { name, exact: true })
      const finishRecording = async () => {
        await page.getByText('Говорите', { exact: true }).waitFor()
        assert.equal(await button('Завершить запись').isEnabled(), true)
        await button('Завершить запись').click()
      }
      await page.getByRole('button', { name: /^(Создать запись|Добавить заявку)/ }).click()
      await button('Создать/Ред. голосом ИИ').click()
      await finishRecording()
      const picker = page.getByRole('dialog', { name: pickerName, exact: true })
      await picker.getByRole('button', { name: `${selectedLabel} ИИ`, exact: true }).click()

      let context = prompt
      const expected = { text: prompt, eventId: 'event', supportsActionPlan: true, inputSource: 'voice' }
      const prepared = [{ ...expected, eventId: null, mode: 'auto', deferClientCreation: true }, expected]
      const clarification = page.getByRole('dialog', { name: 'Уточните запрос голосом' })
      for (const [question, answer] of turns) {
        await clarification.getByText(question, { exact: true }).waitFor()
        assert.deepEqual(requests, prepared)
        assert.equal(await clarification.getByText(context, { exact: true }).isVisible(), true)
        assert.equal(await picker.count(), 0)
        assert.equal(await clarification.getByRole('textbox').count(), 0)
        assert.equal(await button('Заполнить вручную').count(), 0)
        await clarification.getByRole('button', { name: 'Ответить голосом', exact: true }).click()
        await finishRecording()
        context += `\nВопрос помощника: ${question}\nУточнение: ${answer}`
        prepared.push({ ...expected, text: context })
      }

      const preview = page.getByLabel('Предлагаемые изменения', { exact: true })
      await preview.getByText(selectedLabel, { exact: true }).waitFor()
      const steps = preview.locator('section')
      assert.equal(await steps.count(), 2)
      for (const [index, type, category, amount] of [
        [0, 'Доход', 'Остаток оплаты', /40\s000/], [1, 'Расход', 'Комиссия выплаченная', /4\s000/],
      ]) {
        const step = steps.nth(index)
        for (const text of ['Новая транзакция', `Доход / расход · ${type}`, `Категория · ${category}`,
          'Дата · 18.12.2026, 20:00:00', 'Способ оплаты · Перевод']) {
          assert.equal(await step.getByText(text, { exact: true }).isVisible(), true, text)
        }
        assert.equal(await step.getByText(new RegExp(`^Сумма · ${amount.source} ₽$`)).isVisible(), true)
      }
      assert.equal(await preview.getByText(/Итого без обязательств 36\s000 ₽/).isVisible(), true)
      await button('Скопировать диалог').click()
      await page.getByText('Диалог скопирован', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), [
        `Вы: ${prompt}`, `Вы: ${selectedLabel}`, ...turns.flatMap(([question, answer]) => [`ИИ: ${question}`, `Вы: ${answer}`]),
      ].join('\n\n'))
      assert.equal(await button('Применить изменения').isEnabled(), true)
      assert.equal(await page.evaluate(() => window.createdDraft), undefined)
      assert.deepEqual(recordings, transcripts.map(() => 'POST'))
      checkDialog(dialogIds, requests.length + recordings.length)
      assert.deepEqual(requests, prepared)
      assert.deepEqual(unexpected, [])
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
})

test('Две транзакции из текста сохраняют запрос и выбранное время, при конфликте виден первый результат', { timeout: 90000 }, async () => {
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, timezoneId: 'UTC' })
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    try {
      const dialogIds = []
      const dateQuestion = 'На какую дату назначена свадьба?'
      await page.route('**/api/events/ai-edit', async route => {
        dialogIds.push(route.request().headers()['x-vedelo-dialog'])
        const body = route.request().postDataJSON()
        requests.push(body)
        const payload = body.mode === 'apply' ? { ...paymentPlan, conflict: true, completed: [0], error: 'Данные изменились' }
          : body.text === paymentRequest ? { candidates: [], question: dateQuestion }
          : !body.eventId ? { candidates: paymentCandidates, question: 'Выберите запись' }
          : !body.text.includes(methodAnswer) ? { question: methodQuestion }
          : paymentPlan
        await route.fulfill({ json: payload })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming?terms=events`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(dark => {
        document.body.classList.toggle('theme-dark', dark)
        window.openAi(null, 'text', { unified: true })
      }, dark)
      await page.getByRole('textbox').fill(paymentRequest)
      await page.getByRole('button', { name: 'Разобрать запрос ИИ' }).click()
      const answer = page.getByRole('textbox', { name: 'Ваш ответ' })
      const submit = page.getByRole('button', { name: 'Разобрать уточнение ИИ' })
      await answer.fill('20 декабря')
      await submit.click()
      await page.getByRole('button', { name: /Анна · Свадьба · 20.12.2026, 19:00/ }).click()
      await page.getByText(methodQuestion).waitFor()
      await page.getByRole('button', { name: 'Изменить выбор' }).click()
      const candidate = page.getByRole('button', { name: /Анна · Свадьба · 20.12.2026, 17:00/ })
      await candidate.focus()
      await candidate.press('Enter')
      await answer.fill(methodAnswer)
      await submit.click()
      await page.getByText(/Итого без обязательств 8\s000 ₽/).waitFor()
      assert.equal(await page.getByText('Новая транзакция', { exact: true }).count(), 2)
      assert.equal(await page.getByText(/Дата\s*·.*20:00/).count(), 2)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || !!window.createdDraft), false)
      assert.deepEqual(requests.map(req => req.eventId), [null, null, 'other-event', 'event', 'event'])
      assert.equal(requests.at(-1).text, `${paymentRequest}\nВопрос помощника: ${dateQuestion}\nУточнение: 20 декабря\nВопрос помощника: ${methodQuestion}\nУточнение: ${methodAnswer}`)
      assert.equal(requests.at(-1).inputSource, undefined)
      await page.getByRole('button', { name: 'Применить изменения' }).click()
      await page.getByText('Сохранено действий — 1 из 2').waitFor()
      await page.getByText('Новая транзакция · Выполнено').waitFor()
      assert.equal(await page.getByRole('button', { name: 'Заполнить вручную' }).count(), 0)
      await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
      await page.getByRole('button', { name: 'Скопировать диалог' }).click()
      await page.getByText('Диалог скопирован').waitFor()
      const transcript = await page.evaluate(() => navigator.clipboard.readText())
      for (const turn of [paymentRequest, dateQuestion, '20 декабря', methodQuestion, methodAnswer]) assert.ok(transcript.includes(turn), turn)
      assert.ok(!transcript.includes(paymentPlan.planId))
      assert.deepEqual(requests.at(-1), { mode: 'apply', planId: paymentPlan.planId })
      checkDialog(dialogIds, requests.length)
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
})

test('Самостоятельная запись, короткая правка и продолжение связанного плана после частичного сохранения', { timeout: 90000 }, async () => {
  for (const width of [390, 1365]) for (const dark of [false, true]) {
    const page = await browser.newPage({ viewport: { width, height: 850 } })
    const errors = [], requests = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    try {
      const prompt = 'Исправь вчерашний расход на дорогу на 4000'
      const expense = (amount) => ({
        actionPlan: true, planId: `expense-${amount}`, title: 'Вчерашняя поездка', completed: [],
        steps: [{ entity: 'transaction', operation: 'update', description: 'На такси', changes: [
          { field: 'amount', label: 'Сумма', before: 2000, after: amount },
        ] }],
      })
      const chain = {
        actionPlan: true, planId: 'chain', title: 'Анна и встреча', completed: [],
        steps: [
          { entity: 'client', operation: 'create', changes: [{ field: 'firstName', label: 'Имя', after: 'Анна' }] },
          { entity: 'personalItem', operation: 'create', description: 'Для нового клиента', changes: [
            { field: 'kind', label: 'Тип', after: 'event' },
            { field: 'title', label: 'Название', after: 'Выбрать площадку' },
            { field: 'startAt', label: 'Начало', after: '2026-12-24T11:00:00Z' },
          ] },
        ],
      }
      let pending = []
      await page.route('**/api/events/ai-edit?pendingActions=1', route => route.fulfill({ json: { plans: pending } }))
      await page.route('**/api/events/ai-edit', async route => {
        const body = route.request().postDataJSON()
        requests.push(body)
        let payload
        if (body.mode === 'apply') {
          if (body.planId !== 'chain') payload = { ...expense(4500), completed: [0], done: true }
          else if (pending.length) payload = { ...chain, completed: [0, 1], done: true }
          else {
            payload = { ...chain, completed: [0], conflict: true, error: 'Сохранение прервано' }
            pending = [{ ...chain, completed: [0] }]
          }
        } else if (body.revisePlanId) {
          payload = body.text === 'Всё же 4500' ? { question: 'Уточните способ оплаты' } : expense(4500)
        } else if (body.recordTarget) payload = expense(4000)
        else if (body.text === prompt) payload = {
          recordCandidates: [{ entity: 'transaction', id: 'taxi', label: 'Такси · 2 000 ₽' }, { entity: 'transaction', id: 'bus', label: 'Автобус · 200 ₽' }],
          question: 'Уточните расход',
        }
        else payload = chain
        await route.fulfill({ json: payload })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(dark => document.body.classList.toggle('theme-dark', dark), dark)
      const open = () => page.evaluate(() => window.openAi(null, 'text', { unified: true }))
      const click = name => page.getByRole('button', { name, exact: true }).click()
      const send = async text => {
        await open()
        await page.getByRole('textbox').fill(text)
        await click('Разобрать запрос ИИ')
      }
      await send(prompt)
      await page.getByRole('button', { name: /Такси · 2 000 ₽/ }).click()
      await page.getByText(/Станет: 4\s000 ₽/).waitFor()
      assert.equal(requests[0].supportsActionPlan, true)
      assert.deepEqual(requests[1].recordTarget, { entity: 'transaction', id: 'taxi' })
      assert.equal(requests[1].text, prompt)
      await click('Уточнить')
      await page.getByRole('textbox', { name: 'Что поправить?' }).fill('Всё же 4500')
      await click('Обновить план ИИ')
      await page.getByRole('textbox', { name: 'Ваш ответ' }).fill('Картой')
      await click('Обновить план ИИ')
      await page.getByText(/Станет: 4\s500 ₽/).waitFor()
      assert.deepEqual(requests.at(-1), {
        mode: 'auto', supportsActionPlan: true, actionPlan: true, revisePlanId: 'expense-4000',
        text: 'Всё же 4500\nВопрос помощника: Уточните способ оплаты\nУточнение: Картой',
      })
      assert.equal(requests.some(r => r.mode === 'apply'), false)
      await click('Применить изменения')
      await page.getByText('Изменения сохранены', { exact: true }).waitFor()
      assert.deepEqual(requests.at(-1), { mode: 'apply', planId: 'expense-4500', actionPlan: true })
      await click('Закрыть')
      await send('Создай клиента Анну и встречу выбрать площадку')
      await page.getByText('1. Новый клиент').waitFor()
      await page.getByText(/Выбрать площадку/).waitFor()
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth || !!window.createdDraft), false)
      await click('Применить изменения')
      await page.getByText('Сохранено действий — 1 из 2').waitFor()
      assert.equal(await page.getByRole('button', { name: 'Уточнить' }).count(), 0)
      await click('Закрыть')
      await open()
      await click('Анна и встреча · Сохранено 1 из 2')
      await click('Повторить / сверить')
      await page.getByText('Изменения сохранены', { exact: true }).waitFor()
      assert.deepEqual(requests.slice(-2), Array(2).fill({ mode: 'apply', planId: 'chain', actionPlan: true }))
      const invalidated = await page.evaluate(() => window.invalidated)
      for (const key of ['personalItems', 'personalCalendar', 'transactions', 'clients', 'events']) assert.ok(invalidated.includes(key))
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
})

test('AI editor: menu, preview, clarification, retry, mobile and dark theme', { timeout: 120000 }, async () => {
  const errors = []
  try {
    for (const width of [390, 1365]) for (const dark of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 850 } })
      await page.addInitScript(() => {
        window.clipboardReads = 0
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => {
          window.clipboardReads++
          if (window.clipboardDenied) throw new DOMException('Denied', 'NotAllowedError')
          return '8 (999) 222-22-22'
        } } })
        window.AudioContext = undefined
        window.webkitAudioContext = undefined
        window.spokenQuestions = []
        window.speechCancelCalls = 0
        window.SpeechSynthesisUtterance = class {
          constructor(text) { this.text = text; this.lang = ''; this.voice = null }
        }
        Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
          getVoices() { return [{ lang: 'ru-RU', name: 'Тестовый русский' }] },
          speak(utterance) {
            window.spokenQuestions.push({
              text: utterance.text,
              lang: utterance.lang,
              voice: utterance.voice?.lang || null,
            })
            utterance.onstart?.()
            setTimeout(() => utterance.onend?.(), 10)
          },
          cancel() { window.speechCancelCalls++ },
        } })
        window.voiceTracksStopped = 0
        window.voiceRecordingsStarted = 0
        Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => {
          const stream = { getTracks: () => [{ stop() { window.voiceTracksStopped++ } }] }
          if (window.deferMicrophone) return new Promise(resolve=>{window.resolveMicrophone=()=>resolve(stream)})
          return stream
        } } })
        window.MediaRecorder = class {
          static isTypeSupported() { return true }
          constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm' }
          start() { this.state = 'recording'; window.voiceRecordingsStarted++ }
          stop() {
            this.state = 'inactive'
            this.ondataavailable?.({ data: new Blob(['test-audio'], { type: 'audio/webm' }) })
            this.onstop?.()
          }
        }
      })
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        // The first apply deliberately returns 502 to exercise recovery.
        if (message.type() === 'error' && !message.text().includes('502 (Bad Gateway)')) errors.push(message.text())
      })
      let applyCalls = 0
      const assistantRequests = []
      let transcriptCalls = 0, prepareCalls = 0, deferTranscript = false, releaseTranscript, transcriptReadyResolve
      const plan = {
        planId: 'plan', eventId: 'event', clientName: 'Анна', eventTitle: 'Свадьба', eventDate: '2026-10-25T10:00:00Z',
        eventPatch: {contractSum:40000},
        completed: [], steps: [
          { entity: 'event', operation: 'update', changes: [{ field: 'contractSum', label: 'Стоимость', before: 30000, after: 40000 }] },
          { entity: 'transaction', operation: 'create', changes: [{ field: 'amount', label: 'Сумма', before: null, after: 10000 }] },
        ],
      }
      await page.route('**/api/events/ai-edit', async (route) => {
        prepareCalls++
        const body = route.request().postDataJSON()
        assistantRequests.push(body)
        let payload
        if (body.text?.startsWith('Перенеси мою встречу')) {
          payload = !body.recordTarget ? {
            recordCandidates: [{ entity: 'personalItem', id: 'meeting', label: 'Встреча в кафе · 20.12.2026, 14:00' }],
            question: 'Уточните встречу',
          } : !body.text.includes('В 17 часов') ? { question: 'На какое время перенести?' } : {
            actionPlan: true, planId: 'meeting-plan', title: 'Встреча в кафе', completed: [],
            steps: [{ entity: 'personalItem', kind: 'event', operation: 'update', changes: [
              { field: 'startAt', label: 'Начало', before: '2026-12-20T07:00:00Z', after: '2026-12-20T10:00:00Z' },
            ] }],
          }
        } else if (body.text === 'Пересмотри две транзакции' || body.revisePlanId) {
          payload = { ...paymentPlan, canRevise: true, planId: body.revisePlanId ? 'revised' : 'first' }
          if (body.revisePlanId) {
            payload.steps = structuredClone(paymentPlan.steps)
            payload.steps[1].changes[1].after = 4500
            payload.transactionSummary = { count: 2, income: 10000, expense: 4500, net: 5500 }
          }
        } else if (body.text?.startsWith(paymentRequest)) {
          payload = !body.eventId ? { candidates: paymentCandidates }
            : body.text.includes(methodAnswer) ? paymentPlan : { question: methodQuestion }
        } else if (body.text?.startsWith('Свадьба 15 августа') && !body.clipboardPhone) {
          payload = { needsClipboardPhone: true }
        } else if (body.mode === 'auto' && (body.text.startsWith('Создай') || body.text.startsWith('Свадьба 15 августа'))) {
          if (body.text.includes('буфер')) assert.equal(body.clipboardPhone, '79992222222', JSON.stringify(body))
          payload = { fields: { clientId: 'client', description: 'Новая заявка' }, client: { _id: 'client', phone: 79992222222 }, aiFilledFields: ['clientId'] }
        } else if (body.mode === 'apply') {
          applyCalls++
          if (applyCalls === 1 || applyCalls === 3) return route.fulfill({ status: 502, json: { error: 'Ответ потерян' } })
          payload = { ...plan, completed: [0, 1], done: true }
        } else if (!body.eventId) payload = { candidates: [{ id: 'event', title: 'Свадьба', client: 'Анна', date: '2026-10-25T10:00:00Z' }], question: 'Выберите запись' }
        else payload = plan
        await route.fulfill({ json: payload })
      })
      let voiceText = 'Перенеси заказ на завтра'
      let manualWrites=0
      const manualPayloads=[]
      await page.route('**/api/events/event',async(route)=>{
        if(route.request().method()==='PUT'){manualWrites++;manualPayloads.push(route.request().postDataJSON())}
        await route.fulfill({json:{success:true,data:{_id:'event',clientId:'client',status:'active',eventDate:'2026-12-20T10:00:00Z',dateEnd:'2026-12-20T11:00:00Z',contractSum:manualWrites?45000:applyCalls>2?40000:30000,address:{},additionalEvents:[],servicesIds:[]}}})
      })
      await page.route('**/api/events/voice-transcript', async (route) => {
        transcriptCalls++
        if (deferTranscript) await new Promise(resolve=>{releaseTranscript=resolve;transcriptReadyResolve?.()})
        await route.fulfill({ json: { transcript: voiceText } }).catch(error=>{
          if (!route.request().failure()) throw error
        })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
      await page.waitForTimeout(500)
      assert.deepEqual(errors, [], `Page failed: ${(await page.locator('body').innerText()).slice(0, 300)}`)
      if (dark) await page.evaluate(() => document.body.classList.add('theme-dark'))
      assert.equal(await page.title(), 'AI editor QA')
      await page.getByRole('button', { name: /^(Создать запись|Добавить заявку)/ }).click()
      await page.getByRole('button', {name:'Из фотографии ИИ',exact:true}).waitFor()
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth > innerWidth), false)
      assert.equal(await page.getByRole('button',{name:'Заявка',exact:true}).locator('.ai-badge').count(),0)
      await page.getByRole('button', {name:'Создать/Ред. свободным текстом ИИ',exact:true}).first().click()
      const analyze=page.getByRole('button',{name:'Разобрать запрос ИИ',exact:true})
      await analyze.waitFor()
      assert.equal(await analyze.isDisabled(),true)
      assert.equal(await page.evaluate(()=>window.clipboardReads),0)
      await page.getByRole('textbox').fill('Создай заявку, телефон клиента возьми из буфера обмена')
      await analyze.click()
      await page.getByText('Телефон вставлен.', {exact:false}).waitFor()
      assert.equal(await page.getByRole('textbox',{name:'Телефон клиента из буфера',exact:true}).inputValue(),'79992222222')
      assert.equal(await page.evaluate(()=>window.createdDraft),undefined)
      if(process.env.QA_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.QA_SCREENSHOT_DIR,`ai-text-${width}-${dark?'dark':'light'}.png`)})
      await analyze.click()
      await page.waitForFunction(()=>window.createdDraft?.initialClient?.phone===79992222222)
      assert.equal(assistantRequests.at(-1).inputSource, undefined)
      assert.equal(await page.evaluate(()=>window.clipboardReads),1)
      await page.getByRole('button',{name:/^(Создать запись|Добавить заявку)/}).click()
      await page.getByRole('button',{name:'Создать/Ред. свободным текстом ИИ',exact:true}).click()
      await page.evaluate(()=>{window.clipboardDenied=true})
      await page.getByRole('textbox').fill('Создай заявку, номер из буфера')
      await analyze.click()
      await page.getByRole('alert').filter({hasText:'Браузер не разрешил'}).waitFor()
      await page.getByRole('textbox',{name:'Телефон клиента из буфера',exact:true}).fill('+7 999 222-22-22')
      await analyze.click()
      await analyze.waitFor({state:'detached'})
      await page.evaluate(()=>{window.clipboardDenied=false})
      const recognize=page.getByRole('button',{name:'Распознать и заполнить ИИ',exact:true})
      await page.getByRole('button', {name:/^(Создать запись|Добавить заявку)/}).click()
      await page.getByRole('button',{name:'Из фотографии ИИ',exact:true}).click()
      await recognize.waitFor()
      assert.equal(await page.getByRole('button',{name:'Выбрать изображение',exact:true}).locator('.ai-badge').count(),0)
      await page.getByRole('button',{name:'Отмена',exact:true}).click()
      if (width === 390) {
        await page.getByRole('button', { name: /^(Создать запись|Добавить заявку)/ }).click()
          await page.getByRole('group', { name: 'Заявка или заказ', exact: true }).waitFor()
        assert.equal(await page.getByRole('button', { name: 'Создать/Ред. голосом ИИ', exact: true }).count(), 1)
        await page.waitForTimeout(350)
          assert.ok((await page.getByRole('group', { name: 'Заявка или заказ', exact: true }).boundingBox()).y >= 0)
        if (process.env.QA_SCREENSHOT_DIR) {
          await fs.mkdir(process.env.QA_SCREENSHOT_DIR, { recursive: true })
          await page.screenshot({ path: path.join(process.env.QA_SCREENSHOT_DIR, `ai-menu-${dark ? 'dark' : 'light'}.png`) })
        }
        await page.getByRole('button', { name: 'Создать/Ред. свободным текстом ИИ', exact: true }).last().click()
      } else await page.getByRole('button', { name: 'Изменить с ИИ', exact: true }).click()
      await page.getByRole('textbox', { name: width === 390 ? 'Что нужно создать или изменить?' : 'Что нужно изменить?' }).fill('Стоимость 40000, получила 10000 наличными сегодня')
      await page.getByRole('button', { name: width === 390 ? 'Разобрать запрос ИИ' : 'Подготовить изменения ИИ', exact: true }).click()
      if (width === 390) await page.getByRole('button', { name: /Анна · Свадьба/ }).click()
      await page.getByRole('button', { name: 'Применить изменения', exact: true }).waitFor()
      assert.equal(applyCalls, 0)
      assert.equal(await page.getByRole('button',{name:'Применить изменения',exact:true}).locator('.ai-badge').count(),0)
      await page.getByRole('button', { name: 'Уточнить запрос', exact: true }).click()
      await page.getByRole('textbox', { name: width === 390 ? 'Что нужно создать или изменить?' : 'Что нужно изменить?' }).fill('Стоимость 40000, получила 10000 наличными вчера')
      await page.getByRole('button', { name: 'Подготовить изменения ИИ', exact: true }).click()
      await page.getByText(/Станет: 40\s000 ₽/).waitFor()
      assert.equal(assistantRequests.at(-1).eventId, 'event')
      if (process.env.QA_SCREENSHOT_DIR) await page.screenshot({ path: path.join(process.env.QA_SCREENSHOT_DIR, `ai-preview-${width}-${dark ? 'dark' : 'light'}.png`) })
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)
      assert.equal(overflow, false)
      await page.getByRole('button', { name: 'Применить изменения', exact: true }).click()
      await page.getByRole('button', { name: 'Повторить / сверить', exact: true }).waitFor()
      assert.equal(await page.getByRole('textbox').isDisabled(), true)
      await page.getByRole('button', { name: 'Повторить / сверить', exact: true }).click()
      await page.getByText('Изменения сохранены', { exact: true }).waitFor()
      assert.equal(applyCalls, 2)
      await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
      await page.getByRole('textbox', { name: width === 390 ? 'Что нужно создать или изменить?' : 'Что нужно изменить?' }).waitFor({ state: 'detached' })

      // Отмена во время записи отбрасывает Blob и не вызывает распознавание/ИИ.
      const beforeTranscript = transcriptCalls, beforePrepare = prepareCalls
      await page.evaluate(()=>window.openAi('event','voice'))
      await page.getByText('Говорите',{exact:true}).waitFor()
      const cancelVoice = page.getByRole('button',{name:'Отмена',exact:true})
      const cancelBox = await cancelVoice.boundingBox()
      assert.ok(cancelBox.y > 700 && cancelBox.y + cancelBox.height <= 850)
      if (process.env.QA_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.QA_SCREENSHOT_DIR,`ai-voice-cancel-${width}-${dark?'dark':'light'}.png`)})
      await cancelVoice.click()
      await page.getByText('Говорите',{exact:true}).waitFor({state:'detached'})
      assert.equal(transcriptCalls,beforeTranscript)
      assert.equal(prepareCalls,beforePrepare)
      assert.ok(await page.evaluate(()=>window.voiceTracksStopped>0))

      // Поздно полученный stream сразу закрывается, запись не запускается.
      const started = await page.evaluate(()=>window.voiceRecordingsStarted)
      const stopped = await page.evaluate(()=>window.voiceTracksStopped)
      await page.evaluate(()=>{window.deferMicrophone=true;window.openAi('event','voice')})
      await page.getByText('Включаю микрофон',{exact:true}).waitFor()
      await page.waitForFunction(()=>Boolean(window.resolveMicrophone))
      await cancelVoice.click()
      await page.getByText('Включаю микрофон',{exact:true}).waitFor({state:'detached'})
      await page.evaluate(()=>{window.resolveMicrophone();window.deferMicrophone=false})
      await page.waitForFunction(stopped=>window.voiceTracksStopped>stopped,stopped)
      assert.equal(await page.evaluate(()=>window.voiceRecordingsStarted),started)
      assert.equal(transcriptCalls,beforeTranscript)

      // Отмена после отправки не даёт позднему ответу открыть план/создать заявку.
      deferTranscript=true
      const transcriptReady = new Promise(resolve=>{transcriptReadyResolve=resolve})
      await page.evaluate(()=>window.openAi('event','voice'))
      await page.getByText('Говорите',{exact:true}).waitFor()
      await page.getByRole('button',{name:'Завершить запись'}).click()
      await page.getByText('Обрабатываю',{exact:true}).waitFor()
      await transcriptReady
      await cancelVoice.click()
      await page.getByText('Обрабатываю',{exact:true}).waitFor({state:'detached'})
      deferTranscript=false
      releaseTranscript()
      await page.waitForTimeout(250)
      assert.equal(prepareCalls,beforePrepare)
      assert.equal(await page.getByText('Проверьте изменения',{exact:true}).count(),0)

      if (width === 390) {
        await page.getByRole('button', { name: /^(Создать запись|Добавить заявку)/ }).click()
        await page.getByRole('button', { name: 'Создать/Ред. голосом ИИ', exact: true }).last().click()
      } else await page.evaluate(() => window.openAi('event', 'voice'))
      await page.getByText('Говорите', { exact: true }).waitFor()
      assert.equal(await page.getByRole('textbox').count(), 0)
      await page.getByText('Создать / редактировать заказ', {exact:true}).waitFor({state:'detached'})
      assert.equal(await page.getByRole('button', {name:'Разобрать запрос ИИ',exact:true}).count(), 0)
      assert.equal(await page.getByRole('button', { name: 'Закрыть голосовой ввод' }).locator('..').locator('.ai-badge').count(), 0)
      if (process.env.QA_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.QA_SCREENSHOT_DIR,`ai-voice-only-${width}-${dark?'dark':'light'}.png`)})
      await page.getByRole('button', { name: 'Завершить запись' }).click()
      if (width === 390) {
        await page.getByText('Выберите заказ', { exact: true }).waitFor()
        assert.equal(await page.getByText('ИИ подготовил изменения.', { exact: false }).count(), 0)
        await page.getByRole('button', { name: /Анна · Свадьба/ }).click()
      }
      await page.getByText('ИИ подготовил изменения.',{exact:false}).waitFor()
      assert.equal(await page.getByText('Уточнение голосового запроса',{exact:true}).count(),0)
      assert.equal(await page.getByRole('button',{name:'Создать/Ред. голосом ИИ',exact:true}).count(),0)
      assert.equal(await page.getByRole('button',{name:/^(Создать запись|Добавить заявку)/}).getAttribute('aria-expanded'),'false')
      assert.equal(assistantRequests.at(-1).inputSource, 'voice')
      assert.equal(assistantRequests.at(-1).eventId, 'event')
      assert.equal(await page.evaluate(()=>window.editedDraft.options.initialEvent.contractSum),40000)
      assert.deepEqual(await page.evaluate(()=>window.editedDraft.options.aiFilledFields),['contractSum'])
      assert.equal(applyCalls, 2, 'voice prepares the request but never applies edits automatically')
      assert.equal(manualWrites,0)
      if(process.env.QA_SCREENSHOT_DIR)await page.screenshot({path:path.join(process.env.QA_SCREENSHOT_DIR,`ai-event-editor-${width}-${dark?'dark':'light'}.png`)})
          await page.getByRole('button', { name: 'Закрыть окно', exact: true }).last().click()
      await page.getByText('ИИ подготовил изменения.',{exact:false}).waitFor({state:'detached'})
      assert.equal(applyCalls,2,'closing the regular event form discards the plan')
      voiceText = paymentRequest
      await page.evaluate(()=>window.openAi(null,'voice',{unified:true}))
      await page.getByText('Говорите',{exact:true}).waitFor()
      await page.getByRole('button',{name:'Завершить запись',exact:true}).click()
      await page.getByText('Выберите заказ',{exact:true}).waitFor()
      assert.equal(await page.getByRole('textbox').count(),0)
      await page.getByRole('button',{name:/Анна · Свадьба · 20.12.2026, 17:00/}).click()
      await page.getByText(methodQuestion).waitFor()
      assert.equal(await page.getByRole('dialog',{name:'Уточните запрос голосом'}).count(),1)
      assert.equal(await page.getByText('Уточните запрос', { exact: true }).count(), 0)
      assert.equal(await page.getByRole('textbox', { name: 'Ваш ответ' }).count(), 0)
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth), true)
      if (process.env.QA_SCREENSHOT_DIR) await page.screenshot({path:path.join(process.env.QA_SCREENSHOT_DIR,`ai-voice-clarification-${width}-${dark?'dark':'light'}.png`)})
      await page.waitForFunction(q => window.spokenQuestions.some(item =>
        item.text === q && item.lang === 'ru-RU' && item.voice === 'ru-RU'), methodQuestion)
      const spokenBefore = await page.evaluate(()=>window.spokenQuestions.length)
      await page.getByRole('button',{name:'Повторить'}).click()
      await page.waitForFunction(n => window.spokenQuestions.length > n, spokenBefore)
      const cancelsBefore = await page.evaluate(()=>window.speechCancelCalls)
      voiceText = methodAnswer
      await page.getByRole('button',{name:'Ответить голосом'}).click()
      await page.waitForFunction(n => window.speechCancelCalls > n, cancelsBefore)
      await page.getByText('Говорите',{exact:true}).waitFor()
      await page.getByRole('button',{name:'Завершить запись'}).click()
      await page.getByText('ИИ подготовил изменения.',{exact:false}).waitFor()
      assert.deepEqual(assistantRequests.at(-1), {
        text: `${paymentRequest}\nВопрос помощника: ${methodQuestion}\nУточнение: ${methodAnswer}`,
        inputSource: 'voice', eventId: 'event', supportsActionPlan: true,
      })
      await page.getByText(/Итого без обязательств 8\s000 ₽/).waitFor()
      assert.equal(await page.getByText('Новая транзакция', { exact: true }).count(), 2)
      await page.getByRole('button', { name: 'Закрыть окно', exact: true }).last().click()
      await page.getByText('ИИ подготовил изменения.',{exact:false}).waitFor({state:'detached'})
      voiceText = 'Перенеси мою встречу'
      await page.evaluate(() => window.openAi(null, 'voice', { unified: true }))
      await page.getByText('Говорите', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Завершить запись' }).click()
      await page.getByRole('button', { name: /Встреча в кафе · 20.12.2026, 14:00/ }).click()
      await page.getByText('На какое время перенести?', { exact: true }).waitFor()
      assert.equal(await page.getByRole('dialog',{name:'Уточните запрос голосом'}).count(),1)
      voiceText = 'В 17 часов'
      await page.getByRole('button', { name: 'Ответить голосом' }).click()
      await page.getByText('Говорите', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Завершить запись' }).click()
      await page.getByText('Личное событие', { exact: true }).waitFor()
      assert.deepEqual(assistantRequests.at(-1).recordTarget, { entity: 'personalItem', id: 'meeting' })
      assert.equal(assistantRequests.at(-1).inputSource, 'voice')
      assert.equal(await page.getByRole('button', { name: 'Открыть в редакторе' }).count(), 0)
      await page.getByRole('button', { name: 'Закрыть', exact: true }).click()
      await page.getByText('Личное событие', { exact: true }).waitFor({ state: 'detached' })
      voiceText = 'Пересмотри две транзакции'
      await page.evaluate(() => window.openAi('event', 'voice'))
      await page.getByText('Говорите', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Завершить запись' }).click()
      await page.getByRole('button', { name: 'Уточнить', exact: true }).click()
      voiceText = 'Вторая 4500'
      await page.getByRole('button', { name: 'Продиктовать правку ИИ' }).click()
      await page.getByText('Говорите', { exact: true }).waitFor()
      await page.getByRole('button', { name: 'Завершить запись' }).click()
      await page.getByRole('button', { name: 'Обновить план ИИ' }).click()
      await page.getByText(/Итого без обязательств 5\s500 ₽/).waitFor()
      await page.getByText(/2\s000 ₽ → 4\s500 ₽/).waitFor()
      assert.deepEqual(assistantRequests.at(-1), {
        mode: 'auto', supportsActionPlan: true, actionPlan: false, revisePlanId: 'first', text: voiceText,
      })
      await page.getByRole('button', { name: 'Открыть в редакторе' }).click()
      await page.getByText('ИИ подготовил изменения.', { exact: false }).waitFor()
      assert.equal(await page.evaluate(() => window.editedDraft.options.aiPlan.planId), 'revised')
      await page.getByRole('button', { name: 'Закрыть окно', exact: true }).last().click()
      await page.getByText('ИИ подготовил изменения.',{exact:false}).waitFor({state:'detached'})
      voiceText = 'Перенеси заказ на завтра'
      assert.equal(applyCalls,2)
      if(width===1365)await page.evaluate(()=>{window.formVariant='classic'})
      await page.evaluate(()=>window.openAi('event','voice'))
      await page.getByText('Говорите',{exact:true}).waitFor()
      await page.getByRole('button',{name:'Завершить запись',exact:true}).click()
      await page.getByText('ИИ подготовил изменения.',{exact:false}).waitFor()
      if(width===1365)await page.getByRole('tab',{name:'Финансы и Документы',exact:true}).click()
      else await page.locator('summary').filter({hasText:'Финансы'}).click()
      const sumInput=page.getByPlaceholder('Договорная сумма',{exact:true})
      await sumInput.fill('45000')
      await page.getByRole('button',{name:'Сохранить',exact:true}).click()
      await page.getByRole('alert').filter({hasText:'Ответ потерян'}).waitFor()
      assert.equal(await sumInput.isDisabled(),true)
      assert.equal(manualWrites,0)
      const manualSave = page.waitForResponse(response =>
        response.request().method() === 'PUT' && response.url().endsWith('/api/events/event'))
      await page.getByRole('button',{name:'Повторить / сверить',exact:true}).click()
      await manualSave
      await page.getByText('ИИ подготовил изменения.',{exact:false}).waitFor({state:'detached'})
      assert.equal(applyCalls,4)
      assert.deepEqual(manualPayloads,[{_id:'event',contractSum:45000}])
      await page.evaluate(()=>{window.formVariant='compact'})
      voiceText = 'Создай заявку, возьми телефон клиента из буфера обмена'
      await page.evaluate(()=>{window.createdDraft=null})
      await page.getByRole('button', {name:/^(Создать запись|Добавить заявку)/}).click()
      await page.getByRole('button', {name:'Создать/Ред. голосом ИИ',exact:true}).click()
      await page.getByText('Говорите',{exact:true}).waitFor()
      await page.getByRole('button', {name:'Завершить запись'}).click()
      await page.waitForFunction(()=>window.createdDraft?.initialEvent?.clientId==='client')
      assert.equal(await page.getByText('Уточнение голосового запроса',{exact:true}).count(),0)
      assert.equal(await page.getByRole('button',{name:'Создать/Ред. голосом ИИ',exact:true}).count(),0)
      voiceText = 'Свадьба 15 августа, возьми скопированный контакт Анны'
      await page.evaluate(()=>{window.createdDraft=null;window.renderCreatedDraft=true})
      await page.getByRole('button', {name:/^(Создать запись|Добавить заявку)/}).click()
      await page.getByRole('button', {name:'Создать/Ред. голосом ИИ',exact:true}).click()
      await page.getByText('Говорите',{exact:true}).waitFor()
      assert.equal(await page.getByRole('textbox').count(),0)
      await page.getByRole('button', {name:'Завершить запись'}).click()
      await page.waitForFunction(()=>window.createdDraft?.initialEvent?.clientId==='client')
      await page.getByText('Проверьте поля с меткой «ИИ».',{exact:false}).waitFor()
      assert.deepEqual(assistantRequests.slice(-2).map(({ inputSource, clipboardPhone }) => [inputSource, clipboardPhone]),
        [['voice', undefined], ['voice', '79992222222']])
      assert.equal(await page.getByText('Уточнение голосового запроса',{exact:true}).count(),0)
      assert.equal(await page.getByRole('button',{name:'Создать/Ред. голосом ИИ',exact:true}).count(),0)

      await page.close()
    }
    const shortPage = await browser.newPage({ viewport: { width: 390, height: 568 } })
    await shortPage.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming?terms=events`)
    await shortPage.getByRole('button', { name: /^(Создать запись|Добавить заявку)/ }).click()
    await shortPage.getByRole('group', { name: 'Заявка или мероприятие', exact: true }).waitFor()
    await shortPage.getByRole('button', { name: 'Создать/Ред. свободным текстом ИИ', exact: true }).last().scrollIntoViewIfNeeded()
    assert.equal(await shortPage.getByRole('button', { name: 'Создать/Ред. голосом ИИ', exact: true }).count(), 1)
    await shortPage.close()
    assert.deepEqual(errors, [])
  } finally {
    await Promise.all(browser.contexts().map((context) => context.close()))
  }
})

test('Полная оплата и расход голосом: способ оплаты уточняется, карточка без лишних меток', async () => {
  const original = 'за мероприятие 18 декабря в 19:00 Полная оплата; вторая транзакция на 4000 рублей — расход. Обе транзакции указаны на 18 декабря в 20:00.'
  const reply = 'обе наличными', question = 'Полная оплата 18 700 ₽, расход 4 000 ₽. Уточните способ оплаты.'
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, timezoneId: 'UTC' })
  const requests = [], errors = [], transcripts = [original, reply]
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(5000)
  try {
    await page.addInitScript(() => {
      window.AudioContext = window.webkitAudioContext = undefined
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } })
      window.MediaRecorder = class {
        static isTypeSupported() { return true }
        start() { this.state = 'recording' }
        stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) }); this.onstop?.() }
      }
    })
    const date = '2026-12-18T13:00:00Z'
    const plan = { ...paymentPlan, canRevise: true, eventPatch: {},
      transactionSummary: { count: 2, income: 18700, expense: 4000, net: 14700 },
      steps: [18700, 4000].map((amount, index) => ({ entity: 'transaction', operation: 'create', changes: [
        { field: 'type', label: 'Доход / расход', after: index ? 'expense' : 'income' },
        { field: 'amount', label: 'Сумма', after: amount }, { field: 'date', label: 'Дата', after: date },
        { field: 'paymentMethod', label: 'Способ оплаты', after: 'cash' },
      ] })) }
    await page.route('**/api/events/voice-transcript', route => route.fulfill({ json: { transcript: transcripts.shift() } }))
    await page.route('**/api/events/ai-voice/tts', route => route.fulfill({ status: 503, json: {} }))
    await page.route('**/api/events/ai-edit', route => {
      const body = route.request().postDataJSON()
      requests.push(body)
      return route.fulfill({ json: !body.eventId ? {
        intent: 'edit', candidates: [{ ...paymentCandidates[0], localDateLabel: '18.12.2026, 19:00' }],
      } : body.text.includes(reply) ? plan : { question } })
    })
    await page.route('**/api/events/event', route => route.fulfill({ json: { data: {
      _id: 'event', clientId: 'client', status: 'active', eventDate: '2026-12-18T12:00:00Z', contractSum: 25000,
      description: 'Исходное описание', additionalEvents: [],
    } } }))
    await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
    await page.getByRole('heading', { name: 'Заказы' }).waitFor()
    await page.evaluate(() => window.openAi(null, 'voice', { unified: true }))
    const click = name => page.getByRole('button', { name, exact: true }).click()
    await click('Завершить запись')
    await page.getByRole('button', { name: /18.12.2026, 19:00/ }).click()
    await page.getByText(question, { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: 'Заполнить вручную' }).count(), 0)
    await click('Ответить голосом')
    await click('Завершить запись')
    await page.getByText(/Итого без обязательств 14\s700 ₽/).waitFor()
    assert.deepEqual(requests.at(-1), { eventId: 'event', inputSource: 'voice', supportsActionPlan: true,
      text: `${original}\nВопрос помощника: ${question}\nУточнение: ${reply}` })
    assert.equal(await page.getByText(/Дата\s*·.*20:00/).count(), 2)
    await click('Открыть в редакторе')
    await page.getByText('ИИ подготовил изменения.', { exact: false }).waitFor()
    assert.equal(await page.getByText(/Дата:.*20:00/).count(), 2)
    const { initialEvent, aiFilledFields } = await page.evaluate(() => window.editedDraft.options)
    assert.deepEqual(aiFilledFields, [])
    assert.equal(initialEvent.contractSum, 25000)
    assert.equal(initialEvent.description, 'Исходное описание')
    assert.equal(initialEvent.eventDate, '2026-12-18T12:00:00Z')
    assert.equal(requests.some(req => req.mode === 'apply'), false)
    assert.equal(await page.evaluate(() => window.createdDraft), undefined)
    assert.deepEqual(errors, [])
  } finally { await page.close() }
})

test('Диалог ИИ: полная копия и переход к незавершённой заявке без повтора запроса', { timeout: 90000 }, async () => {
  const original = 'Создай заказ на 1 января в 16:00. Поставь задачу на 31 декабря в 17:00. Задачу обозначь как репетиция. Стоимость заказа 20 тысяч. Оплатили 5000 рублей.'
  const first = 'Когда и каким способом получили 5 000 рублей?'
  const reply = 'Фактическая оплата 5 тысяч рублей, переводом.'
  const second = 'Когда получили 5 000 рублей?'
  for (const mode of ['voice', 'text']) {
    const page = await browser.newPage({ viewport: { width: mode === 'voice' ? 390 : 1365, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] })
    page.setDefaultTimeout(5000)
    try {
      const requests = []
      const transcripts = [original, reply]
      await page.addInitScript(() => {
        window.AudioContext = window.webkitAudioContext = undefined
        Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } })
        window.MediaRecorder = class {
          static isTypeSupported() { return true }
          start() { this.state = 'recording' }
          stop() { this.state = 'inactive'; this.ondataavailable?.({ data: new Blob(['voice'], { type: 'audio/webm' }) }); this.onstop?.() }
        }
      })
      await page.route('**/api/events/voice-transcript', route => route.fulfill({ json: { transcript: transcripts.shift() } }))
      await page.route('**/api/events/ai-voice/tts', route => route.fulfill({ status: 503, json: {} }))
      await page.route('**/api/events/ai-edit', route => {
        requests.push(route.request().postDataJSON())
        return route.fulfill({ json: { intent: 'clarify', question: requests.length === 1 ? first : second,
          manualDraft: { fields: requests.length > 1 ? { contractSum: 20000 } : { contractSum: 20000, eventType: 'Свадьба', eventDate: '2027-01-01T09:00:00.000Z', additionalEvents: [{ title: 'Репетиция', date: '2026-12-31T10:00:00.000Z', done: false }] } },
        } })
      })
      await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
      await page.getByRole('heading', { name: 'Заказы' }).waitFor()
      await page.evaluate(mode => { document.body.classList.toggle('theme-dark', mode === 'voice'); window.openAi(null, mode, { unified: true }) }, mode)
      const button = name => page.getByRole('button', { name, exact: true })
      if (mode === 'voice') {
        await page.getByText('Говорите', { exact: true }).waitFor()
        await button('Завершить запись').click()
      } else {
        await page.getByRole('textbox').fill(original)
        await button('Разобрать запрос ИИ').click()
      }
      await page.getByText(first, { exact: true }).waitFor()
      assert.equal(await button('Скопировать диалог').count(), 1)
      if (mode === 'voice') {
        await button('Ответить голосом').click()
        await page.getByText('Говорите', { exact: true }).waitFor()
        await button('Завершить запись').click()
      } else {
        await page.getByRole('textbox').fill(reply)
        await button('Разобрать уточнение ИИ').click()
      }
      await page.getByText(second, { exact: true }).waitFor()
      const copy = button('Скопировать диалог')
      const manual = button('Заполнить вручную')
      for (const control of [copy, manual]) {
        const box = await control.boundingBox()
        assert.ok(box.height >= 40 && box.x >= 0 && box.x + box.width <= page.viewportSize().width)
      }
      if (process.env.AI_DIALOG_QA) {
        const out = process.env.AI_DIALOG_QA
        await fs.mkdir(out, { recursive: true })
        await page.screenshot({path: path.join(out, mode + '.png')})
        const rendered = await page.evaluate(() => {
          const clone = document.documentElement.cloneNode(true)
          clone.querySelectorAll('script').forEach(node => node.remove())
          const overlay = clone.querySelector('[aria-label="Уточните запрос голосом"]')
          if (overlay) clone.querySelector('body').replaceChildren(overlay)
          return '<!doctype html>' + clone.outerHTML
        })
        await fs.writeFile(path.join(out, mode + '.html'), rendered)
      }
      await copy.click()
      await page.getByText('Диалог скопирован', { exact: true }).waitFor()
      assert.equal(await page.evaluate(() => navigator.clipboard.readText()), `Вы: ${original}\n\nИИ: ${first}\n\nВы: ${reply}\n\nИИ: ${second}`)
      await page.evaluate(() => { window.renderCreatedDraft = true })
      await manual.click()
      await page.waitForFunction(() => window.createdDraft?.initialEvent?.contractSum === 20000)
      const draft = await page.evaluate(() => window.createdDraft)
      assert.equal(draft.status, 'draft')
      assert.equal(draft.initialEvent.status, 'draft')
      assert.equal(draft.initialEvent.eventType, 'Свадьба')
      assert.equal(draft.initialEvent.additionalEvents[0].title, 'Репетиция')
      assert.equal(draft.initialEvent.description, `${original}\n${reply}`)
      assert.ok(!draft.aiPlan && !draft.initialEvent.transactions)
      await page.getByText('Проверьте поля перед сохранением. Платежи не внесены.', { exact: true }).first().waitFor()
      assert.equal(requests.length, 2)
    } finally { await page.close() }
  }
})

test('AI voice clarification plays server TTS audio before using browser speech', { timeout: 60000 }, async () => {
  const page = await browser.newPage({ viewport: { width: 390, height: 850 } })
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
  try {
    await page.addInitScript(() => {
      window.playedServerAudio = []
      window.browserSpeechCount = 0
      window.AudioContext = undefined
      window.webkitAudioContext = undefined
      Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia: async () => ({
        getTracks: () => [{ stop() {} }],
      }) } })
      window.MediaRecorder = class {
        static isTypeSupported() { return true }
        constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm' }
        start() { this.state = 'recording' }
        stop() {
          this.state = 'inactive'
          this.ondataavailable?.({ data: new Blob(['test-audio'], { type: 'audio/webm' }) })
          this.onstop?.()
        }
      }
      window.SpeechSynthesisUtterance = class {
        constructor(text) { this.text = text; this.lang = ''; this.voice = null }
      }
      Object.defineProperty(window, 'speechSynthesis', { configurable: true, value: {
        getVoices() { return [] },
        speak() { window.browserSpeechCount++ },
        cancel() {},
      } })
      window.Audio = class {
        constructor(src) { this.src = src; window.playedServerAudio.push(src) }
        play() {
          this.onplay?.()
          setTimeout(() => this.onended?.(), 10)
          return Promise.resolve()
        }
        pause() {}
      }
    })
    await page.route('**/api/events/voice-transcript', (route) => route.fulfill({ json: { transcript: 'Добавь оплату' } }))
    await page.route('**/api/events/ai-edit', (route) => {
      const body = route.request().postDataJSON()
      assert.equal(body.text.includes('Добавь оплату'), true)
      return route.fulfill({ json: { question: 'Как получена оплата?' } })
    })
    let ttsRequests = 0
    await page.route('**/api/events/ai-voice/tts', async (route) => {
      ttsRequests++
      const body = route.request().postDataJSON()
      assert.equal(body.text, 'Как получена оплата?')
      await route.fulfill({
        status: 200,
        contentType: 'audio/mpeg',
        body: Buffer.from('ID3-test-audio'),
      })
    })
    await page.goto(`http://127.0.0.1:${server.address().port}/cabinet/eventsUpcoming`)
    await page.getByRole('heading', { name: 'Заказы' }).waitFor()
    await page.evaluate(() => window.openAi(null, 'voice', { unified: true }))
    await page.getByText('Говорите', { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Завершить запись' }).click()
    await page.getByRole('dialog', { name: 'Уточните запрос голосом' }).waitFor()
    await page.waitForFunction(() => window.playedServerAudio.length === 1)
    assert.equal(ttsRequests, 1)
    assert.equal(await page.getByRole('button', { name: 'Заполнить вручную' }).count(), 0)
    await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('Denied') } })
    await page.getByRole('button', { name: 'Скопировать диалог' }).click()
    await page.getByRole('alert').filter({ hasText: 'Не удалось скопировать' }).waitFor()
    assert.equal(await page.evaluate(() => window.browserSpeechCount), 0)
    await page.getByRole('button', { name: 'Повторить' }).click()
    await page.waitForFunction(() => window.playedServerAudio.length === 2)
    assert.equal(ttsRequests, 1, 'repeat reuses the fetched audio')
    assert.equal(await page.evaluate(() => window.browserSpeechCount), 0)
    assert.deepEqual(errors, [])
  } finally {
    await page.close()
  }
})
