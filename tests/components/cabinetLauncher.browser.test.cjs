const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-creation-payments')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
import {createRoot} from 'react-dom/client'
import {Provider, createStore} from 'jotai'
import {QueryClient, QueryClientProvider} from '@tanstack/react-query'
import CabinetDock from '@components/CabinetDock'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import {modalsFuncAtom} from '@state/atoms'

const store = createStore()
const params = new URLSearchParams(location.search)
store.set(loggedUserAtom, {_id: 'user', role: 'user', tariffId: 'current'})
store.set(tariffsAtom, [{_id: 'current', allowAi: params.has('ai')}])
window.payments = []
store.set(modalsFuncAtom, {
  event: {create() {}},
  transaction: {add: (...args) => window.payments.push(args)},
})
document.body.classList.toggle('theme-dark', params.has('dark'))
createRoot(document.getElementById('root')).render(
  <Provider store={store}>
    <QueryClientProvider client={new QueryClient()}>
      <CabinetDock mobile={innerWidth <= 603} />
    </QueryClientProvider>
  </Provider>
)
`

const mocks = {
  'next/link': 'export default ({prefetch,...props}) => <a {...props} />',
  'next/navigation': 'export const usePathname=()=>location.pathname',
  '@state/atoms': 'import {atom} from "jotai"; export const modalsFuncAtom=atom({})',
  '@helpers/usePersonalItems': 'export const useOverdueTaskCount=()=>0',
  '@layouts/UserMenu': 'export default ()=>null',
  '@layouts/modals/modalsFunc/personalItemFunc': 'export default ()=>{}',
  '@components/PhotoDraftModal': 'export default ()=>null',
}

test('В общем меню создания доступны обе транзакции независимо от раздела и доступа к ИИ', async () => {
  const harness = await startHarness(entry, mocks, `
    #root {
      display: grid;
      margin: 0;
      height: 100dvh;
      grid-template-areas: "nav content";
      grid-template-columns: auto 1fr;
      background: var(--cabinet-paper);
    }
    @media (max-width: 603px) {
      #root {
        grid-template-areas: "content" "bottomnav";
        grid-template-columns: 1fr;
        grid-template-rows: 1fr auto;
      }
    }
  `)
  try {
    for (const [route, width, height, flags] of [
      ['tasks', 390, 640, 'ai&dark'],
      ['tasks', 320, 568, 'ai&dark'],
      ['eventsUpcoming', 320, 568, 'ai'],
      ['attention', 390, 640, ''],
      ['clients', 1365, 800, 'dark'],
      ['menu', 390, 640, 'dark'],
      ['transactions', 390, 640, 'ai'],
      ['statistics', 1365, 800, 'ai&dark'],
    ]) {
      const page = await harness.browser.newPage({ viewport: { width, height } })
      const errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      page.setDefaultTimeout(6000)
      try {
        await page.goto(harness.origin + '/cabinet/' + route + '?' + flags)
        const launch = page.getByRole('button', { name: 'Создать запись' })
        const menu = page.getByRole('dialog', { name: 'Создать запись' })
        for (const name of ['Доход', 'Расход']) {
          await launch.click()
          const pair = menu.getByRole('group', { name: 'Транзакции' })
          await pair.waitFor()
          assert.deepEqual(await pair.getByRole('button').allTextContents(), ['Доход', 'Расход'])
          const groups = await menu.locator('[role="group"]').evaluateAll(
            (nodes) => nodes.map((node) => node.getAttribute('aria-label'))
          )
          assert.equal(groups.includes('Быстрый ввод'), flags.includes('ai'))
          assert.ok(groups.includes('Задачи и события'))
          if (route === 'tasks') assert.equal(groups[0], 'Задачи и события')
          if (['transactions', 'statistics'].includes(route)) assert.equal(groups[0], 'Транзакции')
          assert.ok(await menu.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
          if (name === 'Доход') {
            if (width <= 603) {
              const box = await menu.boundingBox()
              const close = await page
                .getByRole('button', { name: 'Закрыть меню создания' })
                .boundingBox()
              assert.ok(box.y >= 0 && box.y + box.height <= close.y)
            }
            await page.screenshot({
              path: path.join(artifactDir, 'create-' + route + '-' + width + '.png'),
              animations: 'disabled',
            })
            assert.ok(
              await menu.evaluate((el) => el.scrollHeight <= el.clientHeight + 1),
              route + ' ' + width + ' — действия видны без прокрутки'
            )
          }
          await pair.getByRole('button', { name, exact: true }).click()
          await menu.waitFor({ state: 'detached' })
        }
        assert.deepEqual(await page.evaluate(() => window.payments), [
          [null, { initialValues: { type: 'income' } }],
          [null, { initialValues: { type: 'expense' } }],
        ])
        assert.deepEqual(errors, [])
      } finally {
        await page.close()
      }
    }
  } finally {
    await harness.close()
  }
})
