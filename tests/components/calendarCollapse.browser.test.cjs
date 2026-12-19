const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(require('node:os').tmpdir(), 'vedelo-calendar')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
  import { useSyncExternalStore } from 'react'
  import { createRoot } from 'react-dom/client'
  import CalendarContent from '@layouts/content/CalendarContent'
  import ModalsPortal from '@layouts/modals/ModalsPortal'

  // В кабинете Next передаёт ?date через useSearchParams без перемонтирования.
  const replace = history.replaceState.bind(history)
  history.replaceState = (...args) => {
    replace(...args)
    window.dispatchEvent(new Event('calendar-date'))
  }
  const subscribe = fn => {
    window.addEventListener('calendar-date', fn)
    return () => window.removeEventListener('calendar-date', fn)
  }
  const selectedDate = () => new URLSearchParams(location.search).get('date')
  function Page() {
    const date = useSyncExternalStore(subscribe, selectedDate)
    return <main className="cabinet-canvas" style={{height:'100%'}}><CalendarContent selectedDate={date}/></main>
  }
  if (innerWidth === 320) document.body.classList.add('theme-dark')
  createRoot(document.querySelector('#root')).render(<><Page/><ModalsPortal/></>)
`
const mocks = {
  'next/link': 'export default props => <a {...props}/>',
  'next/navigation': 'export const useRouter = () => ({refresh(){}})',
  '@components/Tooltip': 'export default ({children}) => children',
  '@state/atoms': 'import {atom} from "jotai"; export const modalsFuncAtom = atom({})',
  '@helpers/useWorkItemTerminology': 'export default () => ({labelCapitalized:"Заказ", newLabel:"Новый заказ", pluralGenitive:"заказов"})',
  '@helpers/useClientsQuery': 'export const useClientsQuery = () => ({data:[]})',
  '@helpers/usePersonalItems': `
    const now = new Date(2026,11,30,8)
    const at = (day, minutes) => new Date(2026,11,day,9,minutes).toISOString()
    const job = (day, index) => ({_id:day+'-'+index, status:'active', eventType:'Съёмка '+index,
      importantNote: index === 19 ? 'Взять белый костюм' : '',
      eventDate:at(day,index*15), dateEnd:at(day,index*15+15)})
    const data = [...Array.from({length:20},(_,i)=>job(31,i)),job(32,8)]
    export const useAgendaNow = () => now
    export const useAgendaEvents = () => ({data:{data}, isSuccess:true})
    export const usePersonalItems = () => ({data:[], isSuccess:true})
  `,
  './WorkAgendaTools': `
    import { useSetAtom } from 'jotai'
    import modalsAtom from '@state/atoms/modalsAtom'
    import { buildAgenda } from '@layouts/content/WorkAgendaData.mjs'
    export function useWorkAgenda(props) {
      const show = useSetAtom(modalsAtom)
      return {
        ...buildAgenda({...props,contacts:new Map()}),
        view:row=>show([{id:row.key,props:{title:row.title,onlyCloseButtonShow:true}}]),
        modals:{event:{create:(status,options)=>{window.created={status,...options}}}},
      }
    }
  `,
}

// Скрытые ряды могут оставаться в DOM. Проверяем, какие кнопки доступны для тапа.
const visibleDays = () => Array.from(document.querySelectorAll('.vc-days .vc-day')).filter(day => {
  const { x, y, width, height } = day.getBoundingClientRect()
  return day.contains(document.elementFromPoint(x + width / 2, y + height / 2))
}).map(day => Number(day.querySelector('b').textContent))
const scrollTop = page => page.locator('.vc-page').evaluate(el => el.scrollTop)

test('Календарь сохраняет выбранную неделю и позицию расписания при возврате из заказа', {timeout: 180000}, async t => {
  const harness = await startHarness(entry, mocks, '#root{height:calc(100dvh - 68px);margin:0}')
  t.after(() => harness.close())
  for (const width of [320, 390, 1365]) {
    const page = await harness.browser.newPage({
      viewport: {width, height: width === 320 ? 640 : 844},
      timezoneId: 'Asia/Krasnoyarsk', hasTouch: width < 624, reducedMotion: 'reduce',
    })
    page.setDefaultTimeout(7500)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const selected = page.locator('.vc-day[aria-pressed=true]')
    await page.goto(harness.origin + '/cabinet/eventsUpcoming?view=calendar&date=2026-12-31')
    if (width === 1365) {
      await page.locator('.kc-month').waitFor()
      await page.getByRole('button', {name:'Неделя', exact:true}).click()
      await page.locator('.kc-week').waitFor()
      assert.equal(await page.locator('.kc-weekday').count(), 7)
      assert.match(await selected.getAttribute('aria-label'), /31 декабря/)
    } else {
      const list = page.locator('.vc-page')
      const slots = page.locator('.vc-title .vc-slots')
      await selected.waitFor()
      assert.equal(await page.locator('.vc-days .vc-day').count(), 35)
      await list.evaluate(el => { el.scrollTop = el.scrollHeight })
      await page.locator('.vc-page[data-collapsed="true"]').waitFor()
      assert.deepEqual(await page.evaluate(visibleDays), [28, 29, 30, 31, 1, 2, 3])
      assert.match(await selected.getAttribute('aria-label'), /31 декабря/)
      assert.ok((await page.locator('.vc-scale').boundingBox()).y < (await list.boundingBox()).y)
      assert.ok(await slots.evaluate(el => {
        const {x,y,width,height} = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      }))
      const before = await scrollTop(page)
      await page.locator('.vc-row').last().getByText('Взять белый костюм').waitFor()
      await page.locator('.vc-row').last().tap()
      await page.getByRole('dialog', {name:'Съёмка 19'}).waitFor()
      await page.keyboard.press('Escape')
      await page.locator('.cabinet-dialog').waitFor({state:'detached'})
      await page.waitForFunction(() => !history.state?.vedeloDialog)
      assert.ok(Math.abs(await scrollTop(page) - before) <= 1)
      if (width === 390) {
        await page.setViewportSize({width:844, height:390})
        await page.locator('.kc-month').waitFor()
        await page.setViewportSize({width, height:844})
        await page.locator('.vc-page[data-collapsed="true"]').waitFor()
        assert.ok(Math.abs(await scrollTop(page) - before) <= 1)
      }

      // Тот же ряд переходит через границу года. На коротком дне сворачиваем вручную.
      await page.getByRole('button', {name:/\b1 января/}).tap()
      await page.waitForURL(/view=calendar&date=2027-01-01/)
      assert.match(await selected.getAttribute('aria-label'), /1 января/)
      assert.equal(await page.locator('.vc-row').count(), 1)
      const expand = page.getByRole('button', {name:'Развернуть месяц'})
      await expand.tap()
      await page.getByRole('button', {name:'Свернуть до недели'}).waitFor()
      await selected.tap()
      await expand.waitFor()
      assert.deepEqual(await page.evaluate(visibleDays), [28, 29, 30, 31, 1, 2, 3])
      await slots.tap()
      const sheet = page.getByRole('dialog', {name:'Найти время'})
      await sheet.locator('.vc-check .vc-action').first().click()
      assert.deepEqual(await page.evaluate(() => window.created), {
        status:'active', initialEventDate:'2027-01-01T02:00:00.000Z', initialDateEnd:'2027-01-01T03:00:00.000Z',
      })
      if (width === 390) {
        // Пустой день и первая/последняя строки месяцев разной высоты.
        for (const [date, count, week] of [
          ['2026-11-30', 42, [30, 1, 2, 3, 4, 5, 6]],
          ['2027-02-01', 28, [1, 2, 3, 4, 5, 6, 7]],
        ]) {
          await page.goto(harness.origin + '/cabinet/eventsUpcoming?view=calendar&date=' + date)
          await selected.waitFor()
          assert.equal(await page.locator('.vc-days .vc-day').count(), count)
          await page.getByRole('button', {name:'Свернуть до недели'}).tap()
          await expand.waitFor()
          assert.deepEqual(await page.evaluate(visibleDays), week)
          await list.evaluate(el => { el.scrollTop = 0 })
          await expand.waitFor({state:'hidden'})
          assert.equal((await page.evaluate(visibleDays)).length, count)
        }
        await selected.tap()
        await expand.waitFor()
        const pointer = {pointerType:'touch', pointerId:1, isPrimary:true, clientY:100}
        const days = page.locator('.vc-days')
        await days.dispatchEvent('pointerdown', {...pointer, clientX:250})
        await days.dispatchEvent('pointercancel', pointer)
        await days.dispatchEvent('pointerup', {...pointer, clientX:80})
        assert.match(page.url(), /date=2027-02-01/)
        await days.dispatchEvent('pointerdown', {...pointer, clientX:250})
        await days.dispatchEvent('pointerup', {...pointer, clientX:80})
        await page.waitForURL(/date=2027-02-08/)
        assert.deepEqual(await page.evaluate(visibleDays), [8, 9, 10, 11, 12, 13, 14])
      }
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
})
