const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { readFileSync } = require('node:fs')
const { loadBindings, transformSync } = require('next/dist/build/swc')
const { startHarness } = require('./periodPickerHarness.cjs')

const user = { _id: 'start-user', tenantId: 'start-tenant', createdAt: '2026-12-17T00:00:00Z' }
const state = (data) => `import {atom} from 'jotai'; export default atom(${JSON.stringify(data)})`
const app = `
  import {createRoot} from 'react-dom/client'
  import {useSetAtom} from 'jotai'
  import Settings from './layouts/content/SettingsContent'
  import userAtom from '@state/atoms/loggedUserAtom'
  import settingsAtom from '@state/atoms/siteSettingsAtom'
  window.messages=[]
  localStorage.setItem('theme', location.search.includes('dark')?'dark':'light')
  function App(){
    const setUser=useSetAtom(userAtom), setSettings=useSetAtom(settingsAtom)
    window.changeUser=setUser
    window.changeTerms=value=>setSettings({custom:{primaryEntityTerminology:value}})
    return <div className="cabinet-canvas h-full"><Settings/></div>
  }
  createRoot(document.querySelector('#root')).render(<App/>)
`
const mocks = {
  'next/navigation': 'export const useRouter=()=>({})',
  '@state/atoms': `import {atom} from 'jotai'; export const modalsFuncAtom=atom({settings:{},user:{}})`,
  '@state/atoms/loggedUserAtom': state(user),
  '@state/atoms/siteSettingsAtom': state({ custom: { primaryEntityTerminology: 'orders' } }),
  '@state/selectors/loggedUserActiveRoleSelector': state({}),
  '@helpers/useEntityQueries': 'export const useSiteSettingsQuery=()=>({})',
  '@helpers/CRUD': 'export const postData=()=>{throw new Error("Лишний запрос")}',
  '@helpers/useSnackbar': `export default ()=>({error:text=>window.messages.push(['error',text]),info:text=>window.messages.push(['info',text])})`,
}
let harness
let helper
function load(file, seams = {}) {
  const filename = path.resolve(file)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename, jsc: { parser: { syntax: 'ecmascript' } }, module: { type: 'commonjs' },
  })
  const output = {}
  new Function('require', 'exports', code)((id) => Object.hasOwn(seams, id) ? seams[id] : require(id), output)
  return output
}
async function serverDestination(cookies, actor = user) {
  const page = load('app/cabinet/page.js', {
    '../api/auth/[...nextauth]/_options': {},
    '@helpers/cabinetStartPage.mjs': helper,
    'next-auth': { getServerSession: async () => ({ user: actor }) },
    'next/headers': { cookies: async () => ({ get: name => cookies.find(cookie => cookie.name === name) }) },
    'next/navigation': { redirect: url => url },
  })
  return page.default()
}
test.before(async () => {
  await loadBindings()
  harness = await startHarness(app, mocks, '#root{height:100dvh;margin:0}')
})
test.after(() => harness?.close())

for (const width of [390, 1365]) for (const dark of [false, true])
  test(`Стартовая страница: настоящий выбор, повтор, изоляция и ошибка · ${width} · ${dark ? 'тёмная' : 'светлая'}`, async (t) => {
    const context = await harness.browser.newContext({ viewport: { width, height: 900 }, locale: 'ru-RU' })
    t.after(() => context.close())
    const page = await context.newPage()
    page.setDefaultTimeout(5000)
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
    await page.route('**/*', route => new URL(route.request().url()).origin === harness.origin ? route.continue() : route.abort())
    await page.goto(harness.origin + '/cabinet/settings' + (dark ? '?dark' : ''))
    const openWork = async () => {
      if (width < 688) await page.getByRole('button', { name: /^Рабочее пространство/ }).click()
    }
    await openWork()
    const select = page.getByRole('combobox', { name: 'Стартовая страница', exact: true })
    await select.waitFor()
    helper = load('helpers/cabinetStartPage.mjs')
    assert.equal(await select.inputValue(), 'attention')
    assert.equal(await page.getByText('Кабинет', { exact: true }).count(), 0)
    assert.equal(await page.getByText('Подключения', { exact: true }).count(), 0)
    assert.equal(await page.locator('a[href="/cabinet/notifications"], a[href="/cabinet/integrations"], a[href="/cabinet/import"]').count(), 0)
    assert.deepEqual(await select.locator('option').allTextContents(), ['Важное', 'Заказы', 'Календарь', 'Задачи', 'Клиенты', 'Транзакции', 'Статистика', 'История действий'])
    for (const value of ['eventsUpcoming', 'calendar', 'tasks', 'clients', 'transactions', 'statistics', 'history', 'attention']) {
      await select.selectOption(value)
      assert.equal(new URL(page.url()).pathname, '/cabinet/settings')
      const jar = await context.cookies(harness.origin + '/cabinet')
      const cookie = jar.find(c => c.name === helper.getCabinetStartCookieName(user))
      assert.equal(cookie.value, value)
      assert.equal(cookie.path, '/cabinet')
      assert.equal(cookie.sameSite, 'Lax')
      assert.equal(cookie.httpOnly, false)
      assert.ok(cookie.expires > Date.now() / 1000)
      assert.equal(await serverDestination(jar), helper.cabinetStartPath(value))
      assert.equal(await serverDestination(jar, { ...user, tenantId: 'other' }), '/cabinet/attention')
    }
    await select.selectOption('calendar')
    await page.reload()
    await openWork()
    assert.equal(await select.inputValue(), 'calendar')
    await page.evaluate(() => window.changeTerms('events'))
    await select.locator('option', { hasText: 'Мероприятия' }).waitFor({ state: 'attached' })
    assert.equal(await select.inputValue(), 'calendar')
    await page.evaluate(() => window.changeUser({ _id: 'other', tenantId: 'start-tenant' }))
    await page.waitForFunction(() => document.querySelector('[aria-label="Стартовая страница"]').value === 'attention')
    await select.selectOption('clients')
    await page.evaluate(actor => window.changeUser(actor), user)
    await page.waitForFunction(() => document.querySelector('[aria-label="Стартовая страница"]').value === 'calendar')
    // Браузер может молча отвергнуть запись — проверяем чтение после реального действия.
    await page.evaluate(() => Object.defineProperty(document, 'cookie', {
      configurable: true, get: () => '', set: () => {},
    }))
    await select.selectOption('tasks')
    assert.equal(await select.inputValue(), 'calendar')
    assert.match(JSON.stringify(await page.evaluate(() => window.messages)), /Не удалось сохранить/)
    await select.selectOption('attention')
    assert.equal(await select.inputValue(), 'calendar')
    assert.equal((await page.evaluate(() => window.messages)).length, 2)
    await page.evaluate(() => Object.defineProperty(document, 'cookie', {
      configurable: true, get: () => { throw new Error('Запрещено') },
      set: () => { throw new Error('Запрещено') },
    }))
    await select.selectOption('clients')
    assert.equal(await select.inputValue(), 'calendar')
    assert.equal((await page.evaluate(() => window.messages)).length, 3)
    assert.equal(await serverDestination(await context.cookies(harness.origin + '/cabinet')), '/cabinet/eventsUpcoming?view=calendar')
    await page.evaluate(() => { delete document.cookie })
    await context.addCookies([{ name: helper.getCabinetStartCookieName(user), value: '__proto__', domain: new URL(harness.origin).hostname, path: '/cabinet' }])
    await page.reload()
    await openWork()
    assert.equal(await select.inputValue(), 'attention')
    await page.evaluate(() => window.changeUser(null))
    await page.waitForFunction(() => document.querySelector('.fa-ban'))
    const cookiesBefore = await context.cookies()
    await select.selectOption('tasks')
    assert.equal(await select.inputValue(), 'attention')
    assert.deepEqual(await context.cookies(), cookiesBefore)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    assert.deepEqual(errors, [])
  })
