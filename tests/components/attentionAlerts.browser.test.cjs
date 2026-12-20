const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-attention-alerts')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
import { createRoot } from 'react-dom/client'
import { createStore, Provider } from 'jotai'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SnackbarProvider } from 'notistack'
import AttentionWorkspace from '@layouts/content/AttentionWorkspace'
import { modalsFuncAtom } from '@state/atoms'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import settingsAtom from '@state/atoms/siteSettingsAtom'
import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'
const store = createStore()
store.set(windowDimensionsAtom, {width: innerWidth, height: innerHeight})
store.set(loggedUserAtom, {_id: 'owner', tenantId: 'company'})
store.set(settingsAtom, {custom:{primaryEntityTerminology:'orders'}})
store.set(itemsFuncAtom, { event:{ set: async obj => obj } })
store.set(modalsFuncAtom, { event:{view(){},create(){}}, transaction:{add(){}} })
const params = new URLSearchParams(location.search)
const mode = params.get('mode') || 'expired'
const counts = mode === 'none' ? {} : mode === 'messages' ? { messages: 1 } : { messages: 1 }
const props = {
  now: new Date(2026,11,16,9,0),
  clients: [], personal: [], events: [], transactions: [],
  failures: [], openTasks(){},
  counts,
  notices: {
    messages: <div id="attention-messages">Одно сообщение</div>,
    expired: <div>Истекло КП</div>,
  },
}
createRoot(document.querySelector('#root')).render(
  <Provider store={store}><QueryClientProvider client={new QueryClient()}>
    <SnackbarProvider autoHideDuration={800}>
      <main className="cabinet-canvas"><AttentionWorkspace {...props} /></main>
    </SnackbarProvider>
  </QueryClientProvider></Provider>
)
`

const mocks = {
  '@components/PhotoDraftModal': 'export default () => null',
  '@components/FieldHelp': 'export default () => null',
  '@helpers/useSupportTickets': 'export const useSupportSummaryQuery = () => ({})',
  '@helpers/tariffAccess': 'export const getUserTariffAccess = () => ({})',
  '@helpers/proposalAccess': 'export const canUseProposalBuilder = () => true',
  '@helpers/useExpiredProposalsQuery': 'export const useExpiredProposalsQuery = () => ({data: location.search.includes("no-expired") ? [] : [{}]})',
  '@helpers/useClientReviews': 'export const useClientReviews = () => ({data:{total:0}})',
  '@layouts/UserMenu': 'export default () => null',
  '@layouts/cards/EventCard': 'export default () => null',
  '@layouts/modals/modalsFunc/receiveDepositFunc': 'export default () => ({})',
  '@layouts/modals/modalsFunc/eventAdditionalEventEditorModal': 'export default () => {}',
  '@components/NovofonCallButton': 'export default () => null',
  'next/link': 'export default ({href,children,className}) => <a className={className} href={href}>{children}</a>',
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom = atom({})`,
  'next/navigation': `export const useRouter = () => ({push(){}, refresh(){}, prefetch(){}})
    export const usePathname = () => location.pathname
    export const useSearchParams = () => new URLSearchParams(location.search)`,
}

test('important alerts highlight only selected chip, show single counts and hide empty filters', { timeout: 90000 }, async () => {
  const harness = await startHarness(entry, mocks, `
    html,body{margin:0;min-height:100%}
    #root{height:100dvh;margin:0}
    main{height:100dvh}
  `)
  try {
    for (const dark of [false, true]) {
      const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } })
      try {
        await page.clock.setFixedTime(new Date(2026, 11, 16, 9, 0))
        await page.goto(harness.origin + '/cabinet/attention?mode=expired')
        await page.locator('body').evaluate((body, isDark) => body.classList.toggle('theme-dark', isDark), dark)
        const expired = page.getByRole('button', { name: 'Истекло КП · 1', exact: true })
        await expired.waitFor()
        assert.equal(await expired.locator('b').innerText(), '1')
        assert.equal(await expired.getAttribute('aria-expanded'), 'false')
        const before = await expired.evaluate((el) => getComputedStyle(el).backgroundColor)
        await expired.click()
        assert.equal(await expired.getAttribute('aria-expanded'), 'true')
        const active = await expired.evaluate((el) => getComputedStyle(el).backgroundColor)
        assert.notEqual(active, before, 'selected chip changes its background')
        await page.getByText('Истекло КП', { exact: true }).last().waitFor()
        await expired.click()
        assert.equal(await expired.getAttribute('aria-expanded'), 'false')
        assert.equal(await expired.evaluate((el) => getComputedStyle(el).backgroundColor), before)

        await page.goto(harness.origin + '/cabinet/attention?mode=messages&no-expired')
        await page.locator('body').evaluate((body, isDark) => body.classList.toggle('theme-dark', isDark), dark)
        const messages = page.getByRole('button', { name: 'Без ответа · 1', exact: true })
        await messages.waitFor()
        assert.equal(await messages.locator('b').innerText(), '1')
        assert.equal(await messages.getAttribute('aria-expanded'), 'false')
        const idle = await messages.evaluate((el) => getComputedStyle(el).backgroundColor)
        await messages.click()
        assert.equal(await messages.getAttribute('aria-expanded'), 'true')
        assert.notEqual(await messages.evaluate((el) => getComputedStyle(el).backgroundColor), idle)

        await page.goto(harness.origin + '/cabinet/attention?mode=none&no-expired')
        await page.locator('body').evaluate((body, isDark) => body.classList.toggle('theme-dark', isDark), dark)
        await page.getByRole('heading', { name: 'Важное' }).waitFor()
        assert.equal(await page.getByRole('group', { name: 'Важные уведомления' }).count(), 0)
      } finally {
        await page.close()
      }
    }
  } finally {
    await harness.close()
  }
})
