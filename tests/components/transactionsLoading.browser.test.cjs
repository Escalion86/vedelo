const { test, before, after } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')

const esbuildModule = process.env.ESBUILD_MODULE
const playwrightModule = process.env.PLAYWRIGHT_MODULE
const browserEnabled = Boolean(esbuildModule && playwrightModule)
const url = 'http://vedelo.test/transactions'
let browser, html

const mocks = {
  'next/image': 'export default ()=>null;',
  '@state/atoms': `import {atom} from 'jotai';export const modalsFuncAtom=atom({
    custom:props=>window.showModal(props),
    confirm:props=>window.confirmation=props.title,
    event:{view:id=>window.openedEvent=id},
    transaction:{add(eventId,props){window.openTransactionEditor(eventId,null,props)},edit(...args){window.openTransactionEditor(...args)}}});`,
  '@components/ClientPicker': 'export default ()=>null;',
  '@components/EventPicker': 'export default ()=>null;',
  '@components/DateTimePicker': 'export default ()=>null;',
  '@layouts/cards/EventCard': 'export default ({event})=><div>{event.eventType}</div>;',
  '@state/storeHelpers': 'export const setAtomValue=()=>{};',
  '@helpers/useClientsQuery': 'const data=[];export const useClientsQuery=()=>({data:window.transactionProps.clients||data});export const useClientRelationsQuery=()=>({data:{events:window.transactionProps.events||[],transactions:window.transactionProps.transactions||[]}});',
  '@helpers/useEventsQuery': 'const data={data:[]};export const useEventsQuery=()=>({data:window.transactionProps.eventPayload||data});export const useEventQuery=()=>({});export const useEventActions=()=>({});',
  '@helpers/useEntityQueries': 'const data=[];export const useServiceGroupsQuery=()=>({data});',
}

const entry = `
  import React, { useState } from 'react';
  import { createRoot } from 'react-dom/client';
  import { useAtomValue } from 'jotai';
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
  import TransactionsContent from './layouts/content/TransactionsContent';
  import transactionFunc from './layouts/modals/modalsFunc/transactionFunc';
  import hydrate from './helpers/useCabinetStateHydration';
  import isSiteLoadingAtom from './state/atoms/isSiteLoadingAtom';
  import { queryKeys } from './helpers/queryKeys';
  const defaults={page:'transactions',clients:[],events:[],transactions:[],transactionsComplete:false,services:[],siteSettings:{},tariffs:[],users:[],news:[]};
  const queryClient=new QueryClient({defaultOptions:{queries:{retry:false,staleTime:30000}}});
  window.readLedger=()=>queryClient.invalidateQueries({queryKey:queryKeys.transactionsList});
  window.readCaches=()=>({legacy:queryClient.getQueryData(queryKeys.transactionsAll),list:queryClient.getQueryData(queryKeys.transactionsList)});
  window.readState=()=>queryClient.getQueryState(queryKeys.transactionsList);
  const saveCount=count=>window.transactionCount=count;
  const noop=()=>{};
  function App(){
    const [props,setProps]=useState(()=>({...defaults,...window.transactionProps}));
    const [editor,setEditor]=useState(null);
    const loading=useAtomValue(isSiteLoadingAtom);
    hydrate(props);
    window.showModal=setEditor;
    window.hydrateAgain=patch=>setProps({...defaults,...patch});
    window.openTransactionEditor=(eventId,transactionId,options)=>setEditor(transactionFunc({eventId,transactionId,...options}));
    return loading?null:<main className="cabinet-canvas" style={{height:'100dvh'}}>
      {editor?<section aria-label={editor.title}><editor.Children closeModal={()=>setEditor(null)} setOnConfirmFunc={noop} setOnShowOnCloseConfirmDialog={noop} setDisableConfirm={noop}/></section>:<TransactionsContent onHeaderCountChange={saveCount}/>}
    </main>;
  }
  createRoot(document.getElementById('root')).render(<QueryClientProvider client={queryClient}><App/></QueryClientProvider>);
`

before(async () => {
  if (!browserEnabled) return
  const bundle = await require(esbuildModule).build({
    stdin: { resolveDir: process.cwd(), loader: 'jsx', contents: entry },
    bundle: true,
    write: false,
    outdir: 'in-memory-qa',
    platform: 'browser',
    jsx: 'automatic',
    loader: { '.js': 'jsx' },
    define: { 'process.env.NODE_ENV': '"production"', 'process.env': '{}' },
    plugins: [{
      name: 'fixture-seams',
      setup(build) {
        build.onResolve({ filter: /.*/ }, (args) =>
          Object.hasOwn(mocks, args.path)
            ? { path: args.path, namespace: 'mock' }
            : undefined
        )
        build.onLoad({ filter: /.*/, namespace: 'mock' }, (args) => ({
          contents: mocks[args.path], resolveDir: process.cwd(), loader: 'jsx',
        }))
        build.onResolve({ filter: /^@(helpers|components|layouts|state)\// }, (args) => ({
          path: path.resolve(args.path.slice(1) + (path.extname(args.path) ? '' : '.js')),
        }))
      },
    }],
  })
  const css = (
    await require('postcss')([require('@tailwindcss/postcss')()]).process(
      await fs.readFile('app/globals.css', 'utf8'),
      { from: path.resolve('app/globals.css') }
    )
  ).css + bundle.outputFiles.find((file) => file.path.endsWith('.css')).text
  const js = bundle.outputFiles.find((file) => file.path.endsWith('.js')).text
  html = `<!doctype html><html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>${css}</style></head><body><div id="root"></div><script>${js.replaceAll('</script', '<\\/script')}</script></body></html>`
  browser = await require(playwrightModule).chromium.launch({
    headless: true,
    executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH,
    args: ['--disable-breakpad', '--disable-crash-reporter'],
  })
})

after(async () => {
  await browser?.close()
})

const transaction = (id, day, comment) => ({
  _id: id,
  date: `2026-10-${day}T12:00:00+07:00`,
  type: 'income',
  paymentMethod: 'cash',
  amount: 100,
  comment,
})
const response = (data) => ({ json: { success: true, data } })
const failed = { status: 503, json: { error: 'Сбой тестового чтения' } }
const waitCount = (page, expected) =>
  page.waitForFunction((count) => window.transactionCount === count, expected)

async function openPage(t, { width, dark, props, reply }) {
  const page = await browser.newPage({ viewport: { width, height: 844 }, timezoneId: 'Asia/Krasnoyarsk' })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.clock.setFixedTime(new Date('2026-10-09T01:00:00Z'))
  await page.addInitScript((data) => {
    window.transactionProps = data.props
    document.addEventListener('DOMContentLoaded', () => {
      document.body.classList.toggle('theme-dark', data.dark)
    })
  }, { props, dark })
  await page.route(url, (route) => route.fulfill({ contentType: 'text/html; charset=utf-8', body: html }))
  await page.route('**/api/transactions', reply)
  await page.goto(url)
  return page
}

test('финансы Web/PWA различают загрузку, ошибку, повтор и подтверждённую пустоту', { skip: !browserEnabled }, async (t) => {
  for (const width of [390, 1365]) {
    for (const dark of [false, true]) {
      await t.test(`${width}px, ${dark ? 'тёмная' : 'светлая'} тема`, async (t) => {
        let finishFirstRead
        const firstRead = new Promise((resolve) => { finishFirstRead = resolve })
        let requests = 0
        const page = await openPage(t, {
          width, dark,
          props: { transactions: [transaction('partial', '09', 'Частичная оплата')] },
          reply: async (route) => {
            requests++
            await route.fulfill(requests === 1 ? await firstRead : response(requests === 2 ? null : []))
          },
        })
        const loading = page.getByText('Загружаем транзакции…')
        const empty = page.getByText('Пока нет ни одной транзакции')
        await loading.waitFor()
        await waitCount(page, null)
        assert.equal(await empty.count(), 0)
        assert.equal(await page.getByText('Частичная оплата').count(), 0)

        finishFirstRead(failed)
        await page.getByRole('alert').getByText('Не удалось загрузить транзакции').waitFor()
        const retry = page.getByRole('button', { name: 'Повторить', exact: true })
        await retry.press('Enter')
        await page.waitForFunction(() => window.readState().errorUpdateCount === 2)
        await retry.waitFor()
        assert.equal(requests, 2)
        assert.equal(await empty.count(), 0)
        await waitCount(page, null)

        await retry.click()
        await empty.waitFor()
        await waitCount(page, 0)
        assert.equal(requests, 3)
        assert.equal(await retry.count(), 0)
        assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
      })
    }
  }
})

test('общий платёж открывается из одной строки с полной суммой и обеими частями', { skip: !browserEnabled }, async (t) => {
  const shared = {
    ...transaction('payment', '09', 'Общий перевод'),
    amount: 50000, clientId: 'client', eventId: null, category: 'other',
    allocations: [
      { eventId: 'first', amount: 35000, category: 'final_payment' },
      { eventId: 'second', amount: 15000, category: 'deposit' },
    ],
  }
  for (const [width, dark] of [[390, true], [1365, false]]) {
    const page = await openPage(t, {
      width, dark,
      props: {
        transactions: [shared], transactionsComplete: true,
        events: ['first', 'second'].map((_id) => ({ _id, eventType: _id, status: 'active', clientId: 'client' })),
      },
      reply: (route) => route.fulfill(response([shared])),
    })
    await waitCount(page, 1)
    const open = page.getByRole('button', { name: /^Открыть распределение платежа/ })
    await open.waitFor()
    assert.equal(await page.locator('.transaction-card-shell').count(), 1)
    assert.equal(await open.evaluate((el) => el.scrollWidth <= el.clientWidth), true)
    await open.press('Enter')
    const editor = page.getByRole('region', { name: 'Редактирование транзакции' })
    await editor.waitFor()
    const values = await editor.locator('input').evaluateAll((fields) =>
      fields.map((field) => field.value.replace(/\s/g, '')))
    for (const amount of ['50000', '35000', '15000']) assert.ok(values.includes(amount), values.join(', '))
  }
})

test('тип, период и связь транзакций доступны из одного меню в обеих темах', { skip: !browserEnabled }, async (t) => {
  const transactions = [
    { ...transaction('linked', '09', 'Связанный доход'), clientId: 'client' },
    transaction('free', '10', 'Доход без связи'),
    { ...transaction('cost', '09', 'Расход'), type: 'expense' },
    { ...transaction('due', '10', 'План'), paymentMethod: 'obligation' },
  ]
  for (const width of [320, 390, 1365]) for (const dark of [false, true]) {
    await t.test(`${width}px, ${dark ? 'тёмная' : 'светлая'} тема`, async (t) => {
      const page = await openPage(t, {
        width, dark, props: { transactions, transactionsComplete: true },
        reply: route => route.fulfill(response(transactions)),
      })
      await page.emulateMedia({ colorScheme: dark ? 'light' : 'dark' })
      const errors = []
      page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
      const filters = page.getByRole('button', { name: /^Фильтры транзакций/ })
      const type = page.getByRole('combobox', { name: 'Тип транзакции' })
      const period = page.getByRole('button', { name: /^Период:/ })
      const linked = page.getByRole('button', { name: 'Связанные', exact: true })
      await waitCount(page, 4)
      const ledger = page.getByRole('list').filter({ has: page.locator('.transaction-card-shell') })
      const rows = ledger.getByRole('listitem')
      await rows.nth(3).waitFor()
      assert.deepEqual(
        await rows.evaluateAll(items => items.map(item => [
          item.getAttribute('aria-posinset'), item.getAttribute('aria-setsize'),
        ])),
        [['1', '4'], ['2', '4'], ['3', '4'], ['4', '4']]
      )
      assert.equal(await ledger.getByRole('heading', { level: 2 }).count(), 2)
      assert.equal(await filters.getAttribute('aria-expanded'), 'false')
      assert.equal(await type.count() + await period.count() + await linked.count(), 0)
      await filters.press('Enter')
      await type.waitFor()
      await page.keyboard.press('Tab')
      assert.ok(await type.evaluate(el => el === document.activeElement))
      const menu = page.locator('.filter-menu')
      assert.ok(await menu.evaluate(el => {
        const box = el.getBoundingClientRect()
        return box.left >= 0 && box.right <= innerWidth && el.scrollWidth <= el.clientWidth
      }))
      await type.selectOption('income')
      await waitCount(page, 2)
      assert.equal(await rows.first().getAttribute('aria-setsize'), '2')
      await linked.click()
      await waitCount(page, 1)
      await period.click()
      await page.getByRole('button', { name: 'Выбрать даты', exact: true }).click()
      assert.equal(await page.locator('[data-date="2026-10-09"]').getAttribute('data-active'), 'true')
      assert.notEqual(await page.locator('[data-date="2026-10-10"]').getAttribute('data-active'), 'true')
      await page.keyboard.press('Escape')
      await period.click()
      await page.getByRole('button', { name: /^Сегодня:/ }).click()
      assert.equal(await filters.textContent(), 'Фильтры (3)')
      await linked.press('Escape')
      assert.equal(await filters.getAttribute('aria-expanded'), 'false')
      await filters.click()
      assert.equal(await type.inputValue(), 'income')
      assert.equal(await linked.getAttribute('aria-pressed'), 'true')
      await page.getByRole('button', { name: 'Без связи', exact: true }).click()
      await waitCount(page, 0)
      await menu.getByRole('button', { name: 'Сбросить', exact: true }).click()
      await waitCount(page, 4)
      assert.equal(await filters.textContent(), 'Фильтры')
      assert.deepEqual(errors, [])
    })
  }
})

test('финансы сохраняют полный кэш при частичном SSR и ошибке обновления, фильтр использует обновлённые строки', { skip: !browserEnabled }, async (t) => {
  const today = transaction('today', '09', 'Оплата сегодня')
  const tomorrow = transaction('tomorrow', '10', 'Оплата завтра')
  const newTomorrow = transaction('new-tomorrow', '10', 'Новая оплата завтра')
  let requests = 0
  const page = await openPage(t, {
    width: 390,
    props: { transactions: [], transactionsComplete: true },
    reply: async (route) => {
      requests++
      await route.fulfill(requests === 1 ? response([today, tomorrow]) : requests === 2 ? failed : response([today, newTomorrow]))
    },
  })
  await page.getByText('Пока нет ни одной транзакции').waitFor()
  await waitCount(page, 0)
  assert.equal(requests, 0)

  // Новый подтверждённый GET заменяет даже успешно пустой полный список.
  // SSR не имеет времени снимка и не должен перетирать более свежий GET.
  await page.evaluate(() => window.readLedger())
  await page.getByText('Оплата сегодня', { exact: true }).waitFor()
  await waitCount(page, 2)
  await page.evaluate((items) => window.hydrateAgain({ page: 'attention', transactions: items }), [today])
  assert.deepEqual(await page.evaluate(() => window.readCaches().list.map(row => row._id)), ['today', 'tomorrow'])
  assert.equal(await page.getByText('Оплата завтра', { exact: true }).isVisible(), true)
  await page.evaluate(() => window.hydrateAgain({ transactions: [], transactionsComplete: false }))
  assert.deepEqual(await page.evaluate(() => window.readCaches().legacy.map(row => row._id)), ['today', 'tomorrow'])
  await waitCount(page, 2)

  await page.evaluate(() => window.readLedger())
  await page.getByText('Не удалось обновить транзакции. Показаны сохранённые данные.').waitFor()
  await waitCount(page, 2)
  const filters = page.getByRole('button', { name: /^Фильтры транзакций/ })
  await filters.click()
  await page.getByRole('button', { name: /^Период:/ }).click()
  await page.getByRole('button', { name: /^Завтра:/ }).click()
  await waitCount(page, 1)
  await filters.click()
  assert.equal(await page.getByText('Оплата завтра', { exact: true }).isVisible(), true)
  assert.equal(await page.getByText('Оплата сегодня', { exact: true }).count(), 0)

  await page.getByRole('button', { name: 'Повторить', exact: true }).click()
  await page.getByText('Новая оплата завтра', { exact: true }).waitFor()
  await waitCount(page, 1)
  assert.equal(await page.getByText('Оплата завтра', { exact: true }).count(), 0)
  await filters.click()
  await page.getByRole('button', { name: 'Сбросить период' }).click()
  await filters.click()
  await waitCount(page, 2)
  assert.equal(await page.getByText('Оплата сегодня', { exact: true }).isVisible(), true)
  assert.equal(requests, 3) // Полное чтение + ровно два запроса обновления (503 и повтор).

  assert.deepEqual(await page.evaluate(() => window.readCaches().legacy.map(row => row._id)), ['today', 'new-tomorrow'])
  await page.getByText('Новая оплата завтра', { exact: true }).click()
  await page.getByRole('button', { name: 'Изменить операцию', exact: true }).click()
  const editor = page.getByRole('region', { name: 'Редактирование транзакции' })
  await editor.waitFor()
  assert.equal(await editor.getByPlaceholder('Комментарий').inputValue(), newTomorrow.comment)
  assert.equal(await editor.getByPlaceholder('Сумма').inputValue(), String(newTomorrow.amount))
})

test('операции за период, связанный заказ, действия и вид формы на низком экране', { skip: !browserEnabled }, async (t) => {
  const events = [
    { _id: 'work', status: 'active', eventType: 'Свадьба', eventDate: '2026-10-24T11:00:00+07:00', contractSum: 55000, clientId: 'one' },
    { _id: 'next', status: 'draft', eventType: 'Юбилей', eventDate: '2026-10-25T13:00:00+07:00', contractSum: 60000,
      waitDeposit: true, depositExpectedAmount: 12000, depositDueAt: '2026-10-16T13:00:00+07:00', clientId: 'two' },
  ]
  const clients = [{ _id: 'one', firstName: 'Анна', secondName: 'Петрова' }, { _id: 'two', firstName: 'Ирина' }]
  const transactions = [
    { ...transaction('payment', '09', 'Подтверждена предоплата'), category: 'deposit', amount: 15000, clientId: 'one', eventId: 'work', paymentMethod: 'transfer' },
    { ...transaction('travel', '09', 'Такси'), amount: 3500, type: 'expense' },
    { ...transaction('expenses', '08', 'Аренда'), amount: 2000, type: 'expense', eventId: 'next' },
    { ...transaction('tips', '08', 'Чаевые'), amount: 1200, clientId: 'two', eventId: 'next' },
    { ...transaction('income', '07', 'Предоплата'), amount: 22000, clientId: 'two', paymentMethod: 'transfer' },
    { ...transaction('refund', '07', 'Возврат'), amount: 1800, type: 'expense' },
    { ...transaction('promise', '06', 'Аренда оборудования'), amount: 10000, type: 'expense', paymentMethod: 'obligation' },
    { ...transaction('older', '06', 'Ранее'), category: 'deposit', amount: 10000, clientId: 'one', eventId: 'work', date: '2026-09-16T15:00:00+07:00' },
  ]
  for (const width of [320, 390, 1365]) for (const dark of [false, true]) {
    const page = await openPage(t, {
      width, dark, props: { clients, eventPayload: { data: events }, transactions, transactionsComplete: true },
      reply: route => route.fulfill(response(transactions)),
    })
    await waitCount(page, 7)
    const totals = page.getByRole('region', { name: 'Итоги за выбранный период' })
    assert.match(await totals.innerText(), /30\s900 ₽/)
    assert.match(await totals.innerText(), /12\s000 ₽/)
    const day = page.getByRole('heading', { name: /Сегодня/ })
    assert.match(await day.innerText(), /11\s500 ₽/)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
    if (process.env.PERIOD_QA_DIR) {
      await page.screenshot({path: path.join(process.env.PERIOD_QA_DIR, 'ledger-' + width + (dark ? '-dark' : '-light') + '.png')})
    }
    await page.getByRole('button', { name: 'Предыдущий период' }).click()
    await waitCount(page, 1)
    await page.getByRole('button', { name: 'Следующий период' }).click()
    await waitCount(page, 7)
    const book = page.getByRole('region', { name: 'Операции по дате' })
    await book.getByRole('button', { name: /Свадьба/ }).click()
    const detail = width >= 900 ? page.getByRole('complementary', { name: 'Подробности операции' })
      : page.getByRole('region', { name: 'Операция' })
    assert.match(await detail.innerText(), /30\s000 ₽/)
    assert.match(await detail.innerText(), /25\s000 ₽/)
    if (width < 900) {
      assert.match(await detail.innerText(), /Дата операции/)
      assert.match(await detail.innerText(), /Способ оплаты/)
      assert.ok(await detail.getByRole('button', {name:'Изменить операцию'}).isVisible())
      if (process.env.QA_SCREENSHOT_DIR) await page.screenshot({
        path: path.join(process.env.QA_SCREENSHOT_DIR, `payment-details-${width}-${dark ? 'dark' : 'light'}.png`),
      })
    }
    await detail.getByRole('button', { name: 'Открыть', exact: true }).click()
    assert.equal(await page.evaluate(() => window.openedEvent), 'work')
    if (width >= 900) {
      await book.getByRole('button', { name: /Такси/ }).click()
      assert.match(await detail.innerText(), /Такси/)
      await page.getByRole('button', { name: 'Записать расход' }).click()
      await page.setViewportSize({ width: 320, height: 600 })
      const purpose = page.getByRole('button', { name: /^Назначение/ })
      const method = page.getByRole('button', { name: /^Способ оплаты/ })
      await purpose.click()
      assert.equal(await purpose.getAttribute('aria-expanded'), 'true')
      await method.click()
      assert.equal(await purpose.getAttribute('aria-expanded'), 'false')
      assert.equal(await method.getAttribute('aria-expanded'), 'true')
      await page.getByRole('group', { name: 'Способ оплаты' }).getByRole('button').first().click()
      assert.equal(await method.getAttribute('aria-expanded'), 'false')
    } else {
      await detail.getByRole('button', { name: 'Удалить операцию' }).click()
      assert.equal(await page.evaluate(() => window.confirmation), 'Удаление транзакции')
    }
  }
})
