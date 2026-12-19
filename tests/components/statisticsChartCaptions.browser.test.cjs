const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const {
  startHarness,
  capture,
  artifactDir,
} = require('./periodPickerHarness.cjs')
let harness
const data = {
  events: [
    {
      _id: 'qa-past',
      status: 'active',
      eventDate: '2026-09-10T15:00:00+07:00',
      contractSum: 30000,
      address: { town: 'Красноярск' },
    },
    {
      _id: 'qa-future',
      status: 'active',
      eventDate: '2026-11-10T15:00:00+07:00',
      contractSum: 40000,
      address: { town: 'Красноярск' },
    },
  ],
  transactions: [
    { _id: 'qa-tip', eventId: 'qa-past', type: 'income', amount: 700, category: 'tips', paymentMethod: 'cash' },
    { _id: 'qa-promise', eventId: 'qa-past', type: 'income', amount: 15000, category: 'final_payment', paymentMethod: 'obligation' },
    { _id: 'qa-planned-expense', eventId: 'qa-past', type: 'expense', amount: 900, category: 'travel', paymentMethod: 'obligation' },
    {
      _id: 'qa-income',
      eventId: 'qa-past',
      type: 'income',
      category: 'deposit',
      paymentMethod: 'cash',
      amount: 15000,
      date: '2026-09-09T15:00:00+07:00',
    },
    {
      _id: 'qa-expense',
      eventId: 'qa-past',
      type: 'expense',
      amount: 5000,
      date: '2026-09-09T15:00:00+07:00',
    },
  ],
  clients: [],
  services: [],
}
const entry = `import React from 'react';import {createRoot} from 'react-dom/client';import StatisticsContent from './layouts/content/StatisticsContent';
createRoot(document.getElementById('root')).render(<main className="cabinet-canvas" style={{padding:12,minHeight:'100vh'}}><StatisticsContent/></main>);`
const mocks = {
  jotai: 'export const useAtomValue=value=>value',
  '@state/atoms/loggedUserAtom':
    "export default {_id:'qa-user',trialEndsAt:'2099-01-01T00:00:00Z'}",
  '@state/atoms/tariffsAtom': 'export default []',
  '@state/atoms/siteSettingsAtom': "export default {defaultTown:'Красноярск'}",
  '@state/atoms': 'export const modalsFuncAtom={custom(){}}',
  '@helpers/useStatisticsQuery': `export const useStatisticsQuery=()=>({data:${JSON.stringify(data)}})`,
  'next/navigation': 'export const useRouter=()=>({push(){}})',
  '@components/ContentHeader':
    'export default ({children})=><header>{children}</header>',
  '@layouts/cards/EventCard': 'export default ()=>null',
  '@layouts/cards/TransactionCard': 'export default ()=>null',
}
test.before(async () => {
  harness = await startHarness(entry, mocks,
    '@media(max-width:603px){#root{margin-top:0}main.cabinet-canvas{padding:0!important}}')
})
test.after(async () => {
  await harness?.close()
})
test(
  'Заголовок графика и пояснение прогноза не выглядят как пустые показатели',
  { timeout: 180000 },
  async () => {
    for (const width of [320, 390, 1365])
      for (const dark of [false, true]) {
        const page = await harness.browser.newPage({
          viewport: { width, height: 1100 },
          colorScheme: 'light',
          locale: 'ru-RU',
          timezoneId: 'Asia/Krasnoyarsk',
        })
        const errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.route('**/*', (route) =>
          route.request().url().startsWith(harness.origin)
            ? route.continue()
            : route.abort()
        )
        try {
          await page.clock.install({
            time: new Date('2026-10-09T12:00:00+07:00'),
          })
          await page.goto(harness.origin)
          await page.evaluate(
            (dark) => document.body.classList.toggle('theme-dark', dark),
            dark
          )
          await page.getByRole('heading', { name: 'Статистика', exact: true }).waitFor()
          await page.locator('svg:has(text)').waitFor()
          if (width < 604) {
            const tab = await page.getByRole('button', { name: 'Оплаты', exact: true }).boundingBox()
            const arrows = await page.getByRole('group', { name: 'Полугодие' }).boundingBox()
            assert.ok(arrows.x > tab.x + tab.width && Math.abs(arrows.y - tab.y) <= 5)
            const metrics = page.locator('[aria-label="Показатели графика"]')
            assert.match(await metrics.innerText(), /Получено авансом/)
            const box = await metrics.boundingBox()
            assert.ok(box.y + box.height <= 720, JSON.stringify(box))
            const dates = page.locator('[aria-label="Штриховка месяцев"]')
            assert.match(await dates.innerText(), /Прошедшие\s+Текущий\s+Будущие/)
            assert.ok((await dates.boundingBox()).y > box.y)
          }
          await page.getByRole('button', { name: 'Прибыль', exact: true }).click()
          await page.getByRole('button', { name: 'Весь год', exact: true }).click()
          const period = page.getByRole('combobox', { name: 'Изменить период' })
          assert.equal(await period.inputValue(), '2026:-1')
          const summary = page.getByRole('region', { name: 'Итоги за выбранный период' })
          // Чаевые входят в прибыль. Оба обязательства остаются вне факта.
          await page.locator('svg:has(text)').waitFor()
          assert.equal(await page.getByText('тыс. ₽', { exact: true }).count(), 1)
          assert.equal(await page.getByText('млн ₽', { exact: true }).count(), 0)
          assert.match(await summary.innerText(), /Чистая прибыль\s+10\s700 ₽/)
          assert.match(await summary.innerText(), /Осталось получить\s+55\s000 ₽/)
          assert.equal(
            await page
              .getByRole('heading', { name: 'Прибыль по месяцам', exact: true })
              .count(),
            1
          )
          assert.equal(
            await page
              .getByText('Группировка по месяцам', { exact: true })
              .count(),
            0
          )
          const explanation = page.getByText(
            'Прогноз = текущая прибыль + остаток договоров − запланированные расходы.',
            { exact: true }
          )
          assert.equal(await explanation.count(), 1)
          const legend = explanation.locator('..').locator('..')
          for (const label of [
            'Текущая прибыль',
            'Недооплачено',
            'Текущий месяц (в работе)',
            'Будущие месяцы',
          ]) {
            assert.equal(
              await legend.getByText(label, { exact: true }).count(),
              1
            )
          }
          assert.match(await summary.innerText(), /Ожидаемая прибыль\s+64\s800 ₽/)
          for (const [label, pattern] of [
            ['Чистая прибыль', /вычетом учтённых расходов/],
            ['Выручка', /все фактические поступления/],
            ['Получено', /оплаты по договорам за выбранный период/],
          ]) {
            const help = summary.getByRole('button', { name: `Подсказка: ${label}`, exact: true })
            await help.click()
            await page.getByRole('tooltip').waitFor()
            assert.match(await page.getByRole('tooltip').innerText(), pattern)
            await help.press('Escape')
            await page.getByRole('tooltip').waitFor({ state: 'hidden' })
          }
          const groupingHelp = page.getByRole('button', {
            name: 'Подсказка: Прибыль по месяцам',
            exact: true,
          })
          await groupingHelp.click()
          await page.getByRole('tooltip').waitFor()
          assert.match(
            await page.getByRole('tooltip').innerText(),
            /относятся к месяцу его начала/
          )
          await groupingHelp.press('Escape')
          await page.getByRole('tooltip').waitFor({ state: 'hidden' })
          const expectedHelp = legend.getByRole('button', {
            name: 'Подсказка: Ожидаемая прибыль',
            exact: true,
          })
          await expectedHelp.click()
          await page.getByRole('tooltip').waitFor()
          assert.match(
            await page.getByRole('tooltip').innerText(),
            /вычитаем запланированные расходы/
          )
          await expectedHelp.press('Escape')
          await page.getByRole('tooltip').waitFor({ state: 'hidden' })
          const geometry = await explanation.evaluate((el) => ({
            width: el.clientWidth,
            content: el.scrollWidth,
            right: el.getBoundingClientRect().right,
            overflow: document.documentElement.scrollWidth > innerWidth,
          }))
          assert.equal(geometry.overflow, false)
          assert.ok(geometry.content <= geometry.width)
          assert.ok(geometry.right <= width)
          const months = page.getByRole('group', { name: 'Выбрать месяц' }).getByRole('button')
          assert.equal(await months.count(), width < 604 ? 6 : 12)
          if (width < 604) {
            await page.getByRole('button', { name: 'Январь – июнь' }).click()
            assert.match(await months.first().getAttribute('aria-label'), /январь 2026/)
            assert.match(await months.last().getAttribute('aria-label'), /июнь 2026/)
            await page.getByRole('button', { name: 'Июль – декабрь' }).click()
            assert.match(await months.first().getAttribute('aria-label'), /июль 2026/)
          }
          assert.match(await months.last().getAttribute('aria-label'), /декабрь 2026/)
          await page.getByRole('button', { name: /^ноябрь 2026/ }).click()
          assert.equal(await period.inputValue(), '2026:10')
          assert.match(await summary.innerText(), /40\s000 ₽/)
          assert.doesNotMatch(await summary.innerText(), /10\s700 ₽/)
          const readout = page.locator('[aria-live="polite"][aria-label="Показатели графика"]')
          const totals = page.locator('[aria-label="Сумма за выбранный период"]')
          assert.equal(await totals.getByRole('button', {name:'Подробнее'}).count(), 1)
          assert.match(await totals.innerText(), /Ожидаемая прибыль · ноябрь 2026\s+40\s000 ₽/)
          await page.getByRole('button', { name: 'Оплаты', exact: true }).click()
          await page.getByRole('button', { name: /^сентябрь 2026/ }).click()
          assert.deepEqual(errors, [])
          assert.equal(await period.inputValue(), '2026:8')
          assert.match(await summary.innerText(), /24\s800 ₽/)
          assert.equal(await readout.count(), 1, await page.locator('main').innerText())
          assert.match(await readout.innerText(), /Получено\s+15\s000 ₽/)
          assert.match(await readout.innerText(), /Осталось получить\s+15\s000 ₽/)
          await page.getByRole('button', { name: 'Прибыль', exact: true }).click()
          assert.match(await totals.innerText(), /Ожидаемая прибыль · сентябрь 2026\s+24\s800 ₽/)
          assert.match(await readout.innerText(), /Получено\s+15\s000 ₽/)
          assert.match(await readout.innerText(), /Осталось получить\s+15\s000 ₽/)
          assert.equal(await period.inputValue(), '2026:8')
          assert.match(await summary.innerText(), /24\s800 ₽/)
          assert.match(await summary.innerText(), /10\s700 ₽/)
          assert.deepEqual(errors, [])
          if (process.env.PERIOD_QA_NO_CAPTURE) continue
          await capture(
            page,
            `statistics-captions-${width}-${dark ? 'dark' : 'light'}`
          )
          // Emotion вставляет стили через CSSOM: переносим их в статический снимок.
          const html = await page.evaluate(() => {
            const clone = document.documentElement.cloneNode(true)
            clone.querySelectorAll('script').forEach((node) => node.remove())
            const styles = Array.from(document.querySelectorAll('style'))
            clone.querySelectorAll('style').forEach((style, index) => {
              if (styles[index].sheet) {
                style.textContent = Array.from(styles[index].sheet.cssRules)
                  .map((rule) => rule.cssText)
                  .join('\n')
              }
            })
            return '<!doctype html>' + clone.outerHTML
          })
          await fs.writeFile(
            path.join(
              artifactDir,
              `statistics-captions-${width}-${dark ? 'dark' : 'light'}.html`
            ),
            html
          )
        } finally {
          await page.close()
        }
      }
  }
)
