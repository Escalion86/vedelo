const test = require('node:test')
const assert = require('node:assert/strict')
process.env.PERIOD_QA_DIR = process.env.QA_SCREENSHOT_DIR || require('node:os').tmpdir()
const { startHarness, capture } = require('./periodPickerHarness.cjs')

const entry = `
  import {createRoot} from 'react-dom/client'
  import {useState} from 'react'
  import EventCard from './layouts/cards/EventCard'
  import Additional from './layouts/modals/modalsFunc/AdditionalEventCard'
  import open from './layouts/modals/modalsFunc/eventAdditionalEventViewModal'
  const at = time => '2026-12-20T' + time + ':00Z'
  const item = {kind:'event', title:'Встреча гостей и подготовка площадки',date:at('10:00'),dateEnd:at('10:05')}
  const next = {...item,title:'Репетиция',date:at('11:00'),dateEnd:at('11:30')}
  const task = {title:'Позвонить',date:at('08:00')}
  const event = {_id:'work',status:'active',calendarImportChecked:true,eventDate:at('15:00'),additionalEvents:[next,item]}
  function App(){
    const [modal, setModal] = useState(null)
    return <main className="cabinet-canvas">
      {Object.entries({work:event,task:{...event,additionalEvents:[task,item]},deposit:{...event,waitDeposit:true,depositDueAt:at('09:00')}}).map(([id,data]) =>
        <section key={id} id={id}><EventCard eventId={id} event={data} inList style={{height:194,padding:'6px 8px'}} /></section>)}
      <Additional item={item} index={0} onOpen={()=>open({event,item,index:0,modalsFunc:{add:setModal}})}/>
      <Additional item={task} index={1}/>
      {modal && <aside><modal.Children/>{modal.confirmButtonName}</aside>}
    </main>
  }
  createRoot(document.querySelector('#root')).render(<App/>)
`
const empty = 'export default () => null'
const mocks = {
  '@state/atoms': `import {atom} from 'jotai'; export const modalsFuncAtom=atom({event:{}})`,
  '@helpers/useClientsQuery': 'export const useClientsQuery=()=>({data:[]})',
  '@helpers/useEventsQuery': 'export const useEventQuery=()=>({})',
  '@helpers/useTransactionsQuery': 'export const useTransactionsQuery=()=>({data:[]})',
  '@helpers/useEventCalendarSync': 'export default ()=>({})',
  '@components/CardButtons': empty,
  '@components/ContactsIconsButtons': empty,
  '@components/DropDown': empty,
  '@components/EventCalendarSyncIndicator': empty,
  '@components/EventProposalStatus': empty,
  '@components/EventClientReviewStatus': empty,
  'next/image': empty,
}

function measure(chip) {
  const {color,backgroundColor} = getComputedStyle(chip)
  const ctx = document.createElement('canvas').getContext('2d')
  const rgb = value => {
    ctx.fillStyle = value
    ctx.fillRect(0,0,1,1)
    return Array.from(ctx.getImageData(0,0,1,1).data).slice(0,3)
  }
  const light = value => rgb(value).reduce((sum,c,i) => {
    const x = c/255
    return sum + [0.2126,0.7152,0.0722][i]*(x<=0.04045 ? x/12.92 : ((x+0.055)/1.055)**2.4)
  },0)
  const ratio = (light(color)+0.05)/(light(backgroundColor)+0.05)
  const [r,g,b] = rgb(backgroundColor)
  const overflow = [chip,chip.parentElement,chip.querySelector('time'),chip.closest('.event-card-shell'),document.documentElement]
    .filter(Boolean).some(el => el.scrollWidth > el.clientWidth+1)
  const tone = b>r && b>g ? 'blue' : g>r && g>b ? 'green' : r>g && g>b ? 'orange' : 'other'
  return {contrast:Math.max(ratio,1/ratio),tone,overflow}
}

test('Связанные события на карточке и в просмотре меняются без перезагрузки', async t => {
  const harness = await startHarness(entry,mocks)
  t.after(()=>harness.close())
  for (const width of [320,390,1365]) for (const theme of ['light','dark']) {
    const page = await harness.browser.newPage({viewport:{width,height:1000},timezoneId:'UTC'})
    const errors = []
    page.on('pageerror',e=>errors.push(e.message))
    page.on('console',m=>{if(m.type()==='error') errors.push(m.text())})
    await page.clock.install({time:new Date('2026-12-20T09:43:00Z')})
    await page.clock.pauseAt(new Date('2026-12-20T09:44:30Z'))
    await page.goto(harness.origin)
    await page.evaluate(theme=>document.body.className='theme-'+theme,theme)
    const chip = page.locator('#work .event-additional-status-chip')
    assert.deepEqual(errors,[])
    await chip.waitFor({timeout:3000})
    await page.locator('[data-kind=event] [data-card-open]').click()
    for (const [phase,delay,label,tone] of [
      ['future',0,'10:00','blue'],['soon',30000,'Через 15 мин','orange'],
      ['current',900000,'Сейчас','green'],['past',300000,'11:00','blue'],
    ]) {
      if(delay) await page.clock.fastForward(delay)
      const text = await chip.innerText()
      assert.ok(text.includes(label),text)
      assert.match(text,phase==='past'?/Репетиция/:/Встреча/)
      const result = await chip.evaluate(measure)
      assert.equal(result.tone,tone)
      assert.ok(result.contrast>=4.5 && !result.overflow,JSON.stringify({width,theme,phase,result}))
      assert.equal((await page.locator('#work').innerText()).includes('+1'),phase!=='past')
      assert.match(await page.locator('#task .status-chip--overdue').first().innerText(),/Позвонить/)
      assert.match(await page.locator('#deposit').innerText(),/Просрочен задаток/)
      assert.equal(await page.locator('[data-kind=event] [aria-pressed]').count(),0)
      assert.equal(await page.locator('[data-kind=task][data-state=late] [aria-pressed]').count(),1)
      if (phase === 'current' || phase === 'soon') {
        assert.ok((await page.locator('aside').innerText()).includes(label))
        assert.ok((await page.locator('[data-kind=event]').first().innerText()).includes(label))
      }
      if(phase==='past') {
        assert.equal(await page.locator('[data-kind=event]').getAttribute('data-state'),'past')
        assert.match(await page.locator('aside').innerText(),/Прошло[\s\S]*Закрыть/)
        assert.doesNotMatch(await page.locator('aside').innerText(),/Выполнено|Просрочено/)
        assert.match(await page.locator('#deposit').innerText(),/\+1/)
      }
      if(process.env.QA_SCREENSHOT_DIR) await capture(page,`event-${width}-${theme}-${phase}`)
    }
    await page.clock.setSystemTime(new Date('2026-12-20T10:59:40Z'))
    await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))
    assert.match(await chip.innerText(),/Через 1 мин/)
    await page.clock.fastForward(1820000)
    assert.equal(await chip.count(),0)
    assert.deepEqual(errors,[])
    await page.close()
  }
})
