const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-linked-tasks')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
import { createRoot } from 'react-dom/client'
import { createStore, Provider } from 'jotai'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SnackbarProvider } from 'notistack'
import ModalsPortal from '@layouts/modals/ModalsPortal'
import linkedTasks from '@layouts/modals/modalsFunc/eventAdditionalEventsFunc'
import editor from '@layouts/modals/modalsFunc/eventAdditionalEventEditorModal'
import modalsAtom from '@state/atoms/modalsAtom'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import settingsAtom from '@state/atoms/siteSettingsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import dimensions from '@state/atoms/windowDimensionsAtom'
import { bindQueryStore } from '@state/queryCollectionBridge'
const store = createStore()
const queryClient = new QueryClient()
bindQueryStore(store, queryClient)
store.set(dimensions, {width:innerWidth,height:innerHeight})
store.set(loggedUserAtom, {_id:'owner',role:'user',tenantId:'test'})
store.set(settingsAtom, {custom:{primaryEntityTerminology:'orders'}})
const at = (day,hour) => new Date(2026,11,day,hour).toISOString()
const user = (id,name) => ({_id:id, firstName:name, phone:'7000000000'+id,preferredContactChannel:'phone'})
window.clients = [user('1','Анна Петрова'), user('2','Сергей Миронов')]
window.work = {_id:'one',clientId:'1',otherContacts:[{clientId:'2',comment:'Организатор'}],
  eventType:'Выпускной',status:'active',eventDate:at(24,16),address:{street:'ул. Лесная, 12'},
  additionalEvents:[
    {_id:'a',title:'Проверить договор',date:at(17,12),done:true,doneAt:at(17,13)},
    {_id:'b',title:'Перезвонить',date:at(16,14),description:'Обсудить количество гостей и время начала.',googleSyncMode:'none'},
    {_id:'c',title:'Подготовить реквизит',date:at(18,9)},
    {_id:'d',title:'Подготовить акт',date:null},
  ]}
window.actions = []
const mark=(...args)=>window.actions.push(args)
let seq=0
const modalsFunc = {
  add:props=>store.set(modalsAtom,current=>[...current,{id:++seq,props}]),
  client:{view:id=>mark('client',id)},event:{view:id=>mark('event',id)},
  confirm:props=>mark('confirm',props.title)
}
store.set(itemsFuncAtom,{event:{set:async value=>mark('save',value)}})
store.set(modalsFuncAtom,modalsFunc)
window.schedule = () => editor({modalsFunc,requireScheduled:true,sourceItem:{date:null,title:''},
  onConfirm:item=>mark('schedule',item)})
modalsFunc.add(linkedTasks('one'))
createRoot(document.getElementById('root')).render(<Provider store={store}>
  <QueryClientProvider client={queryClient}><SnackbarProvider>
    <ModalsPortal/>
  </SnackbarProvider></QueryClientProvider>
</Provider>)
`
const mocks = {
  '@state/atoms': "export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom';export {default as modalsAtom} from '@state/atoms/modalsAtom'",
  '@helpers/useClientsQuery': 'export const useClientsQuery=()=>({data:window.clients})',
  '@helpers/useEventsQuery': 'export const useEventQuery=()=>({data:window.work})',
  '@components/NovofonCallButton': 'export default ({phoneIcon,className})=><button type="button" className={className} aria-label="Позвонить">{phoneIcon}</button>',
  'next/navigation': 'export const useRouter=()=>({refresh(){}});export const usePathname=()=>location.pathname;export const useSearchParams=()=>new URLSearchParams(location.search)',
  'next/image': 'export default ()=>null',
}

test('В связанных задачах доступны действия карточки, контакты, дата и исходный индекс', {timeout:180000}, async()=>{
  const harness=await startHarness(entry,mocks,await readFile('fonts/InterTight.css','utf8'))
  try {
    for (const width of [390,1365,320]) for (const dark of [false,true]) {
      const page = await harness.browser.newPage({viewport:{width,height:844},hasTouch:width<600})
      const errors = []
      const button = name => page.getByRole('button',{name,exact:typeof name==='string'})
      const row = page.locator('.additional-event-list-card').filter({hasText:'Перезвонить'})
      const menu = row.getByRole('button',{name:'Открыть меню задачи'})
      const shot = async name => {
        await page.screenshot({path:path.join(artifactDir,name+'-'+width+(dark?'-dark':'-light')+'.png'),animations:'disabled'})
        assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.cabinet-dialog')].every(el=>el.scrollWidth<=el.clientWidth+1)))
      }
      const last=()=>page.evaluate(()=>window.actions.at(-1))
      page.setDefaultTimeout(5800)
      page.on('pageerror',error=>errors.push(error.message))
      page.on('console',message=>{if(message.type()==='error')errors.push(message.text())})
      await page.clock.setFixedTime(new Date(2026,11,17,15))
      await page.route('**/api/**',route=>route.fulfill({json:{success:true,data:[]}}))
      await page.route('**/fonts/InterTight-*.woff2',route=>route.fulfill({
        path:path.resolve('public/fonts',path.basename(new URL(route.request().url()).pathname)),contentType:'font/woff2'
      }))
      try {
        await page.goto(harness.origin)
        await page.evaluate(value=>document.body.classList.toggle('theme-dark',value),dark)
        await row.waitFor()
        await page.evaluate(()=>document.fonts.ready)
        assert.ok(await row.evaluate(el=>{
          const swatch=document.createElement('span')
          swatch.style.backgroundColor='var(--cabinet-paper)'
          el.append(swatch)
          const matches=getComputedStyle(el).backgroundColor===getComputedStyle(swatch).backgroundColor
          swatch.remove()
          return matches
        }),'Карточку перекрывает старая тема')
        await shot('list')
        await row.getByRole('button',{name:'Отметить как выполнено'}).click()
        const save = await last()
        assert.equal(save[0],'save')
        assert.equal(save[1].additionalEvents[1]._id,'b')
        assert.equal(save[1].additionalEvents[1].done,true)
        await menu.press('ArrowDown')
        await page.getByRole('menuitem',{name:'Посмотреть заказ'}).waitFor()
        await shot('menu')
        await page.getByRole('menuitem',{name:'Удалить'}).click()
        assert.deepEqual(await last(),['confirm','Удаление задачи'])
        await page.getByRole('menu').waitFor({state:'detached'})
        assert.equal(await row.getAttribute('role'), 'group')
        await row.getByRole('button', { name: /Перезвонить/ }).press('Enter')
        const client=button(/Доп\. контакт.*Сергей Миронов/)
        await client.waitFor()
        await shot('view')
        await client.click()
        assert.deepEqual(await last(),['client','2'])
        await button(/Открыть заказ «Выпускной»/).click()
        await page.waitForFunction(()=>window.actions.at(-1)?.[0]==='event')
        assert.deepEqual(await last(),['event','one'])
        await menu.click()
        await page.getByRole('menuitem',{name:'Редактировать'}).click()
        await button('Сохранить').waitFor()
        await button('Встреча').click()
        await button('Через 3 дня').click()
        await button('18:00').click()
        await shot('editor')
        await button('Сохранить').click()
        await button('Сохранить').waitFor({state:'detached'})
        const edited=(await last())[1].additionalEvents[1]
        assert.equal(edited.title,'Встреча')
        assert.equal(edited._id,'b')
        assert.equal(edited.googleSyncMode,'none')
        assert.equal(new Date(edited.date).getDate(),20)
        assert.equal(new Date(edited.date).getHours(),18)
        await page.evaluate(()=>window.schedule())
        await button('Сохранить').click()
        await page.getByRole('alert').getByText(/Укажите название/).waitFor()
        await button('Жду задаток').click()
        await button('Завтра').click()
        await button('Сохранить').click()
        await button('Сохранить').waitFor({state:'detached'})
        assert.equal((await last())[0],'schedule')
        assert.deepEqual(errors,[])
      } catch(error) {
        await shot('error')
        throw new Error([width,dark,error.stack,...errors.slice(0,2),(await page.locator('body').innerText()).slice(0,620)].join('\n'))
      } finally {await page.close()}
    }
  } finally {await harness.close()}
})
