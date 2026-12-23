const assert = require('node:assert/strict')
const test = require('node:test')
const { startHarness } = require('./periodPickerHarness.cjs')

// Настоящие карточки, хуки коллекций и мост Store/QueryClient. Подменены
// только несвязанные действия/индикаторы; каталог и его GC не подменяются.
const contents = `
  import React, {useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import {Provider, createStore} from 'jotai';
  import {QueryClient, QueryClientProvider} from '@tanstack/react-query';
  import {bindQueryStore} from '@state/queryCollectionBridge';
  import servicesAtom from '@state/atoms/servicesAtom';
  import clientEventsFunc from './layouts/modals/modalsFunc/clientEventsFunc';
  const query = new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity}}});
  query.setQueryDefaults(['services'], {gcTime:500});
  const store = createStore();
  bindQueryStore(store, query);
  const client = {_id:'client',firstName:'Клиент'};
  query.setQueryData(['clients',{}],[client]);
  query.setQueryData(['client','client'],client);
  query.setQueryData(['clientRelations','client'], {events:[
    {_id:'a',clientId:'client',status:'active',eventType:'Первый заказ',servicesIds:['service'],eventDate:'2026-03-01'},
    {_id:'b',clientId:'client',status:'draft',eventType:'Заявка',servicesIds:['service']},
    {_id:'empty',clientId:'client',status:'active',eventType:'Без услуг',servicesIds:[]},
    {_id:'missing',clientId:'client',status:'active',eventType:'Удалённая услуга',servicesIds:['missing']}
  ], transactions:[]});
  const seeded = !location.search.includes('cold');
  if(seeded) query.setQueryData(['services',{}],[{_id:'service',title:'Программа'}]);
  const Works = clientEventsFunc('client',{plural:'заказы'}).Children;
  window.catalog = {
    snapshot:()=>({rows:store.get(servicesAtom),cached:query.getQueryData(['services',{}]),observers:query.getQueryCache().find({queryKey:['services',{}],exact:true})?.getObserversCount() ?? 0}),
    refresh:()=>query.invalidateQueries({queryKey:['services']}),
    local:()=>store.set(servicesAtom,[{_id:'service',title:'Локальная программа',_localOnly:true}]),
    clear:()=>query.clear(),
    setEvents:events=>query.setQueryData(['clientRelations','client'],{events,transactions:[]}),
  };
  function App(){const [open,setOpen]=useState(true); window.closeWorks=()=>setOpen(false);
    return <main style={{padding:12}}>{open && <Works/>}</main>}
  createRoot(document.getElementById('root')).render(<Provider store={store}><QueryClientProvider client={query}><App/></QueryClientProvider></Provider>);
`
const mocks = {
  '@state/atoms': "import {atom} from 'jotai'; export const modalsFuncAtom=atom({event:{view(){}}})",
  '@helpers/useWorkItemTerminology': "export default () => ({pluralCapitalized:'Заказы',pluralGenitive:'заказов',accusative:'заказ'})",
  '@helpers/useEventCreateMenu': 'export default () => ({items:[],draftModals:null,createDisabled:true})',
  '@helpers/useEventCalendarSync': 'export default () => ({})',
  '@components/CardButtons': 'export default () => null',
  '@components/ContactsIconsButtons': 'export default () => null',
  '@components/EventProposalStatus': 'export default () => null',
  '@components/EventClientReviewStatus': 'export default () => null',
  '@components/EventCalendarSyncIndicator': 'export default () => null',
}

async function open(harness, cold = false) {
  const page = await harness.browser.newPage({ viewport: { width: 390, height: 900 }, timezoneId: 'Asia/Krasnoyarsk' })
  page.setDefaultTimeout(5000)
  const errors = []
  page.on('pageerror', (error) => errors.push(error.message))
  let requests = 0
  let fail = false
  let release
  let waiting = cold ? new Promise((resolve) => { release = resolve }) : null
  await page.route('**/api/services', async (route) => {
    requests++
    if (waiting) await waiting
    await route.fulfill(fail
      ? { status: 503, json: { error: 'Сбой фикстуры' } }
      : { json: { success: true, data: [{ _id: 'service', title: 'Новая программа' }] } })
  })
  await page.goto(harness.origin + (cold ? '?cold' : ''))
  await page.getByRole('button', { name: /Первый заказ/ }).waitFor()
  return { page, errors, requests: () => requests, fail: (value) => { fail = value }, release: () => { waiting = null; release?.() } }
}

const serviceTexts = (page) => page.locator('.event-card-shell').filter({ has: page.getByRole('button', { name: /Первый заказ/ }) })

test('Открытое окно удерживает единый каталог после GC, обновляет названия и освобождает подписку', { timeout: 90000 }, async () => {
  const harness = await startHarness(contents, mocks)
  try {
    const state = await open(harness)
    const { page } = state
    await page.setViewportSize({ width: 1365, height: 900 })
    assert.equal(await page.evaluate(() => window.catalog.snapshot().rows[0]?.title), 'Программа')
    await page.waitForTimeout(1200) // Больше двух gcTime; атом сам Query не удерживает.
    const snapshot = await page.evaluate(() => window.catalog.snapshot())
    assert.ok(snapshot.cached, 'GC удалил каталог при открытом окне')
    assert.equal(snapshot.observers, 1, 'Нужна одна подписка на окно, не на карточку')
    assert.equal(state.requests(), 0, 'Свежий каталог не нужно запрашивать повторно')
    await serviceTexts(page).getByText('Программа', { exact: true }).last().waitFor()
    await page.evaluate(() => window.catalog.refresh())
    await serviceTexts(page).getByText('Новая программа', { exact: true }).last().waitFor()
    assert.equal(state.requests(), 1)
    state.fail(true)
    await page.evaluate(() => window.catalog.refresh())
    await page.getByRole('alert').getByText(/Не удалось.*услуги/).waitFor()
    assert.equal(await page.getByRole('alert').count(), 1)
    await serviceTexts(page).getByText('Новая программа', { exact: true }).last().waitFor()
    state.fail(false)
    await page.getByRole('button', { name: 'Повторить загрузку услуг' }).click()
    await page.getByRole('alert').waitFor({ state: 'hidden' })
    await page.evaluate(() => window.catalog.local())
    await serviceTexts(page).getByText('Локальная программа', { exact: true }).last().waitFor()
    await page.evaluate(() => window.catalog.refresh())
    await serviceTexts(page).getByText('Локальная программа', { exact: true }).last().waitFor()
    await page.evaluate(() => window.closeWorks())
    await page.waitForTimeout(1200)
    assert.equal(await page.evaluate(() => window.catalog.snapshot().cached), undefined)
    await page.evaluate(() => window.catalog.clear())
    assert.deepEqual(await page.evaluate(() => window.catalog.snapshot().rows), [])
    assert.deepEqual(state.errors, [])
  } finally { await harness.close() }
})

test('Первое чтение и ошибка каталога не скрывают карточки и не выдают отсутствие услуги', { timeout: 90000 }, async () => {
  const harness = await startHarness(contents, mocks)
  let state
  try {
    state = await open(harness, true)
    const { page } = state
    await serviceTexts(page).getByText('Загружаем услуги…', { exact: true }).waitFor()
    assert.equal(await page.getByText('Услуга не указана', { exact: true }).count(), 1)
    state.fail(true)
    state.release()
    await page.getByRole('alert').getByText(/Не удалось.*услуги/).waitFor()
    await serviceTexts(page).getByText('Услуги недоступны', { exact: true }).waitFor()
    assert.equal(await page.getByRole('button', { name: /Первый заказ/ }).count(), 1)
    assert.equal(await page.getByText('Услуга не указана', { exact: true }).count(), 1)
    state.fail(false)
    await page.getByRole('button', { name: 'Повторить загрузку услуг' }).click()
    await serviceTexts(page).getByText('Новая программа', { exact: true }).last().waitFor({ state: 'attached' })
    await page.getByText('Услуги не найдены', { exact: true }).waitFor()
    assert.equal(state.requests(), 2)
    assert.deepEqual(state.errors, [])
  } finally { state?.release(); await harness.close() }
})

test('Годы независимы в обоих разделах, дата локальная, порядок внутри года сохранён', { timeout: 90000 }, async () => {
  const harness = await startHarness(contents, mocks)
  try {
    const { page, errors } = await open(harness)
    await page.evaluate(() => window.catalog.setEvents([
      ...['active', 'draft'].flatMap(status => [
        {suffix:'старый',eventDate:'2024-01-01'},
        {suffix:'первый',eventDate:'2025-12-31T20:00:00Z'},
        {suffix:'битый',eventDate:'не дата',dateEnd:'2030-01-01'},
        {suffix:'второй',dateEnd:'2026-02-01'},
        {suffix:'пустой'},
      ].map(({suffix,...dates})=>({
        _id:status+suffix,status,clientId:'client',servicesIds:[],
        eventType:status+' '+suffix,...dates,
      })))
    ]))
    for (const [width, dark] of [[390, false], [390, true], [1365, false], [1365, true]]) {
      await page.setViewportSize({ width, height: 900 })
      await page.evaluate(dark => document.body.classList.toggle('theme-dark', dark), dark)
      await page.getByRole('heading', { name: '2024', level: 4 }).first().waitFor()
      const groups = await page.locator('h4').evaluateAll(headings => headings.map(h => ({
        year:h.textContent,
        rows:[...h.parentElement.querySelectorAll('[data-card-open]')].map(button=>button.textContent),
        line:getComputedStyle(h,'::after').borderTopWidth,
      })))
      assert.deepEqual(groups, ['draft','active'].flatMap(status => [
        {year:'2026',rows:[status+' первый',status+' второй'],line:'1px'},
        {year:'2024',rows:[status+' старый'],line:'1px'},
        {year:'Без даты',rows:[status+' битый',status+' пустой'],line:'1px'},
      ]))
      assert.equal(await page.getByText('Всего: 5', { exact: true }).count(), 2)
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
    }
    assert.deepEqual(errors, [])
  } finally { await harness.close() }
})

test('Локальная услуга сохраняется при холодном чтении, его сбое и повторе', { timeout: 90000 }, async () => {
  const harness = await startHarness(contents, mocks)
  let state
  try {
    state = await open(harness, true)
    const { page } = state
    await page.waitForFunction(() => window.catalog.snapshot().observers === 1)
    assert.equal(state.requests(), 1)
    assert.equal(await page.evaluate(() => window.catalog.snapshot().cached), undefined)
    await page.evaluate(() => window.catalog.local())
    const local = serviceTexts(page).getByText('Локальная программа', { exact: true }).last()
    await local.waitFor({ state: 'attached' })
    assert.equal(await page.evaluate(() => window.catalog.snapshot().cached), undefined,
      'Локальная правка не должна превращаться в полный серверный каталог')
    state.fail(true)
    state.release()
    await page.getByRole('alert').getByText(/Не удалось.*услуги/).waitFor()
    await local.waitFor({ state: 'attached' })
    assert.deepEqual(await page.evaluate(() => window.catalog.snapshot().rows),
      [{ _id: 'service', title: 'Локальная программа', _localOnly: true }])
    assert.equal(await page.evaluate(() => window.catalog.snapshot().cached), undefined)
    state.fail(false)
    await page.getByRole('button', { name: 'Повторить загрузку услуг' }).click()
    await page.getByRole('alert').waitFor({ state: 'hidden' })
    await page.waitForFunction(() => window.catalog.snapshot().cached?.[0]?.title === 'Новая программа')
    await local.waitFor({ state: 'attached' })
    assert.equal(await page.evaluate(() => window.catalog.snapshot().rows[0]?.title), 'Локальная программа')
    assert.equal(state.requests(), 2)
    assert.deepEqual(state.errors, [])
  } finally { state?.release(); await harness.close() }
})

// Одинаковые ID намеренно выявляют смешивание кэшей. Граница, модалка,
// Store, QueryClient, хук каталога и карточки — настоящие.
const boundaryContents = `
  import React,{useState} from 'react';
  import {createRoot} from 'react-dom/client';
  import {useStore} from 'jotai';
  import {useQueryClient} from '@tanstack/react-query';
  import CabinetStateBoundary from './components/CabinetStateBoundary';
  import Modal from './layouts/modals/Modal';
  import clientEventsFunc from './layouts/modals/modalsFunc/clientEventsFunc';
  import servicesAtom from '@state/atoms/servicesAtom';
  const client={_id:'client',firstName:'Клиент'};
  const Works=clientEventsFunc('client',{plural:'заказы'}).Children;
  function Workspace({owner}){
    const store=useStore(), query=useQueryClient();
    const [ready]=useState(()=>{
      query.setQueryDefaults(['services'],{retry:false});
      query.setQueryData(['client','client'],client);
      query.setQueryData(['clientRelations','client'],{events:[{
        _id:'a',clientId:'client',status:'active',eventType:'Первый заказ',servicesIds:['service'],eventDate:'2026-03-01'
      }],transactions:[]});
      return true;
    });
    window.boundary={owner,query,store,
      snapshot:()=>({rows:store.get(servicesAtom),cached:query.getQueryData(['services',{}]),
        changes:query.getQueryData(['localChanges','services'])}),
      local:()=>store.set(servicesAtom,[{_id:'service',title:'Правка старого кабинета',_localOnly:true}]),
      refresh:()=>query.invalidateQueries({queryKey:['services']})};
    return ready && <Modal id="works" title="Работы клиента" Children={Works} declineButtonShow={false}/>;
  }
  function App(){
    const [owner,setOwner]=useState('old');
    window.switchCabinet=()=>setOwner('new');
    return <CabinetStateBoundary initial={{page:'clients',loggedUser:{_id:'user',tenantId:owner,role:'admin'},
      clients:[client],servicesComplete:true,services:[{_id:'service',title:owner==='old'?'Старый каталог':'Новый кабинет'}]}}>
      <Workspace owner={owner}/>
    </CabinetStateBoundary>;
  }
  createRoot(document.getElementById('root')).render(<App/>);
`

test('Смена кабинета с открытым окном: запоздалый GET не возвращает старые названия и правки', { timeout: 90000 }, async () => {
  const harness = await startHarness(boundaryContents, {
    ...mocks,
    'next/navigation': 'export const useRouter=()=>({refresh(){}})',
  })
  let release
  const gate = new Promise(resolve => { release = resolve })
  try {
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 900 } })
    page.setDefaultTimeout(10000)
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    let requests = 0
    await page.route('**/api/services', async route => {
      requests++
      await gate
      await route.fulfill({ json: { success: true, data: [{ _id: 'service', title: 'Запоздалый старый каталог' }] } })
    })
    await page.goto(harness.origin)
    const dialog = page.getByRole('dialog', { name: 'Работы клиента', exact: true })
    await serviceTexts(page).getByText('Старый каталог', { exact: true }).last().waitFor({ state: 'attached' })
    await page.evaluate(() => {
      window.boundary.local()
      window.oldBoundary = window.boundary
      void window.boundary.refresh()
    })
    await serviceTexts(page).getByText('Правка старого кабинета', { exact: true }).last().waitFor({ state: 'attached' })
    await page.waitForFunction(() => window.oldBoundary.query.isFetching({ queryKey: ['services'] }) === 1)
    await page.evaluate(() => window.switchCabinet())
    await serviceTexts(page).getByText('Новый кабинет', { exact: true }).last().waitFor({ state: 'attached' })
    await page.waitForFunction(() => window.boundary.owner === 'new' && window.oldBoundary.query.getQueryCache().getAll().length === 0)
    const expected = { rows: [{ _id: 'service', title: 'Новый кабинет' }], cached: [{ _id: 'service', title: 'Новый кабинет' }], changes: undefined }
    assert.deepEqual(await page.evaluate(() => window.boundary.snapshot()), expected)
    assert.equal(await page.evaluate(() => window.boundary.store !== window.oldBoundary.store && window.boundary.query !== window.oldBoundary.query), true)
    const response = page.waitForResponse('**/api/services')
    release()
    const oldResponse = await response
    await oldResponse.finished()
    assert.equal((await oldResponse.json()).data[0].title, 'Запоздалый старый каталог')
    await page.waitForTimeout(500)
    assert.deepEqual(await page.evaluate(() => window.boundary.snapshot()), expected)
    assert.deepEqual(await page.evaluate(() => window.oldBoundary.snapshot().rows), [])
    assert.equal(await page.evaluate(() => window.oldBoundary.query.getQueryCache().getAll().length), 0)
    assert.equal(await dialog.getByText(/Старый каталог|Правка старого кабинета|Запоздалый старый каталог/).count(), 0)
    await serviceTexts(page).getByText('Новый кабинет', { exact: true }).last().waitFor({ state: 'attached' })
    assert.equal(requests, 1)
    assert.deepEqual(errors, [])
  } finally { release(); await harness.close() }
})
