const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-number-steppers')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
import { createRoot } from 'react-dom/client'
import { useState } from 'react'
import Input from '@components/Input'
import InputDuration from '@components/InputDuration'
import ServicePriceInput from '@components/ServicePriceInput'

document.body.classList.toggle('theme-dark', location.search === '?dark')
function Form() {
  const [amount, setAmount] = useState('1250.37')
  const [duration, setDuration] = useState(55)
  const [price, setPrice] = useState(2350)
  return <main className="cabinet-canvas" style={{ maxWidth:480, margin:'auto', padding:12 }}>
    <section aria-label="Оплата">
      <Input type="number" label="Сумма" ariaLabel="Сумма" step={1000} decimalScale={2}
        min={0} max={99999.99} postfix="₽" value={amount} onChange={setAmount} fullWidth />
    </section>
    <section aria-label="Услуга">
      <ServicePriceInput value={price} onChange={setPrice} label="Цена" />
    </section>
    <section aria-label="Время">
      <InputDuration value={duration} onChange={setDuration} min={0} max={180} />
    </section>
  </main>
}
createRoot(document.getElementById('root')).render(<Form />)
`

const arrow = (section, direction) =>
  section.locator('button[data-step-direction="' + direction + '"]')
const read = async (input) =>
  Number((await input.inputValue()).replace(',', '.'))

async function checkAmount(page, touch) {
  const section = page.getByRole('region', { name: 'Оплата' })
  const amount = section.getByLabel('Сумма', { exact: true })
  const up = arrow(section, 'up')
  const down = arrow(section, 'down')
  if (touch) await up.tap()
  else await up.click()
  assert.equal(await read(amount), 2250.37)
  await down.press('Space')
  assert.equal(await read(amount), 1250.37)
  await up.press('Enter')
  assert.equal(await read(amount), 2250.37)
  await amount.fill('1975,23')
  await amount.press('ArrowDown')
  assert.equal(await read(amount), 975.23)
  await amount.press('ArrowUp')
  assert.equal(await read(amount), 1975.23)
  await amount.fill('99050.05')
  await up.click()
  assert.equal(await read(amount), 99999.99)
  assert.ok(await up.isDisabled())
  await amount.fill('25.15')
  await down.click()
  assert.equal(await read(amount), 0)
  assert.ok(await down.isDisabled())
}

async function checkHold(page, stop) {
  const section = page.getByRole('region', { name: 'Оплата' })
  const amount = section.getByLabel('Сумма', { exact: true })
  await amount.fill('1250.37')
  const up = arrow(section, 'up')
  await up.hover()
  await page.mouse.down()
  await page.clock.runFor(449)
  assert.equal(await read(amount), 1250.37, 'До 450 мс нет автоповтора')
  await page.clock.runFor(1)
  assert.equal(await read(amount), 2250.37)
  await page.clock.runFor(114)
  assert.equal(await read(amount), 2250.37)
  await page.clock.runFor(1)
  const repeated = 3250.37
  assert.equal(await read(amount), repeated)
  if (stop === 'leave') await page.mouse.move(1, 1)
  else await page.mouse.up()
  await page.clock.runFor(800)
  assert.equal(await read(amount), repeated, 'Повтор остановлен при ' + stop)
  if (stop === 'leave') await page.mouse.up()
  assert.equal(await read(amount), repeated)
}

async function checkTouchCancel(page) {
  const section = page.getByRole('region', { name: 'Оплата' })
  const amount = section.getByLabel('Сумма', { exact: true })
  await amount.fill('2250.37')
  const box = await arrow(section, 'down').boundingBox()
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }],
    })
    await page.clock.runFor(450)
    assert.equal(await read(amount), 1250.37)
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchCancel',
      touchPoints: [],
    })
    await page.clock.runFor(800)
    assert.equal(
      await read(amount),
      1250.37,
      'Отмена касания остановила повтор'
    )
  } finally {
    await cdp.detach()
  }
}

async function checkPrice(page) {
  const section = page.getByRole('region', { name: 'Услуга' })
  const price = section.locator('input')
  const step = (name) => section.getByRole('button', { name, exact: true })
  assert.equal(await step('100 ₽').getAttribute('aria-pressed'), 'true')
  await arrow(section, 'up').click()
  assert.equal(await read(price), 2450)
  await step('500 ₽').press('Enter')
  assert.equal(await step('100 ₽').getAttribute('aria-pressed'), 'false')
  assert.equal(await step('500 ₽').getAttribute('aria-pressed'), 'true')
  assert.equal(await read(price), 2450, 'Выбор шага не меняет цену')
  await price.press('ArrowUp')
  assert.equal(await read(price), 2950)
  await arrow(section, 'up').hover()
  await page.mouse.down()
  await page.clock.runFor(450)
  assert.equal(await read(price), 3450)
  await page.clock.runFor(115)
  await page.mouse.up()
  assert.equal(await read(price), 3950)
  await step('1 000 ₽').click()
  assert.equal(await step('1 000 ₽').getAttribute('aria-pressed'), 'true')
  await arrow(section, 'down').click()
  assert.equal(await read(price), 2950)
  await price.fill('789')
  await price.blur()
  assert.equal(await read(price), 789)
  await arrow(section, 'down').click()
  assert.equal(await read(price), 0)
  assert.ok(await arrow(section, 'down').isDisabled())
}

async function checkDuration(page) {
  const section = page.getByRole('region', { name: 'Время' })
  const hours = section.getByLabel('Часы', { exact: true })
  const minutes = section.getByLabel('Минуты', { exact: true })
  const button = (name) => section.getByRole('button', { name, exact: true })
  const expectTime = async (h, m) =>
    assert.deepEqual([await read(hours), await read(minutes)], [h, m])
  await button('Увеличить минуты').click()
  await expectTime(1, 0)
  await button('Уменьшить минуты').press('Enter')
  await expectTime(0, 55)
  await minutes.press('ArrowUp')
  await expectTime(1, 0)
  await minutes.press('ArrowDown')
  await expectTime(0, 55)
  await button('Увеличить минуты').hover()
  await page.mouse.down()
  await page.clock.runFor(450)
  await expectTime(1, 0)
  await page.clock.runFor(115)
  await page.mouse.up()
  await expectTime(1, 5)
  await hours.fill('0')
  await minutes.fill('17')
  await button('Увеличить часы').click()
  await expectTime(1, 17)
  await button('Уменьшить часы').click()
  await expectTime(0, 17)
  await minutes.press('ArrowDown')
  await expectTime(0, 12)
  await hours.fill('3')
  await expectTime(3, 0)
  assert.ok(await button('Увеличить минуты').isDisabled())
  assert.ok(await button('Увеличить часы').isDisabled())
}

let harness
test.before(async () => {
  harness = await startHarness(entry)
})
test.after(() => harness?.close())

for (const width of [320, 1365])
  for (const dark of [false, true]) {
    test(`Шаг суммы, цены и длительности, ${width}px, ${dark ? 'тёмная' : 'светлая'} тема`, async (t) => {
      const touch = width === 320
      const page = await harness.browser.newPage({
        viewport: { width, height: 740 },
        hasTouch: touch,
        locale: 'ru-RU',
      })
      t.after(() => page.close())
      page.setDefaultTimeout(4500)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (m) => {
        if (m.type() === 'error') errors.push(m.text())
      })
      await page.route('**/*', (route) =>
        new URL(route.request().url()).origin === harness.origin
          ? route.continue()
          : route.abort()
      )
      await page.clock.install({ time: new Date('2026-10-11T08:00:00Z') })
      await page.clock.pauseAt(new Date('2026-10-11T08:01:00Z'))
      await page.goto(harness.origin + (dark ? '/?dark' : '/'))
      await page.getByLabel('Сумма', { exact: true }).waitFor()
      await page.screenshot({
        path: path.join(
          artifactDir,
          'numbers-' + width + (dark ? '-dark' : '-light') + '.png'
        ),
      })
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth
        )
      )
      const controls = page.locator('main input, main button')
      assert.ok(
        await controls.evaluateAll((elements) =>
          elements.every((el) => {
            const { left, top, width, height } = el.getBoundingClientRect()
            return (
              width > 0 &&
              height > 0 &&
              left >= 0 &&
              left + width <= innerWidth + 1 &&
              el.contains(
                document.elementFromPoint(left + width / 2, top + height / 2)
              )
            )
          })
        ),
        'Все поля и кнопки доступны в пределах экрана'
      )
      await checkAmount(page, touch)
      await checkHold(page, 'release')
      await checkHold(page, 'leave')
      if (touch) await checkTouchCancel(page)
      await checkPrice(page)
      await checkDuration(page)
      assert.deepEqual(errors, [])
    })
  }
