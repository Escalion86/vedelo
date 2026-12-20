const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-copy')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, capture } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import IntegrationsContent from './layouts/content/IntegrationsContent'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import tariffsAtom from '@state/atoms/tariffsAtom'
  import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
  const store = createStore()
  store.set(tariffsAtom, [{ _id:'plan', allowAvitoIntegration:true, allowVkIntegration:true,
    allowTelephony:true, allowPublicLeadApi:true, allowOzonPayIntegration:true }])
  store.set(loggedUserAtom, { _id:'owner', tenantId:'owner', role:'user', tariffId:'plan' })
  store.set(siteSettingsAtom, { custom: { avitoWebhookUrl:'https://example.test/hidden',
    avitoEnabled:true, avitoStatus:'connected', novofonWebhookSecret:'test-secret' } })
  window.copies = []
  window.writes = []
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => window.copies.push(value) } })
  createRoot(document.getElementById('root')).render(
    <Provider store={store}><QueryClientProvider client={new QueryClient()}>
      <IntegrationsContent />
    </QueryClientProvider></Provider>
  )
`
const mocks = {
  '@state/atoms': `import { atom } from 'jotai'; import {createRoot} from 'react-dom/client'
    const noop = () => {}
    export const modalsFuncAtom = atom({ add({Children}) {
      createRoot(document.body.appendChild(document.createElement('section'))).render(
        <Children setOnConfirmFunc={noop} setConfirmButtonName={noop} setDisableConfirm={noop} />)
    } })`,
  '@helpers/useSnackbar': 'export default () => ({ success(){}, error(){}, info(){} })',
  '@helpers/CRUD': `export async function postData(url, payload, done){
    window.writes.push(payload.custom); done({custom:Object.assign({},...window.writes)})
  }`,
  '@helpers/apiClient': `export const apiJson = async () => ({webhookUrl:'https://example.test/'+'a'.repeat(140),returnUrl:'https://example.test/return'})`,
  'next/image': 'export default () => null',
  ...Object.fromEntries(['GoogleCalendarSettings','LocalAiSettings','TelegramPushAudience',
    'TelegramQuestionnaireSettings','CallCoachLineSettings'].map(name=>['@components/'+name,'export default () => null'])),
}

test('Интеграции: копирование внутри поля, Авито не показывает служебный адрес', async () => {
  const h = await startHarness(entry,mocks)
  try {
    for (const width of [320,390,1365]) {
      const page = await h.browser.newPage({viewport:{width,height:850}})
      page.setDefaultTimeout(3000)
      const errors = []
      page.on('pageerror', e => errors.push(e.message))
      for (const [name, count] of [['Avito',0],['VK',2],['Novofon',2],['Ozon Банк',2],['Входящие заявки API',2]]) {
        await page.goto(h.origin)
        await page.evaluate(dark=>document.body.classList.toggle('theme-dark', dark),width===390)
        await page.getByRole('button',{name:new RegExp('^'+name)}).first().click()
        await page.getByText('Как подключить',{exact:true}).waitFor()
        if(name==='Avito') {
          assert.equal(await page.getByText('Адрес webhook Avito').count(),0)
          assert.equal(await page.locator('input[value="https://example.test/hidden"]').count(),0)
          await page.getByText('Как подключить',{exact:true}).click()
          await page.getByText(/Привязать клиента и открыть чат Авито/).waitFor()
          await page.getByText(/основным каналом связи/i).waitFor()
        }
        if(name==='Входящие заявки API') await page.getByRole('button',{name:'Добавить ключ'}).click()
        const buttons = page.getByRole('button',{name:/^Скопировать/})
        if(count) await buttons.nth(count-1).waitFor()
        assert.equal(await buttons.count(),count,name)
        for (let n=0;n<count;n++) {
          const button=buttons.nth(n)
          const field=button.locator('xpath=ancestor::div[input][1]/input')
          const value=await field.inputValue()
          assert.ok(value)
          assert.equal(await field.evaluate(el=>el.readOnly), name!=='VK'||n!==1)
          assert.ok(await button.evaluate(el=>{
            const rect=el.getBoundingClientRect(),input=el.closest('div:has(> input)').querySelector('input').getBoundingClientRect()
            return rect.width===28 && rect.right<=innerWidth && rect.left>=input.right && Math.abs(rect.y-input.y)<2
          }))
          await button.click()
          await page.waitForFunction(value=>window.copies.at(-1)===value,value)
        }
        if(name==='VK') assert.equal(await page.evaluate(()=>window.writes.length),2)
        if(width===390 && name==='VK') await capture(page,'vk-copy')
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,name)
      }
      assert.deepEqual(errors,[])
      await page.close()
    }
  } finally {await h.close()}
})

test('Каталог: незавершённое подключение остаётся видимым, поиск по задаче и названию', async () => {
  const h = await startHarness(entry.replace("avitoStatus:'connected'", "avitoStatus:'webhook_manual'"), mocks)
  try {
    for (const width of [320,390,1365]) {
      const page = await h.browser.newPage({viewport:{width,height:820}})
      page.setDefaultTimeout(2500)
      await page.goto(h.origin)
      await page.evaluate(dark=>document.body.classList.toggle('theme-dark', dark),width===390)
      const button = name => page.getByRole('button',{name})
      await button(/^Avito/).waitFor()
      await button('Мои').click()
      assert.equal(await button(/^Avito/).count(),1,'Проблемное подключение исчезло')
      assert.equal(await button(/^VK/).count(),0)
      await button(/^Все$/).click()
      const search = page.getByRole('searchbox')
      assert.equal(await page.getByText('Оплата и календарь',{exact:true}).count(),0)
      await search.fill('вк')
      await button(/^VK — сообщество/).waitFor()
      assert.equal(await button(/^Avito/).count(),0)
      await search.fill('оплата')
      await button(/^Ozon Банк/).waitFor()
      assert.equal(await page.getByRole('link',{name:/Уведомления/}).count(),0)
      await search.fill('неттакого')
      await page.getByText('Ничего не найдено',{exact:true}).waitFor()
      await button('Сбросить поиск').click()
      await button(/^Avito/).waitFor()
      await capture(page,`catalog-${width}`)
      const visibleRows = page.locator('[data-service-row]:visible')
      assert.equal(await visibleRows.count(), width<900 ? 5 : 6)
      assert.ok(await visibleRows.evaluateAll(rows=>rows.every(el=>el.scrollWidth<=el.clientWidth && el.getBoundingClientRect().height>=44)))
      await button(/^Avito/).click()
      await page.getByText(/Статус: Получение сообщений/).waitFor()
      if(width<900) await button('К интеграциям').click()
      await page.close()
    }
  } finally {await h.close()}
})

test('Каталог: доступ к сообществу не доказывает приём сообщений, Авито без номера не обещает ответы', async () => {
  const h = await startHarness(entry.replace('avitoEnabled:true',"vkGroupEnabled:true, vkGroupStatus:'connected', avitoEnabled:true"), mocks)
  try {
    const page = await h.browser.newPage({viewport:{width:390,height:820}})
    page.setDefaultTimeout(2500)
    await page.goto(h.origin)
    await page.getByRole('button',{name:'Мои',exact:true}).click()
    const vk = page.getByRole('button',{name:/^VK — сообщество/})
    assert.match(await vk.innerText(),/проверить получение/i)
    assert.match(await page.getByRole('button',{name:/^Avito/}).innerText(),/номер профиля/)
    await vk.click()
    await page.getByText(/Статус: .*проверить получение/i).waitFor()
    await page.close()
  } finally {await h.close()}
})

test('Код цвета: вставка и копирование внутри поля', async () => {
  const h = await startHarness(`
    import {createRoot} from 'react-dom/client'
    import {useState} from 'react'
    import ColorPicker from './components/ColorPicker'
    Object.defineProperty(navigator,'clipboard',{value:{readText:async ()=>'#ccbbaa',writeText:async s=>window.copied=s}})
    function Picker(){
      const [color,setColor]=useState('#aabbcc')
      return <ColorPicker value={color} onChange={setColor} />
    }
    createRoot(document.querySelector('#root')).render(<Picker/>)
  `,mocks)
  try {
    const page=await h.browser.newPage({viewport:{width:390,height:700}})
    page.setDefaultTimeout(2500)
    await page.goto(h.origin)
    await page.getByText('#aabbcc',{exact:true}).click()
    const field=page.getByRole('textbox',{name:'Код цвета'})
    const group=field.locator('..')
    await group.getByRole('button',{name:'Вставить'}).click()
    await page.waitForFunction(()=>document.querySelector('input[aria-label="Код цвета"]').value==='#ccbbaa')
    await group.getByRole('button',{name:'Скопировать'}).click()
    assert.equal(await page.evaluate(()=>window.copied),'#ccbbaa')
    assert.ok(await group.evaluate(el=>el.scrollWidth<=el.clientWidth))
  } finally {await h.close()}
})

test('Радист: только владелец dev, приватное подключение в светлой и тёмной темах', async () => {
  const h = await startHarness(entry.replace("role:'user'", `role:location.search.slice(1).split('-')[0],
    archive:location.search.endsWith('archive'),impersonation:{active:location.search.endsWith('as')}`), {
    ...mocks, '@helpers/useClientsQuery':'export const useClientsQuery=()=>({data:[]})',
  })
  try {
    for (const width of [320,390,1365]) {
      const page = await h.browser.newPage({viewport:{width,height:830}})
      page.setDefaultTimeout(2800)
      const calls=[], errors=[]
      page.on('pageerror', e => errors.push(e.message))
      const source={id:9,kind:'max_personal',name:'Рабочий профиль',active:false}
      let cfg={configured:false,sources:[],threads:[]}
      await page.route('**/api/integrations/radist', async route=>{
        const body=route.request().postDataJSON()||{}
        calls.push(body.action||'get')
        if(body.action==='connect')cfg={configured:true,sources:[source],threads:[]}
        if(body.action==='enable')source.active=true
        if(body.action==='attach'){
          assert.equal(body.createClient,true);assert.ok(!body.allowReply&&!body.autoLead)
          cfg.threads=[{id:'dialog',source:9,chatId:51,clientId:'client',name:'Тестовый контакт',active:true}]
        }
        await route.fulfill({json:{success:true,data:body.action==='chats'?{chats:[{id:51,name:'Тестовый контакт'}]}:cfg}})
      })
      const btn=name=>page.getByRole('button',{name,exact:typeof name==='string'})
      for(const role of ['user','admin','dev-archive','dev-as']){
        await page.goto(h.origin+'?'+role)
        await page.getByRole('searchbox').fill('радист')
        await page.getByText('Ничего не найдено').waitFor()
        assert.equal(await btn(/Радист/).count(),0)
      }
      assert.deepEqual(calls,[])
      await page.goto(h.origin+'?dev')
      await page.evaluate(dark=>document.body.classList.toggle('theme-dark', dark),width===390)
      await page.getByRole('searchbox').fill('макс')
      const row=btn(/^Радист/)
      await capture(page,'radist-row-'+width)
      await row.getByText('dev',{exact:true}).waitFor()
      await row.click()
      await page.getByRole('heading',{name:/Радист/}).getByText('dev').waitFor()
      const key=page.getByLabel('Ключ API Радиста',{exact:true})
      assert.equal(await key.getAttribute('type'),'password')
      await capture(page,'radist-key-'+width)
      const paste = btn('Вставить ключ Радиста')
      assert.equal(await paste.count(), 1, 'Нужна кнопка вставки ключа')
      const field = await key.boundingBox()
      const target = await paste.boundingBox()
      const gap = field.x + field.width - target.x - target.width
      assert.ok(gap >= 0 && gap <= 8 && target.width >= 40 && target.height >= 40)
      assert.ok(target.y >= field.y && target.y + target.height <= field.y + field.height)
      const padding = await key.evaluate(e => parseFloat(getComputedStyle(e).paddingRight))
      assert.ok(padding >= target.width + gap)
      await key.fill('вручную')
      await page.evaluate(() => {
        navigator.clipboard.readText = async () => { throw new DOMException('Отказ', 'NotAllowedError') }
      })
      await paste.click()
      assert.equal(await key.inputValue(), 'вручную')
      await page.evaluate(() => { navigator.clipboard.readText = async () => '   ' })
      await paste.click()
      assert.equal(await key.inputValue(), 'вручную')
      await page.evaluate(() => { navigator.clipboard.readText = async () => '  test-only-not-a-real-key  ' })
      await key.focus()
      await page.keyboard.press('Tab')
      assert.ok(await paste.evaluate(e => document.activeElement === e))
      await page.keyboard.press('Enter')
      assert.equal(await key.inputValue(), 'test-only-not-a-real-key')
      assert.equal((await page.content()).includes('test-only-not-a-real-key'), false)
      assert.deepEqual(await page.evaluate(() => window.copies), [])
      assert.deepEqual(calls, ['get'])
      await btn('Подключить').click()
      await btn('Включить МАКС').click()
      assert.equal(await key.count(),0)
      assert.equal((await page.content()).includes('test-only-not-a-real-key'),false)
      await btn('Выбрать чат').click()
      await btn(/Тестовый контакт/).click()
      assert.equal(await page.locator('input[type=checkbox]:checked').count(),0)
      await capture(page,'radist-choice-'+width)
      await page.getByLabel('Создать нового клиента').check()
      await btn('Подключить чат').click()
      await btn('Открыть чат').waitFor()
      await capture(page,'radist-ready-'+width)
      assert.deepEqual(calls,['get','connect','enable','chats','attach'])
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      assert.deepEqual(errors,[])
      await page.close()
    }
  } finally {await h.close()}
})
