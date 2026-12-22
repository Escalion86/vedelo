const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs/promises')
const path = require('node:path')
const { startHarness, capture, artifactDir } = require('./periodPickerHarness.cjs')

const app = `
import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {Provider, createStore} from 'jotai'
import {QueryClient} from '@tanstack/react-query'
import {bindQueryStore} from './state/queryCollectionBridge'
import {queryKeys} from '@helpers/queryKeys'
import Compact from './components/CompactEventForm'
import ImportantNoteEditor from './layouts/modals/modalsFunc/ImportantNoteEditor'
import selectServices from './layouts/modals/modalsFunc/selectEventServicesFunc'
import Modal from './layouts/modals/Modal'
const params = new URLSearchParams(location.search)
document.body.classList.toggle('theme-dark', params.get('theme') === 'dark')
const store = createStore()
const query = new QueryClient({defaultOptions:{queries:{enabled:false}}})
bindQueryStore(store, query)
query.setQueryData(queryKeys.serviceGroups(), [{_id:'group',title:'Программы'}])
const services = [{_id:'one',title:'Шоу',groupId:'group',price:1000},{_id:'two',title:'Консультация'}]
const selection = selectServices([], ids => window.applied = ids, {services})
function App() {
  const [value,setValue] = useState(params.get('note') || '')
  const [locked,setLocked] = useState(false)
  const compact = params.get('mode') !== 'classic'
  const note = <ImportantNoteEditor compact={compact} value={value} onChange={setValue} locked={locked}/>
  return <Provider store={store}>
    {params.get('mode') === 'services' ? <Modal {...selection}/> :
      <main className="cabinet-canvas" style={{maxWidth:760,margin:'auto',padding:12}}>
        <button onClick={()=>setLocked(v=>!v)}>Блокировка</button>
        {compact ? <Compact fields={{importantNote:note}} errors={{}} additionalEvents={[]} otherContacts={[]}
          documents={[]} services={services} servicesIds={[]} status="draft" statusLabel="Заявка"
          isNew={params.get('new') === '1'} isDraft isClosed={locked}/> : <fieldset disabled={locked}>{note}</fieldset>}
        <output aria-label="Черновик">{value}</output>
      </main>}
  </Provider>
}
createRoot(document.getElementById('root')).render(<App/>)
`
let harness
const measurements = []
test.before(async () => {
  harness = await startHarness(app, {
    '@state/atoms': `export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom'`,
    'next/navigation': 'export const useRouter = () => ({refresh(){}})',
    './serviceFunc': 'export default () => ({})',
  })
})
test.after(async () => {
  await fs.writeFile(path.join(artifactDir, 'appearance-measurements.json'), JSON.stringify(measurements, null, 2))
  await harness?.close()
})
async function open(t, width, theme, params) {
  const page = await harness.browser.newPage({viewport:{width,height:1000}, reducedMotion:'reduce'})
  page.setDefaultTimeout(5000)
  const errors = [], external = []
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  await page.route('**/*', route => {
    if (route.request().url().startsWith(harness.origin + '/?')) return route.continue()
    if (route.request().url() === harness.origin + '/brand/vedelo-mark.svg') {
      return route.fulfill({ path: path.resolve('public/brand/vedelo-mark.svg'), contentType: 'image/svg+xml' })
    }
    external.push(route.request().url())
    return route.abort()
  })
  t.after(async () => {
    assert.deepEqual(errors, [], 'Ошибки браузера')
    assert.deepEqual(external, [], 'Внешних запросов быть не должно')
    await page.close()
  })
  await page.goto(harness.origin + '/?' + new URLSearchParams({theme,...params}))
  return page
}
async function contrast(locator) {
  return locator.evaluate(el => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', {willReadFrequently:true})
    const rgb = color => {
      ctx.clearRect(0,0,1,1)
      ctx.fillStyle = color
      ctx.fillRect(0,0,1,1)
      const [r,g,b,a] = ctx.getImageData(0,0,1,1).data
      return [r,g,b,a/255]
    }
    const blend = (front, back) => front.slice(0,3).map((v,i)=>v*(front[3]??1)+back[i]*(1-(front[3]??1)))
    const background = node => {
      if (!node) return [255,255,255]
      return blend(rgb(getComputedStyle(node).backgroundColor), background(node.parentElement))
    }
    const luminance = color => color.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4)
      .reduce((sum,v,i)=>sum+v*[0.2126,0.7152,0.0722][i],0)
    const bg = background(el), fg = blend(rgb(getComputedStyle(el).color),bg)
    const l = [luminance(fg),luminance(bg)].sort((a,b)=>a-b)
    return {ratio:(l[1]+0.05)/(l[0]+0.05),foreground:fg,background:bg}
  })
}
async function focusVisible(locator) {
  await locator.focus()
  await locator.page().keyboard.press('Tab')
  await locator.page().keyboard.press('Shift+Tab')
  assert.equal(await locator.evaluate(el => el === document.activeElement), true)
  const style = await locator.evaluate(el => {
    const s = getComputedStyle(el)
    return {width:parseFloat(s.outlineWidth),style:s.outlineStyle,color:s.outlineColor}
  })
  assert.ok(style.width > 0 && style.style !== 'none', JSON.stringify(style))
  return style
}
for (const width of [390,1365]) for (const theme of ['light','dark']) {
  test(`Услуги: наведение, контраст, фокус и применение, ${width}, ${theme}`, async t => {
    const page = await open(t,width,theme,{mode:'services'})
    const dialog = page.getByRole('dialog')
    await capture(page,`services-initial-${width}-${theme}`)
    await dialog.waitFor()
    for (const name of ['Без группы','Программы']) {
      const button = dialog.getByRole('button',{name:new RegExp('^'+name)})
      await button.hover()
      await page.waitForTimeout(250)
      const values = []
      for (const part of [button.locator('span').first(),button.locator('span').last(),button.locator('svg')]) {
        const result = await contrast(part)
        values.push(result)
      }
      await capture(page, `services-hover-${name === 'Без группы' ? 'ungrouped' : 'group'}-${width}-${theme}`)
      measurements.push({width,theme,name,values})
      for (const [i,value] of values.entries()) assert.ok(value.ratio >= (i === 2 ? 3 : 4.5), `${name}, часть ${i}: ${value.ratio}`)
      if (theme === 'light') {
        assert.deepEqual(values[0].background,[243,244,246], 'Светлый фон наведения не меняется')
      }
      await focusVisible(button)
      await button.press('Enter')
      const row = dialog.getByRole('checkbox',{name:name === 'Без группы' ? 'Консультация' : 'Шоу — 1000 ₽'})
      await row.click()
      assert.equal(await row.isChecked(),true)
      assert.match(await button.innerText(),/Выбрано 1\/1/)
      await button.click()
      assert.equal(await row.isVisible(),false)
      await button.click()
      assert.equal(await row.isChecked(),true)
    }
    await capture(page,`services-selected-${width}-${theme}`)
    await dialog.getByRole('button',{name:'Применить',exact:true}).click()
    assert.deepEqual(await page.evaluate(()=>window.applied),['two','one'])
  })
  for (const isNew of [true,false]) test(`Компактное важное: ${isNew ? 'создание' : 'редактирование'}, ${width}, ${theme}`, async t => {
    const page = await open(t,width,theme,{mode:'compact',new:isNew?'1':'0',note:isNew?'':'Синтетическая приватная заметка'})
    const section = page.locator('.compact-event-section').filter({has:page.locator('summary').filter({hasText:/^Важное/})})
    await capture(page,`note-initial-${isNew?'new':'edit'}-${width}-${theme}`)
    assert.equal(await section.count(),1,'Важное должно быть стандартной раскрываемой секцией')
    const summary = section.locator('summary')
    assert.equal(await section.getAttribute('open'),null)
    assert.equal(await summary.locator('.compact-event-section-icon').count(),1)
    assert.equal(await summary.locator('.compact-event-chevron').count(),1)
    assert.equal((await summary.innerText()).includes('Есть заметка'),!isNew)
    assert.equal((await summary.innerText()).includes('Синтетическая приватная'),false)
    const metric = await contrast(summary)
    assert.ok(metric.ratio>=4.5,JSON.stringify(metric))
    measurements.push({width,theme,isNew,note:metric,focus:await focusVisible(summary)})
    await summary.press('Enter')
    const input = section.getByRole('textbox',{name:'Важно',exact:true})
    await input.fill('Не раскрывать приватный текст')
    assert.equal(await input.getAttribute('maxlength'),'500')
    await summary.click()
    assert.equal(await input.isVisible(),false)
    assert.match(await summary.innerText(),/Есть заметка/)
    assert.doesNotMatch(await summary.innerText(),/Не раскрывать/)
    await capture(page,`note-collapsed-${isNew?'new':'edit'}-${width}-${theme}`)
    await summary.press('Space')
    assert.equal(await input.inputValue(),'Не раскрывать приватный текст')
    await input.fill('   ')
    await summary.click()
    assert.doesNotMatch(await summary.innerText(),/Есть заметка/)
    await summary.click()
    await input.fill('а'.repeat(499))
    await input.press('End')
    await input.pressSequentially('бв')
    assert.equal((await input.inputValue()).length,500)
    await input.fill('Изменённая заметка')
    await capture(page,`note-expanded-${isNew?'new':'edit'}-${width}-${theme}`)
    await page.getByRole('button',{name:'Блокировка',exact:true}).click()
    assert.equal(await input.isDisabled(),true)
    assert.equal(await section.getByRole('button',{name:'Убрать важное'}).count(),0)
    await summary.click()
    assert.match(await summary.innerText(),/Есть заметка/)
    await summary.click()
    assert.equal(await input.inputValue(),'Изменённая заметка')
    await page.getByRole('button',{name:'Блокировка',exact:true}).click()
    await section.getByRole('button',{name:'Убрать важное'}).click()
    assert.equal(await page.getByLabel('Черновик').innerText(),'')
    assert.doesNotMatch(await summary.innerText(),/Есть заметка/)
    assert.equal(await summary.evaluate(el=>el === document.activeElement),true)
    await summary.press('Enter')
    assert.equal(await input.inputValue(),'')
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false)
  })
  test(`Классическое важное: ввод, удаление, лимит и блокировка, ${width}, ${theme}`,async t=>{
    const page = await open(t,width,theme,{mode:'classic'})
    assert.equal(await page.locator('.compact-event-section').count(),0)
    await page.getByRole('button',{name:'Добавить важное'}).click()
    const input = page.getByRole('textbox',{name:'Важно',exact:true})
    assert.equal(await input.evaluate(el=>el === document.activeElement),true)
    await input.fill('Классическая заметка')
    assert.equal(await input.getAttribute('maxlength'),'500')
    await capture(page,`note-classic-${width}-${theme}`)
    await page.getByRole('button',{name:'Блокировка',exact:true}).click()
    assert.equal(await input.isDisabled(),true)
    assert.equal(await page.getByRole('button',{name:'Убрать важное'}).count(),0)
    await page.getByRole('button',{name:'Блокировка',exact:true}).click()
    await page.getByRole('button',{name:'Убрать важное'}).click()
    const add = page.getByRole('button',{name:'Добавить важное'})
    assert.equal(await add.evaluate(el=>el === document.activeElement),true)
    await add.press('Enter')
    assert.equal(await input.inputValue(),'')
  })
}