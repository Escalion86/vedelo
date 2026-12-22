const assert = require('node:assert/strict')
const test = require('node:test')
const fs = require('node:fs/promises')
const path = require('node:path')
const { tmpdir } = require('node:os')
const { startHarness } = require('./periodPickerHarness.cjs')

const PizZip = require('pizzip')
const docx = new PizZip()
docx.file(
  'word/document.xml',
  '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Заказчик {ФИО_</w:t></w:r><w:r><w:t>КЛИЕНТА}</w:t></w:r></w:p><w:p><w:r><w:t>&lt;img src="a"&gt;</w:t></w:r></w:p></w:body></w:document>'
)
const app = `
  import { createRoot } from 'react-dom/client'
  import { getDefaultStore, useAtomValue } from 'jotai'
  import { useQueryClient } from '@tanstack/react-query'
  import AppQueryProvider from './components/AppQueryProvider'
  import { cabinetOwnerKey } from './components/CabinetStateBoundary'
  import useServerSync from './helpers/useServerSync'
  import useSnackbar from '@helpers/useSnackbar'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import Services from './layouts/content/ServicesContent'
  import Documents from './layouts/content/DocumentsContent'
  import Proposals from './layouts/content/ProposalsContent'
  import Lists from './layouts/content/ListsContent'
  import Settings from './layouts/content/SettingsContent'
  if(location.pathname==='/settings') localStorage.setItem('theme', location.search.includes('dark')?'dark':'light')
  document.body.classList.toggle('theme-dark',location.search.includes('dark'))
  window.actions=[]
  window.qaNotices=[]
  window.setQaUser=patch=>getDefaultStore().set(loggedUserAtom,current=>({...current,...patch}))
  function SyncHarness() {
    const user = useAtomValue(loggedUserAtom)
    useServerSync({ queryClient: useQueryClient(), snackbar: useSnackbar(),
      serverSyncDisabled: location.search.includes('local'), ownerKey: cabinetOwnerKey(user) })
    return null
  }
  const Page={services:Services,documents:Documents,proposals:Proposals,lists:Lists,settings:Settings}[location.pathname.slice(1)]
  createRoot(document.querySelector('#root')).render(<AppQueryProvider>
    <div className="cabinet-canvas h-full"><Page/></div>
    {location.search.includes('syncqa') && <><SyncHarness/><ModalsPortal/></>}
  </AppQueryProvider>)
`
const state = (data) =>
  `import {atom} from 'jotai'; export default atom(${JSON.stringify(data)})`
const loggedUser = {
  _id: 'me',
  firstName: 'Ирина',
  secondName: 'Тестова',
  balance: 1500,
  createdAt: '2026-12-17T00:00:00Z',
}
const loggedUserState = `import {atom} from 'jotai'
  const data=${JSON.stringify(loggedUser)}
  const params=new URLSearchParams(location.search)
  export default atom({...data, createdAt: params.has('old') ? '2026-01-01T00:00:00Z' : data.createdAt,
    role: params.get('role') ?? undefined,
    impersonation: params.has('as') ? {active:true,originalUserId:'qa-dev'} : undefined})`
const mocks = {
  'next/navigation': 'export const useRouter = () => ({refresh(){throw new Error("Неожиданное обновление страницы")}})',
  '@state/atoms/modalsFuncAtom': `import {atom, getDefaultStore} from 'jotai'
    import modalsAtom from '@state/atoms/modalsAtom'
    const record = key => (...args)=>window.actions.push([key,...args])
    export default atom({
      service:{view:record('view'),add:record('add'),edit:record('edit'),delete:record('delete')},
      serviceGroup:{add:record('group'),edit:record('rename'),delete:record('remove')},
      proposalTemplate:{add:record('proposal'),edit:record('change')},
      settings:{towns:record('towns'),artistRequisitesEditor:record('requisites')},
      event:{view:record('open'),edit:record('order'),create:record('create')},
      add:location.search.includes('syncqa')
        ? props=>getDefaultStore().set(modalsAtom, entries=>[...entries,{id:crypto.randomUUID(),props}])
        : record('modal')
    })`,
  '@state/atoms': `export {default as modalsFuncAtom} from '@state/atoms/modalsFuncAtom'`,
  '@state/atoms/loggedUserAtom': loggedUserState,
  '@state/atoms/tariffsAtom': state([]),
  '@state/atoms/serviceGroupsAtom': state([
    { _id: 'group', title: 'Фотосъёмка' },
  ]),
  '@state/atoms/siteSettingsAtom': state({
    towns: ['Омск', 'Казань'],
    custom: {
      primaryEntityTerminology: 'orders',
      eventFormVariant: 'classic',
      documentTemplates: [
        {
          id: 'one',
          name: 'Договор на съёмку',
          type: 'contract',
          fileName: 'sample.docx',
          templateBase64: docx.generate({
            type: 'base64',
            compression: 'DEFLATE',
          }),
        },
      ],
    },
  }),
  '@helpers/useEntityQueries': `export const useSiteSettingsQuery=()=>({})
    export const useServicesQuery=()=>({data:[{_id:'service',title:'Репортаж',price:17000,duration:90,groupId:'group'}]})`,
  '@helpers/useClientTypes': `export const useClientTypes=()=>({data:[],items:[]})`,
  '@helpers/useClientsQuery': `export const useClientsQuery=()=>({data:[{_id:'one',firstName:'Яна'}]})`,
  '@helpers/useEventsQuery': `export const useEventsQuery=()=>({data:{data:[
    {_id:'wedding',eventType:'Свадьба',status:'active',clientId:'one',documents:[{title:'Акт работ'}]},
    {_id:'linked',eventType:'Юбилей',status:'draft',servicesIds:['service']},
    {_id:'closed',eventType:'Концерт',status:'closed'}
  ]}})`,
  '@helpers/useEventProposalsQuery': `export const useEventProposalsQuery=()=>({data:[{_id:'visible',title:'Предложение на съёмку',status:'published'}]})`,
  '@helpers/tariffAccess': `export const getUserTariffAccess=()=>({allowDocuments:!location.search.includes('limited'),allowProposals:!location.search.includes('limited')})`,
  '@helpers/useSnackbar': `const snackbar=Object.fromEntries(['warning','error','success','info'].map(type=>[
    type, text=>window.qaNotices.push([type,text])]))
    export default ()=>snackbar`,
}
let harness
test.before(async () => {
  process.env.PERIOD_QA_DIR ||= path.join(tmpdir(), 'vedelo-catalog')
  process.env.ESBUILD_MODULE ||=
    require.resolve('../../mobile/node_modules/esbuild')
  process.env.PLAYWRIGHT_MODULE ||= require.resolve('playwright')
  if (process.platform === 'win32')
    process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
      'C:/Program Files/Google/Chrome/Application/chrome.exe'
  harness = await startHarness(app, mocks, '#root{height:100dvh;margin:0}')
})
test.after(() => harness?.close())

for (const touch of [false, true])
  test(`Настройки · выбор раздела, возврат, ширина панели · ${touch ? 'касание, тёмная тема' : 'клавиатура, светлая тема'}`, async (t) => {
    const page = await harness.browser.newPage({
      viewport: { width: 390, height: 844 },
      locale: 'ru-RU',
      hasTouch: touch,
      isMobile: touch,
      colorScheme: touch ? 'dark' : 'light',
    })
    t.after(() => page.close())
    page.setDefaultTimeout(4500)
    const errors = []
    page.on('pageerror', (error) => {
      errors.push(error.message)
      t.diagnostic(error.stack)
    })
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== harness.origin) return route.abort()
      if (/^\/fonts\/InterTight-[\w-]+\.woff2$/.test(url.pathname))
        return route.fulfill({ path: path.join('public', url.pathname) })
      return route.continue()
    })
    const capture = async (label) => {
      if (!process.env.CATALOG_SELECTION_DIR) return
      await page.addStyleTag({ path: 'fonts/InterTight.css' })
      await page.evaluate(() => document.fonts.ready)
      await page.screenshot({
        path: path.join(
          process.env.CATALOG_SELECTION_DIR,
          `${label}_${page.viewportSize().width}_${touch ? 'dark' : 'light'}.png`
        ),
        animations: 'disabled',
      })
    }
    const work = page.getByRole('button', { name: /^Рабочее пространство/ })
    const style = page.getByRole('button', { name: /^Внешний вид/ })
    const back = page.getByRole('button', { name: 'Назад', exact: true })
    const panel = page.getByRole('region', {
      name: /^(Рабочее пространство|Внешний вид)$/,
    })
    const rows = work
      .or(style)
      .or(page.getByRole('button', { name: /^Синхронизация/ }))
    const focused = async (control) => {
      await control.and(page.locator(':focus-visible')).waitFor()
      assert.notEqual(
        await control.evaluate((el) => getComputedStyle(el).outlineStyle),
        'none'
      )
    }
    const checkSelection = async (selected = null) => {
      await work.waitFor()
      await panel.waitFor({ state: selected ? 'visible' : 'hidden' })
      // ResizeObserver обновляет доступное состояние после расчёта ширины контейнера.
      await page.evaluate(
        () =>
          new Promise((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          )
      )
      const state = await rows.evaluateAll((items) =>
        items.map((el) => ({
          pressed: el.getAttribute('aria-pressed') === 'true',
          background: getComputedStyle(el).backgroundColor,
        }))
      )
      assert.equal(state.length, 3)
      assert.deepEqual(
        state.map((item) => item.pressed),
        [selected === work, selected === style, false]
      )
      assert.deepEqual(
        state.map((item) => item.background !== state[2].background),
        [selected === work, selected === style, false]
      )
    }
    await page.goto(harness.origin + (touch ? '/settings?dark' : '/settings'))
    await page
      .locator(touch ? 'body.theme-dark' : 'body:not(.theme-dark)')
      .waitFor()
    assert.equal(await page.evaluate(() => navigator.maxTouchPoints > 0), touch)
    await checkSelection()
      assert.equal(
        await page.locator('a[href="/cabinet/profile"], a[href="/cabinet/billing-history"]').count(),
        0
      )
      assert.equal(await page.getByText('Промокод', { exact: true }).count(), 0)
    await capture('initial')
    if (touch) await style.tap()
    else {
      await work.focus()
      await page.keyboard.press('Tab')
      await focused(style)
      await page.keyboard.press('Enter')
    }
    await panel
      .getByRole('heading', { name: 'Внешний вид', exact: true })
      .waitFor()
    if (touch) await back.tap()
    else {
      await focused(back)
      await page.keyboard.press('Enter')
      await focused(style)
    }
    await checkSelection()
    await capture('returned')

    await page.setViewportSize({ width: 1365, height: 866 })
    await checkSelection(style)
    await capture('selected')
    await page.reload()
    await checkSelection(work)
    await capture('initial')
    // На десктопе боковое меню может сузить контент без изменения окна.
    await page.locator('#root').evaluate((root) => {
      root.style.width = '390px'
    })
    await checkSelection()
    await page.locator('#root').evaluate((root) => {
      root.style.width = ''
    })
    await checkSelection(work)
    assert.deepEqual(errors, [])
  })

test('Настройки · «Внешний вид» без блока «Карточки», форма заказа — для старых аккаунтов', async (t) => {
  const page = await harness.browser.newPage({
    viewport: { width: 390, height: 844 },
    locale: 'ru-RU',
  })
  t.after(() => page.close())
  page.setDefaultTimeout(4500)
  const openStyle = async (url) => {
    await page.goto(harness.origin + url)
    await page.getByRole('button', { name: /^Внешний вид/ }).click()
    const panel = page.getByRole('region', { name: 'Внешний вид' })
    await panel.getByRole('heading', { name: 'Внешний вид', exact: true }).waitFor()
    return panel
  }
  const oldPanel = await openStyle('/settings?old')
  await oldPanel.getByText('Темная тема').waitFor()
  await oldPanel.getByText('Форма создания и редактирования заказа').waitFor()
  assert.equal(await oldPanel.getByText('Карточки', { exact: true }).count(), 0)
  assert.equal(await oldPanel.getByText('Посмотреть оформление карточек').count(), 0)
  assert.equal(await oldPanel.getByText('Как работать в кабинете').count(), 0)
  assert.equal(
    await oldPanel.locator('a[href="/cabinet/clients"], a[href="/cabinet/learning"]').count(),
    0
  )
  const newPanel = await openStyle('/settings')
  await newPanel.getByText('Темная тема').waitFor()
  assert.equal(await newPanel.getByText('Форма создания и редактирования').count(), 0)
})

const syncStorageKey = 'artistcrm:server-sync-queue'
const syncWarningKey = 'vedelo:legacy-sync-warning-v1'
const syncFixture = [
  { ownerKey: '["me","me",false,null,"dev"]', id: 'QA-SENSITIVE-current', status: 'conflict' },
  { ownerKey: 'QA-SENSITIVE-foreign', id: 'QA-SENSITIVE-other', status: 'pending', url: '/api/clients' },
  {
    id: 'QA-SENSITIVE-legacy', method: 'PUT', status: 'pending',
    url: '/api/events/aaaaaaaaaaaaaaaaaaaaaaaa?name=QA-SENSITIVE-url',
    body: '{"name":"QA-SENSITIVE-payload"}', headers: { Authorization: 'QA-SENSITIVE-header' },
    lastError: 'QA-SENSITIVE-error', createdAt: '2026-06-22T10:00:00.000Z',
  },
  { method: 'QA-SENSITIVE-method', url: '/api/QA-SENSITIVE-route', createdAt: 'QA-SENSITIVE-date' },
]

async function openSyncQA(t, { width = 390, dark = false, local = false } = {}) {
  const context = await harness.browser.newContext({
    viewport: { width, height: 844 }, locale: 'ru-RU', timezoneId: 'UTC',
    colorScheme: dark ? 'dark' : 'light', reducedMotion: 'reduce',
  })
  t.after(() => context.close())
  const errors = [], requests = []
  context.on('page', (page) => page.on('pageerror', (error) => {
    errors.push(error.message)
    t.diagnostic(error.stack)
  }))
  await context.route('**/*', (route) => {
    const request = route.request()
    const url = new URL(request.url())
    if (url.origin === harness.origin && !url.pathname.startsWith('/api/')) return route.continue()
    requests.push(request.method() + ' ' + request.url())
    return route.abort()
  })
  await context.addInitScript(({ origin, key, queue, local }) => {
    if (location.origin !== origin) return
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(queue))
    if (local) localStorage.setItem('artistcrm:server-sync-disabled', '1')
  }, { origin: harness.origin, key: syncStorageKey, queue: syncFixture, local })
  const page = await context.newPage()
  page.setDefaultTimeout(4500)
  const openSync = async (target = page) => {
    await target.getByRole('button', { name: /^Синхронизация/ }).click()
    const panel = target.getByRole('region', { name: 'Синхронизация' })
    await panel.getByText('Сначала проверьте', { exact: false }).waitFor()
    return panel
  }
  await page.goto(`${harness.origin}/settings?syncqa&role=dev${dark ? '&dark' : ''}${local ? '&local' : ''}`)
  const panel = await openSync()
  const readQueue = () => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), syncStorageKey)
  const dialog = page.getByRole('dialog', { name: 'Удалить локальное изменение?' })
  const confirm = dialog.getByRole('button', { name: 'Удалить с устройства', exact: true })
  const remove = panel.getByRole('button', { name: /Удалить с устройства: Изменение · Заказы/ })
  return { context, page, panel, dialog, confirm, remove, errors, requests, readQueue, openSync }
}

async function captureSyncQA(page, name) {
  const dir = process.env.SYNC_QA_DIR
  if (!dir) return
  await fs.mkdir(dir, { recursive: true })
  const html = await page.evaluate(() => {
    const root = document.documentElement.cloneNode(true)
    root.querySelectorAll('script').forEach((node) => node.remove())
    for (const [index, sheet] of Array.from(document.styleSheets).entries()) {
      // Emotion может записать правила через CSSOM, оставив пустой <style>.
      const style = root.querySelectorAll('style')[index]
      if (style && !style.textContent.trim()) {
        style.textContent = Array.from(sheet.cssRules, (rule) => rule.cssText).join('\n')
      }
    }
    return '<!doctype html>' + root.outerHTML
  })
  assert.doesNotMatch(html, /<script\b|QA-SENSITIVE-/i)
  await fs.writeFile(path.join(dir, `${name}.html`), html)
  await page.screenshot({ path: path.join(dir, `${name}.png`), animations: 'disabled' })
}

async function assertSyncLayout(locator) {
  const widths = await locator.evaluate((element) => ({
    content: element.clientWidth,
    scroll: element.scrollWidth,
    viewport: document.documentElement.clientWidth,
    rootScroll: document.documentElement.scrollWidth,
  }))
  assert.ok(widths.content > 0 && widths.scroll <= widths.content, JSON.stringify(widths))
  assert.ok(widths.rootScroll <= widths.viewport, JSON.stringify(widths))
}

for (const width of [390, 1365]) for (const dark of [false, true]) {
  test(`Синхронизация · отмена и точечное удаление · ${width}px, ${dark ? 'тёмная' : 'светлая'}`, async (t) => {
    const local = width === 390 && dark
    const { page, panel, dialog, confirm, remove, errors, requests, readQueue } = await openSyncQA(t, { width, dark, local })
    const theme = dark ? 'dark' : 'light'
    await page.locator(dark ? 'body.theme-dark' : 'body:not(.theme-dark)').waitFor()
    const css = await fs.readFile('fonts/InterTight.css', 'utf8')
    const faces = await Promise.all([...css.matchAll(/@font-face\s*\{[^}]*\/fonts\/(InterTight-[\w-]+\.woff2)[^}]*font-weight:\s*(\d+);/g)].map(async ([, file, weight]) => {
      const font = await fs.readFile(path.join('public/fonts', file))
      return `@font-face{font-family:'Inter Tight';src:url(data:font/woff2;base64,${font.toString('base64')});font-weight:${weight}}`
    }))
    assert.equal(faces.length, 4)
    await page.addStyleTag({ content: faces.join('\n') })
    await page.evaluate(() => document.fonts.ready)
    assert.match(await panel.getByText('Ожидают синхронизации').locator('../..').innerText(), /Текущий кабинет\s+1$/)
    assert.match(await panel.getByText('Старые изменения на устройстве').locator('../..').innerText(), /\b2$/)
    await panel.getByText('Неизвестное действие · Неизвестный раздел').waitFor()
    await panel.getByText('Дата неизвестна').waitFor()
    assert.match(await panel.getByText('Изменение · Заказы', { exact: true }).locator('..').innerText(), /22 июн.*10:00/s)
    assert.equal(await panel.getByRole('button', { name: /Удалить с устройства:/ }).count(), 2)
    assert.equal(await panel.getByRole('button', { name: /Очистить очередь/ }).count(), 0)
    if (local) {
      await panel.getByText('Данные остаются в этом браузере').waitFor()
      assert.equal(await panel.getByRole('button', { name: 'Синхронизировать сейчас' }).count(), 0)
    }
    assert.doesNotMatch(await page.locator('body').evaluate((node) => node.outerHTML.replace(/<script[\s\S]*?<\/script>/g, '')), /QA-SENSITIVE-/)
    assert.equal(await remove.evaluate((node) => getComputedStyle(node).cursor), 'pointer')
    await assertSyncLayout(panel)
    await captureSyncQA(page, `sync-${width}-${theme}`)

    await remove.click()
    await dialog.getByText(/Если изменение не сохранилось на сервере, оно будет потеряно/).waitFor()
    const cancel = dialog.getByRole('button', { name: 'Отмена', exact: true })
    await cancel.and(page.locator(':focus')).waitFor()
    await assertSyncLayout(dialog)
    await captureSyncQA(page, `sync-confirm-${width}-${theme}`)
    await page.keyboard.press('Enter')
    await dialog.waitFor({ state: 'hidden' })
    await remove.and(page.locator(':focus')).waitFor()
    assert.deepEqual(await readQueue(), syncFixture)

    await remove.click()
    await confirm.click()
    await dialog.waitFor({ state: 'hidden' })
    assert.match(await panel.getByText('Старые изменения на устройстве').locator('../..').innerText(), /\b1$/)
    assert.deepEqual(await readQueue(), syncFixture.filter((_row, index) => index !== 2))
    assert.deepEqual(requests, [])
    assert.deepEqual(errors, [])
  })
}

test('Синхронизация · предупреждение переживает перезагрузку, детали закрыты для пользователя, администратора и подмены', async (t) => {
  const { page, context, panel, openSync, dialog, remove, confirm, errors, requests, readQueue } = await openSyncQA(t)
  const warnings = (target) => target.evaluate(() => navigator.locks.request('vedelo:legacy-sync-warning', () =>
    window.qaNotices.filter(([kind, text]) => kind === 'warning' && text.includes('старых изменений')).length))
  assert.equal(await warnings(page), 1)
  assert.match(await page.evaluate((key) => localStorage.getItem(key), syncWarningKey), /^[a-f0-9]{64}$/)
  const tab = await context.newPage()
  await tab.goto(harness.origin + '/settings?syncqa&role=dev&local')
  await openSync(tab)
  assert.equal(await warnings(tab), 0)
  await page.reload()
  await openSync()
  assert.equal(await warnings(page), 0)
  await remove.click()
  await page.evaluate(() => window.setQaUser({ impersonation: { active: true, originalUserId: 'qa-dev' } }))
  await dialog.getByText('Для удаления нужно вернуться в кабинет разработчика.').waitFor()
  assert.equal(await dialog.getByText(/Изменение · Заказы/).count(), 0)
  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await readQueue(), syncFixture)
  for (const query of ['role=user', 'role=admin', 'role=dev&as']) {
    await page.goto(`${harness.origin}/settings?syncqa&local&${query}`)
    await openSync()
    assert.match(await panel.getByText('Ожидают синхронизации').locator('../..').innerText(), /\b0$/)
    assert.match(await panel.getByText('Старые изменения на устройстве').locator('../..').innerText(), /\b2$/)
    assert.equal(await panel.getByRole('heading', { name: 'Разбор старых изменений' }).count(), 0)
    assert.equal(await panel.getByRole('button', { name: /Удалить|Очистить очередь/ }).count(), 0)
    assert.doesNotMatch(await panel.innerText(), /Неизвестное действие|22 июн|QA-SENSITIVE-/)
    assert.equal(await warnings(page), 0)
  }
  assert.deepEqual(await readQueue(), syncFixture)
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
})

test('Синхронизация · соседняя вкладка может изменить выбранную запись, но не потерять соседние', async (t) => {
  const { page, context, panel, dialog, confirm, remove, errors, requests, readQueue } = await openSyncQA(t)
  const other = await context.newPage()
  await other.goto(harness.origin + '/settings?syncqa&role=user&local')
  const updated = syncFixture.map((row, index) => index === 2 ? { ...row, body: 'QA-SENSITIVE-changed' } : row)
  const owned = { ...syncFixture[0], id: 'QA-SENSITIVE-later', status: 'pending', method: 'PATCH', url: '/api/events' }
  await remove.click()
  await other.evaluate(({ key, queue }) => localStorage.setItem(key, JSON.stringify(queue)), { key: syncStorageKey, queue: [...updated, owned] })
  await panel.getByText('Ожидают синхронизации').locator('../..').getByText('2', { exact: true }).waitFor()
  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  await panel.getByRole('alert').getByText(/Запись изменилась/).waitFor()
  assert.deepEqual(await readQueue(), [...updated, owned])

  await remove.click()
  await other.evaluate(() => new Promise((resolve) => navigator.locks.request('artistcrm-server-sync', () => new Promise((release) => {
    window.releaseSyncQaLock = release
    resolve()
  }))))
  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  await panel.getByRole('alert').getByText(/Синхронизация уже выполняется/).waitFor()
  assert.deepEqual(await readQueue(), [...updated, owned])
  await other.evaluate(() => window.releaseSyncQaLock())
  await other.evaluate(() => navigator.locks.request('artistcrm-server-sync', () => {}))

  await remove.click()
  await confirm.click()
  await dialog.waitFor({ state: 'hidden' })
  assert.deepEqual(await readQueue(), [...updated.filter((_row, index) => index !== 2), owned])
  assert.deepEqual(requests, [])
  assert.deepEqual(errors, [])
})

for (const width of [320, 390, 1100])
  test(`Услуги, документы, КП и списки · ${width}px`, async () => {
    const page = await harness.browser.newPage({
      viewport: { width, height: 750 },
      locale: 'ru-RU',
    })
    page.setDefaultTimeout(4500)
    const errors = []
    page.on('pageerror', (error) => errors.push(error.message))
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text())
    })
    const proposals = []
    await page.route('**/*', (route) => {
      const url = new URL(route.request().url())
      if (url.origin !== harness.origin) return route.abort()
      if (url.pathname === '/api/proposal-templates') {
        proposals.push(url.pathname)
        return route.fulfill({
          json: {
            data: [
              {
                _id: 'tpl',
                name: 'Корпоратив',
                blocks: [{ id: 'a', title: 'Условия' }],
              },
            ],
          },
        })
      }
      return route.continue()
    })
    const open = (name, limited = false) =>
      page.goto(
        harness.origin +
          '/' +
          name +
          '?' +
          (width === 390 ? 'dark' : '') +
          (limited ? 'limited' : '')
      )
    const click = async (name) =>
      page.getByRole('button', { name }).first().click()
    const assertPage = async () => {
      assert.deepEqual(errors, [])
      assert.equal(
        await page.evaluate(
          () => document.documentElement.scrollWidth > innerWidth
        ),
        false
      )
    }
    try {
      await open('services')
      await click(/^Фотосъёмка/)
      assert.equal(
        await page
          .getByText('Репортаж', { exact: true })
          .filter({ visible: true })
          .count(),
        width < 688 ? 0 : 1
      )
      await click(/^Фотосъёмка/)
      await page
        .locator('[role="group"] button[data-card-open]')
        .filter({ hasText: 'Репортаж' })
        .press('Enter')
      await click(/Изменить$/)
      await assertPage()
      await click(/Добавить в заказ/)
      assert.equal(await page.getByText(/Юбилей|Концерт/).count(), 0)
      await click(/Яна/)
      await click(/Добавить услугу/)
      assert.deepEqual(await page.evaluate(() => window.actions), [
        ['edit', 'service'],
        ['order', 'wedding', { addServiceId: 'service' }],
      ])
      await assertPage()
      for (const [name, template, cta, section] of [
        [
          'documents',
          /Договор на съёмку/,
          /Открыть документы/,
          'Файлы и документы',
        ],
        [
          'proposals',
          /Корпоратив/,
          /Открыть предложения/,
          'Коммерческие предложения',
        ],
      ]) {
        await open(name)
        await click(template)
        if (name === 'documents') {
          await click(/Предпросмотр/)
          const preview = page.getByRole('article', { name: 'Текст документа' })
          assert.match(await preview.innerText(), /Заказчик \{ФИО_КЛИЕНТА\}/)
          assert.equal(await preview.locator('img').count(), 0)
          await click(/Данные для примера/)
          await page.getByLabel('Данные для примера').selectOption('wedding')
          assert.match(await preview.innerText(), /Заказчик Яна/)
          await click(/Скрыть образец/)
          assert.equal(await preview.count(), 0)
        }
        await assertPage()
        if (width < 688) await click(/^Назад$/)
        await click(/^По заказам$/)
        await click(/Яна/)
        await page
          .getByText(
            name === 'documents' ? 'Акт работ' : 'Предложение на съёмку',
            { exact: true }
          )
          .waitFor()
        await click(cta)
        assert.deepEqual(await page.evaluate(() => window.actions), [
          ['order', 'wedding', { initialTab: section }],
        ])
        await assertPage()
        if (width < 688) await click(/^Назад$/)
        await click(/Концерт/)
        await click(/Открыть заказ/)
        assert.deepEqual(await page.evaluate(() => window.actions.at(-1)), [
          'open',
          'closed',
        ])
        await open(name, true)
        assert.equal(
          await page.getByRole('button', { name: 'По заказам' }).count(),
          0
        )
        await assertPage()
      }
      assert.equal(proposals.length, 1)
      await open('lists')
      await click(/Города/)
      await page.getByText('Омск', { exact: true }).waitFor()
      await assertPage()
    } finally {
      if (errors.length) console.log(errors)
      await page.close()
    }
  })
