const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs/promises')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-coach')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import CallsContent from './layouts/content/CallsContent'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import tariffsAtom from '@state/atoms/tariffsAtom'
  const store = createStore()
  store.set(tariffsAtom, [
    { _id: 'plan', allowCallCoach: true, allowAi: true, allowTelephony: true },
    { _id: 'coach', allowCallCoach: true },
    { _id: 'disabled', allowCallCoach: false, allowAi: true, allowTelephony: true },
    { _id: 'legacy', allowAi: true, allowTelephony: true },
  ])
  window.setUser = (overrides = {}) => store.set(loggedUserAtom, {
    _id: 'owner', role: 'user', tenantId: 'owner', tariffId: 'coach', ...overrides
  })
  window.setUser({tariffId: 'legacy'})
  document.title = 'Ведело · Звонки'
  createRoot(document.getElementById('root')).render(<Provider store={store}><CallsContent /></Provider>)
`
const mocks = {
  '@state/atoms': `import { atom } from 'jotai'
    export const modalsFuncAtom = atom({
      confirm: ({onConfirm}) => onConfirm(),
      event: {create: (status, options) => { window.draft = {status, options} }},
    })`,
  '@helpers/useSnackbar': 'export default () => ({success() {}, error() {}})',
  '@helpers/useClientsQuery':
    'export const useClientsQuery = () => ({}), useClientQuery = () => ({}), useClientActions = () => ({})',
  '@helpers/useCallsQuery':
    `export const useCallsQuery = ({enabled}) => {
      window.journalEnabled = enabled
      return { data: { data: [{ _id: 'cached' }] } }
    }, useCallActions = () => ({})`,
  '@components/CardWrapper': 'export default () => <div data-testid="journal-call" />',
  ...Object.fromEntries(
    [
      'AndroidCallResults',
      'CardButtons',
      'ContactsIconsButtons',
      'AudioPlayer',
      'Input',
      'CardActions',
    ].map((name) => ['@components/' + name, 'export default () => null'])
  ),
}

// Подменяем только физические источники. Браузер микширует MediaStream,
// загружает настоящий AudioWorklet и отправляет WAV через multipart.
function syntheticMedia() {
  const sources = {}
  window.tracks = []
  let context
  function source(name) {
    context ||= new AudioContext()
    const output = context.createMediaStreamDestination()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    gain.gain.value = 0
    oscillator.connect(gain).connect(output)
    oscillator.start()
    sources[name] = { gain, output, oscillator }
    window.tracks.push(...output.stream.getTracks())
    return output.stream
  }
  navigator.mediaDevices.getDisplayMedia = async () => source('tab')
  navigator.mediaDevices.getUserMedia = async () => {
    if (window.deny) throw new DOMException('Denied', 'NotAllowedError')
    return source('mic')
  }
  window.speak = async (name, finish) => {
    await context.resume()
    const { gain } = sources[name]
    gain.gain.setValueAtTime(0.2, context.currentTime + 0.05)
    if (finish) gain.gain.setValueAtTime(0, context.currentTime + 0.7)
  }
}

test(
  'Звонки → сценарий → подсказка по живому звуку → остановка и черновик',
  { timeout: 180000 },
  async () => {
    const harness = await startHarness(entry, mocks, '', {
      '/live-call-worklet.js': await fs.readFile('public/live-call-worklet.js'),
    })
    try {
      for (const width of [390, 1365])
        for (const dark of [false, true]) {
          const page = await harness.browser.newPage({
            viewport: { width, height: 850 },
          })
          const suffix = width + (dark ? '-dark' : '-light')
          const errors = []
          const fragments = []
          const tips = []
          const relayed = []
          const drafts = []
          const first = 'В субботу будет сорок гостей.'
          const second = 'Двенадцатого июня в ресторане.'
          const last = 'Встречаемся в шесть.'
          const tip = 'Уточните точную дату и место встречи.'
          const nextTip = 'К какому времени вас ждать?'
          const script = 'Если день назван без даты, уточни дату и площадку.'
          const button = (name) => page.getByRole('button', { name })
          const coach = button('Помощник разговора')
          const start = button(/Включить помощника/)
          const snapshot = async (label) => {
            assert.equal(
              await page.evaluate(
                () => document.documentElement.scrollWidth > innerWidth
              ),
              false
            )
            assert.equal(
              await page.locator('nextjs-portal, vite-error-overlay').count(),
              0
            )
            await page.screenshot({
              path: path.join(artifactDir, label + '-' + suffix + '.png'),
            })
          }
          page.setDefaultTimeout(7500)
          page.on('pageerror', (err) => errors.push(err.message))
          page.on('console', (message) => {
            if (['error', 'warning'].includes(message.type()))
              errors.push(message.text())
          })
          try {
            await page.addInitScript(syntheticMedia)
            await page.route('**/api/calls/coach**', async (route) => {
              const req = route.request()
              assert.equal(req.headers()['x-coach-owner'], 'owner')
              if (req.url().endsWith('/live')) {
                relayed.push(req.postDataJSON())
                return route.fulfill({ json: { success: true } })
              }
              if (req.url().endsWith('/transcribe')) {
                const audio = req.postDataBuffer()
                assert.ok(audio.includes('RIFF') && audio.includes('WAVE'))
                fragments.push(audio.length)
                const text =
                  fragments.length === 1
                    ? first
                    : fragments.length === 2
                      ? second
                      : last
                return route.fulfill({
                  json: { success: true, transcript: text },
                })
              }
              if (req.url().endsWith('/draft')) {
                drafts.push(req.postDataJSON())
                return route.fulfill({
                  json: {
                    fields: { description: 'Встреча' },
                    clientDraft: { firstName: 'Анна' },
                  },
                })
              }
              tips.push(req.postDataJSON())
              return route.fulfill({
                json: { success: true, tip: tips.length === 1 ? tip : nextTip },
              })
            })
            await page.goto(harness.origin + '/cabinet/calls')
            assert.equal(await page.title(), 'Ведело · Звонки')
            assert.equal(page.url(), harness.origin + '/cabinet/calls')
            await button('Добавить вручную').waitFor()
            await page.getByTestId('journal-call').waitFor({ state: 'attached' })
            assert.equal(await coach.count(), 0)
            if (dark)
              await page.evaluate(() =>
                document.body.classList.add('theme-dark')
              )
            for (const overrides of [
              { role: 'user', tariffId: 'disabled' },
              { role: 'dev', tariffId: 'disabled' },
              { role: 'admin', tariffId: 'legacy' },
              { role: 'dev', tariffId: null },
              { registrationOffer: { tariffId: 'coach', endsAt: '2020-01-01' } },
              { tenantId: 'other' },
              { impersonation: { active: true } },
              { registrationType: 'demo' },
              { archive: true },
            ]) {
              await page.evaluate((user) => window.setUser(user), overrides)
              await page.evaluate(() => new Promise(requestAnimationFrame))
              assert.equal(await coach.count(), 0)
            }
            await page.evaluate(() => window.setUser({ role: 'dev', tariffId: 'plan' }))
            await coach.waitFor()
            await page.evaluate(() => window.setUser())
            await page.getByTestId('journal-call').waitFor({ state: 'detached' })
            await coach.waitFor()
            assert.equal(await page.evaluate(() => window.journalEnabled), false)
            assert.equal(await button('Добавить вручную').isDisabled(), true)
            await coach.click()
            const prompt = page.getByRole('textbox', {
              name: 'Сценарий разговора',
            })
            await prompt.fill(' ')
            assert.equal(await start.isDisabled(), true)
            await prompt.fill(script)
            await button('Сохранить в браузере').click()
            await button('К звонкам').click()
            await coach.click()
            assert.equal(await prompt.inputValue(), script)
            const tab = width === 1365
            const share = page.getByLabel('Передавать подсказки на Android')
            assert.equal(await share.isChecked(), false)
            if (tab) await share.check()
            if (tab) await page.getByLabel('Источник звука').selectOption('tab')
            await snapshot('setup')
            await page.evaluate(() => {
              window.deny = true
            })
            await start.click()
            await page.getByText(/^Не удалось включить микрофон/).waitFor()
            assert.equal(relayed.length, 0)
            await page.evaluate(() => {
              window.deny = false
            })
            await start.click()
            await button('Остановить').waitFor()
            await page.evaluate(
              (source) => window.speak(source, true),
              tab ? 'tab' : 'mic'
            )
            await page.getByText(tip).waitFor()
            assert.deepEqual(tips, [
              { script, transcript: first, previousTip: '' },
            ])
            await snapshot('active')
            await page.evaluate(() => window.speak('mic', true))
            await page.getByText(nextTip).waitFor()
            assert.deepEqual(tips[1], {
              script,
              transcript: first + '\n' + second,
              previousTip: tip,
            })
            await page.evaluate(() => window.speak('mic', false))
            await page.waitForTimeout(500)
            const stopped = tab
              ? page.waitForRequest(
                  (req) => req.url().endsWith('/live') && req.postDataJSON().action === 'stop'
                )
              : null
            if (tab && dark) {
              await page.evaluate(() =>
                window.tracks
                  .find((track) => track.readyState === 'live')
                  .dispatchEvent(new Event('ended'))
              )
              await page.getByText(/^Источник звука отключён/).waitFor()
            } else {
              await button('Остановить').click()
            }
            const transcript = page.getByLabel('Расшифровка разговора')
            if (tab) {
              await stopped
              const { sessionId } = relayed[0]
              assert.match(sessionId, /^[0-9a-f-]{36}$/)
              assert.deepEqual(relayed, [
                { action: 'start', sessionId },
                { action: 'publish', sessionId, tip },
                { action: 'publish', sessionId, tip: nextTip },
                { action: 'stop', sessionId },
              ])
            } else assert.deepEqual(relayed, [])
            assert.equal(
              await transcript.inputValue(),
              [first, second, last].join('\n')
            )
            assert.equal(fragments.length, 3)
            assert.equal(tips.length, 2)
            assert.equal(
              await page.evaluate(() =>
                window.tracks.every((track) => track.readyState === 'ended')
              ),
              true
            )
            assert.equal(
              await page.evaluate(
                (text) => JSON.stringify(localStorage).includes(text),
                first
              ),
              false
            )
            await transcript.fill(first + ' Уточнение')
            await button(/Подготовить заявку/).click()
            await page.waitForFunction(() => window.draft)
            assert.deepEqual(drafts, [{ transcript: first + ' Уточнение' }])
            assert.deepEqual(await page.evaluate(() => window.draft), {
              status: 'draft',
              options: {
                initialEvent: { description: 'Встреча', status: 'draft' },
                initialClientDraft: { firstName: 'Анна' },
                aiFilledFields: undefined,
                aiWarnings: undefined,
                initialClient: undefined,
              },
            })
            await button('Новый разговор').click()
            await start.click()
            await button('Остановить').waitFor()
            if (!tab && !dark) {
              await button('Остановить').click()
              await page.getByText(/^Речь не распознана/).waitFor()
              assert.equal(fragments.length, 3)
              await start.click()
              await button('Остановить').waitFor()
            }
            await page.evaluate(() => window.setUser({ tariffId: 'disabled' }))
            await button('Добавить вручную').waitFor()
            assert.equal(await coach.count(), 0)
            await page.waitForFunction(() =>
              window.tracks.every((track) => track.readyState === 'ended')
            )
            assert.deepEqual(errors, [])
          } catch (error) {
            console.error(
              suffix,
              errors,
              await page.locator('body').innerText()
            )
            throw error
          } finally {
            await page.close()
          }
        }
      console.log('Снимки интерфейса', artifactDir)
    } finally {
      await harness.close()
    }
  }
)
