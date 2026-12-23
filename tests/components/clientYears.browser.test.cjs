const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const test = require('node:test')
const { startHarness } = require('./periodPickerHarness.cjs')

// Только синтетические записи. Порядок намеренно не хронологический:
// внутри года окно обязано сохранить порядок, пришедший в relations.
const client = { _id: 'client', firstName: 'Учебный клиент' }
const service = { _id: 'service', title: 'Иллюзия', price: 1500 }
const events = ['draft', 'active'].flatMap((status, section) =>
  [
    ['old', '2024-06-10T03:00:00Z'],
    ['boundary', '2025-12-31T18:30:00Z'], // В Красноярске уже 2026.
    ['same-year', '2026-02-01T03:00:00Z'],
    ['end-only', null, '2025-06-01T03:00:00Z'],
    ['invalid', 'не-дата', '2027-01-01T03:00:00Z'],
    ['undated', null],
    ['empty-services', '2024-07-01T03:00:00Z'],
  ].map(([suffix, eventDate, dateEnd]) => ({
    _id: `${status}-${suffix}`,
    clientId: 'client',
    status,
    eventType: `${section ? 'Работа' : 'Заявка'} ${suffix}`,
    eventDate,
    dateEnd,
    servicesIds: suffix === 'empty-services' ? [] : ['service'],
    isFileImportChecked: true,
  }))
)
const entry = `
import React from 'react';
import {createRoot} from 'react-dom/client';
import {Provider,createStore} from 'jotai';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {bindQueryStore} from '@state/queryCollectionBridge';
import {queryKeys} from '@helpers/queryKeys';
import {useServicesQuery} from '@helpers/useEntityQueries';
import {modalsFuncAtom} from '@state/atoms';
import siteSettingsAtom from '@state/atoms/siteSettingsAtom';
import addModal from '@state/selectors/addModalSelector';
import ModalsPortal from './layouts/modals/ModalsPortal';
import clientEventsFunc from './layouts/modals/modalsFunc/clientEventsFunc';
const data=window.qaFixture;
const store=createStore();
const query=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,gcTime:Infinity,refetchOnWindowFocus:false}}});
query.setQueryDefaults(queryKeys.services(),{gcTime:1500});
bindQueryStore(store,query);
store.set(siteSettingsAtom,{custom:{primaryEntityTerminology:data.mode},timeZone:'Asia/Krasnoyarsk'});
query.setQueryData(queryKeys.clients(),[data.client]);
query.setQueryData(queryKeys.client('client'),data.client);
query.setQueryData(queryKeys.clientRelations('client'),{events:data.events,transactions:[]});
if(!data.cold)query.setQueryData(queryKeys.services(),[data.service]);
// Просмотр имитирует только навигационную границу: настоящий хук каталога
// монтируется так же, как при открытии eventViewFunc. Окно клиента не заменяется.
function Preview(){const catalog=useServicesQuery();return <p role="status">{catalog.data?.[0]?.title || 'Загружаем просмотр…'}</p>}
store.set(modalsFuncAtom,{event:{create:()=>{window.qaCreated=true},view:id=>{
  window.qaViewed=id;
  store.set(addModal,{title:'Просмотр учебной работы',Children:Preview,closeButtonName:'Вернуться',declineButtonShow:false});
}}});
const terms=data.mode==='orders'?{plural:'заказы'}:{plural:'мероприятия'};
store.set(addModal,clientEventsFunc('client',terms));
window.qaQuery=query;
window.qaInvalidate=()=>query.invalidateQueries({queryKey:queryKeys.services(),exact:true});
window.qaSnapshot=()=>({keys:query.getQueryCache().getAll().map(q=>q.queryKey),services:query.getQueryData(queryKeys.services()),observers:query.getQueryCache().find({queryKey:queryKeys.services(),exact:true})?.getObserversCount()||0});
createRoot(document.getElementById('root')).render(<Provider store={store}><QueryClientProvider client={query}><ModalsPortal/></QueryClientProvider></Provider>);
`
const mocks = {
  '@state/atoms': `import {atom} from 'jotai'; export {default as modalsAtom} from '@state/atoms/modalsAtom'; export const modalsFuncAtom=atom({});`,
  'next/navigation': 'export const useRouter=()=>({refresh(){}})',
  '@components/CardButtons': 'export default ()=>null',
  '@components/ContactsIconsButtons': 'export const ContactCallButton=()=>null; export default ()=>null',
  '@components/PhotoDraftModal': 'export default ()=>null',
  '@helpers/metrikaGoals': 'export const reachGoal=()=>{}; export const reachGoalOnce=()=>{}',
}
let harness
const artifactDir = process.env.PERIOD_QA_DIR

test.before(async () => {
  harness = await startHarness(entry, mocks)
})
test.after(async () => {
  await harness?.close()
})

async function open({ width = 390, dark = false, mode = 'events', cold = false, catalog } = {}) {
  const page = await harness.browser.newPage({
    viewport: { width, height: 900 },
    timezoneId: 'Asia/Krasnoyarsk',
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(10000)
  const errors = []
  const requests = []
  page.on('pageerror', (error) => errors.push(error.message))
  await page.addInitScript(({ fixture, dark }) => {
    window.qaFixture = fixture
    document.addEventListener('DOMContentLoaded', () => document.body.classList.toggle('theme-dark', dark))
  }, { fixture: { client, service, events, mode, cold }, dark })
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url())
    requests.push(url.pathname)
    if (url.pathname === '/api/services') {
      if (catalog) return catalog(route)
      return route.fulfill({ json: { success: true, data: [service] } })
    }
    let data
    if (url.pathname === '/api/clients') data = [client]
    else if (url.pathname === '/api/clients/client') data = client
    else if (url.pathname === '/api/clients/client/relations') data = { events, transactions: [] }
    else if (url.pathname === '/api/client-reviews/statuses') data = {}
    else if (url.pathname === '/api/events/calendar-sync') data = []
    else if (url.pathname.startsWith('/api/events/')) data = events.find(e => e._id === url.pathname.split('/').pop())
    else return route.fulfill({ status: 501, json: { error: 'Неожиданный запрос стенда' } })
    return route.fulfill({ json: { success: true, data } })
  })
  await page.goto(harness.origin)
  const dialog = page.getByRole('dialog', { name: /Заявки и .* клиента/ })
  await dialog.getByText('Учебный клиент', { exact: true }).waitFor()
  await dialog.getByText('Работа boundary', { exact: true }).waitFor()
  assert.deepEqual(errors, [], 'Настоящее окно и карточки должны загрузиться без ошибок')
  return { page, dialog, errors, requests }
}

// Исключаем скрытую aria-hidden линейку EventCardServices: isVisible() одной
// линейки недостаточно, она специально участвует в измерении текста.
const visibleService = (scope) => scope.getByText(service.title, { exact: true })
  .filter({ visible: true }).locator('xpath=self::*[not(ancestor-or-self::*[@aria-hidden="true"])]')
const card = (dialog, title) => dialog.getByRole('group').filter({ has: dialog.page().getByText(title, { exact: true }) })

async function capture(page, name) {
  if (!artifactDir) return
  // Не замораживаем в HTML координаты случайно наведённой подсказки крестика.
  // Закрываем её пользовательским действием, не удалением узлов из снимка.
  await page.mouse.move(1, 899)
  // Крестик получает начальный клавиатурный фокус и тоже держит Tooltip.
  await page.getByRole('dialog').last().focus()
  await page.locator('.MuiTooltip-popper').waitFor({ state: 'detached' })
  await fs.mkdir(artifactDir, { recursive: true })
  const html = await page.evaluate(() => {
    const clone = document.documentElement.cloneNode(true)
    clone.querySelectorAll('script,style,link[rel="stylesheet"]').forEach(n => n.remove())
    const css = [...document.styleSheets].flatMap(sheet => {
      try { return [...sheet.cssRules].map(rule => rule.cssText) } catch { return [] }
    }).join('\n')
    const style = document.createElement('style')
    style.textContent = css
    clone.querySelector('head').append(style)
    // Восстанавливаем настоящий top-layer, которого нет в outerHTML.
    clone.querySelectorAll('dialog[open]').forEach(n => n.removeAttribute('open'))
    const script = document.createElement('script')
    script.textContent = 'document.querySelectorAll("dialog").forEach(d=>d.showModal())'
    clone.querySelector('body').append(script)
    return '<!doctype html>' + clone.outerHTML
  })
  await fs.writeFile(path.join(artifactDir, name + '.html'), html)
  await page.screenshot({ path: path.join(artifactDir, name + '.png'), fullPage: true })
}

test('Каталог: названия остаются после трёх периодов GC без действий; просмотр восстанавливает исходный симптом', { timeout: 60000 }, async () => {
  const { page, dialog, errors, requests } = await open({ width: 1365 })
  try {
    const target = card(dialog, 'Заявка old')
    await visibleService(target).waitFor()
    const before = await page.evaluate(() => window.qaSnapshot())
    assert.deepEqual(before.services, [service])
    assert.equal(before.keys.some(key => key[0] === 'compat' && key[1] === 'services'), false)
    await capture(page, 'client-years-before-gc')
    const samples = []
    for (let period = 0; period < 3; period++) {
      await page.waitForTimeout(1800)
      samples.push({
        visible: await visibleService(target).count(),
        falseEmpty: await target.getByText('Услуга не указана', { exact: true }).count(),
        query: await page.evaluate(() => window.qaSnapshot()),
      })
    }
    await capture(page, 'client-years-after-gc')
    // Дополнительно подтверждаем именно пользовательскую последовательность:
    // клик -> активный useServicesQuery -> возврат -> названия снова видимы.
    await target.getByText('Заявка old', { exact: true }).click()
    await page.getByRole('dialog', { name: 'Просмотр учебной работы' }).getByText(service.title, { exact: true }).waitFor()
    await page.getByRole('button', { name: 'Вернуться', exact: true }).click()
    await visibleService(target).waitFor()
    assert.equal(await page.evaluate(() => window.qaViewed), 'draft-old')
    assert.ok(requests.filter(p => p === '/api/services').length <= 1, 'Один общий каталог, не GET на карточку')
    assert.deepEqual(errors, [])
    assert.ok(samples.every(s => s.visible === 1 && s.falseEmpty === 0 && s.query.services?.length === 1),
      'После простоя услуги исчезли, хотя после просмотра восстановились: ' + JSON.stringify(samples))
  } finally { await page.close() }
})

for (const width of [390, 1365]) for (const dark of [false, true]) {
  test(`Годы: ${width} px, ${dark ? 'тёмная' : 'светлая'} тема, два раздела, счётчики и возврат`, { timeout: 60000 }, async () => {
    const { page, dialog, errors } = await open({ width, dark, mode: dark ? 'orders' : 'events' })
    try {
      assert.equal(await dialog.getByText('Всего: 7', { exact: true }).count(), 2)
      assert.equal(await dialog.getByRole('group').count(), 14)
      const add = dialog.getByRole('button', { name: dark ? 'Добавить заказ' : 'Добавить мероприятие', exact: true })
      await add.click()
      await page.getByRole('menu').getByRole('menuitem', { name: 'Заявка', exact: true }).waitFor()
      await page.keyboard.press('Escape')
      await card(dialog, 'Работа boundary').getByText('Работа boundary', { exact: true }).click()
      await page.getByRole('dialog', { name: 'Просмотр учебной работы' }).waitFor()
      await page.getByRole('button', { name: 'Вернуться', exact: true }).click()
      assert.equal(await page.evaluate(() => window.qaViewed), 'active-boundary')
      const lastCard = card(dialog, 'Работа undated')
      await page.getByRole('dialog', { name: 'Просмотр учебной работы' }).waitFor({ state: 'detached' })
      await lastCard.scrollIntoViewIfNeeded()
      await lastCard.getByText('Работа undated', { exact: true }).click({ trial: true })
      const bottom = await lastCard.evaluate(el => {
        const row = el.getBoundingClientRect()
        const body = el.closest('.cabinet-dialog-body').getBoundingClientRect()
        const footer = el.closest('[role="dialog"]').querySelector('.cabinet-dialog-footer').getBoundingClientRect()
        const hit = document.elementFromPoint(row.x + row.width / 2, row.y + row.height / 2)
        return { top: row.top, bottom: row.bottom, bodyTop: body.top,
          limit: Math.min(body.bottom, footer.top, innerHeight), reachable: el.contains(hit) }
      })
      assert.ok(bottom.top >= bottom.bodyTop && bottom.bottom <= bottom.limit + 1 && bottom.reachable,
        'Последняя карточка должна целиком прокручиваться выше футера: ' + JSON.stringify(bottom))
      await dialog.getByRole('heading', { name: 'Заявки клиента', exact: true }).scrollIntoViewIfNeeded()
      await capture(page, `client-years-${width}-${dark ? 'dark' : 'light'}`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true)
      assert.deepEqual(errors, [])
      // Находим секцию по семантическому h3, не по сгенерированным CSS-классам.
      const groups = await dialog.evaluate(root => [...root.querySelectorAll('h3')].map(h3 => {
        let section = h3.parentElement
        while (section && !section.querySelector('[role="group"]')) section = section.parentElement
        return { title: h3.textContent, headings: [...section.querySelectorAll('h4')].map(h => h.textContent.trim()),
          order: [...section.querySelectorAll('h4,[role="group"]')].map(el => el.tagName === 'H4' ? el.textContent.trim() : [...el.querySelectorAll('*')].find(n => /^(Заявка|Работа) (old|boundary|same-year|end-only|invalid|undated|empty-services)$/.test(n.textContent))?.textContent) }
      }))
      assert.deepEqual(groups.map(g => g.headings), [
        ['2026', '2025', '2024', 'Без даты'], ['2026', '2025', '2024', 'Без даты'],
      ], 'В каждом разделе нужны собственные h4: новые годы первыми, локальный год, затем Без даты')
      for (const [index, prefix] of ['Заявка', 'Работа'].entries()) {
        assert.deepEqual(groups[index].order, [
          '2026', `${prefix} boundary`, `${prefix} same-year`,
          '2025', `${prefix} end-only`, '2024', `${prefix} old`, `${prefix} empty-services`,
          'Без даты', `${prefix} invalid`, `${prefix} undated`,
        ], 'Группировка не должна сортировать карточки внутри года или подменять битую eventDate датой окончания')
      }
      const contrast = await dialog.locator('h4').evaluateAll(headings => {
        const rgba = text => { const canvas = document.createElement('canvas'); canvas.width=canvas.height=1; const c=canvas.getContext('2d'); c.clearRect(0,0,1,1); c.fillStyle=text; c.fillRect(0,0,1,1); return [...c.getImageData(0,0,1,1).data].map((v,i)=>i===3?v/255:v) }
        const over=(fg,bg)=>fg.slice(0,3).map((v,i)=>v*fg[3]+bg[i]*(1-fg[3]))
        const lum=rgb=>rgb.map(v=>v/255).map(v=>v<=0.04045?v/12.92:((v+0.055)/1.055)**2.4).reduce((s,v,i)=>s+v*[0.2126,0.7152,0.0722][i],0)
        return headings.map(h=>{
          let bg=[255,255,255]; const chain=[]; for(let n=h;n;n=n.parentElement)chain.unshift(n)
          for(const n of chain)bg=over(rgba(getComputedStyle(n).backgroundColor),bg)
          const fg=over(rgba(getComputedStyle(h).color),bg), a=lum(fg),b=lum(bg)
          return {text:h.textContent,ratio:(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05),size:parseFloat(getComputedStyle(h).fontSize)}
        })
      })
      assert.ok(contrast.every(h => h.ratio >= 4.5 && h.size >= 12), JSON.stringify(contrast))
    } finally { await page.close() }
  })
}

test('Первое чтение: карточки доступны при ожидании/ошибке каталога, один повтор без ложной пустой услуги', { timeout: 60000 }, async () => {
  let release
  const gate = new Promise(resolve => { release = resolve })
  let fail = true
  const { page, dialog } = await open({ cold: true, catalog: async route => {
    await gate
    return route.fulfill(fail ? { status: 503, json: { error: 'Учебный сбой' } } : { json: { success: true, data: [service] } })
  } })
  try {
    // Собираем нарушения и проверяем в конце, чтобы на исходном коде отдельно
    // увидеть ожидание, ошибку и повтор, а не оборваться на первом симптоме.
    const waiting = await card(dialog, 'Заявка old').getByText('Услуга не указана', { exact: true }).count()
    assert.equal(await card(dialog, 'Заявка empty-services').getByText('Услуга не указана', { exact: true }).count(), 1)
    assert.equal(await dialog.getByRole('group').count(), 14)
    release()
    await page.waitForTimeout(500)
    const retry = dialog.getByRole('button', { name: /Повторить/ })
    const retryCount = await retry.count()
    const falseEmpty = await card(dialog, 'Заявка old').getByText('Услуга не указана', { exact: true }).count()
    for (const width of [280, 320]) {
      await page.setViewportSize({ width, height: 900 })
      await page.mouse.move(1, 899)
      await dialog.focus()
      await page.locator('.MuiTooltip-popper').waitFor({ state: 'detached' })
      await retry.scrollIntoViewIfNeeded()
      await retry.click({ trial: true })
      assert.equal(await retry.isEnabled(), true, `Повтор доступен при ${width} px`)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true,
        `Страница не переполняется при ${width} px`)
      assert.equal(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth + 1), true,
        `Диалог не переполняется при ${width} px`)
      const bounds = await retry.boundingBox()
      assert.ok(bounds && bounds.x >= 0 && bounds.x + bounds.width <= width && bounds.y >= 0 && bounds.y + bounds.height <= 900,
        `Кнопка повтора находится в видимой области при ${width} px`)
    }
    await page.setViewportSize({ width: 390, height: 900 })
    await capture(page, 'client-years-catalog-error')
    if (retryCount === 1) {
      fail = false
      await retry.click()
      await visibleService(card(dialog, 'Заявка old')).waitFor()
    }
    assert.deepEqual({ waiting, falseEmpty, retryCount }, { waiting: 0, falseEmpty: 0, retryCount: 1 },
      'servicesIds не пусты: ожидание и сбой каталога не означают «Услуга не указана»; нужен один повтор')
  } finally { release(); await page.close() }
})
