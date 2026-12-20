const test = require('node:test')
const assert = require('node:assert/strict')
const { readFile } = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-contact-fields')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness, artifactDir } = require('./periodPickerHarness.cjs')

const entry = `
import {createRoot} from 'react-dom/client'
import {createStore,Provider} from 'jotai'
import {SnackbarProvider} from 'notistack'
import ProfileContent from '@layouts/content/ProfileContent'
import ModalsPortal from '@layouts/modals/ModalsPortal'
import clientFunc from '@layouts/modals/modalsFunc/clientFunc'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
import modalsAtom from '@state/atoms/modalsAtom'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import dimensions from '@state/atoms/windowDimensionsAtom'
const store = createStore()
store.set(dimensions, {width:innerWidth,height:innerHeight})
const data = {_id:'user',role:'user',firstName:'Анна',secondName:'Лесная',
  phone:70000000001,whatsapp:70000000002,telegram:'forest',instagram:'forest',
  vk:'forest',email:'studio@example.test',max:'max.ru/u/forest',images:[]}
store.set(loggedUserAtom, data)
window.showProfile = overrides => store.set(loggedUserAtom, {...data, ...overrides})
store.set(modalsFuncAtom, {confirm:options=>{window.exitPrompt=options}})
window.client = {...data,_id:'client',telegramPhone:70000000003}
store.set(itemsFuncAtom, {client:{},user:{}})
window.showClient = editing => store.set(modalsAtom,[{id:1,props:clientFunc(editing ? 'client' : null)}])
Object.defineProperty(navigator,'clipboard',{value:{
  writeText:async text=>{window.copied=text},
  readText:async ()=>'8 (999) 555-44-33',
}})
createRoot(document.getElementById('root')).render(<Provider store={store}>
  <SnackbarProvider>
    <main className="cabinet-canvas"><ProfileContent /></main>
    <ModalsPortal />
  </SnackbarProvider>
</Provider>)
`

const mocks = {
  'next-auth/react': 'export const signOut=async options=>{ window.signOutTo=options.callbackUrl }',
  'next/navigation':
    'export const useRouter=()=>({refresh(){}}), usePathname=()=>location.pathname, useSearchParams=()=>new URLSearchParams(location.search)',
  'next/link':
    'export default ({href,children,className})=><a href={href} className={className}>{children}</a>',
  '@state/atoms':
    "export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom'; export {default as modalsAtom} from '@state/atoms/modalsAtom'",
  '@helpers/useClientsQuery':
    'export const useClientsQuery=()=>({data:[window.client]}), useClientQuery=id=>({data:id?window.client:null})',
  '@helpers/useClientTypes': 'export const useClientTypes=()=>({items:[]})',
  '@components/YandexProfileSection': 'export default ()=>null',
  '@components/InputImages': 'export default ()=>null',
  '@components/DocumentsEditor': 'export default ()=>null',
  '@components/FieldHelp': 'export default ()=>null',
}

async function checkField(field, prefix, phone = false) {
  const box = await field.evaluate((input) => {
    const frame = input.closest('.border-input')
    const bounds = frame.getBoundingClientRect()
    const area = input.getBoundingClientRect()
    const buttons = Array.from(frame.querySelectorAll('button'), (button) =>
      button.getBoundingClientRect()
    )
    const before = input.previousElementSibling
    return {
      prefix: before?.textContent ?? '',
      prefixFits:
        !before ||
        (before.scrollWidth <= before.clientWidth + 1 &&
          before.offsetHeight <= 28 &&
          before.getBoundingClientRect().right <= area.left + 1),
      inputWidth: area.width,
      overflow: input.scrollWidth - input.clientWidth,
      buttons: buttons.length,
      buttonsFit:
        area.right <= buttons[0].left + 1 &&
        buttons[0].right <= buttons[1].left + 1 &&
        buttons[1].right <= bounds.right + 1,
      inside:
        bounds.left >= 0 &&
        bounds.right <= innerWidth + 1 &&
        frame.scrollWidth <= frame.clientWidth + 1,
    }
  })
  assert.equal(box.prefix, prefix)
  assert.ok(
    box.prefixFits &&
      box.buttons === 2 &&
      box.buttonsFit &&
      box.inside &&
      box.inputWidth >= 70,
    JSON.stringify(box)
  )
  if (phone) assert.ok(box.overflow <= 1, JSON.stringify(box))
}

test(
  'Контакты профиля и клиента помещаются в панель, префиксы и маска телефона видны целиком',
  { timeout: 180000 },
  async () => {
    const css = await readFile('fonts/InterTight.css', 'utf8')
    const harness = await startHarness(
      entry,
      mocks,
      css +
        `
    #root{margin:0;height:100dvh} main{height:100%}
    @media(min-width:1200px){main{margin-left:220px}}
  `
    )
    try {
      for (const width of [320, 390, 768, 1365])
        for (const dark of [false, true]) {
          const page = await harness.browser.newPage({
            viewport: { width, height: 900 },
          })
          const errors = []
          const shot = async (name) =>
            page.screenshot({
              path: path.join(
                artifactDir,
                name + '-' + width + (dark ? '-dark' : '-light') + '.png'
              ),
              animations: 'disabled',
            })
          page.setDefaultTimeout(5500)
          page.on('pageerror', (err) => errors.push(err.message))
          page.on('console', (msg) => {
            if (msg.type() === 'error') errors.push(msg.text())
          })
          await page.route('**/*', (route) => {
            const url = new URL(route.request().url())
            if (
              url.origin !== harness.origin ||
              url.pathname.startsWith('/api/')
            )
              return route.abort()
            if (url.pathname.startsWith('/fonts/'))
              return route.fulfill({
                path: path.resolve('public/fonts', path.basename(url.pathname)),
                contentType: 'font/woff2',
              })
            return route.continue()
          })
          try {
            await page.goto(harness.origin)
            await page.evaluate(
              (d) => document.body.classList.toggle('theme-dark', d),
              dark
            )
            const contacts = page.getByRole('button', { name: /^Контакты/ })
            await contacts.waitFor()
            assert.equal(await page.getByRole('button', { name: 'Изменить профиль' }).count(), 0)
            assert.match(await contacts.innerText(), /Фото, ФИО, телефон и мессенджеры/)
            assert.equal(await page.getByRole('link', { name: 'Пригласить друзей' }).getAttribute('href'), '/cabinet/referrals')
            const exit = page.getByRole('button', { name: 'Выйти из учётной записи' })
            assert.equal(await exit.count(), 1)
            if (width === 320 && !dark) {
              await page.evaluate(() => window.showProfile({ impersonation: { active: true } }))
              await exit.waitFor({ state: 'detached' })
              await page.evaluate(() => {
                window.showProfile({ instagram: null, images: undefined })
                localStorage.setItem('artistcrm:server-sync-queue', JSON.stringify([{ id: 'pending' }]))
              })
              await exit.click()
              assert.match(await page.evaluate(() => window.exitPrompt?.text), /не отправлена/)
              assert.equal(await page.evaluate(() => window.signOutTo), undefined)
              await page.evaluate(() => {
                localStorage.removeItem('artistcrm:server-sync-queue')
                window.exitPrompt = null
              })
              await exit.click()
              assert.equal(await page.evaluate(() => window.signOutTo), '/login')
              await page.reload()
              await contacts.waitFor()
            }
            await contacts.click()
            const profile = page.getByRole('region', { name: 'Контакты' })
            const field = (root, name) =>
              root.getByRole('textbox', { name, exact: true })
            await field(profile, 'Телефон').waitFor()
            await page.evaluate(() => document.fonts.ready)
            for (const label of ['Телефон', 'WhatsApp'])
              await checkField(field(profile, label), '+7', true)
            await shot('profile')
            for (const [label, prefix] of [
              ['Telegram (никнейм)', 't.me/'],
              ['Instagram', 'instagram.com/'],
              ['VK', 'vk.com/'],
              ['MAX', ''],
              ['Email', ''],
            ]) {
              const item = field(profile, label)
              await checkField(item, prefix)
              await item.fill('very_long_contact_name_for_a_small_screen')
              await checkField(item, prefix)
            }
            assert.ok(
              await profile.evaluate(
                (el) => el.scrollWidth <= el.clientWidth + 1
              )
            )
            await shot('long-profile')
            if (width === 1365 && !dark) {
              await exit.click()
              assert.equal(await page.evaluate(() => window.signOutTo), undefined)
              await page.evaluate(() => window.exitPrompt.onConfirm())
              assert.equal(await page.evaluate(() => window.signOutTo), '/login')
            }
            const editing = dark
            await page.evaluate((value) => window.showClient(value), editing)
            const dialog = page.getByRole('dialog', {
              name: editing ? 'Изменить клиента' : 'Новый клиент',
            })
            await dialog.waitFor()
            await dialog
              .getByRole('textbox', { name: 'Комментарий', exact: true })
              .waitFor()
            const preferred = dialog.getByRole('combobox', {
              name: 'Приоритетный канал',
              exact: true,
            })
            await preferred.focus()
            assert.equal(
              await preferred.evaluate(
                (el) => getComputedStyle(el).outlineStyle
              ),
              'none',
              'фокус поля приоритетного канала не должен давать вторую рамку'
            )
            const phone = field(dialog, 'Телефон')
            await checkField(phone, editing ? '+7' : '', true)
            const verify = dialog.getByRole('button', {
              name: 'Проверить',
              exact: true,
            })
            const [phoneRect, verifyRect] = await Promise.all([
              phone.boundingBox(),
              verify.boundingBox(),
            ])
            if (width === 320)
              assert.ok(verifyRect.y >= phoneRect.y + phoneRect.height)
            if (width === 1365)
              assert.ok((await dialog.boundingBox()).width <= 720)
            await dialog
              .getByRole('button', { name: 'Вставить номер', exact: true })
              .click()
            await page.waitForFunction(
              () =>
                document.querySelector('[role=dialog] input[type=tel]')
                  ?.value === '(999) 555-44-33'
            )
            await checkField(phone, '+7', true)
            await dialog
              .getByRole('button', { name: 'Скопировать номер', exact: true })
              .click()
            assert.equal(
              await page.evaluate(() => window.copied),
              '+79995554433'
            )
            await shot('client')
            await dialog
              .getByText('Другие способы связи', { exact: true })
              .click()
            for (const label of ['WhatsApp', 'Telegram — телефон'])
              await checkField(field(dialog, label), editing ? '+7' : '', true)
            assert.ok(
              await dialog.evaluate(
                (el) => el.scrollWidth <= el.clientWidth + 1
              )
            )
            assert.deepEqual(errors, [])
          } catch (error) {
            await shot('error')
            throw new Error(
              [width, dark, error.stack, ...errors.slice(0, 3)].join('\n')
            )
          } finally {
            await page.close()
          }
        }
    } finally {
      await harness.close()
    }
  }
)
