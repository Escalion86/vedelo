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
