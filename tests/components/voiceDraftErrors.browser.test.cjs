const test = require('node:test')
const assert = require('node:assert/strict')
const { startHarness, capture } = require('./periodPickerHarness.cjs')

// Запись и транспорт — локальные. Используется настоящий оверлей с обработчиками.
const app = `
import { createRoot } from 'react-dom/client'
import VoiceDraftOverlay from './components/VoiceDraftOverlay'
const mode = location.search.slice(1)
window.AudioContext = window.webkitAudioContext = undefined
window.sent = 0
window.stopped = 0
Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async()=>{
  if(mode==='denied') throw new DOMException('denied','NotAllowedError')
  return {getTracks:()=>[{stop(){window.stopped++}}]}
}}})
window.MediaRecorder = class {
  static isTypeSupported(){return true}
  start(){this.state='recording'}
  stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['тест'])});this.onstop?.()}
}
const finish=()=>{window.closedVoice=true}
createRoot(document.getElementById('root')).render(<VoiceDraftOverlay onClose={finish} onTranscript={()=>{window.sent++}}/>)`

test('запись, ограничения ИИ и обработка различаются, автоматической отправки повтора нет', async t => {
  const h = await startHarness(app)
  t.after(() => h.close())
  for (const [mode, width, message] of [['busy',390,'Предыдущий запрос ИИ ожидает сверки. Не повторяйте запись.'],['empty',1365,'Не удалось распознать речь.'],['denied',390,'Доступ к микрофону запрещён']]) {
    const page = await h.browser.newPage({ viewport: { width, height: 760 } })
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    let attempts=0
    await page.route('**/api/ai/diagnostics-consent', route => route.fulfill({ json: {
      available:true,status:'denied',version:'1',revision:'voice-fixture',decidedAt:null,audioEligible:false,audioUntil:null,
    } }))
    await page.route('**/api/events/voice-transcript', async route => {
      attempts++
      await route.fulfill({ status: mode === 'busy' ? 409 : 422, json: { success:false, error:message } })
    })
    await page.goto(h.origin+'/?'+mode)
    if (mode!=='denied') {
      await page.getByText('Говорите',{exact:true}).waitFor({timeout:3000})
      await page.getByRole('button',{name:'Завершить запись'}).click()
    }
    const alert=page.getByRole('alert')
    await alert.waitFor({timeout:3000})
    assert.equal(await alert.innerText(),message)
    const body=await page.locator('body').innerText()
    if(mode==='denied') assert.match(body,/Не удалось записать/)
    else {assert.match(body,/Ошибка распознавания/);assert.doesNotMatch(body,/Не удалось записать/)}
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
    await capture(page,'voice-'+mode+'-'+width)
    await page.getByRole('button',{name:'Отмена',exact:true}).click()
    assert.equal(attempts,mode==='denied'?0:1)
    assert.equal(await page.evaluate(()=>window.sent),0)
    assert.equal(await page.evaluate(()=>window.closedVoice),true)
    if(mode!=='denied')assert.equal(await page.evaluate(()=>window.stopped),1)
    assert.deepEqual(errors,[])
    await page.close()
  }
})
