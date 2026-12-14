const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-call-audio')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider, useAtomValue } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import CallsContent from './layouts/content/CallsContent'
  import Modal from '@layouts/modals/Modal'
  import { modalsFuncAtom } from '@state/atoms'
  import modalsAtom from '@state/atoms/modalsAtom'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import tariffsAtom from '@state/atoms/tariffsAtom'
  const store = createStore()
  store.set(modalsFuncAtom, { add: (modal) => store.set(modalsAtom, [modal]) })
  store.set(tariffsAtom, [
    { _id: 'both', allowAi: true, allowTelephony: true },
    { _id: 'ai', allowAi: true, allowCallCoach: true },
    { _id: 'tel', allowTelephony: true },
  ])
  window.login = (tariffId, id = 'owner') => store.set(loggedUserAtom, {
    _id: id, role: 'user', tenantId: id, tariffId
  })
  window.login('ai')
  function Dialog() {
    const [modal] = useAtomValue(modalsAtom)
    return modal ? <div role="dialog"><Modal {...modal} /></div> : null
  }
  createRoot(document.getElementById('root')).render(
    <Provider store={store}>
      <QueryClientProvider client={new QueryClient()}>
        <CallsContent />
        <Dialog />
      </QueryClientProvider>
    </Provider>
  )
`
const mocks = {
  'next/navigation': 'export const useRouter = () => ({})',
  '@state/atoms':
    "import { atom } from 'jotai'; export const modalsFuncAtom = atom(null)",
  '@helpers/useSnackbar': 'export default () => ({success() {}, error() {}})',
  '@helpers/useClientsQuery':
    'export const useClientsQuery = () => ({}), useClientQuery = () => ({}), useClientActions = () => ({})',
  '@components/CardWrapper':
    'export default ({children, onClick}) => <div data-testid="call" onClick={onClick}>{children}</div>',
  ...Object.fromEntries(
    [
      'AndroidCallResults',
      'CardButtons',
      'ContactsIconsButtons',
      'AudioPlayer',
      'CardActions',
    ].map((name) => ['@components/' + name, 'export default () => null'])
  ),
}

function fakeServer() {
  const rows = [
    {
      _id: 'existing',
      phone: '1111111',
      status: 'new',
      recordingUrl: '/recording',
    },
    { _id: 'busy', phone: '2222222', status: 'processing' },
    {
      _id: 'linked',
      phone: '3333333',
      status: 'ready',
      linkedEventId: 'event',
    },
    { _id: 'ignored', phone: '4444444', status: 'ignored' },
  ].map((call) => ({ ...call, tenantId: 'owner' }))
  window.uploads = []
  window.analyzed = 0
  window.listRequests = 0
  window.fetch = async (url, options) => {
    if (url.startsWith('/api/calls?')) {
      window.listRequests++
      return Response.json({ success: true, data: rows })
    }
    const request = new Request(new URL(url, location.href), options)
    if (url === '/api/calls/existing/analyze' && request.method === 'POST') {
      window.analyzed++
      Object.assign(rows[0], { status: 'ready', aiSummary: 'Повторный разбор' })
      return Response.json({ success: true, data: rows[0] })
    }
    if (url !== '/api/calls/upload-audio' || request.method !== 'POST')
      throw Error('Unexpected request')
    const form = await request.formData()
    const audio = form.get('audio')
    const callId = form.get('callId')
    const phone = form.get('phone')
    const operationId = form.get('operationId')
    const owner = request.headers.get('X-Call-Owner')
    window.uploads.push({
      name: audio.name,
      size: audio.size,
      callId,
      phone,
      operationId,
      owner,
    })
    if (window.hang) {
      return new Promise((resolve, reject) => {
        request.signal.addEventListener('abort', () => {
          window.aborted = true
          reject(request.signal.reason)
        })
      })
    }
    if (window.uploads.length === 1) throw Error('Lost connection')
    if (callId === 'existing') {
      Object.assign(rows[0], {
        status: 'failed',
        transcript: 'Сохранившийся текст',
      })
      return Response.json(
        { success: false, error: 'Ошибка анализа', data: rows[0] },
        { status: 502 }
      )
    }
    const data = {
      _id: 'uploaded',
      tenantId: 'owner',
      provider: 'upload',
      phone,
      status: 'ready',
      transcript: 'Распознанная речь',
      aiSummary: 'Обсудили дату встречи',
      aiExtractedFields: { budget: 12000 },
    }
    rows.push(data)
    return Response.json({ success: true, data })
  }
}

test(
  'Загрузка записи, безопасный повтор и разбор сохранённого текста',
  { timeout: 180000 },
  async () => {
    const harness = await startHarness(entry, mocks)
    try {
      for (const width of [360, 1280]) {
        for (const dark of [false, true]) {
          const page = await harness.browser.newPage({
            viewport: { width, height: 760 },
          })
          const errors = []
          page.setDefaultTimeout(7500)
          page.on('pageerror', (err) => errors.push(err.message))
          page.on('console', (message) => {
            if (['error', 'warning'].includes(message.type()))
              errors.push(message.text())
          })
          try {
            await page.addInitScript(fakeServer)
            await page.goto(harness.origin + '/cabinet/calls')
            if (dark)
              await page.evaluate(() =>
                document.body.classList.add('theme-dark')
              )
            const dialog = page.getByRole('dialog')
            const button = (name) => dialog.getByRole('button', { name })
            const upload = page.getByRole('button', { name: 'Загрузить аудио' })
            const submit = button(/Распознать и разобрать/)
            const consent = dialog.getByRole('checkbox')
            const phone = dialog.getByLabel('Телефон клиента', { exact: true })
            const file = dialog.locator('input[type=file]')
            const recording = {
              name: 'запись'.repeat(12) + '.WAV',
              mimeType: 'audio/wav',
              buffer: Buffer.from('RIFF0000WAVE'),
            }
            const snapshot = async (name) => {
              await dialog
                .locator(':scope > div')
                .evaluate((node) =>
                  Promise.all(
                    node
                      .getAnimations({ subtree: true })
                      .map((animation) => animation.finished)
                  )
                )
              assert.equal(
                await dialog.evaluate((node) =>
                  [...node.querySelectorAll('div, form')].some(
                    (el) => el.scrollWidth > el.clientWidth + 1
                  )
                ),
                false
              )
              await page.screenshot({
                path: path.join(
                  artifactDir,
                  [name, width, dark].join('-') + '.png'
                ),
              })
            }
            const close = async () => {
              await button('Закрыть').click()
              await dialog.waitFor({ state: 'detached' })
            }

            await page.getByText(/Для журнала звонков/).waitFor()
            assert.equal(await upload.count(), 0)
            await page.evaluate(() => window.login('tel'))
            await page.getByText(/Для анализа записей/).waitFor()
            assert.equal(await upload.count(), 0)
            await page.evaluate(() => window.login('both'))
            await upload.click()
            await file.setInputFiles({ ...recording, name: 'invalid.zip' })
            await dialog.getByText(/Выберите аудиозапись/).waitFor()
            await file.setInputFiles(recording)
            assert.equal(await submit.isDisabled(), true)
            await consent.check()
            await phone.fill('123')
            await submit.click()
            await dialog.getByText(/Проверьте телефон/).waitFor()
            await button('Отмена').click()
            await dialog.waitFor({ state: 'detached' })
            assert.deepEqual(await page.evaluate(() => window.uploads), [])

            await upload.click()
            await file.setInputFiles(recording)
            await consent.check()
            await snapshot('upload')
            const before = await page.evaluate(() => window.listRequests)
            await submit.click()
            await dialog.getByText(/Нет ответа от сервера/).waitFor()
            await page.waitForFunction(
              (count) => window.listRequests > count,
              before
            )
            assert.equal(await phone.isDisabled(), true)
            assert.equal(await file.isDisabled(), true)
            await button(/Повторить запрос/).click()
            await dialog.getByText('Кратко по разговору').waitFor()
            await dialog.getByText('Аудиофайл').waitFor()
            await dialog.getByText('—', { exact: true }).waitFor()
            await dialog.getByText('Распознанная речь').waitFor()
            await dialog.getByText('12000 ₽').waitFor()
            assert.equal(await button('Загрузить аудио').count(), 0)
            const [original, retry] = await page.evaluate(() => window.uploads)
            assert.match(
              original.operationId,
              /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
            )
            assert.deepEqual(retry, original)
            assert.equal(retry.owner, 'owner')
            assert.equal(retry.phone, null)
            assert.equal(retry.callId, null)
            assert.equal(retry.size, recording.buffer.length)
            assert.equal(retry.name, 'recording.wav')
            await snapshot('ready')
            await close()
            await page.getByText('Обсудили дату встречи').waitFor()

            for (const number of ['2222222', '3333333', '4444444']) {
              await page.getByText(number).click()
              await button('Закрыть').waitFor()
              assert.equal(await button('Загрузить аудио').count(), 0)
              await close()
            }
            await page.getByText('1111111').click()
            await button('Загрузить аудио').click()
            await file.setInputFiles(recording)
            assert.equal(await phone.count(), 0)
            await consent.check()
            await submit.click()
            await dialog.getByText(/Текст сохранён/).waitFor()
            await dialog.getByText('Сохранившийся текст').waitFor()
            assert.equal(await button('Загрузить аудио').count(), 0)
            assert.equal(await button('Распознать запись').count(), 0)
            await snapshot('partial')
            await button(/Повторить анализ текста/).click()
            await dialog.getByText('Повторный разбор').waitFor()
            const uploads = await page.evaluate(() => window.uploads)
            assert.equal(uploads.length, 3)
            assert.equal(uploads[2].callId, 'existing')
            assert.equal(uploads[2].phone, null)
            assert.notEqual(uploads[2].operationId, original.operationId)
            assert.equal(await page.evaluate(() => window.analyzed), 1)
            await close()

            await upload.click()
            await file.setInputFiles(recording)
            await phone.fill('+7 (000) 000-00-00')
            await consent.check()
            await page.evaluate(() => {
              window.hang = true
            })
            await submit.click()
            await page.waitForFunction(() => window.uploads.length === 4)
            assert.equal(
              await page.evaluate(() => window.uploads[3].phone),
              '+7 (000) 000-00-00'
            )
            await button('Прервать ожидание').click()
            await page.waitForFunction(() => window.aborted)
            await dialog.waitFor({ state: 'detached' })
            await upload.click()
            await file.setInputFiles(recording)
            const previousCount = await page.evaluate(() => window.listRequests)
            await page.evaluate(() => window.login('both', 'other'))
            await dialog.getByText(/Доступ изменился/).waitFor()
            await page.waitForFunction((count) => window.listRequests > count, previousCount)
            await page.getByText(/Звонков пока нет/).waitFor()
            assert.equal(await page.getByTestId('call').count(), 0)
            assert.equal(await submit.count(), 0)
            assert.deepEqual(errors, [])
          } catch (error) {
            console.error(
              width,
              dark,
              errors,
              await page.locator('body').innerText()
            )
            throw error
          } finally {
            await page.close()
          }
        }
      }
    } finally {
      await harness.close()
    }
  }
)
