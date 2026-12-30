const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
 import { createRoot } from 'react-dom/client'
 import { createStore, Provider } from 'jotai'
 import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
 import tariffs from '@state/atoms/tariffsAtom'
 import {bindQueryStore} from '@state/queryCollectionBridge'
 import Settings, {useRadistStatus} from './components/RadistSettings'
 const store=createStore(), root=createRoot(document.getElementById('root'))
 const client=new QueryClient()
 bindQueryStore(store,client)
 store.set(tariffs,[{_id:'plan',allowTelegramIntegration:true,allowVkIntegration:true,allowAvitoIntegration:true}])
 window.cache=()=>JSON.stringify([client.getQueriesData({}),localStorage,sessionStorage,location.href])
 function Screen({user,open}){const status=useRadistStatus(user);return open && <Settings status={status}/>}
 window.show=(_id='one',role='dev',open=true)=>root.render(<Provider store={store}><QueryClientProvider client={client}>
  {_id && <Screen open={open} user={{_id,tenantId:_id,role,tariffId:'plan'}}/>}
 </QueryClientProvider></Provider>)
 window.show()
`
const ready = {configured:true,sources:[],wizard:{state:'ready',companyId:9,canStart:true,pending:[]}}
const qr = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const choices = {vk_direct:'ВКонтакте',telegram:'Телеграм',max_personal:'МАКС',whatsapp:'WhatsApp'}
async function snapshot(page, name) {
  await page.evaluate(async()=>{
    await new Promise(resolve=>requestAnimationFrame(resolve))
    await Promise.allSettled(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
  })
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth &&
    [...document.querySelectorAll('button')].every(b=>b.offsetHeight>=40 && b.offsetWidth>=40)))
  const html = await page.evaluate(()=>{
    const doc=document.documentElement.cloneNode(true)
    doc.querySelectorAll('script,link,iframe,style').forEach(n=>n.remove())
    const style=document.createElement('style')
    style.textContent=[...document.styleSheets].flatMap(s=>[...s.cssRules].filter(r=>r.type!==CSSRule.IMPORT_RULE).map(r=>r.cssText)).join('\n').replace(/url\([^)]+\)/gi,'none')
    doc.querySelector('head').append(style)
    return '<!doctype html>'+doc.outerHTML
  })
  assert.doesNotMatch(html,/<script|session-marker|password-marker|data:image\/png/)
  const saved=await page.context().browser().newPage()
  const requests=[]
  try {
    await saved.setViewportSize(page.viewportSize())
    await saved.route('**/*',route=>{requests.push(route.request().url());return route.abort()})
    await saved.setContent(html)
    const layout=p=>p.getByRole('button').first().evaluate(b=>[b.offsetWidth,b.offsetHeight,getComputedStyle(b).color])
    assert.deepEqual(await layout(saved),await layout(page))
    assert.deepEqual(requests,[])
  } finally {await saved.close()}
  await fs.writeFile(path.join(artifactDir,name+'.html'),html)
  await page.screenshot({path:path.join(artifactDir,name+'.png'),fullPage:true,animations:'disabled'})
}
let h
test.before(async()=>{h=await startHarness(entry,{'@helpers/useSnackbar':'export default ()=>({})'},
  'body{background:var(--cabinet-paper);color:var(--cabinet-ink)}#root{max-width:760px;margin:0 auto;padding:16px;height:auto}')})
test.after(()=>h?.close())
async function open(t, handler) {
  const page=await h.browser.newPage()
  page.setDefaultTimeout(3500)
  const calls=[],errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('console',e=>{if(e.type()==='error'&&!e.text().startsWith('Failed to load resource'))errors.push(e.text())})
  t.after(async()=>{await page.close();assert.deepEqual(errors,[])})
  await page.route('**/*',async route=>{
    const req=route.request()
    if(req.url()===h.origin+'/')return route.continue()
    if(req.url()!==h.origin+'/api/integrations/radist'){errors.push('Посторонний запрос');return route.abort()}
    const body=req.postDataJSON()||{action:'get'}
    calls.push(body)
    const data=await handler(body)
    if(data.status)return route.fulfill({status:data.status,json:{success:false,error:{message:'Отказ',code:data.code}}})
    await route.fulfill({json:{success:true,data}})
  })
  await page.goto(h.origin)
  const btn=name=>page.getByRole('button',{name,exact:true})
  return {page,calls,btn,click:name=>btn(name).click()}
}

const existing='У меня есть кабинет Радиста'
const prepare='Подготовить обращение'
const sent='Я отправил обращение'
const emptyCompany={configured:false,wizard:{state:'empty',canRegister:true,canLinkExisting:true}}
const preview={message:'Тестовое обращение в поддержку',reference:'synthetic-marker'}

async function existingViews(page,state){
  for(const width of [320,390,1365])for(const dark of [false,true]){
    await page.setViewportSize({width,height:860})
    await page.evaluate(d=>document.body.classList.toggle('theme-dark',d),dark)
    const problems=await page.evaluate(async()=>{
      await new Promise(resolve=>requestAnimationFrame(resolve))
      await Promise.allSettled(document.getAnimations().filter(a=>a instanceof CSSTransition).map(a=>a.finished))
      const failures=document.documentElement.scrollWidth>innerWidth?['перенос']:[]
      const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true})
      const luminance=color=>{
        ctx.fillStyle=color;ctx.fillRect(0,0,1,1)
        return [...ctx.getImageData(0,0,1,1).data].slice(0,3).reduce((sum,c,i)=>{
          const x=c/255
          return sum+[.2126,.7152,.0722][i]*(x<=.04045?x/12.92:((x+.055)/1.055)**2.4)
        },0)+.05
      }
      for(const el of document.querySelectorAll('#root button,#root a,#root label,#root p,#root h3,#root textarea')){
        if(el.matches('button,a,label')&&(el.offsetWidth<40||el.offsetHeight<40))failures.push(el.tagName+' размер')
        if(el.matches(':disabled'))continue
        let bg=el
        while(bg.parentElement&&getComputedStyle(bg).backgroundColor==='rgba(0, 0, 0, 0)')bg=bg.parentElement
        const ratio=luminance(getComputedStyle(el).color)/luminance(getComputedStyle(bg).backgroundColor)
        if(Math.max(ratio,1/ratio)<4.5)failures.push(el.tagName+' контраст')
      }
      return failures
    })
    assert.deepEqual(problems,[],`${state} ${width} ${dark}: ${problems}`)
    if(width===390&&process.env.PERIOD_QA_DIR)await snapshot(page,`existing-client-${state}-390-${dark?'dark':'light'}`)
  }
}

test('Действующий кабинет: предпросмотр отдельно, потеря ответа, сверка и отказ',async t=>{
  let cfg=emptyCompany
  const {page,btn,click,calls}=await open(t,({action})=>{
    if(action==='previewExisting')return preview
    if(action==='linkExisting'){
      cfg={configured:false,wizard:{state:'linking',requestedKind:'telegram',existing:true}}
      return {status:502}
    }
    return cfg
  })
  await click('Телеграм');await existingViews(page,'choice')
  await btn(existing).focus();await page.keyboard.press('Tab');await page.keyboard.press('Shift+Tab')
  assert.ok(await btn(existing).evaluate(b=>b===document.activeElement&&getComputedStyle(b).outlineStyle!=='none'))
  await page.keyboard.press('Enter');await btn(prepare).waitFor();await existingViews(page,'number')
  const field=page.getByLabel('Номер компании в Радисте')
  await field.fill('2147483647');assert.ok(await btn(prepare).isEnabled())
  for(const value of ['0','2147483648','9007199254740992','1e3','-1']){
    await field.fill(value);assert.ok(await btn(prepare).isDisabled())
  }
  await field.fill('876543');await field.press('Enter')
  await btn(sent).waitFor();assert.ok(await btn(sent).isDisabled())
  await existingViews(page,'preview')
  assert.equal(await page.getByRole('link').getAttribute('href'),'https://radist.online/support')
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:undefined}))
  await click('Скопировать обращение');await page.getByText(/вручную/).waitFor()
  assert.deepEqual(calls,[{action:'get'},{action:'previewExisting',kind:'telegram',companyId:876543}])
  assert.doesNotMatch(await page.evaluate(()=>window.cache()),/synthetic-marker|876543|Тестовое обращение/)
  await page.getByRole('checkbox').check();await click(sent)
  await page.getByText('Ожидает закрепления',{exact:true}).waitFor()
  await existingViews(page,'linking')
  assert.deepEqual(calls.slice(-2),[{action:'linkExisting',kind:'telegram',companyId:876543,reference:preview.reference,consent:true},{action:'get'}])
  for(const [state,title] of [['review','На согласовании'],['waiting','Требуется ключ'],['rejected','Не согласована смена партнёра']]){
    cfg={configured:false,wizard:{state,existing:true,canLinkExisting:state==='rejected',reason:'partner'}}
    await page.evaluate(()=>window.dispatchEvent(new Event('focus')))
    await page.getByText(title,{exact:true}).waitFor()
    await existingViews(page,state)
  }
  await page.reload();await click('Начать заново');await click('МАКС')
  assert.equal(await field.inputValue(),'')
  await field.fill('12');await click(prepare);assert.ok(await btn(sent).isDisabled())
})

test('Действующий кабинет: отключённый путь, занятая почта, запоздалый ответ и отзыв прав',async t=>{
  let cfg={configured:false,wizard:{...emptyCompany.wizard,canLinkExisting:false}}
  let release,late=true
  const gate=new Promise(resolve=>{release=resolve})
  const {page,btn,click,calls}=await open(t,async({action})=>{
    if(action==='register')return {status:409,code:'email_exists'}
    if(action==='previewExisting'){
      if(!late)return {status:403}
      await gate;return preview
    }
    return cfg
  })
  await page.getByText(/настроить данные партнёра/).waitFor();await click('ВКонтакте')
  assert.equal(await btn(existing).count(),0)
  cfg=emptyCompany;await page.reload();await click('WhatsApp');await click('Зарегистрировать компанию')
  for(const [name,value] of Object.entries({name:'Пример',companyName:'Тест',email:'test@example.test',phone:'123'}))await page.locator(`input[name=${name}]`).fill(value)
  await page.getByRole('checkbox').check();await click('Отправить заявку');await click(existing)
  const field=page.getByLabel('Номер компании в Радисте')
  await field.fill('12');await btn(prepare).evaluate(b=>{b.click();b.click()})
  await btn('Готовим обращение…').waitFor()
  try{
    await page.evaluate(()=>window.show('two'));await click('ВКонтакте');await click(existing)
    assert.equal(await field.inputValue(),'')
  }finally{late=false;release()}
  await field.fill('34');await click(prepare);await page.getByText(/Доступ к Радисту закрыт/).waitFor()
  assert.equal(await btn(sent).count(),0)
  assert.deepEqual(calls.filter(c=>c.action!=='get').map(c=>[c.action,c.kind]),[['register','whatsapp'],['previewExisting','whatsapp'],['previewExisting','vk_direct']])
})

test('Действующий кабинет: смена номера, конфликт, двойной клик и повторное чтение после успеха',async t=>{
  let cfg=emptyCompany,conflict=true
  const {page,btn,click,calls}=await open(t,({action,companyId})=>{
    if(action==='previewExisting')return {...preview,reference:`marker-${companyId}`}
    if(action==='linkExisting'){
      if(conflict)return {status:409}
      cfg={configured:false,wizard:{state:'review'}}
      return {configured:false,wizard:{state:'linking'}}
    }
    return cfg
  })
  await click('МАКС');await click(existing)
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{value:{writeText:text=>{window.copied=text}}}))
  for(const id of ['12','13','14']){
    await page.getByLabel('Номер компании в Радисте').fill(id);await click(prepare)
    assert.ok(await btn(sent).isDisabled());await page.getByRole('checkbox').check()
    if(id==='12'){
      await click('Скопировать обращение');assert.equal(await page.evaluate(()=>window.copied),preview.message)
    }else{
      await btn(sent).evaluate(b=>{b.click();b.click()})
      if(!conflict)break
      await page.getByText(/Прежний код мог устареть/).waitFor();assert.equal(await btn(sent).count(),0);conflict=false
      continue
    }
    await click('Изменить номер')
  }
  await page.getByText('На согласовании',{exact:true}).waitFor()
  assert.deepEqual(calls.filter(c=>c.action==='linkExisting').map(c=>c.reference),['marker-13','marker-14'])
  assert.equal(calls.at(-1).action,'get')
})

test('Скрытая вкладка: пауза, один опрос при возврате и очистка после закрытия',async t=>{
  const session={id:'visibility',kind:'whatsapp',step:'qr',qr,qrUntil:Date.now()+60000,until:Date.now()+300000}
  const {page,click,calls}=await open(t,({action})=>action==='get'?ready:{wizard:{session}})
  await page.clock.install()
  await click('WhatsApp');await click('Подтвердить подключение')
  await page.getByRole('img').waitFor()
  const visible=hidden=>page.evaluate(value=>{
    Object.defineProperty(document,'hidden',{configurable:true,value})
    document.dispatchEvent(new Event('visibilitychange'))
    document.dispatchEvent(new Event('visibilitychange'))
  },hidden)
  const polls=()=>calls.filter(c=>c.action==='qrPoll').length
  await visible(true)
  await page.clock.fastForward(11000)
  await page.waitForTimeout(100)
  assert.equal(polls(),0)
  await visible(false)
  await page.waitForFunction(()=>document.querySelector('img')&&!document.querySelector('fieldset:disabled'))
  await page.waitForTimeout(100)
  assert.equal(polls(),1)
  await visible(true)
  await page.evaluate(()=>window.show('one','dev',false))
  await page.locator('img').waitFor({state:'detached'})
  await visible(false);await page.clock.fastForward(6000)
  await page.waitForTimeout(100)
  assert.equal(polls(),1)
})

test('После сна истёкший сеанс не опрашивается',async t=>{
  const session={id:'deadline',kind:'telegram',step:'checking',until:Date.now()+30000}
  const {page,click,calls,btn}=await open(t,({action})=>action==='get'?ready:{wizard:{session}})
  await click('Телеграм');await click('Подтвердить подключение')
  await btn('Отменить вход').waitFor()
  await page.evaluate(end=>{
    Object.defineProperty(document,'hidden',{configurable:true,value:true})
    document.dispatchEvent(new Event('visibilitychange'))
    Date.now=()=>end+1
    Object.defineProperty(document,'hidden',{configurable:true,value:false})
    document.dispatchEvent(new Event('visibilitychange'))
  },session.until)
  await page.getByText(/Время входа истекло/).waitFor()
  assert.ok(!calls.some(c=>c.action==='qrPoll'))
})

test('Заявка: потеря обоих ответов, повтор чтения, новое согласие и сброс кабинета',async t=>{
  const empty={configured:false,wizard:{state:'empty',canRegister:true}}
  let response=empty
  const {page,click,calls,btn}=await open(t,({action})=>{
    if(action==='register')response={status:502}
    return response
  })
  const fields={name:'Пример Тестовый',companyName:'Синтетика',email:'draft@example.test',phone:'+10000000000'}
  const field=k=>page.locator(`input[name="${k}"]`)
  await click('МАКС')
  for(const [key,value] of Object.entries(fields))await field(key).fill(value)
  const submit=async()=>{
    await page.getByRole('checkbox').check();await click('Отправить заявку')
    await btn('Повторить загрузку').waitFor()
    assert.equal(await btn('Отправить заявку').count(),0)
    for(const value of Object.values(fields))assert.ok(!(await page.evaluate(()=>window.cache())).includes(value))
  }
  await submit()
  response=empty;await click('Повторить загрузку')
  await btn('Отправить заявку').waitFor()
  for(const [key,value] of Object.entries(fields))assert.equal(await field(key).inputValue(),value)
  assert.ok(await btn('Отправить заявку').isDisabled())
  assert.deepEqual(calls.map(c=>c.action),['get','register','get','get'])
  await submit()
  response={status:403};await click('Повторить загрузку')
  await page.getByText(/Доступ к Радисту закрыт/).waitFor()
  assert.equal(await page.locator('input').count(),0)
  response=empty;await page.evaluate(()=>window.show('two'));await click('МАКС')
  for(const key of Object.keys(fields))assert.equal(await field(key).inputValue(),'')
  await field('name').fill(fields.name)
  await page.evaluate(()=>window.show('three'));await click('МАКС')
  assert.equal(await field('name').inputValue(),'')
})

test('Отказ Радиста: забыть только после сверки остановки каналов и чатов',async t=>{
  const forget='Удалить связь только из Ведело'
  let active=true, chat=true, release
  const gate=new Promise(resolve=>{release=resolve})
  const {page,click,btn,calls}=await open(t,async ({action})=>{
    if(action==='disconnect')return {status:403,code:'provider_error'}
    if(action==='forget')return {configured:false,wizard:{state:'disconnected',canRequestAccess:true}}
    if(!active)await gate
    return {...ready,sources:[{id:1,kind:'telegram',name:'Пример',active}],threads:[{active:chat}]}
  })
  await click('Отключить Радист')
  active=false
  try {
    await click('Удалить подключение')
    await page.getByText('Проверяем подключение…').waitFor()
    assert.equal(await btn(forget).count(),0)
    assert.equal(await page.getByText(/Пример/).first().isVisible(),false)
  } finally {release()}
  await page.getByText('Отказ').waitFor()
  assert.equal(await btn(forget).count(),0)
  chat=false
  await click('Удалить подключение')
  await click(forget)
  await page.getByText('Доступ отключён').waitFor()
  assert.deepEqual(calls.map(c=>c.action),['get','disconnect','get','disconnect','get','forget'])
  assert.equal(calls.at(-1).confirmed,true)
})

test('Отказ Радиста при входе: сверка, затем локальный отказ без повтора',async t=>{
  let code='provider_error'
  const {page,click,calls}=await open(t,({action})=>action==='get'?ready:{status:401,code})
  await click('Телеграм');await click('Подтвердить подключение')
  await click('Телеграм');code=undefined;await click('Подтвердить подключение')
  await page.getByText(/Доступ к Радисту закрыт/).waitFor()
  assert.deepEqual(calls.map(c=>c.action),['get','qrStart','get','qrStart'])
})

test('WhatsApp после общей проверки: продолжение login при наличии источника',async t=>{
  const sources=Object.keys(choices).map((kind,id)=>({kind,id:id+1,name:'Пример'}))
  const pending=[{kind:'whatsapp',state:'login'}]
  let cfg={...ready,sources:sources.slice(0,3),wizard:{...ready.wizard,pending}}
  const {page,click,calls,btn}=await open(t,({action})=>{
    if(action==='refresh')cfg={...cfg,sources}
    if(action==='qrStart')cfg={...ready,sources}
    return cfg
  })
  await click('Проверить подключение')
  await page.getByText(/Проверка завершена/).waitFor()
  await click('Продолжить вход · WhatsApp')
  await page.getByText(/уже созданное подключение/).waitFor()
  await click('Подтвердить подключение')
  await page.getByText(/аккаунт добавлен/).waitFor()
  assert.equal(await btn('WhatsApp').count(),0)
  assert.equal(await btn('Продолжить вход · WhatsApp').count(),0)
  assert.deepEqual(calls.filter(c=>c.action.startsWith('qr')),[{action:'qrStart',kind:'whatsapp',confirmed:true}])
})

test('Четвёртый источник после общей проверки требует qrCheck, а не нового входа',async t=>{
  const sources=Object.keys(choices).map((kind,id)=>({kind,id:id+1,name:'Пример'}))
  const pending=[{kind:'whatsapp',state:'sources'}]
  let cfg={...ready,sources:sources.slice(0,3),wizard:{...ready.wizard,pending}}
  const {page,click,calls,btn}=await open(t,({action})=>{
    if(action==='refresh')cfg={...cfg,sources}
    if(action==='qrCheck')cfg={...ready,sources}
    return cfg
  })
  await btn('Проверить источник').waitFor();await click('Проверить подключение')
  await page.getByText(/Проверка завершена/).waitFor()
  await click('Проверить источник')
  await page.getByText(/аккаунт добавлен/).waitFor()
  assert.equal(await btn('Проверить источник').count(),0)
  assert.deepEqual(calls.filter(c=>c.action.startsWith('qr')),[{action:'qrCheck',kind:'whatsapp'}])
})

test('Компания: согласие, ожидание без повтора, серверная привязка и запрет партнёра',async t=>{
  let cfg={configured:false,wizard:{state:'empty',canRegister:true}}
  const {page,calls,click,btn}=await open(t,({action})=>{
    if(action==='register')cfg={configured:false,wizard:{state:'waiting',companyId:12,requestedKind:'telegram',canBind:false}}
    if(action==='bindServer')cfg={...ready,wizard:{...ready.wizard,canStart:false},sources:[{id:7,kind:'avito',name:'Объявления',active:true}]}
    return cfg
  })
  await click('Телеграм')
  for(const [label,value] of [['Имя и фамилия','Тест Пример'],['Компания','Пример'],['Электронная почта','test@example.test'],['Телефон','+100****0000']])await page.getByLabel(label,{exact:true}).fill(value)
  assert.ok(await btn('Отправить заявку').isDisabled())
  assert.deepEqual(calls,[{action:'get'}])
  await page.getByRole('checkbox').check()
  await click('Отправить заявку')
  await page.getByText(/Заявка на подключение принята/).waitFor()
  assert.equal(await page.getByRole('checkbox').count(),0)
  assert.equal(calls[1].consent,true)
  assert.doesNotMatch(await page.evaluate(()=>window.cache()),/example.test/)
  assert.equal(calls[1].kind,'telegram')
  assert.equal(await btn('Служебная привязка').count(),0)
  assert.equal(await btn('Привязать компанию').count(),0)
  cfg={configured:false,wizard:{state:'empty',canBind:true}}
  await page.evaluate(()=>window.show('other'))
  await click('Привязать компанию')
  await page.getByText(/компании партнёра/).waitFor()
  await btn('Настроить аккаунт').waitFor()
  assert.equal(await btn('Телеграм').count(),0)
  assert.equal(calls.filter(c=>c.action==='register').length,1)
})

test('Четыре способа: подтверждение, смена шага, пароль или код, задержка источника и правила',async t=>{
  let cfg=ready,session
  const {page,btn,click,calls}=await open(t,body=>{
    if(body.action==='get')return cfg
    if(body.action==='qrStart')session={kind:body.kind,id:'session-marker',step:'qr',qr,qrUntil:Date.now()+15000,until:Date.now()+300000}
    if(body.action==='qrPoll'&&session.kind!=='whatsapp')session={...session,id:'next',step:session.kind==='vk_direct'?'code':'password',qr:null}
    else if(['qrPoll','qrSubmit'].includes(body.action)){
      cfg={...ready,wizard:{...ready.wizard,pending:[{kind:session.kind,state:'sources'}]}}
      return cfg
    }
    if(body.action==='qrCheck')return cfg={...ready,sources:[{id:1,kind:body.kind,name:'Учебный'}]}
    return {...ready,wizard:{...ready.wizard,hasSession:true,session}}
  })
  await btn('Телеграм').waitFor()
  for(const width of [320,390,1365])for(const dark of [false,true]){
    await page.setViewportSize({width,height:840})
    await page.evaluate(d=>document.body.classList.toggle('theme-dark',d),dark)
    await snapshot(page,`radist-wizard-${width}-${dark?'dark':'light'}`)
  }
  for(const [kind,name] of Object.entries(choices)){
    const start=calls.length
    await click(name)
    if(kind==='whatsapp')await page.getByText(/отдельное подключение/).waitFor()
    assert.equal(calls.length,start)
    await btn('Подтвердить подключение').evaluate(b=>{b.click();b.click()})
    await page.getByRole('img').waitFor()
    assert.deepEqual(calls.slice(start),[{action:'qrStart',kind,confirmed:true}])
    assert.doesNotMatch(await page.evaluate(()=>window.cache()),/session-marker|data:image/)
    if(kind!=='whatsapp'){
      const field=kind==='vk_direct'?'code':'password'
      const input=page.locator('input[type=password]')
      await input.waitFor({timeout:7500})
      const value=field==='code'?'0123':'password-marker'
      await input.fill(value)
      await click('Отправить')
      assert.deepEqual(calls.find(c=>c.action==='qrSubmit'&&c[field]===value),{action:'qrSubmit',id:'next',[field]:value})
    }
    await btn('Проверить источник').waitFor({timeout:7500})
    assert.equal(await btn(name).count(),0)
    await click('Проверить источник')
    await page.getByText(/Настройте правила/).waitFor()
    await btn('Настроить аккаунт').waitFor()
    assert.equal(calls.at(-1).action,'get')
    assert.doesNotMatch(await page.evaluate(()=>window.cache()),/password-marker|session-marker/)
  }
  assert.ok(!calls.some(c=>c.action==='enable'))
})

test('Ошибка, возобновление, отмена, смена кабинета, отзыв и закрытие',{timeout:20000},async t=>{
  let cfg=ready,fail=true,late,release,started
  const pending=new Promise(resolve=>{started=resolve})
  const {page,click,btn,calls}=await open(t,async({action})=>{
    if(action==='get')return cfg
    if(action==='qrCancel')return cfg=ready
    if(fail){fail=false;cfg={...ready,wizard:{...ready.wizard,hasSession:true}};return {status:502}}
    if(late)await new Promise(resolve=>{release=resolve;started()})
    return {...ready,wizard:{...ready.wizard,hasSession:true,session:{kind:'telegram',step:'qr',qr,id:'session-marker',until:Date.now()+300000,qrUntil:Date.now()+10000}}}
  })
  await click('Телеграм');await click('Подтвердить подключение')
  await page.getByRole('alert').waitFor()
  await click('Возобновить вход');await click('Отменить вход')
  await btn('Телеграм').waitFor()
  assert.equal(calls.filter(c=>c.action==='qrStart').length,1)
  assert.equal(calls.filter(c=>c.action==='qrCancel').length,1)
  await click('Телеграм');await click('Подтвердить подключение');await page.getByRole('img').waitFor()
  await page.evaluate(()=>window.show('two'));await btn('Телеграм').waitFor()
  assert.equal(await page.getByRole('img').count(),0)
  late=true
  await click('Телеграм');await click('Подтвердить подключение')
  await pending
  assert.ok(release)
  await page.evaluate(()=>window.show('two','user'));await page.locator('fieldset').first().waitFor({state:'detached'})
  release();late=false
  await page.evaluate(()=>window.show('two'));await click('Телеграм');await click('Подтвердить подключение');await page.getByRole('img').waitFor()
  await page.evaluate(()=>window.show(null));await page.waitForTimeout(5300)
  assert.equal(await page.getByRole('img').count(),0)
  assert.equal(calls.filter(c=>c.action==='qrPoll').length,0)
})

test('Повторное открытие, истечение картинки и сеанса, отзыв на сервере',async t=>{
  let cfg=ready,denied=false
  const {page,click,btn,calls}=await open(t,({action})=>{
    if(action==='get')return cfg
    if(denied)return {status:403}
    cfg={...ready,wizard:{...ready.wizard,hasSession:true}}
    return {...cfg,wizard:{...cfg.wizard,session:{id:'session-marker',kind:'telegram',step:'qr',qr,
      qrUntil:Date.now()+650,until:Date.now()+1400}}}
  })
  await click('Телеграм');await click('Подтвердить подключение')
  const image=page.getByRole('img')
  await image.waitFor()
  await page.evaluate(()=>window.show('one','dev',false))
  await image.waitFor({state:'detached'})
  await page.evaluate(()=>window.show())
  await click('Возобновить вход')
  await image.waitFor()
  cfg=ready
  await image.waitFor({state:'detached'})
  await page.getByText('Обновляем QR-код…').waitFor()
  await page.getByText(/Время входа истекло/).waitFor()
  denied=true
  await click('Телеграм');await click('Подтвердить подключение')
  await page.getByText(/Доступ к Радисту закрыт/).waitFor()
  assert.equal(await btn('Телеграм').count(),0)
  assert.equal(calls.at(-1).action,'qrStart')
  assert.equal(calls.filter(c=>c.action==='qrPoll').length,0)
})

test('ВКонтакте: медленный опрос не накладывается, новый код сменяет старый', {timeout:18000}, async t=>{
  let polls=0
  const {page,click,calls,btn}=await open(t,async({action})=>{
    if(action==='get'||action==='qrCancel')return ready
    if(action==='qrPoll'){
      polls++
      await new Promise(resolve=>setTimeout(resolve,3300))
    }
    const session={id:`session-marker-${polls}`,kind:'vk_direct',step:'qr',qr,qrUntil:Date.now()+(polls?10000:1600),until:Date.now()+300000}
    return {...ready,wizard:{...ready.wizard,hasSession:true,session}}
  })
  await btn('ВКонтакте').waitFor()
  await page.keyboard.press('Tab')
  assert.ok(await btn('ВКонтакте').evaluate(b=>b===document.activeElement && getComputedStyle(b).outlineStyle!=='none'))
  await page.keyboard.press('Enter');await click('Подтвердить подключение')
  const image=page.getByRole('img')
  await image.waitFor()
  assert.equal(await image.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(255, 255, 255)')
  await image.waitFor({state:'detached'})
  await image.waitFor({timeout:7500})
  await click('Отменить вход')
  await btn('ВКонтакте').waitFor()
  assert.equal(polls,1)
  assert.deepEqual(calls.filter(c=>c.action==='qrCancel'),[{action:'qrCancel',id:'session-marker-1'}])
})
