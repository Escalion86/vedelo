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
import newsAtom from '@state/atoms/newsAtom'
import {modalsFuncAtom} from '@state/atoms'
import {bindQueryStore} from '@state/queryCollectionBridge'

const store = createStore()
const queryClient = new QueryClient()
bindQueryStore(store, queryClient)
const params = new URLSearchParams(location.search)
const now = Date.now()
store.set(loggedUserAtom, {
  _id: 'user', role: 'user', tariffId: 'current',
  ...(params.has('warn') ? {
    balance: 100,
    tariffAutoRenew: !params.has('manual'),
    tariffActiveUntil: new Date(now + 2 * 86400000).toISOString(),
    nextChargeAt: new Date(now + 2 * 86400000).toISOString(),
  } : {}),
  ...(params.has('seen') ? {lastSeenNewsAt: '2100-01-01T00:00:00Z'} : {}),
})
store.set(tariffsAtom, [{_id: 'current', allowAi: params.has('ai'), price: 1990}])
store.set(newsAtom, params.has('news')
  ? [{_id: 'n1', title: 'Новость', publishedAt: '2099-01-01T00:00:00Z'}]
  : [])
window.payments = []
store.set(modalsFuncAtom, {
  event: {create() {}},
  transaction: {add: (...args) => window.payments.push(args)},
})
document.body.classList.toggle('theme-dark', params.has('dark'))
createRoot(document.getElementById('root')).render(
  <Provider store={store}>
    <QueryClientProvider client={queryClient}>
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
        if (width >= 604) {
          const navLinks = await page
            .getByRole('navigation', { name: 'Основная навигация' })
            .locator('a')
            .evaluateAll((links) =>
              links.map((a) => [a.getAttribute('href'), a.getAttribute('aria-label')])
            )
          const statisticsIndex = navLinks.findIndex(
            ([href]) => href === '/cabinet/statistics'
          )
          assert.ok(statisticsIndex >= 0)
          assert.deepEqual(navLinks[statisticsIndex + 1], [
            '/cabinet/history',
            'История действий',
          ])
        }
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

test('Кружок на кнопке «Меню» показывает непрочитанную новость и предупреждение о продлении', async () => {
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
    const cases = [
      [390, '', 0],
      [390, 'news', 1],
      [390, 'warn', 1],
      [390, 'news&warn', 1],
      [390, 'news&seen', 0],
      [1365, '', 0],
      [1365, 'news', 1],
      [1365, 'warn', 1],
    ]
    for (const [width, flags, expected] of cases) {
      const page = await harness.browser.newPage({ viewport: { width, height: 720 } })
      page.setDefaultTimeout(6000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      try {
        await page.goto(harness.origin + '/cabinet/clients?' + flags)
        const menu = page.locator('a[href="/cabinet/menu"]:visible')
        await menu.waitFor()
        assert.equal(await menu.count(), 1, `${width} ${flags}`)
        const dot = menu.locator('[data-menu-dot]')
        assert.equal(await dot.count(), expected, `${width} ${flags}`)
        if (expected) {
          const box = await dot.boundingBox()
          assert.ok(box.width >= 6 && box.width <= 9, JSON.stringify(box))
          assert.ok(box.height >= 6 && box.height <= 9, JSON.stringify(box))
          assert.equal(
            await dot.evaluate((el) => getComputedStyle(el).borderRadius),
            '50%'
          )
        }
        assert.equal(
          await page.locator('a[href="/cabinet/clients"]:visible [data-menu-dot]').count(),
          0
        )
        assert.deepEqual(errors, [])
      } finally {
        await page.close()
      }
    }
  } finally {
    await harness.close()
  }
})
