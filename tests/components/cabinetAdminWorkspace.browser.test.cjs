const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')
process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-cabinet-admin')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
import {createRoot} from 'react-dom/client'
import {createStore,Provider} from 'jotai'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Users from '@layouts/content/UsersContent'
import News from '@layouts/content/SiteNewsContent'
import Tariffs from '@layouts/content/TariffsContent'
import Trial from '@layouts/content/RegistrationTrialSettingsContent'
import Promo from '@layouts/content/PromoCodesContent'
import layout from '@layouts/wrappers/CabinetWrapper.module.css'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
const store = createStore()
window.logs=[]
const record = (...args) => window.logs.push(args)
store.set(loggedUserAtom,{_id:'a',tenantId:'tenant',role:location.search?'user':'dev'})
const tariffs=[{_id:'paid',title:'Профи',price:1200,allowDocuments:true},{_id:'base',title:'Старт',price:0}]
store.set(tariffsAtom,tariffs)
store.set(modalsFuncAtom,{
  add:props=>record(props.title),confirm:props=>record(props.title),
  user:{add:()=>record('user'),view:id=>record('view',id),topup:id=>record('topup',id),tariffChange:id=>record('change',id),operationsHistory:id=>record('operations',id)},
  news:{add:()=>record('news'),edit:item=>record('edit',item._id)},
  tariff:{add:()=>record('plan'),edit:id=>record('tariff',id),delete:id=>record('delete',id)}
})
const View=({users:Users,news:News,tariffs:Tariffs,trial:Trial,promo:Promo})[location.pathname.slice(1)]
document.querySelector('#root').classList.add(layout.frame)
createRoot(document.querySelector('#root')).render(<Provider store={store}>
  <QueryClientProvider client={new QueryClient()}><View tariffs={tariffs} /></QueryClientProvider>
</Provider>)
`
const mocks = {
  'next/link': 'export default ({children,href,className})=><a href={href} className={className}>{children}</a>',
  '@state/atoms': "export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom'",
  '@state/selectors/loggedUserActiveRoleSelector': "import {atom} from 'jotai';export default atom(location.search?{}:{dev:true,users:{setRole:true}})",
  '@layouts/cards/TariffCard': 'export default ({tariff,onEdit,onDelete})=><article>{tariff.title}<button onClick={onEdit}>Изменить</button><button onClick={onDelete}>Удалить</button></article>',
  '@helpers/useSnackbar': 'export default ()=>({success(){},error(){}})',
  '@helpers/useEntityQueries':`const users=['Борис','Яна','Алексей'].map((firstName,index)=>({_id:String(index),firstName,registrationSource:'web',email:'account'+index+'@example.invalid',phone:'7000000000'+index,tariffId:index?'base':'paid',balance:650,eventsCount:5,requestsCount:3,tariffActiveUntil:'2026-12-31T12:00:00Z',createdAt:'2026-12-1'+index+'T10:00:00Z'}))
    export const useUsersQuery=()=>({data:users});export const useTariffsQuery=()=>({data:[{_id:'paid',title:'Профи'},{_id:'base',title:'Старт'}]})`,
  '@helpers/useUiDensity':'export default ()=>({isCompact:true})',
  '@helpers/CRUD':'export const putData=(url,body)=>window.logs.push([url,body.isPublished]);export const deleteData=()=>{throw new Error("Не ожидали удаления")}',
  '@components/ContentHeader':'export default () => null',
  '@components/PromoCodeHistory':'export const PromoCodeDelete=()=>null;export default ()=>null',
}
const news = [
  {_id:'n1',title:'Улучшения в календаре',items:['Открывайте задачи прямо из календаря'],createdAt:'2026-12-16T09:00:00Z'},
  {_id:'n2',title:'Новое назначение',isPublished:true,contentHtml:'<p>Поле назначения</p><script>window.logs.push("unsafe")</script>',publishedAt:'2026-12-10T09:00:00Z'},
]
const trial = {enabled:true,tariffId:'paid',durationDays:14,welcomeMessage:'Добро пожаловать! Тариф «{tariff}» подключён до {date}.'}
const codes = [
  {_id:'p',code:'FIRST',enabled:true,canDelete:true,amount:200,expiresAt:'2027-01-30T12:00:00Z'},
  {_id:'q',code:'NEXT',enabled:false,amount:100,usageCount:4,expiresAt:'2027-01-30T12:00:00Z'},
]
test('Панели администратора читают журнал и тариф, открывают нужный редактор и не публикуют без команды', {timeout:180000}, async()=>{
  const harness = await startHarness(entry,mocks,'html,body{height:100%;overflow:hidden}#root{display:block;height:calc(100dvh - 130px);margin-top:60px}')
  try {
    for(const width of [390,1365,320]) for(const dark of [false,true]) {
      const page = await harness.browser.newPage({viewport:{width,height:844}})
      page.setDefaultTimeout(5000)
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
      await page.route('**/api/**',route=>{
        const url = new URL(route.request().url())
        const data = url.pathname.includes('/news') ? news : url.pathname.includes('promo') ? codes : trial
        if(route.request().method()!=='GET')errors.push('Неожиданный запрос записи')
        return route.fulfill({ json:{success:true,data} })
      })
      const log = () => page.evaluate(()=>window.logs)
      try {
        await open('news?locked')
        await page.getByText('Доступно только администраторам').waitFor()
        assert.equal(await button(/Опубликовать/).count(),0)
        await open('news')
        await button(/Опубликовать новость/).waitFor()
        await shot('news')
        await button(/Редактировать новость «Улучшения/).click()
        await button(/Удалить новость «Улучшения/).click()
        if(width>=688) await button(/Новое назначение/).first().click()
        await page.getByText('Поле назначения').waitFor()
        assert.deepEqual(await log(),[['edit','n1'],['Удаление новости']])
        await open('tariffs?locked')
        await page.getByText('Доступно только администраторам').waitFor()
        assert.equal(await button(/Добавить тариф/).count(),0)
        await open('tariffs')
        if (width <= 603) {
          // Имитируем две развёрнутые карточки над нижней панелью.
          const list = page.getByRole('region', {name:'Список тарифов'})
          const { gap, clearance } = await list.evaluate(el => {
            for (const card of el.querySelectorAll('article')) card.style.minHeight = '430px'
            el.scrollTop = el.scrollHeight
            if (!el.scrollTop) throw Error('Список тарифов не прокручивается')
            const bottom = document.querySelector('#root').getBoundingClientRect().bottom
            return {
              gap: bottom - el.getBoundingClientRect().bottom,
              clearance: bottom - el.lastElementChild.getBoundingClientRect().bottom,
            }
          })
          assert.ok(Math.abs(gap) <= 1, 'Список должен доходить до нижней панели')
          assert.ok(clearance >= 20, 'Нижние действия должны быть выше ободка кнопки +')
        }
        await button('Добавить тариф').click()
        if(width>=688) {
          await button(/Профи/).click()
          await button('Изменить тариф').click()
          assert.deepEqual(await log(),[['plan'],['tariff','paid']])
        }
        await open('trial')
        await page.getByText('Предпросмотр').waitFor()
        await shot('trial')
        await button('Изменить').click()
        await page.getByRole('switch').click()
        await page.getByText('Не подключится').waitFor()
        await button('Отмена').click()
        assert.equal(await page.getByRole('switch').isChecked(),true)
        await open('promo')
        await button(/Создать промокод/).waitFor()
        await page.getByText('FIRST',{exact:true}).first().waitFor()
        await shot('promo')
        await button(/Создать промокод/).click()
        await page.getByRole('textbox',{name:'Код',exact:true}).fill('X')
        await button('Сохранить').click()
        await page.getByRole('alert').waitFor()
        await open('users')
        await page.getByText('Алексей',{exact:true}).first().waitFor()
        const row = page.getByRole('listitem').filter({ hasText: 'Алексей' })
        assert.equal(await row.getAttribute('aria-setsize'), '3')
        assert.equal(await row.getAttribute('aria-posinset'), '1')
        if (width < 688) {
          await row.getByText('Старт', { exact: true }).waitFor()
          await row.getByText('650 ₽', { exact: true }).waitFor()
          const menu = row.getByRole('button', { name: 'Открыть меню действий' })
          await page.mouse.move(0, 0)
          const trigger = await menu.evaluate(el => {
            const css = getComputedStyle(el)
            return [css.backgroundColor, css.boxShadow, el.offsetWidth, el.offsetHeight]
          })
          assert.deepEqual(trigger, ['rgba(0, 0, 0, 0)', 'none', 44, 44])
          await menu.press('Enter')
          await page.getByRole('menu').waitFor()
          await page.keyboard.press('Escape')
          await page.getByRole('menu').waitFor({state:'hidden'})
          assert.deepEqual(await log(), [])
          await row.locator('[role="group"] button[data-card-open]').press('Enter')
          assert.deepEqual(await log(), [['view', '2']])
          assert.ok(await row.locator('dd').evaluateAll(fields =>
            fields.length > 0 && fields.every(field => field.scrollWidth <= field.clientWidth + 1)
          ))
        }
        await shot('users')
        await page.getByRole('searchbox').fill('Яна')
        await page.getByText('Алексей',{exact:true}).first().waitFor({state:'detached'})
        if(width>=688) {
          await button('Сменить тариф').click()
          await button('Операции').click()
          assert.deepEqual(await log(),[['change','1'],['operations','1']])
        assert.equal(await page.getByText('Яна',{exact:true}).count(),2)
        assert.equal(await page.getByText('650 ₽',{exact:true}).count(),1)
        await button('Пополнить баланс').click()
        await button('Открыть профиль').click()
        assert.deepEqual((await log()).slice(-2),[['topup','1'],['view','1']])
        }
        assert.deepEqual(errors,[])
      } catch(e) {
        await shot('failed')
        throw new Error([width,dark,e.stack,...errors.slice(0,3),(await page.locator('body').innerText()).slice(0,380)].join('\n'))
      } finally {await page.close()}
    }
  } finally { await harness.close() }
})
