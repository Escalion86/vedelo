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
  import { bindQueryStore } from './state/queryCollectionBridge'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import IntegrationsContent from './layouts/content/IntegrationsContent'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import tariffsAtom from '@state/atoms/tariffsAtom'
  import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
  const store = createStore()
  const client = new QueryClient()
  bindQueryStore(store, client)
  store.set(tariffsAtom, [{ _id:'plan', allowAvitoIntegration:true, allowVkIntegration:true,
    allowTelephony:true, allowPublicLeadApi:true, allowOzonPayIntegration:true }])
  store.set(loggedUserAtom, { _id:'owner', tenantId:'owner', role:'user', tariffId:'plan' })
  store.set(siteSettingsAtom, { custom: { avitoWebhookUrl:'https://example.test/hidden',
    avitoEnabled:true, avitoStatus:'connected', novofonWebhookSecret:'test-secret' } })
  window.copies = []
  window.writes = []
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: async value => window.copies.push(value) } })
  createRoot(document.getElementById('root')).render(
    <Provider store={store}><QueryClientProvider client={client}>
      <IntegrationsContent />
    </QueryClientProvider></Provider>
  )
`
const radistEntry = entry.replace('allowAvitoIntegration:true', 'allowTelegramIntegration:true, allowAvitoIntegration:true')
const restrictedEntry = radistEntry
  .replace("role:'user'", "role:'dev', archive:location.search==='?archive', impersonation:{active:location.search==='?as'}")
  .replace("tenantId:'owner'", "tenantId:location.search==='?foreign'?'other':'owner'")
  .replace('allowAvitoIntegration:true', "allowAvitoIntegration:location.search!=='?avito'")
  .replace('allowTelegramIntegration:true', "allowTelegramIntegration:location.search!=='?telegram'")
  .replace('allowVkIntegration:true', "allowVkIntegration:location.search!=='?vk'")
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
          const fieldOrder = ['Avito User ID','Avito Client ID','Avito Client Secret']
          assert.deepEqual(await page.locator('input[placeholder^="Avito "]').evaluateAll(fields=>fields.map(el=>el.placeholder)),fieldOrder)
          assert.equal(await page.getByPlaceholder('Avito Client Secret',{exact:true}).getAttribute('type'),'password')
          await page.getByText('Как подключить',{exact:true}).click()
          assert.deepEqual(await page.locator('ol li b').allTextContents(),fieldOrder)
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

test('Радист: каждое недостающее право, архив, подмена и чужой кабинет закрывают настройки даже разработчику', async () => {
  const h = await startHarness(restrictedEntry, mocks)
  try {
    const page = await h.browser.newPage({viewport:{width:390,height:820}})
    const calls = []
    await page.route('**/api/integrations/radist', route => { calls.push(route.request().url()); return route.abort() })
    for (const reason of ['avito','telegram','vk','archive','as','foreign']) {
      await page.goto(h.origin+'?'+reason)
      await page.getByRole('searchbox').fill('радист')
      await page.getByText('Ничего не найдено',{exact:true}).waitFor()
      assert.equal(await page.getByRole('button',{name:/^Радист/}).count(),0,reason)
      await page.getByRole('searchbox').fill('')
      assert.equal(await page.getByRole('button',{name:/^Avito/}).count(),reason==='avito'?0:1)
    }
    assert.deepEqual(calls,[])
  } finally { await h.close() }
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


const mark = (item, name) => item.getByRole('img', { name, exact: true })
const connected = item => mark(item, 'Подключено')
async function checkSuccess(status) {
  const svg = status.locator('svg')
  await svg.waitFor()
  const green = await svg.evaluate(el => {
    const probe = document.createElement('span')
    probe.style.color = 'var(--cabinet-success)'
    el.parentElement.append(probe)
    const ok = getComputedStyle(probe).color === getComputedStyle(el).color
    probe.remove()
    return ok
  })
  assert.ok(green, 'Значок должен использовать цвет успешного подключения')
  return svg.boundingBox()
}

test('Значки интеграций: активные каналы без повторов и статус справа при длинном имени', async t => {
  const h = await startHarness(restrictedEntry.replace('avitoEnabled:true', "avitoUserId:'1234',avitoEnabled:true"), mocks)
  t.after(() => h.close())
  const page = await h.browser.newPage({ viewport: { width: 320, height: 900 } })
  page.setDefaultTimeout(4000)
  const title = 'ВК · Очень длинное название рабочего аккаунта для входящих обращений (+7 *** *** ** 00)'
  const active = ['max_personal', 'vk_direct', 'telegram', 'telegram', 'whatsapp', 'avito']
    .map((kind, i) => ({ kind, active: true, id: i + 1, label: i === 1 ? title : `Профиль ${i}` }))
  let sources = active
  await page.route('**/api/integrations/radist', route => route.fulfill({ json: {
    success: true, data: { configured: true, sources, threads: [] },
  } }))
  const radist = page.getByRole('button', { name: /^Радист/ })
  const avito = page.getByRole('button', { name: /^Avito/ })
  const channels = ['МАКС', 'ВК', 'Телеграм', 'WhatsApp', 'Авито']
  for (const width of [320, 390, 1365]) {
    await page.setViewportSize({ width, height: 900 })
    for (const dark of [false, true]) {
      const id = `${width}-${dark ? 'dark' : 'light'}`
      await page.goto(h.origin)
      await page.evaluate(on => document.body.classList.toggle('theme-dark', on), dark)
      await radist.waitFor()
      await radist.getByText('Проверка…', { exact: true }).waitFor({ state: 'hidden' })
      for (const row of [avito, radist]) {
        assert.doesNotMatch(await row.innerText(), /Подключено/)
        const check = connected(row)
        await check.waitFor()
        const box = await row.boundingBox(), icon = await checkSuccess(check)
        assert.ok(icon.width >= 14 && icon.height >= 14 && box.height >= 40, id)
        assert.ok(box.x + box.width - icon.x - icon.width < 55 && icon.x + icon.width <= box.x + box.width, id)
      }
      const logoRows = new Set()
      for (const name of channels) {
        const logo = mark(radist, name)
        assert.equal(await logo.count(), 1, name)
        const rect = await logo.locator('svg').boundingBox()
        logoRows.add(Math.round(rect.y))
        assert.ok(rect.width >= 14 && rect.height >= 14 && rect.x + rect.width <= (await connected(radist).boundingBox()).x, name)
      }
      assert.equal(logoRows.size, 1, 'Значки мессенджеров должны оставаться одной группой: ' + id)
      assert.equal(await radist.evaluate(el => el.scrollWidth <= el.clientWidth), true)
      await capture(page, 'icons-list-' + id)
      await radist.focus()
      await page.keyboard.press('Enter')
      const account = page.getByRole('region', { name: title })
      const heading = account.getByRole('heading', { name: title })
      await heading.waitFor()
      assert.doesNotMatch(await account.innerText(), /Включён/)
      const check = await checkSuccess(mark(account, 'Включён'))
      const text = await heading.boundingBox(), box = await account.boundingBox()
      assert.ok(Math.abs(check.y - text.y) < 8 && text.x + text.width <= check.x, id)
      assert.ok(box.x + box.width - check.x - check.width < 28 && check.x + check.width <= box.x + box.width, id)
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await capture(page, 'icons-account-' + id)
    }
  }
  sources = active.slice(0, 3)
  await page.setViewportSize({ width: 390, height: 900 })
  await page.goto(h.origin)
  await page.evaluate(() => document.body.classList.add('theme-dark'))
  await connected(radist).waitFor()
  for (const [i, name] of channels.entries()) assert.equal(await mark(radist, name).count(), i < 3 ? 1 : 0)
  await capture(page, 'icons-three')
  await radist.click()
  const refuse = route => route.fulfill({ status: 403, json: { success: false } })
  await page.route('**/api/integrations/radist', refuse)
  await page.getByRole('button', { name: 'Проверить подключение', exact: true }).click()
  await page.getByText(/Доступ к Радисту закрыт/).waitFor()
  await page.getByRole('button', { name: 'К интеграциям' }).click()
  await radist.getByText('Проверить доступ').waitFor()
  assert.equal(await connected(radist).count(), 0)
  for (const name of channels) assert.equal(await mark(radist, name).count(), 0)
  await page.unroute('**/api/integrations/radist', refuse)
  sources = [active[0], { ...active[1], pending: true }, { ...active[2], missing: true },
    { ...active[4], active: false }, { ...active[5], kind: 'telegram_bot' }]
  await page.goto(h.origin)
  await radist.getByText('Проверить подключение').waitFor()
  await mark(radist, 'МАКС').waitFor()
  for (const name of channels.slice(1)) assert.equal(await mark(radist, name).count(), 0)
  assert.equal(await connected(radist).count(), 0)
})

test('Радист: заявка владельца в «Мои» без признака работающего канала', async t => {
  const h = await startHarness(radistEntry, mocks, '', {}, { radistClients: true })
  t.after(() => h.close())
  const page = await h.browser.newPage({viewport:{width:390,height:820}})
  page.setDefaultTimeout(3000)
  await page.route('**/api/integrations/radist', route => route.fulfill({ json: { success:true,
    data:{configured:false,wizard:{state:'waiting',requestedKind:'telegram',companyId:11}} } }))
  await page.goto(h.origin)
  await page.getByRole('button',{name:'Мои'}).click()
  const row=page.getByRole('button',{name:/^Радист/})
  await row.waitFor()
  assert.doesNotMatch(await row.innerText(), /Подключено/)
  assert.equal(await connected(row).count(), 0)
  assert.equal(await mark(row, 'Телеграм').count(), 0)
  assert.equal(await row.getByTitle('Только для разработчика').count(),0)
  await row.click()
  await page.getByText('Заявка на подключение принята').waitFor()
  assert.equal(await page.getByRole('heading',{name:/Радист/}).getByTitle('Только для разработчика').count(),0)
})

test('Радист: разработчик с полным тарифом, приватное подключение в обеих темах', async () => {
  const h = await startHarness(radistEntry.replace("role:'user'", `role:location.search.slice(1).split('-')[0],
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
      await page.route('**/*', route => new URL(route.request().url()).origin === h.origin
        ? route.continue() : route.abort())
      await page.route('**/api/integrations/radist', async route=>{
        const body=route.request().postDataJSON()||{}
        calls.push(body.action||'get')
        if(body.action==='connect' && !body.companyId) {
          await route.fulfill({json:{success:true,data:{companies:[7]}}})
          return
        }
        if(body.action==='connect')cfg={configured:true,sources:[source],threads:[]}
        if(body.action==='enable'){
          assert.equal(body.source, 9)
          assert.deepEqual(body.rules,{preset:'personal',autoClient:false,autoLead:false,keepUnknown:false,allowReply:true,history:true,notify:'clients'})
          source.active=true
          source.rules=body.rules
          cfg.threads=[{id:'dialog',source:9,chatId:51,clientId:'client',name:'Тестовый контакт',active:true}]
        }
        await route.fulfill({json:{success:true,data:cfg}})
      })
      const btn=name=>page.getByRole('button',{name,exact:typeof name==='string'})
      for(const role of ['user','admin','user-archive','user-as','dev-archive','dev-as']){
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
      assert.equal(await row.getByTitle('Только для разработчика').count(),1)
      await row.click()
      assert.equal(await page.getByRole('heading',{name:/Радист/}).getByTitle('Только для разработчика').count(),1)
      const key=page.getByLabel('Ключ API Радиста',{exact:true})
      assert.equal(await key.count(),0)
      const service=btn('Служебная привязка')
      await service.focus()
      await page.keyboard.press('Enter')
      assert.equal(await key.getAttribute('type'),'password')
      await page.keyboard.press('Tab')
      assert.ok(await key.evaluate(el=>document.activeElement===el))
      await page.getByText('Как подключить',{exact:true}).click()
      const steps = page.getByRole('listitem')
      assert.equal(await steps.count(),9)
      assert.match(await steps.first().innerText(),/согласие/)
      assert.match(await steps.nth(1).innerText(),/номер компании.*отправьте .*в поддержку Радиста.*подтвердите отправку в Ведело/i)
      assert.equal(await page.locator('a[href*="radist.online"]').count(),0)
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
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
      await btn('Компания №7').waitFor()
      assert.equal(await page.locator('form').getByRole('link').count(),0)
      await btn('Компания №7').click()
      await btn('Настроить аккаунт').click()
      assert.equal(await key.count(),0)
      assert.equal(await page.locator('fieldset').getByRole('link',{name:'Зарегистрируйтесь по партнёрской ссылке Ведело',exact:true}).count(),0)
      assert.equal((await page.content()).includes('test-only-not-a-real-key'),false)
      assert.equal(await page.getByLabel('Создавать клиента автоматически').isChecked(),false)
      assert.equal(await page.getByLabel('Создавать заявку автоматически').isChecked(),false)
      assert.equal(await page.getByLabel('Сохранять диалоги неизвестных').isChecked(),false)
      await capture(page,'radist-choice-'+width)
      await btn('Сохранить и включить').click()
      await mark(page, 'Включён').waitFor()
      assert.equal(await btn('Выбрать чат').count(),0)
      assert.equal(await page.getByText('Тестовый контакт',{exact:true}).count(),0)
      await capture(page,'radist-ready-'+width)
      await btn('Проверить подключение').click()
      await page.getByText(/Проверка завершена/).waitFor()
      assert.deepEqual(calls,['get','connect','connect','enable','refresh'])
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      assert.deepEqual(errors,[])
      await page.close()
    }
  } finally {await h.close()}
})

test('Радист: подпись уведомлений, сохранение новых диалогов и разрешение для поиска', async t => {
  const h = await startHarness(radistEntry.replace("role:'user'", "role:'dev'"), mocks)
  async function inSettings(dark, check) {
    const page = await h.browser.newPage({viewport:{width:320,height:830}})
    page.setDefaultTimeout(2800)
    const errors = [], writes = []
    page.on('pageerror', e => errors.push(e.message))
    const source = {id:9,kind:'max_personal',name:'Рабочий профиль',active:true,
      rules:{preset:'personal',autoClient:false,autoLead:false,keepUnknown:false,allowReply:true,history:true,notify:'clients'}}
    try {
      await page.route('**/*', route => new URL(route.request().url()).origin === h.origin
        ? route.continue() : route.abort())
      await page.route('**/api/integrations/radist', async route => {
        if (route.request().method() === 'POST') {
          const body = route.request().postDataJSON()
          writes.push(body)
          source.rules = body.rules
        }
        await route.fulfill({json:{success:true,data:{configured:true,sources:[source],threads:[]}}})
      })
      await page.goto(h.origin)
      await page.evaluate(dark => document.body.classList.toggle('theme-dark', dark), dark)
      await page.getByRole('button',{name:/^Радист/}).click()
      const settings = page.getByRole('region',{name:/Рабочий профиль/})
      await settings.waitFor()
      await check(page, settings, writes)
      assert.deepEqual(errors, [])
    } finally { await page.close() }
  }
  try {
    for (const dark of [false, true]) {
      await t.test(`Уведомления при 320 пкс: ${dark ? 'тёмная' : 'светлая'} тема`, () => inSettings(dark, async (page, settings, writes) => {
        await settings.getByRole('button',{name:'Настроить аккаунт'}).click()
        const select = settings.getByRole('combobox',{name:'Уведомления о новых сообщениях'})
        await select.selectOption('unknown')
        await page.evaluate(() => document.fonts.ready)
        const { text, width, available, inViewport } = await select.evaluate(el => {
          const style = getComputedStyle(el)
          const canvas = document.createElement('canvas').getContext('2d')
          canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
          canvas.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing
          const text = el.selectedOptions[0].text
          const rect = el.getBoundingClientRect()
          // Место под нативную стрелку выбора в Chromium.
          const available = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight) - 20
          return { text, width: canvas.measureText(text).width, available, inViewport: rect.left >= 0 && rect.right <= innerWidth }
        })
        assert.ok(inViewport && width <= available, `«${text}»: ${width.toFixed(1)} пкс при доступных ${available} пкс`)
        assert.match(text, /^(Только от|От) неизвестных$/)
        await settings.getByRole('button',{name:'Сохранить правила'}).click()
        await settings.getByRole('button',{name:'Настроить аккаунт'}).waitFor()
        assert.equal(writes[0].rules.notify, 'unknown')
      }))
    }
    await t.test('Каждое автоматическое действие сохраняет диалог даже без отдельной галочки', () => inSettings(false, async (_page, settings, writes) => {
      const edit = settings.getByRole('button',{name:'Настроить аккаунт'})
      const save = settings.getByRole('button',{name:'Сохранить правила'})
      const keep = settings.getByLabel('Сохранять диалоги неизвестных')
      const client = settings.getByLabel('Создавать клиента автоматически')
      const lead = settings.getByLabel('Создавать заявку автоматически')
      assert.match(await settings.innerText(), /неизвестны[хе].*не сохраняются/i)
      for (const [enabled, disabled, field, effect] of [
        [client, lead, 'autoClient', 'клиента'], [lead, client, 'autoLead', 'заявки'],
      ]) {
        await edit.click()
        await disabled.uncheck()
        await enabled.check()
        assert.equal(await keep.isChecked(), false)
        const expected = new RegExp(`новые диалоги с неизвестными контактами сохраняются при автоматическом создании ${effect}`, 'i')
        assert.match(await settings.innerText(), expected)
        assert.doesNotMatch(await settings.innerText(), /неизвестны[хе].*не сохраняются/i)
        const before = writes.length
        assert.equal(before, field === 'autoClient' ? 0 : 1)
        await save.click()
        await edit.waitFor()
        assert.equal(writes.length, before + 1)
        assert.equal(writes.at(-1).action, 'rules')
        assert.equal(writes.at(-1).rules[field], true)
        assert.equal(writes.at(-1).rules.keepUnknown, false)
        assert.match(await settings.innerText(), expected)
        assert.doesNotMatch(await settings.innerText(), /автоклиенты|автозаявки|неизвестны[хе].*не сохраняются/i)
      }
    }))
    await t.test('Инструкция называет разрешение к контактам для поиска по телефону', () => inSettings(false, async page => {
      await page.getByText('Как подключить',{exact:true}).click()
      const step = page.getByRole('listitem').filter({hasText:'подключения, сообщения и вебхуки'})
      assert.equal(await page.getByText(/Скопируйте ключ, а не номер интеграции/).count(),0)
      assert.match(await step.innerText(), /доступ к контактам.*поиск[а-я]* по телефону|поиск[а-я]* по телефону.*доступ к контактам/i)
    }))
  } finally { await h.close() }
})

const pasteMocks = {
  ...mocks,
  // Как в useSnackbar, ссылка стабильна: от неё зависит эффект загрузки статуса Telegram.
  '@helpers/useSnackbar': `
    const snackbar = {success(){},info(){},error(message){(window.notices ||= []).push(message)}}
    export default () => snackbar
  `,
}
const pasteEntry = radistEntry
  .replace("role:'user'", "role:'dev'")
  .replace('allowTelephony:true', 'allowAi:true, allowTelephony:true')
  .replace("avitoEnabled:true", "aiAnalysisProvider:location.search==='?deepseek'?'deepseek':'aitunnel', aitunnelKey:'synthetic-key', avitoEnabled:true")

async function clipboard(page, value, mode = 'value') {
  await page.evaluate(({value,mode}) => {
    navigator.clipboard.readText = () => {
      window.reads = (window.reads || 0) + 1
      if (mode === 'deny') return Promise.reject(new DOMException('Отказ','NotAllowedError'))
      if (mode === 'delay') return new Promise(resolve => { window.finishPaste = () => resolve(value) })
      return Promise.resolve(value)
    }
  }, {value,mode})
}

async function pasteField(page, label, value) {
  const field = page.getByLabel(label, {exact:true})
  const button = page.getByRole('button', {name:'Вставить '+label, exact:true})
  assert.equal(await button.count(), 1, 'Нет кнопки вставки: '+label)
  assert.equal(await field.locator('..').getByRole('button',{name:/^Скопировать/}).count(),0)
  await clipboard(page, '  '+value+'  ')
  const reads = await page.evaluate(() => window.reads || 0)
  await button.click()
  await page.waitForFunction(({label,value}) => [...document.querySelectorAll('input')].some(el => el.getAttribute('aria-label')===label && el.value===value), {label,value})
  assert.equal(await page.evaluate(() => window.reads), reads+1)
  const geometry=await button.evaluate(el => {
    const input=el.closest('div:has(input)').querySelector('input')
    const a=el.getBoundingClientRect(), b=input.getBoundingClientRect()
    const frame=input.parentElement.parentElement.getBoundingClientRect()
    return {button:a.toJSON(),input:b.toJSON(),viewport:innerWidth,
      valid:a.width>=39.9 && a.height>=39.9 && a.left>=b.right && a.right<=innerWidth && a.right<=frame.right && a.top>=frame.top && a.bottom<=frame.bottom && Math.abs(a.y+a.height/2-b.y-b.height/2)<2}
  })
  assert.ok(geometry.valid, label+' — кнопка справа в рамке: '+JSON.stringify(geometry))
  return field
}

test('Вставка: Avito, VK, Novofon, модели и ключи ИИ — реальные поля, обе темы и ширины', async () => {
  const h=await startHarness(pasteEntry,pasteMocks)
  try {
    for (const width of [390,1365]) for (const dark of [false,true]) {
      const page=await h.browser.newPage({viewport:{width,height:900}})
      page.setDefaultTimeout(3000)
      const errors=[]
      page.on('pageerror', e=>errors.push(e.message))
      let telegramChecks = 0
      await page.route('**/api/integrations/telegram/status', route => {
        telegramChecks++
        return route.fulfill({json:{success:true,data:{enabled:false,status:'disabled'}}})
      })
      await page.route('**/api/integrations/radist', route =>
        route.fulfill({json:{success:true,data:{configured:false,sources:[],threads:[]}}}))
      await page.route('**/api/ai/usage', route =>
        route.fulfill({json:{success:true,data:{available:false,platformConfigured:false,quotes:[]}}}))
      for (const [section,fields] of [
        ['Avito', [['Avito User ID','avitoUserId'],['Avito Client ID','avitoClientId'],['Avito Client Secret','avitoClientSecret']]],
        ['VK', [['VK Group ID','vkGroupId'],['Строка подтверждения Callback API','vkGroupConfirmationCode'],['Токен сообщества VK','vkGroupAccessToken']]],
        ['Novofon', [['Ключ Novofon','novofonApiKey']]],
        ['ИИ', [['Ключ AITunnel','aitunnelKey'],['Модель AI-анализа','aiAnalysisModel'],['Модель распознавания записей звонков','aiTranscriptionModel']]],
      ]) {
        await page.goto(h.origin)
        await page.evaluate(dark=>document.body.classList.toggle('theme-dark',dark),dark)
        await page.getByRole('button',{name:new RegExp('^'+section)}).first().click()
        await page.getByText('Как подключить',{exact:true}).waitFor()
        for (const [label,key] of fields) {
          const before=await page.evaluate(()=>window.writes.length)
          const field=await pasteField(page,label,'synthetic-'+key)
          assert.equal(await page.evaluate(()=>window.writes.length),before+1)
          assert.equal(await page.evaluate(key=>window.writes.at(-1)[key],key),'synthetic-'+key)
          if (/Secret|Токен|AITunnel/.test(label)) assert.equal(await field.getAttribute('type'),'password')
        }
        assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
        assert.deepEqual(await page.evaluate(()=>window.copies),[])
        if (section==='Avito') {
          await capture(page,`avito-paste-${width}-${dark?'dark':'light'}`)
          assert.equal(telegramChecks,1,'Вставка в Avito не должна перезапускать проверку Telegram')
        }
      }
      await page.goto(h.origin+'?deepseek')
      await page.evaluate(dark=>document.body.classList.toggle('theme-dark',dark),dark)
      await page.getByRole('button',{name:/^ИИ/}).first().click()
      for (const label of ['API-ключ DeepSeek','Ключ AITunnel для распознавания (необязательно)','Модель распознавания']) {
        await pasteField(page,label,'synthetic-model')
      }
      assert.deepEqual(errors,[])
      await page.close()
    }
  } finally {await h.close()}
})

test('Вставка: отказ, пустота, длинный и многострочный буфер, ручная правка и уход из раздела', async () => {
  const h=await startHarness(pasteEntry,pasteMocks)
  try {
    const page=await h.browser.newPage({viewport:{width:390,height:900}})
    page.setDefaultTimeout(2500)
    await page.goto(h.origin)
    await page.getByRole('button',{name:/^Avito/}).click()
    const field=page.getByPlaceholder('Avito Client ID',{exact:true})
    const button=page.getByRole('button',{name:'Вставить Avito Client ID',exact:true})
    assert.equal(await button.count(),1,'Нет кнопки вставки Avito')
    await field.fill('вручную')
    const before=await page.evaluate(()=>window.writes.length)
    assert.equal(await page.evaluate(()=>window.reads||0),0)
    for (const [value,mode] of [['','deny'],['   ','value'],['a\nb','value'],['a'.repeat(10000),'value']]) {
      await clipboard(page,value,mode)
      const notices=await page.evaluate(()=>window.notices?.length||0)
      await button.click()
      await page.waitForFunction(n=>(window.notices?.length||0)>n,notices)
      assert.equal(await field.inputValue(),'вручную')
      assert.equal(await page.evaluate(()=>window.writes.length),before)
    }
    await page.evaluate(()=>{navigator.clipboard.readText=undefined})
    await button.click()
    assert.equal(await field.inputValue(),'вручную')
    await clipboard(page,'поздно','delay')
    await button.click()
    await field.fill('новая ручная правка')
    const edits=await page.evaluate(()=>window.writes.length)
    await page.evaluate(()=>window.finishPaste())
    await page.waitForTimeout(50)
    assert.equal(await field.inputValue(),'новая ручная правка')
    assert.equal(await page.evaluate(()=>window.writes.length),edits)
    await clipboard(page,'поздно','delay')
    await button.click()
    await page.getByPlaceholder('Avito User ID',{exact:true}).focus()
    await page.evaluate(()=>window.finishPaste())
    await page.waitForTimeout(50)
    assert.equal(await field.inputValue(),'новая ручная правка')
    assert.equal(await page.evaluate(()=>window.writes.length),edits)
    await field.focus()
    await page.keyboard.press('Tab')
    assert.ok(await button.evaluate(el=>document.activeElement===el))
    assert.equal(await button.evaluate(el=>getComputedStyle(el).cursor),'pointer')
    await clipboard(page,'поздно','delay')
    await button.click()
    await page.getByRole('button',{name:'К интеграциям',exact:true}).click()
    await page.evaluate(()=>window.finishPaste())
    await page.waitForTimeout(50)
    assert.equal(await page.evaluate(()=>window.writes.length),edits)
    assert.ok((await page.evaluate(()=>window.notices)).every(text=>!text.includes('aaaa')&&!text.includes('новая ручная правка')))
  } finally {await h.close()}
})

test('Вставка Telegram: оба состояния токена меняют только черновик', async () => {
  const h=await startHarness(pasteEntry,pasteMocks)
  try {
    for (const width of [390,1365]) for (const dark of [false,true]) {
    const page=await h.browser.newPage({viewport:{width,height:900}})
    for (const hasBotToken of [false,true]) {
      await page.route('**/api/integrations/telegram/status',route=>route.fulfill({json:{success:true,data:{hasBotToken}}}))
      await page.goto(h.origin)
      await page.evaluate(dark=>document.body.classList.toggle('theme-dark',dark),dark)
      await page.getByRole('button',{name:/^Telegram/}).click()
      const label=hasBotToken?'Новый токен бота для переподключения':'Токен бота из BotFather'
      await page.getByPlaceholder(label,{exact:true}).waitFor()
      const field=await pasteField(page,label,'synthetic-bot-token')
      assert.equal(await field.getAttribute('type'),'password')
      assert.deepEqual(await page.evaluate(()=>window.writes),[])
      assert.deepEqual(await page.evaluate(()=>window.copies),[])
      await page.unroute('**/api/integrations/telegram/status')
    }
    await page.close()
    }
  } finally {await h.close()}
})

const draftEntry = `
  import {createRoot} from 'react-dom/client'
  import {useState} from 'react'
  import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
  import OzonPaySettings from './components/OzonPaySettings'
  import LocalAiSettings from './components/LocalAiSettings'
  window.writes=[]; window.copies=[]
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>window.copies.push(value)}})
  function Demo(){
    const [disabled,setDisabled]=useState(false)
    const [shown,setShown]=useState(true)
    const [provider,setProvider]=useState('local')
    return <><button onClick={()=>setDisabled(v=>!v)}>Блокировка</button>
      <button onClick={()=>setShown(v=>!v)}>Видимость</button>
      <button onClick={()=>setProvider(v=>v==='local'?'fu02':'local')}>Провайдер</button>
      <OzonPaySettings tenantId="owner" settingsQuery={{data:{configured:false,accessKey:'',vat:'VAT_NONE'}}}/>
      {shown && <LocalAiSettings provider={provider} disabled={disabled} settings={{}} onSave={async data=>window.writes.push(data)}/>}</>
  }
  createRoot(document.querySelector('#root')).render(<QueryClientProvider client={new QueryClient()}><Demo/></QueryClientProvider>)
`

test('Вставка: ключи Ozon и локальный ИИ сохраняют черновики только штатной кнопкой', async () => {
  const h=await startHarness(draftEntry,{
    ...pasteMocks,
    '@helpers/apiClient':`export const apiJson=async (url,options)=>{window.writes.push(JSON.parse(options.body));return {configured:true,accessKey:'synthetic-access',vat:'VAT_NONE'}}`,
  })
  try {
    for (const width of [390,1365]) for (const dark of [false,true]) {
    const page=await h.browser.newPage({viewport:{width,height:900}})
    await page.goto(h.origin)
    await page.evaluate(dark=>document.body.classList.toggle('theme-dark',dark),dark)
    const ozon=['Идентификатор токена (Access Key)','Секретный ключ (Secret Key)','Секрет уведомлений (Notification Secret Key)']
    for (const label of ozon) await pasteField(page,label,'synthetic-access')
    for (const label of ozon.slice(1)) assert.equal(await page.getByLabel(label,{exact:true}).getAttribute('type'),'password')
    const writesBefore=await page.evaluate(()=>window.writes.length)
    await clipboard(page,'x'.repeat(257))
    await page.getByRole('button',{name:'Вставить '+ozon[0],exact:true}).click()
    assert.equal(await page.getByLabel(ozon[0],{exact:true}).inputValue(),'synthetic-access')
    assert.equal(await page.evaluate(()=>window.writes.length),writesBefore)
    for (const label of ['Базовый URL чата','Локальная модель','URL распознавания аудио']) {
      await pasteField(page,label,'https://example.test/model')
    }
    assert.equal(await page.getByRole('button',{name:'Вставить Таймаут, мс'}).count(),0)
    assert.deepEqual(await page.evaluate(()=>window.writes),[])
    await page.getByRole('button',{name:'Сохранить настройки',exact:true}).first().click()
    await page.waitForFunction(()=>window.writes.length===1)
    assert.deepEqual(await page.evaluate(()=>window.writes[0]),{enabled:true,accessKey:'synthetic-access',secretKey:'synthetic-access',notificationSecretKey:'synthetic-access'})
    await page.getByRole('button',{name:'Сохранить настройки',exact:true}).last().click()
    assert.equal(await page.evaluate(()=>window.writes[1].localAiModel),'https://example.test/model')
    const field=page.getByLabel('Базовый URL чата',{exact:true})
    for (const action of ['Блокировка','Видимость','Провайдер']) {
      await clipboard(page,'поздно','delay')
      await page.getByRole('button',{name:'Вставить Базовый URL чата',exact:true}).click()
      await page.getByRole('button',{name:action,exact:true}).click()
      await page.evaluate(()=>window.finishPaste())
      await page.waitForTimeout(50)
      if(action==='Блокировка') assert.equal(await field.inputValue(),'https://example.test/model')
      await page.getByRole('button',{name:action,exact:true}).click()
    }
    assert.equal(await page.evaluate(()=>window.writes.length),2)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
    assert.deepEqual(await page.evaluate(()=>window.copies),[])
    await page.close()
    }
  } finally {await h.close()}
})

test('Вставка: прямая ссылка файла Telegram остаётся черновиком, смена типа отменяет чтение', async () => {
  const h=await startHarness(`
    import {createRoot} from 'react-dom/client'
    import TelegramQuestionnaireSettings from './components/TelegramQuestionnaireSettings'
    window.copies=[];window.writes=[]
    Object.defineProperty(navigator,'clipboard',{value:{writeText:async value=>window.copies.push(value)}})
    createRoot(document.querySelector('#root')).render(<TelegramQuestionnaireSettings connected/>)
  `,pasteMocks)
  try {
    for (const width of [390,1365]) for (const dark of [false,true]) {
      const page=await h.browser.newPage({viewport:{width,height:900}})
      const errors=[], patches=[]
      page.on('pageerror', e=>errors.push(e.message))
      let questionnaire={schemaVersion:2,revision:0,mode:'off',useTelegramGreeting:true,welcomeText:'',blocks:[],media:[],testChatIds:[]}
      await page.route('**/api/integrations/telegram/questionnaire',route=>{
        if(route.request().method()==='PATCH') {
          questionnaire=route.request().postDataJSON()
          patches.push(questionnaire)
        }
        return route.fulfill({json:{questionnaire}})
      })
      await page.goto(h.origin)
      await page.evaluate(dark=>document.body.classList.toggle('theme-dark',dark),dark)
      await page.getByRole('button',{name:'Добавить по ссылке',exact:true}).click()
      const label='Прямая HTTPS-ссылка на файл'
      const field=await pasteField(page,label,'https://example.test/synthetic.png')
      assert.equal(await field.getAttribute('type'),'url')
      assert.deepEqual(patches,[])
      await clipboard(page,'https://example.test/late.png','delay')
      await page.getByRole('button',{name:'Вставить '+label,exact:true}).click()
      // Программная смена без ухода фокуса проверяет саму границу поля.
      await page.getByRole('combobox',{name:'Тип файла',exact:true}).selectOption('video')
      await page.evaluate(()=>window.finishPaste())
      await page.waitForTimeout(50)
      assert.equal(await field.inputValue(),'https://example.test/synthetic.png')
      await page.getByRole('button',{name:'Добавить ссылку',exact:true}).click()
      assert.deepEqual(patches,[])
      await page.getByRole('button',{name:'Сохранить сценарий',exact:true}).click()
      await page.waitForFunction(()=>!document.querySelector('form[aria-busy="true"]'))
      assert.equal(patches.length,1)
      assert.deepEqual(patches[0].media,[{type:'video',url:'https://example.test/synthetic.png'}])
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
      assert.deepEqual(await page.evaluate(()=>window.copies),[])
      assert.deepEqual(errors,[])
      await page.close()
    }
  } finally {await h.close()}
})
