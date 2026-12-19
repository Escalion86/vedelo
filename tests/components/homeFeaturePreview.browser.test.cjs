const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { startHarness } = require('./periodPickerHarness.cjs')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')

const contents = `
import {createRoot} from 'react-dom/client'
import Preview from './components/home/HomeFeaturePreview'
import styles from './components/home/HomeLanding.module.css'

createRoot(document.getElementById('root')).render(
  <main className={'landing-page ' + styles.page}>
    <section className={styles.wrap}><Preview /></section>
  </main>
)`

test('Главная показывает один заказ, контакт и остаток. Тема примера не меняет тему сайта', async () => {
  const app = await startHarness(contents)
  try {
    for (const width of [320, 390, 768, 1365]) {
      const page = await app.browser.newPage({ viewport: { width, height: 844 } })
      const errors = []
      const requests = []
      page.on('pageerror', (err) => errors.push(err.name))
      page.on('request', (req) => {
        if (req.url().includes('/api/')) requests.push(req.url())
      })
      await page.goto(app.origin)
      const choices = page.getByRole('group', { name: 'Этапы работы с заказом' })
      const stage = page.locator('#home-product-proof')
      const button = (n) => choices.getByRole('button').nth(n)
      await stage.waitFor()
      assert.equal(await button(0).getAttribute('aria-pressed'), 'true')
      assert.match(await stage.innerText(), /Анна Волкова/)
      await button(1).press('Enter')
      assert.equal(await button(1).getAttribute('aria-pressed'), 'true')
      assert.match(await stage.innerText(), /Согласовать программу/)
      assert.match(await stage.innerText(), /14 июл/)
      await stage.getByRole('button', { name: 'Тёмная тема' }).click()
      await stage.getByRole('button', { name: 'Светлая тема' }).waitFor()
      assert.equal(await page.locator('body.theme-dark').count(), 0)
      await button(2).press('Space')
      assert.equal(await button(2).getAttribute('aria-pressed'), 'true')
      const text = (await stage.innerText()).replace(/\s+/g, ' ')
      assert.match(text, /10 000 ₽ из 25 000 ₽/)
      assert.match(text, /Осталось получить 15 000 ₽/)
      for (let i = 0; i < 3; i++) {
        await button(i).click()
        assert.ok(await stage.evaluate((el) =>
          document.documentElement.scrollWidth <= innerWidth &&
          [...el.querySelectorAll('div, span, button')].every((n) =>
            !n.clientWidth || n.scrollWidth <= n.clientWidth + 1
          )
        ), `Переполнение на этапе ${i} при ширине ${width}`)
      }
      assert.deepEqual(errors, [])
      assert.deepEqual(requests, [])
      await page.close()
    }
  } finally {
    await app.close()
  }
})
