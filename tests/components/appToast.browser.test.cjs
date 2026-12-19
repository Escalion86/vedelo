const assert = require('node:assert/strict')
const test = require('node:test')
const { tmpdir } = require('node:os')
process.env.PERIOD_QA_DIR ||= tmpdir()
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
import { createRoot } from 'react-dom/client'
import AppSnackbarProvider from './components/AppSnackbarProvider'
import useSnackbar from './helpers/useSnackbar'
function Actions() {
  const toast = useSnackbar()
  return <main>
    <button onClick={() => toast.success('Заказ сохранён')}>Сохранить</button>
    <button onClick={() => toast.info('Сохранено на устройстве')}>Локально</button>
    <button onClick={() => toast.warning('Проверьте время', { action: <button onClick={() => document.title='repeat'}>Повторить</button> })}>Время</button>
    <button onClick={() => toast.error('Не удалось сохранить заказ. ' + 'x'.repeat(65))}>Ошибка</button>
    {innerWidth < 640 && <nav className="mobile-bottomnav" style={{position:'fixed',bottom:0,left:0,width:'100%',justifyContent:'center'}}>
      <button className="mobile-bottomnav-fab">+</button>
    </nav>}
  </main>
}
createRoot(document.getElementById('root')).render(<AppSnackbarProvider><Actions /></AppSnackbarProvider>)
`
const enabled = Boolean(process.env.ESBUILD_MODULE && process.env.PLAYWRIGHT_MODULE)
let h
test.before(async () => { if (enabled) h = await startHarness(entry) })
test.after(() => h?.close())
for (const [width, dark] of [[320, true], [390, false], [1365, false], [1365, true]]) {
  test(`Тосты с действиями · ${width} px · ${dark ? 'ночь' : 'день'}`, { skip: !enabled }, async t => {
    const page = await h.browser.newPage({
      viewport: { width, height: 740 },
      reducedMotion: dark ? 'reduce' : 'no-preference',
    })
    t.after(() => page.close())
    page.setDefaultTimeout(5200)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    await page.goto(h.origin)
    await page.evaluate(d => document.body.classList.toggle('theme-dark', d), dark)
    const click = name => page.getByRole('button', { name, exact: true }).click()
    await click('Сохранить')
    await click('Сохранить')
    const toast = page.locator('.app-toast')
    await toast.getByRole('status').waitFor()
    await page.waitForTimeout(330)
    assert.equal(await toast.count(), 1)
    assert.equal(await toast.getAttribute('data-tone'), 'success')
    const box = await toast.boundingBox()
    assert.ok(box.width >= Math.min(width - 36, 335) && box.width <= 392, JSON.stringify(box))
    assert.ok(box.x >= 10 && box.x + box.width < width)
    if (width < 640) {
      const plus = await page.locator('.mobile-bottomnav-fab').boundingBox()
      assert.ok(box.y + box.height + 5 < plus.y, JSON.stringify({ box, plus }))
    }
    const close = toast.getByRole('button', { name: 'Закрыть уведомление' })
    await close.focus()
    await page.keyboard.press('Enter')
    await toast.waitFor({ state: 'detached' })
    await click('Ошибка')
    await toast.getByRole('alert').waitFor()
    assert.ok(await toast.evaluate(node => node.scrollWidth <= node.clientWidth))
    await close.click()
    await toast.waitFor({ state: 'detached' })
    await click('Время')
    await click('Повторить')
    assert.equal(await page.title(), 'repeat')
    await close.click()
    await toast.waitFor({ state: 'detached' })
    await click('Локально')
    await toast.getByRole('status').waitFor()
    assert.equal(await toast.getAttribute('data-tone'), 'info')
    await page.mouse.move(10, 10)
    await toast.waitFor({ state: 'detached' })
    assert.deepEqual(errors, [])
  })
}
