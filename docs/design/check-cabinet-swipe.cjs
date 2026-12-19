// node docs/design/check-cabinet-swipe.cjs
// Реальные SwipeableCard, Framer Motion и стили жестов. Действия только попадают в журнал.
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chromium } = require('playwright')
const esbuild = require('../../mobile/node_modules/esbuild')

const root = path.resolve(__dirname, '../..')
const fixture = `
  import { createRoot } from 'react-dom/client'
  import SwipeableCard from './components/SwipeableCard'

  window.actions = []
  window.pointers = []
  for (const type of ['pointerdown', 'pointerup', 'pointercancel']) {
    document.addEventListener(type, e => {
      if (e.isTrusted && e.pointerType === 'touch') window.pointers.push(type)
    }, true)
  }
  function Row({ id, left, right }) {
    const record = action => () => window.actions.push(id + '.' + action)
    return (
      <article id={id}>
        <SwipeableCard
          onSwipeLeft={left ? record('edit') : null}
          onSwipeRight={right ? record(right) : null}
          rightAction={right === 'status' ? 'status' : undefined}
        >
          <button onClick={record('open')}>{id}</button>
        </SwipeableCard>
      </article>
    )
  }
  createRoot(document.querySelector('main')).render(<>
    <Row id="order" left right="status" />
    <Row id="client" left right="delete" />
    <Row id="editOnly" left />
    <Row id="statusOnly" right="status" />
    <Row id="viewOnly" />
  </>)
`

async function check() {
  const bundle = await esbuild.build({
    stdin: { contents: fixture, loader: 'jsx', resolveDir: root },
    loader: { '.js': 'jsx' },
    jsx: 'automatic',
    define: { 'process.env.NODE_ENV': '"production"' },
    bundle: true,
    write: false,
  })
  const css = fs.readFileSync(path.join(root, 'app/globals.css'), 'utf8')
  const swipeCss = css.match(/^(?:body\.theme-dark )?\.card-swipe-[^{]+\{[^}]*\}/gm)
  assert.ok(swipeCss?.length, 'Не нашлись стили карточки')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const context = await browser.newContext({
      isMobile: true, hasTouch: true, viewport: { width: 390, height: 844 },
      offline: true, serviceWorkers: 'block',
    })
    const errors = []
    await context.route('**/*', route => {
      errors.push('Попытка сетевого запроса')
      return route.abort()
    })
    const page = await context.newPage()
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', msg => {
      if (msg.type() === 'error') errors.push(msg.text())
    })
    await page.setContent(`<!doctype html>
      <meta name="viewport" content="width=device-width, initial-scale=1">
      <style>
        ${swipeCss.join('\n')}
        main { padding-top: 40px; min-height: 200vh; }
        article { height: 100px; margin: 18px; }
        button { height: 100%; width: 100%; }
      </style>
      <main></main>`)
    await page.addScriptTag({ content: bundle.outputFiles[0].text })
    await page.locator('#viewOnly button').waitFor({ timeout: 5000 })
    const cdp = await context.newCDPSession(page)
    const send = (type, x, y) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: x == null ? [] : [{ x, y, id: 1 }],
    })
    console.log(`Chrome ${browser.version()}, эмуляция касаний 390×844, без сети`)
    console.log('Граница проверки — от ввода Chrome до обработчиков SwipeableCard.')
    console.log('Модалки, API, записи CRM, APK и физическое устройство не проверяются.')
    let passed = 0
    let failed = 0
    async function run(name, id, { dx = 0, dy = 0, cancel, reverse, expected, labels }) {
      const row = page.locator('#' + id)
      const box = await row.boundingBox()
      const x = box.x + box.width / 2
      const y = box.y + box.height / 2
      await page.evaluate(() => {
        window.actions = []
        window.pointers = []
      })
      await send('touchStart', x, y)
      // Небольшие равные шаги исключают срабатывание по скорости у короткого жеста.
      async function move(from, to) {
        for (let i = 1; i <= 8; i++) {
          const t = from + (to - from) * i / 8
          await send('touchMove', x + dx * t, y + dy * t)
          await page.waitForTimeout(38)
        }
      }
      if (dx || dy) await move(0, 1)
      const offset = (await row.locator('button').boundingBox()).x - box.x
      if (reverse) await move(1, 0)
      await send(cancel ? 'touchCancel' : 'touchEnd')
      // Дождаться отложенного вызова действия и возврата карточки на место.
      await page.waitForTimeout(100)
      try {
        await page.waitForFunction(id => {
          const row = document.getElementById(id)
          const left = node => node.getBoundingClientRect().left
          return Math.abs(left(row) - left(row.querySelector('button'))) < 1
        }, id, { timeout: 1800 })
        const { actions, pointers, scroll } = await page.evaluate(() => ({
          actions: window.actions, pointers: window.pointers, scroll: window.scrollY,
        }))
        // Без обработчиков компонент возвращает children. При touch-action: auto
        // браузер вправе сам перехватить горизонтальный жест.
        if (dx && id === 'viewOnly') {
          assert.equal(pointers[0], 'pointerdown')
          assert.equal(pointers.length, 2)
          assert.ok(['pointercancel', 'pointerup'].includes(pointers[1]))
          assert.equal(await row.locator('.card-swipe-content').count(), 0)
        } else {
          assert.deepEqual(pointers, ['pointerdown', cancel || dy ? 'pointercancel' : 'pointerup'])
        }
        if (dy) assert.ok(scroll > 40, 'Страница не прокрутилась')
        else assert.equal(scroll, 0)
        if (labels) assert.deepEqual(await row.locator('.card-swipe-action').allTextContents(), labels)
        if (Math.abs(dx) >= 64 && (expected || cancel || reverse)) {
          assert.ok(Math.sign(dx) * offset > 50, 'Карточка не сдвинулась в нужную сторону')
        }
        assert.deepEqual(actions, expected ? [id + '.' + expected] : [],
          `${pointers.join(' → ')}. Ожидалось ${expected ? id + '.' + expected : 'без действий'}, получено ${actions.join(', ') || 'без действий'}`)
        passed++
        console.log('OK', name)
      } catch (error) {
        failed++
        console.error('ОШИБКА', name, error.message)
      }
    }

    await run('Влево — изменение', 'order', { dx: -96, expected: 'edit' })
    await run('Вправо — статус', 'order', { dx: 96, expected: 'status', labels: ['Статус', 'Изменить'] })
    await run('Вправо — запрос удаления', 'client', { dx: 96, expected: 'delete', labels: ['Удалить', 'Изменить'] })
    await run('Короткий медленный сдвиг', 'order', { dx: 32 })
    await run('Возврат пальца в начало', 'order', { dx: -96, reverse: true })
    await run('Системная отмена редактирования', 'order', { dx: -96, cancel: true })
    await run('Системная отмена смены статуса', 'order', { dx: 96, cancel: true })
    await run('Системная отмена запроса удаления', 'client', { dx: 96, cancel: true })
    await run('Обычное касание после отмены', 'client', { expected: 'open' })
    await run('Правое действие недоступно', 'editOnly', { dx: 96, labels: ['Изменить'] })
    await run('Левое действие недоступно', 'statusOnly', { dx: -96, labels: ['Статус'] })
    await run('Оба действия недоступны', 'viewOnly', { dx: -96, labels: [] })
    await run('Просмотр без доступных жестов', 'viewOnly', { expected: 'open' })
    await run('Вертикальная прокрутка через карточку', 'editOnly', { dy: -170 })
    console.log(`Успешно ${passed} из ${passed + failed}. Ошибок браузера и обращений к сети ${errors.length}.`)
    assert.deepEqual(errors, [])
    if (failed) process.exitCode = 1
  } finally {
    await browser.close()
  }
}

check().catch(error => {
  console.error(error)
  process.exitCode = 1
})
