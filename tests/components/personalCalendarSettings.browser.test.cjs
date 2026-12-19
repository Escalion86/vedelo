const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-personal-calendar')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
import {createRoot} from 'react-dom/client'
import AppQueryProvider from '@components/AppQueryProvider'
import GoogleCalendarSettings from '@components/GoogleCalendarSettings'
createRoot(document.querySelector('#root')).render(
  <AppQueryProvider>
    <main className="cabinet-canvas mx-auto p-3" style={{ maxWidth: 720 }}>
      <GoogleCalendarSettings />
    </main>
  </AppQueryProvider>)
`
const mocks = {
  '@state/atoms/loggedUserAtom': "import {atom} from 'jotai'; export default atom({_id:'u',tenantId:'t'})",
  '@helpers/metrikaGoals': 'export const reachGoalOnce=()=>{}',
  '@helpers/useWorkItemTerminology': "export default ()=>({label:'мероприятие',genitive:'мероприятия',pluralAccusative:'мероприятия',pluralDative:'мероприятиям',pluralGenitive:'мероприятий'})",
}

test('Уведомления Google Calendar читаются целиком, окно сохранения удерживает и возвращает фокус', { timeout: 120000 }, async () => {
  const harness = await startHarness(entry, mocks)
  try {
    for (const [width, dark] of [[320, true], [390, false], [1440, false]]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 840 } })
      page.setDefaultTimeout(6000)
      const errors = []
      const writes = []
      const status = {
        connected: true, calendarName: 'Рабочий', calendarId: 'target', enabled: true,
        allowCalendarSync: true, syncPersonalItems: false,
        reminders: { useDefault: false, overrides: [
          { method: 'popup', minutes: 60 }, { method: 'email', minutes: 1440 },
        ] },
      }
      page.on('pageerror', error => errors.push(error.message))
      await page.route('**/api/**', route => {
        const request = route.request()
        const { pathname } = new URL(request.url())
        let data = status
        if (pathname === '/api/google-calendar/personal-items') data = { pending: 0, failed: 0 }
        else if (pathname === '/api/google-calendar/reminders' && request.method() === 'POST') {
          const body = request.postDataJSON()
          status.reminders = body.reminders
          writes.push(body)
        } else if (pathname !== '/api/google-calendar/status') errors.push(pathname)
        return route.fulfill({ json: { success: true, data } })
      })
      await page.goto(harness.origin)
      await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
      const minutes = page.getByLabel('За сколько минут напомнить', { exact: true })
      await minutes.nth(1).waitFor()
      assert.equal(await minutes.nth(1).inputValue(), '1440')
      assert.ok(await minutes.evaluateAll(inputs => inputs.every(input =>
        input.clientWidth > 40 && input.scrollWidth <= input.clientWidth + 1
      )))
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
      await minutes.first().fill('35')
      await minutes.nth(1).press('ArrowUp')
      assert.equal(await minutes.nth(1).inputValue(), '1445')
      await page.getByRole('button', { name: 'Сохранить уведомления' }).click()
      const dialog = page.getByRole('dialog', { name: 'Настройки сохранены' })
      await dialog.waitFor()
      assert.deepEqual(writes, [{ reminders: { useDefault: false, overrides: [
        { method: 'popup', minutes: 35 }, { method: 'email', minutes: 1445 },
      ] } }])
      const focused = () => dialog.evaluate(node =>
        node.contains(document.activeElement) && document.activeElement.innerText
      )
      assert.equal(await focused(), 'Позже')
      await page.keyboard.press('Shift+Tab')
      assert.equal(await focused(), 'Синхронизировать')
      await page.keyboard.press('Tab')
      assert.equal(await focused(), 'Позже')
      await page.keyboard.press('Escape')
      await dialog.waitFor({ state: 'hidden' })
      await page.waitForFunction(() => document.activeElement.hasAttribute('data-calendar-panel'))
      await page.locator('button[title="Удалить уведомление"]').nth(1).click()
      assert.equal(await minutes.count(), 1)
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await harness.close()
  }
})

test('Google Calendar settings isolate tasks, show failures, retry and disable sync', { timeout: 120000 }, async () => {
  const harness = await startHarness(entry, mocks)
  try {
    for (const [width, dark] of [[390, false], [390, true], [1365, false], [1365, true]]) {
      const page = await harness.browser.newPage({ viewport: { width, height: 900 } })
      page.setDefaultTimeout(6000)
      const errors = []
      const writes = []
      let failed = 1
      page.on('pageerror', e => errors.push(e.message))
      page.on('console', msg => {
        if (['error', 'warning'].includes(msg.type())) errors.push(msg.text())
      })
      await page.route('**/api/**', route => {
        const req = route.request()
        const url = new URL(req.url())
        let data
        if (url.pathname === '/api/google-calendar/status') {
          data = { connected: true, calendarName: 'Рабочий', calendarId: 'target', enabled: true,
            allowCalendarSync: true, syncPersonalItems: false, reminders: { useDefault: true } }
        } else if (url.pathname === '/api/google-calendar/personal-items') {
          if (req.method() === 'GET') data = { pending: 0, failed }
          else {
            const body = req.postDataJSON()
            writes.push(body)
            if (writes.length > 1) failed = 0
            data = { syncPersonalItems: body.syncPersonalItems }
          }
        } else errors.push(url.pathname)
        return route.fulfill({ json: { success: true, data } })
      })
      await page.goto(harness.origin + '/cabinet/integrations')
      await page.evaluate(value => document.body.classList.toggle('theme-dark', value), dark)
      const block = page.getByRole('region', { name: 'Задачи и события' })
      const toggle = block.getByRole('switch')
      const retry = block.getByRole('button', { name: 'Синхронизировать' })
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      assert.equal(await retry.count(), 0)
      await toggle.click()
      await block.getByText(/Не удалось передать/).waitFor()
      assert.equal(await toggle.getAttribute('aria-checked'), 'true')
      await retry.click()
      await block.getByText(/Не удалось передать/).waitFor({ state: 'hidden' })
      await block.getByText('Синхронизация включена').waitFor()
      assert.ok(await block.evaluate(element => element.scrollWidth <= element.clientWidth))
      await block.screenshot({path: path.join(artifactDir, 'calendar-' + width + (dark ? '-dark' : '-light') + '.png')})
      await toggle.press('Space')
      await retry.waitFor({ state: 'hidden' })
      assert.equal(await toggle.getAttribute('aria-checked'), 'false')
      assert.deepEqual(writes, [true, true, false].map(syncPersonalItems => ({ calendarId: 'target', syncPersonalItems })))
      assert.deepEqual(errors, [])
      await page.close()
    }
  } finally {
    await harness.close()
  }
})
