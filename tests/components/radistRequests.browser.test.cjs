const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const base = `
 import { createRoot } from 'react-dom/client'
 import { createStore, Provider } from 'jotai'
 import user from '@state/atoms/loggedUserAtom'
 const store=createStore(), root=createRoot(document.getElementById('root'))
 window.owner=(_id='one',role='dev',active=false)=>store.set(user,{_id,tenantId:_id,role,impersonation:{active},tariffId:'plan'})
 window.cache=()=>JSON.stringify([localStorage,sessionStorage,location.href])
`
const admin = base + `
 import {QueryClient} from '@tanstack/react-query'
 import {bindQueryStore} from '@state/queryCollectionBridge'
 bindQueryStore(store,new QueryClient())
 import Queue from './layouts/content/RadistRequestsContent'
 window.owner('one','user')
 root.render(<Provider store={store}><Queue/></Provider>)
`
const customer = base + `
 import {useAtomValue} from 'jotai'
 import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
 import tariffs from '@state/atoms/tariffsAtom'
 import {bindQueryStore} from '@state/queryCollectionBridge'
 import Settings, {useRadistStatus} from './components/RadistSettings'
 const client=new QueryClient()
 bindQueryStore(store,client)
 store.set(tariffs,[{_id:'plan',allowTelegramIntegration:true,allowVkIntegration:true,allowAvitoIntegration:true}])
 const cache=window.cache
 window.cache=()=>JSON.stringify([cache(),client.getQueriesData({})])
 window.owner('one','user')
 function Screen(){const status=useRadistStatus(useAtomValue(user));return <div data-started={status.warning} data-connected={status.connected}><Settings status={status}/></div>}
 root.render(<Provider store={store}><QueryClientProvider client={client}><Screen/></QueryClientProvider></Provider>)
`
async function open(t, entry, handler) {
  const h=await startHarness(entry,{'@helpers/useSnackbar':'export default ()=>({})'},
    'body{background:var(--cabinet-paper);color:var(--cabinet-ink)}#root{max-width:760px;margin:0 auto;padding:12px;height:auto}',{},{radistClients:true})
  const page=await h.browser.newPage(), errors=[], calls=[]
  page.setDefaultTimeout(3500)
  t.after(async()=>{await h.close();assert.deepEqual(errors,[])})
  page.on('pageerror',()=>errors.push('Ошибка страницы'))
  page.on('console',e=>{if(/marker/.test(e.text())||(e.type()==='error'&&!e.text().startsWith('Failed to load resource')))errors.push('Ошибка консоли')})
  await page.addInitScript(()=>{
    const request=window.fetch
    window.fetch=(url,options)=>{if(options.cache!=='no-store')throw Error('Кэш');return request(url,options)}
    Object.defineProperty(navigator,'clipboard',{value:{readText:()=>new Promise(resolve=>{window.finish=resolve})}})
  })
  await page.route('**/*',async route=>{
    const req=route.request()
    if(req.url()===h.origin+'/')return route.continue()
    if(req.url()!==h.origin+(entry===admin?'/api/admin/radist-requests':'/api/integrations/radist')){errors.push('Неожиданный адрес');return route.abort()}
    const body=req.postDataJSON()||{action:'get'}
    calls.push(body)
    const data=await handler(body)
    if(!data)return route.abort()
    if(data.status)return route.fulfill({status:data.status,json:{success:false,error:{message:'private-marker'}}})
    await route.fulfill({json:{success:true,data}})
  })
  await page.goto(h.origin)
  const button=name=>page.getByRole('button',{name,exact:typeof name==='string'})
  return {page,calls,button,click:name=>button(name).click()}
}
async function views(page, state, target) {
  for(const width of [320,390,1365])for(const dark of [false,true]){
    await page.setViewportSize({width,height:860})
    await page.evaluate(d=>document.body.classList.toggle('theme-dark',d),dark)
    await target.click()
    const result=await page.evaluate(async()=>{
      await new Promise(resolve=>requestAnimationFrame(resolve))
      await Promise.allSettled(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
      const problems=[]
      const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
      const lum=color=>{
        ctx.clearRect(0,0,1,1);ctx.fillStyle=color;ctx.fillRect(0,0,1,1)
        return [...ctx.getImageData(0,0,1,1).data].slice(0,3).reduce((sum,c,i)=>{
          const x=c/255
          return sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
        },0)+.05
      }
      for(const el of document.querySelectorAll('#root *')){
        if(!el.offsetWidth)continue
        if(el.matches('button,label')&&(el.offsetWidth<40||el.offsetHeight<40))problems.push(el.tagName+' размер')
        if(![...el.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()))continue
        let bg=el
        while(bg.parentElement&&getComputedStyle(bg).backgroundColor==='rgba(0, 0, 0, 0)')bg=bg.parentElement
        const ratio=lum(getComputedStyle(el).color)/lum(getComputedStyle(bg).backgroundColor)
        if(Math.max(ratio,1/ratio)<4.5)problems.push(el.tagName+' контраст '+el.textContent.slice(0,18))
      }
      if(document.documentElement.scrollWidth>innerWidth||[...document.querySelectorAll('section,main,form,fieldset')].some(e=>e.scrollWidth>e.clientWidth+1))problems.push('Переполнение')
      const doc=document.documentElement.cloneNode(true)
      doc.querySelectorAll('script,link,iframe,style').forEach(n=>n.remove())
      doc.querySelectorAll('input').forEach(n=>n.removeAttribute('value'))
      const style=document.createElement('style')
      style.textContent=[...document.styleSheets].flatMap(s=>[...s.cssRules].filter(r=>r.type!==CSSRule.IMPORT_RULE).map(r=>r.cssText)).join('\n').replace(/url\([^)]+\)/gi,'none')
      doc.querySelector('head').append(style)
      return {problems,html:'<!doctype html>'+doc.outerHTML}
    })
    assert.deepEqual(result.problems,[])
    assert.ok(!/<script|(?:private|session|late)-marker|https?:\/\/|data:image/.test(result.html))
    if(!state)continue
    const adminView=state.startsWith('admin-')
    if(adminView&&(!process.env.PERIOD_QA_DIR||width!==390))continue
    const name=path.join(artifactDir,`${adminView?'existing':'rq'}-${state}-${width}-${dark?'dark':'light'}`)
    await fs.writeFile(name+'.html',result.html)
    await page.screenshot({path:name+'.png',fullPage:true,animations:'disabled'})
  }
}

test('Очередь: независимая сверка, конфликт, отказ, повторное чтение и активация',async t=>{
  const row={companyId:77,id:'existing',existing:true,kind:'telegram',createdAt:'2026-12-10T07:00:00Z',state:'linking'}
  const other={...row,id:'other',companyId:88,state:'waiting',existing:false}
  let mode='ok'
  const {page,calls,click,button}=await open(t,admin,body=>{
    if(body.action==='get'){
      const done=['active','rejected'].includes(row.state)
      return {requests:done?[other]:[row,other],completed:done?[row]:[],partner:null}
    }
    if(mode==='wrong')return {status:422}
    if(mode==='stale')return {updated:true}
    row.state=body.state||'active';row.reason=body.reason
    if(mode==='race')return {status:409}
    if(mode==='lost')return null
    return body.action?{updated:true}:{activated:true}
  })
  await page.evaluate(()=>window.owner())
  await button(/№88/).waitFor()
  assert.match(await page.locator('#root').innerText(),/Ожидает закрепления/)
  await click(/№77/)
  const code=page.getByLabel('Код заявки от поддержки'), confirm='Подтвердить закрепление'
  const reference=require('node:crypto').randomBytes(6).toString('hex')
  const key=page.getByLabel('Ключ Радиста',{exact:true})
  await views(page,'admin-linking',code)
  assert.equal(await button('Подтвердить привязку').count(),0)
  await click(confirm);await click('Отклонить заявку')
  assert.equal(calls.length,1)
  await code.fill('private-marker');await click(confirm);assert.equal(calls.length,1)
  await click(/№88/)
  assert.equal(await button('Отклонить заявку').count(),0)
  await click(/№77/);assert.equal(await code.inputValue(),'')
  mode='race';await button('Передать на согласование').evaluate(b=>{b.click();b.click()})
  await page.getByText('На согласовании',{exact:true}).waitFor()
  await page.getByRole('alert').filter({hasText:/измен/}).waitFor()
  assert.deepEqual(calls.slice(1),[{action:'decision',id:row.id,from:'linking',state:'review'},{action:'get'}])
  await click(/№77/);await views(page,'admin-review',code)
  assert.equal(await button('Передать на согласование').count(),0)
  mode='wrong';await code.fill(reference);await code.press('Enter')
  await page.getByRole('alert').filter({hasText:/код/}).waitFor()
  assert.equal(await code.inputValue(),'')
  mode='stale';await code.fill(reference);await click(confirm)
  await page.getByText(/не подтверждён/i).waitFor()
  assert.equal(await key.count(),0)
  mode='lost';await code.fill(reference);await click(confirm)
  await code.waitFor({state:'detached'})
  const {reference:sent,...decision}=calls.at(-2)
  assert.ok(sent===reference)
  assert.deepEqual(decision,{action:'decision',id:row.id,from:'review',state:'waiting'})
  assert.ok(!(await page.evaluate(()=>window.cache()+document.body.innerText)).includes(reference))
  await click(/№77/);await views(page,'admin-waiting',key)
  mode='ok';await page.getByLabel('Причина отказа').selectOption('partner');await click('Отклонить заявку')
  await page.getByText('Отказано',{exact:true}).waitFor()
  assert.deepEqual(calls.at(-2),{action:'decision',id:row.id,from:'waiting',state:'rejected',reason:'partner'})
  await page.reload();await page.evaluate(()=>window.owner())
  await page.getByText('Не согласована смена партнёра').waitFor()
  await views(page,'admin-rejected',page.getByText('Не согласована смена партнёра'))
  assert.equal(await button(/№77/).count(),0)
  row.state='waiting';await click('Обновить');await click(/№77/)
  await key.fill('private-marker');await click('Подтвердить привязку')
  await page.getByText('Активировано',{exact:true}).waitFor()
  await click('Обновить');await page.getByText('Активировано',{exact:true}).waitFor()
  await views(page,'admin-active',page.getByText('Активировано',{exact:true}))
  assert.doesNotMatch(await page.evaluate(()=>window.cache()+document.body.innerText),/marker/)
})

test('Очередь: реквизиты оператора, проверка сохранения и отзыв доступа',async t=>{
  let partner=null, mode='stale'
  const {page,calls,click,button}=await open(t,admin,body=>{
    if(body.action==='get')return {requests:[],completed:[],partner}
    if(mode==='denied')return {status:403}
    if(mode==='ok')partner={fullName:body.fullName,partnerName:body.partnerName,promoCode:body.promoCode}
    return {saved:true}
  })
  await page.evaluate(()=>window.owner());await click('Настройки партнёра')
  const full=page.getByLabel(/ФИО/),save='Сохранить реквизиты'
  await views(page,'admin-partner',full)
  await full.fill('Примеровым Примером Примеровичем');await page.keyboard.press('Tab')
  await page.keyboard.type('Test');await page.getByLabel('Промокод').fill('TEST')
  await click(save);await page.getByText(/не подтверждён/i).waitFor()
  mode='ok';await click(save);await page.getByText('Реквизиты сохранены.').waitFor()
  assert.deepEqual(calls.at(-2),{action:'savePartner',fullName:'Примеровым Примером Примеровичем',partnerName:'Test',promoCode:'TEST'})
  await page.reload();await page.evaluate(()=>window.owner());await click('Настройки партнёра')
  assert.equal(await full.inputValue(),partner.fullName)
  mode='denied';await click(save);await page.getByRole('alert').filter({hasText:/назначенному оператору/}).waitFor()
  assert.equal(await button('Настройки партнёра').count(),0)
})

test('Очередь: права, вставка, смена заявки, отказ, потеря ответа и повторное чтение',async t=>{
  let requests=[11,22,null].map((companyId,i)=>({companyId,id:'row'+i,kind:'telegram',createdAt:'2026-12-10T07:00:00Z',state:companyId?'waiting':'unknown'}))
  let mode=403
  const {page,calls,click,button}=await open(t,admin,body=>{
    if(mode===403||mode&&body.action!=='get')return {status:mode}
    if(body.action==='get')return {requests}
    requests=requests.filter(r=>r.id!==body.id)
    return body.id==='row0'?{activated:true}:null
  })
  await page.getByText(/недоступ|Только|только/).first().waitFor()
  await page.evaluate(()=>window.owner('one','dev',true));await page.waitForTimeout(100)
  assert.deepEqual(calls,[])
  await page.evaluate(()=>window.owner())
  await page.getByRole('alert').filter({hasText:/назначенному оператору/}).waitFor()
  mode=0;await click('Обновить')
  await page.getByText(/Регистрация не подтверждена/).waitFor()
  assert.equal(await page.getByRole('button',{name:/№/}).count(),2)
  const input=page.locator('input[type=password]')
  await click(/№11/)
  await views(page,'admin',page.locator('label'))
  assert.ok(await input.evaluate(e=>document.activeElement===e))
  await page.keyboard.press('Tab')
  const paste='Вставить ключ Радиста'
  assert.ok(await button(paste).evaluate(e=>e===document.activeElement && (getComputedStyle(e).outlineStyle!=='none'||getComputedStyle(e).boxShadow!=='none')))
  await click(paste);await click(/№22/);await page.evaluate(()=>window.finish('late-marker'))
  assert.equal(await input.inputValue(),'')
  await click(paste);await input.fill('private-marker');await page.evaluate(()=>window.finish('late-marker'))
  assert.equal(await input.inputValue(),'private-marker')
  await click('Закрыть');await click(/№11/)
  assert.equal(await input.inputValue(),'')
  await click(paste);await page.evaluate(()=>window.finish('private-marker'))
  assert.equal(await input.inputValue(),'private-marker')
  mode=422;await click('Подтвердить привязку');await page.getByRole('alert').waitFor()
  assert.equal(await input.inputValue(),'')
  await click(/№22/)
  assert.equal(await page.getByRole('alert').count(),0)
  await click(/№11/)
  mode=0;await input.fill('private-marker');await button('Подтвердить привязку').evaluate(b=>{b.click();b.click()})
  await button(/№11/).waitFor({state:'detached'})
  await click(/№22/);await input.fill('private-marker');await page.evaluate(()=>window.owner('two'))
  await input.waitFor({state:'detached'});await click(/№22/);assert.equal(await input.inputValue(),'')
  await input.fill('private-marker');await click('Подтвердить привязку');await button(/№22/).waitFor({state:'detached'})
  assert.deepEqual(calls.filter(c=>c.id).map(c=>[c.id,c.apiKey==='private-marker']),[['row0',true],['row0',true],['row1',true]])
  assert.doesNotMatch(await page.evaluate(()=>window.cache()+document.body.innerText),/marker/)
  requests=[];await click('Обновить');await page.getByText(/Заявок нет/).waitFor()
})

test('Владелец: выбор, согласие, ожидание, фокус, подтверждение входа и повторный запрос',async t=>{
  let wizard={state:'empty',canRegister:true}, configured=false
  const {page,calls,button,click}=await open(t,customer,body=>{
    if(['register','requestAccess'].includes(body.action))wizard={state:'waiting',requestedKind:body.kind,companyId:11}
    if(body.action==='qrStart')return {wizard:{session:{id:'session-marker',step:'qr',kind:'telegram',qr:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',qrUntil:Date.now()+10000,until:Date.now()+300000}}}
    return {configured,wizard,sources:[]}
  })
  await button('Телеграм').waitFor()
  assert.equal(await page.locator('input').count(),0)
  assert.equal(await page.getByRole('button').count(),4)
  await click('Телеграм')
  await views(page,null,page.locator('label').first())
  await page.locator('[name=name]').fill('Тест Пример')
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await page.locator('[name=companyName]').fill('Пример');await page.locator('[name=email]').fill('test@example.test');await page.locator('[name=phone]').fill('+70000000000')
  assert.ok(await button('Отправить заявку').isDisabled())
  await page.getByRole('checkbox').check();await click('Отправить заявку')
  const waiting=page.getByText('Заявка на подключение принята')
  await waiting.waitFor();await page.reload();await waiting.waitFor()
  await page.locator('[data-started=true][data-connected=false]').waitFor()
  assert.match(await page.locator('#root').innerText(),/Телеграм/)
  assert.doesNotMatch(await page.locator('#root').innerText(),/Служебная|Привязать компанию/)
  await views(page,'waiting',button('Проверить статус'))
  assert.ok(calls[1].consent && calls[1].kind==='telegram' && calls[1].name==='Тест Пример')
  configured=true;wizard={state:'ready',requestedKind:'telegram',companyId:11,pending:[],canStart:true}
  await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
  await button('Подтвердить подключение').waitFor()
  assert.equal(calls.some(c=>c.action==='qrStart'),false)
  await click('Подтвердить подключение');await page.getByRole('img').waitFor()
  assert.doesNotMatch(await page.evaluate(()=>window.cache()),/marker|example.test/)
  configured=false;wizard={state:'disconnected',canRequestAccess:true,requestedKind:'telegram'}
  await page.reload();await click('МАКС');assert.equal(await page.locator('[name=email]').count(),0)
  await page.getByRole('checkbox').check();await click('Запросить доступ');await waiting.waitFor()
  assert.deepEqual(calls.find(c=>c.action==='requestAccess'),{action:'requestAccess',kind:'max_personal',consent:true})
  wizard={state:'unknown',requestedKind:'max_personal'}
  await click('Проверить статус');await page.getByText(/Регистрация не подтверждена/).waitFor()
  assert.equal(await page.locator('input').count(),0)
})

test('Опрос только в ожидании; после потери ответа сверяем заявку без вывода тела ошибки',async t=>{
  let wizard={state:'disconnected',canRequestAccess:true}
  const {page,click,calls,button}=await open(t,customer,body=>{
    if(body.action==='requestAccess'){
      wizard={state:'waiting',requestedKind:'whatsapp',companyId:9}
      return {status:502}
    }
    return {configured:wizard.state==='ready',wizard,sources:[]}
  })
  await page.clock.install()
  await page.reload();await click('WhatsApp')
  await page.getByRole('checkbox').check();await click('Запросить доступ')
  await page.getByText('Заявка на подключение принята').waitFor()
  assert.doesNotMatch(await page.locator('#root').innerText(),/marker/)
  assert.equal(await page.getByRole('alert').count(),0)
  wizard={state:'ready',requestedKind:'whatsapp',canStart:true,companyId:9,pending:[]}
  await page.clock.fastForward(31000)
  await button('Подтвердить подключение').waitFor()
  await page.getByText(/отдельное подключение WhatsApp/).waitFor()
  const count=calls.length
  await page.clock.fastForward(61000)
  assert.equal(calls.length,count)
  await click('Выбрать другой канал');await click('МАКС')
  await page.getByText('МАКС · личный аккаунт').waitFor()
  assert.equal(calls.filter(c=>c.action==='requestAccess').length,1)
})
