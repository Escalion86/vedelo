const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-sections-account')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
import {createRoot} from 'react-dom/client'
import {Provider, createStore} from 'jotai'
import {QueryClient} from '@tanstack/react-query'
import {bindQueryStore} from '@state/queryCollectionBridge'
import SectionsContent from '@layouts/content/SectionsContent'
import ContentWrapper from '@layouts/wrappers/ContentWrapper'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'

const params = new URLSearchParams(location.search)
document.body.classList.toggle('theme-dark', params.has('dark'))
const store = createStore()
bindQueryStore(store, new QueryClient())
const until = '2026-12-17T12:00:00+07:00'
store.set(loggedUserAtom, {
  _id: 'owner', role: params.get('role'), impersonation:{active:params.has('as')},
  firstName: 'Александра', secondName: 'Преображенская-Северозападная',
  thirdName: 'Константиновна', tariffId: 'current',
  balance: params.has('low') ? 345 : 12345678,
  tariffAutoRenew: !params.has('manual'), tariffActiveUntil: until,
  nextChargeAt: until,
})
store.set(tariffsAtom, [
  {_id: 'other', title: 'Другой тариф', price: 100},
  {_id: 'current', title: 'Профессиональный для организаторов выездных мероприятий', price: 1990, allowCallCoach: params.has('coach')},
])
store.set(siteSettingsAtom, {
  ...store.get(siteSettingsAtom),
  custom: {
    ...store.get(siteSettingsAtom).custom,
    avitoEnabled: params.has('avito'),
    vkGroupEnabled: params.has('vk'),
    telegramBusinessEnabled: params.has('telegram'),
  },
})
const initialAccount = store.get(loggedUserAtom)
const plans = store.get(tariffsAtom)
window.previewAccount = (patch, months) => {
  store.set(loggedUserAtom, {...initialAccount, ...patch})
  store.set(tariffsAtom, plans.map(t => ({...t, allowedMonths:months})))
}
createRoot(document.getElementById('root')).render(
  <Provider store={store}>
    <ContentWrapper page="menu"><SectionsContent /></ContentWrapper>
  </Provider>
)
`

// Маршруты, права доступа, форматирование и стили кабинета остаются настоящими.
const mocks = {
  'next/link': 'export default ({prefetch,...props}) => <a {...props} />',
  'next/navigation':
    'export const useRouter=()=>({push:url=>location.assign(url)}), usePathname=()=>location.pathname',
  'next-auth/react': 'export const signOut=()=>{}',
  '@state/atoms':
    'import {atom} from "jotai"; export const modalsFuncAtom=atom({})',
  '@layouts/SideBar': 'export default ()=>null',
  '@helpers/switchImpersonation': 'export default ()=>{}',
  '@helpers/usePersonalItems': 'export const useOverdueTaskCount=()=>0',
  '@helpers/useEventCreateMenu': 'export default ()=>({items:[]})',
  '@helpers/useSupportTickets': 'export const useSupportSummaryQuery=()=>({})',
  '@helpers/usePaymentOperationsQuery':
    'export const useMissingPaymentReceiptsCountQuery=()=>({})',
  './CabinetLauncher': 'export default ()=>null',
}

async function checkAccount(page, { width, dark, role = 'user', low, manual }) {
  const link = (slug) => page.locator('a[href="/cabinet/' + slug + '"]:visible')
  const profile = link('profile')
  const billing = link('billing-history')
  const header = page.locator('main header')
  const toggle = header.getByRole('button', {
    name: 'Поиск раздела',
    expanded: false,
  })
  const close = header.getByRole('button', {
    name: 'Закрыть поиск',
    expanded: true,
  })
  const news = header.getByRole('button', { name: /^Новости платформы/ })
  const search = header.getByRole('searchbox', { name: 'Поиск раздела' })
  const visibleRoutes = () =>
    page
      .locator('main a[href]:visible')
      .evaluateAll((links) => links.map((a) => a.getAttribute('href')))
  await toggle.waitFor()
  const heading = header.getByRole('heading', { level: 1, name: 'Меню', exact: true })
  assert.equal(await heading.count(), 1)
  assert.equal(await header.getByRole('button', { name: 'Назад' }).count(), 0)
  assert.equal(await header.getByRole('button').count(), 2)
  assert.equal(await header.getByRole('button', { name: 'Меню пользователя' }).count(), 0)
  assert.equal(await page.locator('dialog[aria-label="Мой кабинет"]').count(), 0)
  assert.equal(await page.getByRole('searchbox').count(), 0)
  const routes = await visibleRoutes()
  const button = await toggle.boundingBox()
  const bell = await news.boundingBox()
  const gap = bell.x - button.x - button.width
  assert.ok(gap >= -1 && gap <= 24, 'Поиск сразу слева от новостей')
  assert.ok(Math.abs(button.y + button.height / 2 - bell.y - bell.height / 2) <= 2)
  assert.ok(button.x >= 0 && bell.x + bell.width <= width + 1)
  const top = await header.boundingBox()
  const titleBox = await heading.boundingBox()
  const accountBox = await profile.boundingBox()
  assert.ok(Math.abs(titleBox.x - accountBox.x) < 1, 'Заголовок выровнен по краю карточек')
  const firstItem = await page
    .locator('main section a:visible')
    .first()
    .boundingBox()
  for (const card of [profile, billing]) {
    assert.equal(
      await card.count(),
      1,
      'У каждого раздела ровно одна видимая ссылка'
    )
    const box = await card.boundingBox()
    assert.ok(box.x >= 0 && box.x + box.width <= width + 1)
    assert.ok(
      box.y >= top.y + top.height - 1 && box.y + box.height <= firstItem.y + 1,
      'Карточки расположены между шапкой и списком'
    )
    assert.ok(await card.evaluate((a) => a.scrollWidth <= a.clientWidth + 1))
    await card.click({ trial: true })
  }
  assert.ok(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth
    )
  )
  assert.match(await profile.innerText(), /Личный профиль/)
  assert.match(await profile.innerText(), /Александра/)
  const text = (await billing.innerText()).replace(/\s+/g, ' ')
  assert.match(text, /Тариф и баланс/)
  assert.match(text, /Профессиональный/)
  assert.match(text, /17(?:\.12| дек)/i)
  assert.match(text, low ? /345 ?₽/ : /12 ?345 ?678 ?₽/)
  assert.equal(
    (await billing.getAttribute('data-warning')) === 'true',
    Boolean(low && !manual)
  )
  if (low && !manual) assert.match(text, /не хватает 1 ?645 ?₽/)
  else assert.doesNotMatch(text, /не хватает/)
  assert.equal(await link('tariff-select').count(), 0)
  assert.match(await link('referrals').innerText(), /Пригласить друзей/)
  assert.equal(await link('users').count(), role === 'user' ? 0 : 1)
  assert.equal(await link('radist-requests').count(), role === 'dev' ? 1 : 0)
  assert.equal(await link('billing-operations').count(), role === 'dev' ? 1 : 0)
  assert.equal(
    (await link('calls').locator('small').textContent()).trim(),
    'Журнал'
  )
  assert.equal(
    await page.locator('a[href="/cabinet/attention#attention-messages"]').count(),
    0
  )
  assert.equal(
    await page
      .locator('main section')
      .filter({
        has: page.getByRole('heading', { name: 'Работа с клиентами', exact: true }),
      })
      .locator('a[href="/cabinet/history"]')
      .count(),
    0
  )
  if (width < 604) {
    const basicRoutes = await page
      .locator('main section')
      .first()
      .locator('a[href]')
      .evaluateAll((links) => links.map((a) => a.getAttribute('href')))
    const statisticsIndex = basicRoutes.indexOf('/cabinet/statistics')
    assert.ok(statisticsIndex >= 0)
    assert.equal(basicRoutes[statisticsIndex + 1], '/cabinet/history')
    assert.equal(basicRoutes.includes('/cabinet/eventsUpcoming?view=calendar'), false)
    assert.equal(basicRoutes.includes('/cabinet/tasks'), false)
  }
  if (process.env.QA_SCREENSHOT_DIR) {
    await page.mouse.move(0, 0)
    await page.screenshot({
      path: path.join(
        process.env.QA_SCREENSHOT_DIR,
        'menu-' + width + '-' + role + (dark ? '-dark' : '') + '.png'
      ),
      animations: 'disabled',
    })
  }
  if (low && !manual && width === 390) {
    const future = '2026-12-17T12:00:00+07:00'
    const past = '2026-12-14T12:00:00+07:00'
    const cases = [
      [{ pendingTariffChange: { tariffId: 'other', startsAt: future } }, /Профессиональный/],
      [{ tariffActiveUntil: past, nextChargeAt: past }, /истёк 14 декабря/],
      [{ tariffId: null, trialEndsAt: future, nextChargeAt: null }, /Пробный период/],
      [{ registrationOffer: { tariffId: 'current', startedAt: past, endsAt: future }, nextChargeAt: null }, /Бесплатно до 17 декабря/],
      [{ tariffId: null, trialEndsAt: past, nextChargeAt: null }, /Тариф не выбран/],
      [{ balance: 1990 }, /Профессиональный/],
      [{}, /Профессиональный/, [6, 12]],
    ]
    for (const [patch, expected, months] of cases) {
      await page.evaluate(([values, periods]) => window.previewAccount(values, periods), [patch, months])
      await billing.filter({ hasText: expected }).waitFor()
      assert.equal(await billing.getAttribute('data-warning'), null)
    }
    await page.evaluate(() => window.previewAccount({}))
    await billing.filter({ hasText: 'не хватает' }).waitFor()
  }
  await profile.focus()
  await page.keyboard.press('Tab')
  assert.ok(
    await billing.evaluate(
      (a) =>
        a.matches(':focus-visible') &&
        parseFloat(getComputedStyle(a).outlineWidth) > 0
    ),
    'С профиля клавиша Tab переводит видимый фокус на баланс'
  )
  const openSearch = async (keyboard) => {
    if (keyboard) await toggle.press('Enter')
    else await toggle.click()
    await close.waitFor()
    await search.waitFor()
    await page.waitForFunction(() =>
      document.activeElement.matches('header input[type="search"]')
    )
    assert.equal(await search.inputValue(), '')
    assert.equal(await page.getByRole('searchbox').count(), 1)
    const field = await search.boundingBox()
    const frame = await header.boundingBox()
    assert.ok(field.width > 0 && field.x >= 0 && field.x + field.width <= width + 1)
    assert.ok(
      field.y >= frame.y && field.y + field.height <= frame.y + frame.height + 1
    )
    assert.ok((await profile.boundingBox()).y >= frame.y + frame.height - 1)
    assert.ok(await header.evaluate((el) => el.scrollWidth <= el.clientWidth + 1))
  }
  const checkRestored = async () => {
    await toggle.waitFor()
    await page.waitForFunction(() =>
      document.activeElement.matches('header button[aria-label="Поиск раздела"]')
    )
    assert.equal(await page.getByRole('searchbox').count(), 0)
    assert.deepEqual(await visibleRoutes(), routes)
  }
  await openSearch(false)
  await search.fill('  ПРОМОКОД  ')
  await billing.waitFor()
  assert.ok(await search.evaluate((el) => document.activeElement === el))
  assert.match(await billing.innerText(), /Тариф и баланс/)
  assert.equal(await profile.count(), 0)
  assert.equal(await link('promo-codes').count(), role === 'user' ? 0 : 1)
  assert.equal(await link('tariff-select').count(), 0)
  await page.keyboard.press('Escape')
  await checkRestored()
  await openSearch(true)
  await search.fill('выход')
  assert.equal(await profile.count(), 1)
  await search.fill('профиль')
  await profile.waitFor()
  assert.match(await profile.innerText(), /Личный профиль/)
  assert.equal(await billing.count(), 0)
  assert.equal(await link('referrals').count(), 0)
  await close.click()
  await checkRestored()
  await openSearch(false)
  await search.fill('профиль')
  const clear = header.getByRole('button', { name: 'Очистить поиск' })
  if (process.env.QA_SCREENSHOT_DIR && role === 'user') {
    await page.mouse.move(0, 0)
    await page.screenshot({
      path: path.join(
        process.env.QA_SCREENSHOT_DIR,
        'search-' + width + (dark ? '-dark' : '') + '.png'
      ),
      animations: 'disabled',
    })
  }
  await clear.click()
  await billing.waitFor()
  assert.equal(await search.inputValue(), '')
  assert.ok(await search.evaluate((el) => document.activeElement === el))
  assert.equal(await clear.count(), 0)
  assert.deepEqual(await visibleRoutes(), routes)
  await search.fill('неттакогораздела')
  const empty = page.getByRole('status').filter({ hasText: 'Раздел не найден' })
  await empty.getByRole('button', { name: 'Показать все разделы' }).click()
  await checkRestored()
  const target = dark ? billing : profile
  const destination = dark ? '/cabinet/billing-history' : '/cabinet/profile'
  await Promise.all([
    page.waitForURL('**' + destination),
    dark ? target.click() : target.press('Enter'),
  ])
}

test(
  'Поиск в шапке меню сохраняет доступ к профилю и балансу с учётом тарифа и прав пользователя',
  { timeout: 180000 },
  async () => {
    const harness = await startHarness(
      entry,
      mocks,
      '#root{display:grid;grid-template-areas:"content";grid-template-rows:minmax(0,1fr);margin:0;height:100dvh}'
    )
    try {
      const cases = [320, 390, 1365].flatMap((width) => [
        { width, dark: false },
        { width, dark: true, low: true },
      ])
      cases.push(
        { width: 390, role: 'admin', low: true, manual: true },
        { width: 1365, role: 'dev', dark: true }
      )
      for (const options of cases) {
        const { width, role = 'user', low, manual, dark } = options
        const page = await harness.browser.newPage({
          viewport: { width, height: 844 },
          timezoneId: 'Asia/Krasnoyarsk',
        })
        page.setDefaultTimeout(5000)
        const errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        page.on('console', (message) => {
          if (message.type() === 'error') errors.push(message.text())
        })
        await page.route('**/*', (route) => {
          const url = new URL(route.request().url())
          if (
            url.origin === harness.origin &&
            !url.pathname.startsWith('/api/')
          )
            return route.continue()
          errors.push('Неожиданный сетевой запрос')
          return route.abort()
        })
        try {
          await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+07:00'))
          const params = new URLSearchParams({ role })
          if (dark) params.set('dark', '1')
          if (low) params.set('low', '1')
          if (manual) params.set('manual', '1')
          await page.goto(harness.origin + '/cabinet/menu?' + params)
          await checkAccount(page, options)
          assert.deepEqual(errors, [])
        } catch (error) {
          error.message +=
            ' ' + JSON.stringify(options) + ' ' + errors.join(', ')
          throw error
        } finally {
          await page.close()
        }
      }
    } finally {
      await harness.close()
    }
  }
)

test(
  '«Переписка» отсутствует в меню при любых чат-интеграциях и ролях, подпись «Звонков» зависит от доступа к помощнику',
  { timeout: 180000 },
  async () => {
    const harness = await startHarness(
      entry,
      mocks,
      '#root{display:grid;grid-template-areas:"content";grid-template-rows:minmax(0,1fr);margin:0;height:100dvh}'
    )
    const open = async (params) => {
      const page = await harness.browser.newPage({
        viewport: { width: 390, height: 844 },
        timezoneId: 'Asia/Krasnoyarsk',
      })
      page.setDefaultTimeout(5000)
      const errors = []
      page.on('pageerror', (error) => errors.push(error.message))
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(message.text())
      })
      await page.route('**/*', (route) => {
        const url = new URL(route.request().url())
        if (url.origin === harness.origin && !url.pathname.startsWith('/api/'))
          return route.continue()
        errors.push('Неожиданный сетевой запрос')
        return route.abort()
      })
      await page.clock.setFixedTime(new Date('2026-12-15T12:00:00+07:00'))
      await page.goto(harness.origin + '/cabinet/menu?' + params)
      await page.getByRole('heading', { level: 1, name: 'Меню', exact: true }).waitFor()
      return { page, errors }
    }
    try {
      {
        const { page, errors } = await open('role=dev&as')
        assert.equal(await page.locator('a[href="/cabinet/radist-requests"]').count(), 0)
        assert.deepEqual(errors, [])
        await page.close()
      }
      {
        const { page, errors } = await open('role=user')
        const calls = page.locator('a[href="/cabinet/calls"]:visible')
        assert.equal((await calls.innerText()).replace(/\s+/g, ' '), 'Звонки Журнал')
        assert.equal(
          await page.locator('a[href="/cabinet/attention#attention-messages"]:visible').count(),
          0
        )
        await page.getByRole('button', { name: 'Поиск раздела', expanded: false }).click()
        await page.getByRole('searchbox', { name: 'Поиск раздела' }).fill('переписка')
        await page.getByRole('status').filter({ hasText: 'Раздел не найден' }).waitFor()
        assert.deepEqual(errors, [])
        await page.close()
      }
      for (const role of ['user', 'admin', 'dev']) {
        for (const flag of ['', 'avito', 'vk', 'telegram']) {
          const { page, errors } = await open(`role=${role}${flag ? `&${flag}=1` : ''}`)
          const link = page.locator('a[href="/cabinet/attention#attention-messages"]')
          assert.equal(await link.count(), 0, `${role}: ${flag}`)
          assert.equal(await page.getByRole('link', { name: 'Переписка', exact: true }).count(), 0)
          await page.getByRole('button', { name: 'Поиск раздела', expanded: false }).click()
          const search = page.getByRole('searchbox', { name: 'Поиск раздела' })
          await search.fill('переписка')
          await page.getByRole('status').filter({ hasText: 'Раздел не найден' }).waitFor()
          assert.equal(await link.count(), 0)
          assert.equal(await page.getByRole('link', { name: 'Переписка', exact: true }).count(), 0)
          await search.fill('Важное')
          await page.locator('a[href="/cabinet/attention"]').waitFor()
          assert.deepEqual(errors, [])
          await page.close()
        }
      }
      {
        const { page, errors } = await open('role=user&coach=1')
        const calls = page.locator('a[href="/cabinet/calls"]:visible')
        assert.equal(
          (await calls.innerText()).replace(/\s+/g, ' '),
          'Звонки Журнал и помощник'
        )
        assert.deepEqual(errors, [])
        await page.close()
      }
    } finally {
      await harness.close()
    }
  }
)
