const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-cabinet-extra')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
import {createRoot} from 'react-dom/client'
import {createStore,Provider} from 'jotai'
import Calls from '@layouts/content/CallsContent'
import Feedback from '@layouts/content/FeedbackContent'
import Learning from '@layouts/content/LearningContent'
import Review from '@layouts/content/ReviewPageSettingsContent'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
const store = createStore()
window.logs=[]
store.set(loggedUserAtom,{_id:'a',tenantId:'tenant',role:'owner'})
store.set(modalsFuncAtom,{add:params=>window.logs.push(params.title), user:{firstRunTour:()=>window.logs.push('tour')}})
const View = ({calls:Calls,feedback:Feedback,learning:Learning,review:Review})[location.pathname.slice(1)]
createRoot(document.querySelector('#root')).render(<Provider store={store}><View/></Provider>)
`
const mocks = {
  'next/image': 'export default () => null',
  'next/link': 'export default ({children,href,className})=><a href={href} className={className}>{children}</a>',
  'next/dynamic': 'export default () => () => null',
  'next/navigation': 'export const useRouter=()=>({replace:path=>window.logs.push(path)});export const useSearchParams=()=>new URLSearchParams(location.search)',
  '@state/atoms': "export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom'",
  '@helpers/useSnackbar': 'export default ()=>({success(){},error(){}})',
  '@helpers/useLearningAccess': 'export default ()=>()=>({available:true})',
  '@helpers/useLearning': "export const useLearning=()=>({data:{readIds:[],knownIds:[],enabled:true},mutation:{mutate:args=>window.logs.push(args.action)}})",
  '@helpers/useCallsQuery': `const calls=['new','linked','ready'].map((status,i)=>({_id:String(i),phone:'+7 000 000-00-0'+i,status,durationSec:110,direction:'incoming',startedAt:'2026-12-16T08:13:00Z',aiSummary:i?'Обсудили время встречи':'Нужна консультация'}))
    export const useCallsQuery=({status})=>({data:{data:calls.filter(call=>status==='all'||call.status===status)}})
    export const useCallActions=()=>({})`,
  '@helpers/useClientsQuery': 'export const useClientActions=()=>({});export const useClientQuery=()=>({});export const useClientsQuery=()=>({data:[]})',
  '@helpers/tariffAccess': 'export const getUserTariffAccess=()=>({allowTelephony:!location.search.includes("noAccess"),allowAi:true})',
  '@helpers/callCoachAccess': 'export const canUseCallCoach=()=>true',
  '@helpers/useSupportTickets': `const ticket={id:'t',title:'Как добавить напоминание?',unread:true,category:'question',status:'open',lastMessageAt:'2026-12-16T09:00:00Z',createdByLabel:'Имя только для поддержки'}
    export const useSupportTicketMutations=()=>({createMutation:{},readMutation:{mutate:()=>window.logs.push('read')},statusMutation:{},replyMutation:{}})
    export const useSupportTicketsQuery=({status})=>({data:{pages:[{data:!status||status===ticket.status?[ticket]:[]}]}})
    export const useSupportTicketQuery=()=>({data:{pages:[{data:{ticket,messages:[{id:'m',body:'Откройте задачу',authorRole:'developer',createdAt:'2026-12-16T09:00:00Z'}]}}]}})`,
  '@components/CardButtons':'export default ()=>null',
  '@components/AudioPlayer':'export default ()=>null',
  '@components/ContactsIconsButtons':'export default ()=>null',
  '@components/CallAudioUpload':'export default ()=>null',
  '@components/SupportAttachmentPicker':'export default ()=>null',
  '@components/AndroidCallResults':'export default ()=>null',
}
test('Служебные панели кабинета сохраняют доступ к действиям, ограничения тарифа и явное чтение диалога', {timeout:180000}, async()=>{
  const harness = await startHarness(entry,mocks,'html,body{height:100%;overflow:hidden}#root{height:calc(100dvh - 120px);margin-top:54px}')
  try {
    for(const width of [390,1365,320]) for(const dark of [false,true]) {
      const page = await harness.browser.newPage({viewport:{width,height:844}})
      page.setDefaultTimeout(4500)
      const errors = []
      const button = name => page.getByRole('button',{name})
      const open = async name => {
        await page.goto(harness.origin+'/'+name)
        await page.evaluate(value=>document.body.classList.toggle('theme-dark',value),dark)
      }
      const shot = async name => {
        await page.screenshot({path:path.join(artifactDir,name+'-'+width+(dark?'-dark':'-light')+'.png'),animations:'disabled'})
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth <= innerWidth))
      }
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', msg => {if(msg.type()==='error') errors.push(msg.text())})
      await page.route('**/api/**',route=>route.fulfill({ json:{success:true,data:{allowClientReviews:true,reviewPage:{publicName:'Фотостудия'}}} }))
      try {
        await open('calls')
        await button(/Добавить вручную/).waitFor()
        await shot('calls')
        await button('Связанные').click()
        await button(/000-00-01/).click()
        assert.equal(await button(/000-00-00/).count(),0)
        if(width>=688) await button('Редактировать').click()
        assert.deepEqual(await page.evaluate(()=>window.logs),[width>=688?'Редактировать звонок':'Звонок'])
        await open('calls?noAccess')
        await page.getByText(/Для журнала звонков/).waitFor()
        assert.equal(await button(/000-00/).count(),0)
        await open('feedback')
        await button(/Как добавить/).waitFor()
        assert.equal(await page.getByText(/Имя только для поддержки/).count(),0)
        await shot('feedback')
        assert.deepEqual(await page.evaluate(()=>window.logs),[])
        await button(/Как добавить/).click()
        assert.deepEqual(await page.evaluate(()=>window.logs),['/cabinet/feedback?ticketId=t'])
        await open('feedback?ticketId=t')
        await page.getByText('Откройте задачу').waitFor()
        assert.equal(await page.getByLabel('Статус тикета').count(),0)
        await shot('dialog')
        assert.deepEqual(await page.evaluate(()=>window.logs),['read'])
        await open('learning')
        await button('Показать на примере').click()
        if(width<688) await page.locator('summary').first().click()
        await button('Отметить прочитанным').first().click()
        assert.deepEqual(await page.evaluate(()=>window.logs),['tour','read'])
        await shot('learning')
        await open('review')
        await page.getByRole('textbox',{name:'Публичное имя'}).fill('Ателье')
        await button('Тёмная').click()
        assert.equal(await button('Тёмная').getAttribute('aria-pressed'),'true')
        await shot('review')
        assert.deepEqual(errors,[])
      } catch(e) {
        await shot('failed')
        throw new Error([width,dark,e.stack,...errors.slice(0,3),(await page.locator('body').innerText()).slice(0,380)].join('\n'))
      } finally {await page.close()}
    }
  } finally { await harness.close() }
})
