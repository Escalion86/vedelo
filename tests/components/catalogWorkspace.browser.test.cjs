const assert = require('node:assert/strict')
const test = require('node:test')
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
  import AppQueryProvider from './components/AppQueryProvider'
  import Services from './layouts/content/ServicesContent'
  import Documents from './layouts/content/DocumentsContent'
  import Proposals from './layouts/content/ProposalsContent'
  import Lists from './layouts/content/ListsContent'
  import Settings from './layouts/content/SettingsContent'
  if(location.pathname==='/settings') localStorage.setItem('theme', location.search.includes('dark')?'dark':'light')
  document.body.classList.toggle('theme-dark',location.search.includes('dark'))
  window.actions=[]
  const Page={services:Services,documents:Documents,proposals:Proposals,lists:Lists,settings:Settings}[location.pathname.slice(1)]
  createRoot(document.querySelector('#root')).render(<AppQueryProvider>
    <div className="cabinet-canvas h-full"><Page/></div>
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
  export default atom({...data, createdAt: location.search.includes('old') ? '2026-01-01T00:00:00Z' : data.createdAt})`
const mocks = {
  'next/navigation': 'export const useRouter = () => ({})',
  '@state/atoms/modalsFuncAtom': `import {atom} from 'jotai'
    const record = key => (...args)=>window.actions.push([key,...args])
    export default atom({
      service:{view:record('view'),add:record('add'),edit:record('edit'),delete:record('delete')},
      serviceGroup:{add:record('group'),edit:record('rename'),delete:record('remove')},
      proposalTemplate:{add:record('proposal'),edit:record('change')},
      settings:{towns:record('towns'),artistRequisitesEditor:record('requisites')},
      event:{view:record('open'),edit:record('order'),create:record('create')},
      add:record('modal')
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
  '@helpers/useSnackbar': 'export default ()=>({})',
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
