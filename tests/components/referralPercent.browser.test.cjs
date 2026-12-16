const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(
  require('node:os').tmpdir(),
  'vedelo-referral-percent'
)
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import AppQueryProvider from './components/AppQueryProvider'
  import userViewFunc from './layouts/modals/modalsFunc/userViewFunc'
  import SiteReferralSettingsContent from './layouts/content/SiteReferralSettingsContent'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import addModal from '@state/selectors/addModalSelector'
  import { modalsFuncAtom } from '@state/atoms'
  import usersAtom from '@state/atoms/usersAtom'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  const store = createStore()
  const user = {_id:'person', firstName:'Мария', secondName:'Иванова'}
  const add = props => store.set(addModal, props)
  store.set(usersAtom, [user])
  store.set(loggedUserAtom, {_id:'operator', role:location.pathname === '/admin' ? 'admin' : 'dev'})
  store.set(modalsFuncAtom, {add, confirm: ({onConfirm}) => add({title:'Отмена изменений', onConfirm})})
  const report = location.pathname === '/report'
  if (!report) add(userViewFunc(user._id))
  createRoot(document.querySelector('#root')).render(
    <Provider store={store}><AppQueryProvider>
      {report && <SiteReferralSettingsContent/>}
      <ModalsPortal/>
    </AppQueryProvider></Provider>)
`
const empty = 'export default () => null'
const mocks = {
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom = atom({})`,
  '@helpers/constants': 'export const USERS_ROLES = [], DEFAULT_USER = {}',
  'next/navigation': 'export const useRouter = () => ({refresh(){}})',
  '@helpers/switchImpersonation': empty,
  '@helpers/useSnackbar': `const api = {success: msg => window.notice = msg, error: msg => window.notice = msg}
    export default () => api`,
  '@components/CardButtons': empty,
  '@components/ImageGallery': empty,
  '@components/ContactsIconsButtons': empty,
  '@components/PromoCodeHistory': empty,
  '@layouts/cards/UserCard': empty,
}

test(
  'Профиль и отчёт разработчика меняют процент, сохраняют ввод при ошибке и возвращают общую ставку',
  { timeout: 120000 },
  async () => {
    const harness = await startHarness(entry, mocks)
    try {
      for (const width of [390, 1365])
        for (const dark of [false, true]) {
          const page = await harness.browser.newPage({
            viewport: { width, height: 850 },
          })
          const errors = []
          page.on('pageerror', (e) => errors.push(e.message))
          page.on('console', (m) => {
            if (m.type() === 'error') errors.push(m.text())
          })
          page.setDefaultTimeout(5000)
          await page.addInitScript((dark) => {
            document.addEventListener('DOMContentLoaded', () =>
              document.body.classList.toggle('theme-dark', dark)
            )
          }, dark)
          let percentOverride = null
          let reads = 0
          const writes = []
          await page.route('**/api/**', (route) => {
            const request = route.request()
            const url = new URL(request.url())
            const ok = (data) =>
              route.fulfill({ json: { success: true, data } })
            if (url.pathname === '/api/site/referral') return ok({ percent: 5 })
            if (url.pathname === '/api/referrals')
              return ok({
                groups: [
                  {
                    referrer: { _id: 'person', firstName: 'Мария' },
                    canEditPercent: true,
                    referralsCount: 1,
                    rewardsCount: 0,
                    referrals: [{ user: { _id: 'guest' } }],
                    percentOverride,
                  },
                ],
              })
            assert.equal(url.pathname, '/api/users/person/referral-percent')
            if (request.method() === 'PUT') {
              writes.push(request.postDataJSON())
              if (writes.length === 1)
                return route.fulfill({ json: { success: false } })
              percentOverride = writes.at(-1).percentOverride
            } else reads++
            return ok({ globalPercent: 5, percentOverride })
          })
          const edit = page.getByRole('button', {
            name: /Изменить реферальный процент/,
          })
          const field = page.getByRole('textbox', {
            name: 'Персональный процент',
          })
          const save = page
            .getByRole('button', { name: 'Сохранить', exact: true })
            .last()
          await page.goto(harness.origin + '/admin')
          await page.getByText('Рефералы (0)').waitFor()
          assert.equal(await edit.count(), 0)
          assert.equal(reads, 0)
          await page.goto(harness.origin)
          await edit.focus()
          assert.equal(
            await edit.evaluate(
              (element) => element === document.activeElement
            ),
            true
          )
          await edit.press('Enter')
          await field.fill('7')
          await page
            .getByRole('button', { name: 'Отмена', exact: true })
            .click()
          await page.getByRole('button', { name: 'Подтвердить' }).click()
          await field.waitFor({ state: 'detached' })
          assert.deepEqual(writes, [])
          await edit.click()
          assert.equal(await field.inputValue(), '')
          await field.fill('101')
          assert.ok(await save.isDisabled())
          await field.fill('5,001')
          assert.ok(await save.isDisabled())
          await field.fill('12,5')
          assert.ok(
            await field.evaluate(
              (e) => e.getBoundingClientRect().right <= innerWidth
            )
          )
          await save.click()
          await page.waitForFunction(() =>
            window.notice?.startsWith('Не удалось')
          )
          assert.equal(await field.inputValue(), '12,5')
          await save.click()
          await field.waitFor({ state: 'detached' })
          await page.getByText('12,5 %', { exact: true }).waitFor()
          await edit.click()
          await field.fill('0')
          await save.click()
          await field.waitFor({ state: 'detached' })
          await page.getByText('0 %', { exact: true }).waitFor()
          await page.goto(harness.origin + '/report')
          await edit.click()
          assert.equal(await field.inputValue(), '0')
          await page
            .getByRole('checkbox', { name: /Использовать общий процент/ })
            .check()
          await save.click()
          await page.getByText('5 %', { exact: true }).waitFor()
          assert.deepEqual(
            writes,
            [12.5, 12.5, 0, null].map((percentOverride) => ({
              percentOverride,
            }))
          )
          assert.deepEqual(errors, [])
          await page.close()
        }
    } finally {
      await harness.close()
    }
  }
)
