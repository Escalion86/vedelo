const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')

process.env.ESBUILD_MODULE ||= require.resolve('../../mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= require.resolve('playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-payment-parties')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files/Google/Chrome/Application/chrome.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const app = `
  import { createRoot } from 'react-dom/client'
  import { Provider, createStore } from 'jotai'
  import transactionFunc from './layouts/modals/modalsFunc/transactionFunc'
  import { modalsFuncAtom } from '@state/atoms'
  import windowDimensionsAtom from '@state/atoms/windowDimensionsAtom'
  const store = createStore()
  store.set(windowDimensionsAtom, {width: innerWidth, height: innerHeight})
  const params = new URLSearchParams(location.search)
  const editing = params.has('edit')
  const initialTransaction = editing ? {
    _id: 'payment', eventId: 'one', clientId: 'primary', partyClientId: 'historical',
    category: 'other', customPurpose: 'Аренда', comment: 'Исходный комментарий',
    amount: 2500, paymentMethod: 'cash', type: 'income', syncVersion: 4,
  } : null
  const { Children } = transactionFunc({
    eventId: params.get('fixed'),
    transactionId: initialTransaction?._id, initialTransaction,
    initialValues: { amount: 2500, category: 'other' },
  })
  const noop = () => {}
  store.set(modalsFuncAtom, { selectEvents: (_, __, done) => done([window.selectedId]) })
  window.saved = []
  document.body.classList.toggle('theme-dark', params.has('dark'))
  createRoot(document.querySelector('#root')).render(<Provider store={store}>
    <Children closeModal={noop} setOnConfirmFunc={fn => { window.confirmPayment = fn }}
      setOnShowOnCloseConfirmDialog={noop} setDisableConfirm={value => {
        document.querySelector('#save').disabled = value
      }} />
    <button id="save" onClick={() => window.confirmPayment()}>Сохранить</button>
  </Provider>)
`
const mocks = {
  '@state/atoms': 'import {atom} from "jotai"; export const modalsFuncAtom = atom({})',
  '@state/storeHelpers': 'export const setAtomValue = () => {}',
  '@helpers/useWorkItemTerminology': 'export default () => ({labelCapitalized:"Заказ",accusative:"заказ",genitive:"заказа", plural:"заказы", pluralDative:"заказам"})',
  '@helpers/useClientsQuery': `
    const data = [
      {_id:'primary', firstName:'Мария'}, {_id:'other', firstName:'Иван'},
      {_id:'next', firstName:'Фёдор'}, {_id:'historical', firstName:'Анна'},
    ]
    export const useClientsQuery = () => ({data})
    export const useClientRelationsQuery = () => ({})
  `,
  '@helpers/useEventsQuery': `
    const data = [
      {_id:'one', eventType:'Праздник', status:'active', clientId:'primary', otherContacts:[
        {clientId:'other',comment:'Организатор'}, {clientId:'primary'}, {clientId:'other'},
      ]},
      {_id:'two', status:'active', clientId:'next'},
      {_id:'closed', eventType:'Архив', status:'closed', clientId:'primary'},
    ]
    export const useEventsQuery = () => ({data:{data}})
    export const useEventQuery = () => ({})
  `,
  '@helpers/useTransactionsQuery': `
    const mutateAsync = async (item) => { window.saved.push(item.payload || item); return { data: {} } }
    export const useCreateTransactionMutation = () => ({mutateAsync})
    export const useUpdateTransactionMutation = () => ({mutateAsync})
    export const useTransactionsQuery = () => ({data:[]})
  `,
  '@components/ClientPicker': 'export default ({selectedClient})=><span data-client>{selectedClient?.firstName}</span>',
  '@components/EventPicker': `
    export default ({onClear, onSelect}) => {
      const pick = id => { window.selectedId = id; onSelect() }
      return <div>
        <button onClick={() => pick('one')}>Первый заказ</button>
        <button onClick={() => pick('two')}>Второй заказ</button>
        <button onClick={onClear}>Убрать заказ</button>
      </div>
    }
  `,
  '@components/TransactionAllocations': 'export default () => <div>Разделение платежа</div>',
  '@components/PaymentCloseSuggestion': 'export default () => null',
  '@components/DateTimePicker': 'export default () => null',
  '@components/FieldHelp': 'export default () => null',
  'next/image': 'export default () => null',
}

for (const dev of [true, false]) {
  test('Участник и своё назначение, NEXT_PUBLIC_VEDELO_DEV=' + Number(dev), async t => {
    const harness = await startHarness(app, mocks, '', {}, { dev })
    t.after(() => harness.close())
    const page = await harness.browser.newPage({ viewport: { width: 390, height: 844 } })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.setDefaultTimeout(4500)
    const button = name => page.getByRole('button', { name, exact: true })
    const purpose = page.getByRole('textbox', { name: 'Своё назначение' })
    const save = button('Сохранить')
    const last = () => page.evaluate(() => window.saved.at(-1))
    await page.goto(harness.origin + '?fixed=one')
    const linked = page.getByRole('group', {name:'Заказ', exact:true})
    await linked.getByText('Праздник').waitFor()
    await linked.getByText('Без даты').waitFor()
    assert.equal(await button('Убрать заказ').count(), 0)
    if (dev) {
      await page.getByRole('radio', { name: /Иван.*Организатор/ }).check()
      await purpose.fill('Доплата')
    } else assert.equal(await page.getByRole('radio').count(), 0)
    await save.click()
    const fixed = await last()
    assert.equal(fixed.eventId, 'one')
    assert.equal(fixed.clientId, 'primary')
    assert.equal(fixed.partyClientId, dev ? 'other' : undefined)
    assert.equal(fixed.customPurpose, dev ? 'Доплата' : undefined)
    assert.ok(!Object.hasOwn(fixed, 'eventType') && !Object.hasOwn(fixed, 'eventDate'))

    await page.goto(harness.origin + '?fixed=closed&dark')
    await linked.getByText('Архив').waitFor()
    await page.getByText(/Редактирование недоступно/).waitFor()
    assert.equal(await save.isDisabled(), true)
    assert.deepEqual(errors, [])
    await page.goto(harness.origin)
    await button('Первый заказ').click()
    await page.locator('[data-client]').getByText('Мария').waitFor()
    if (!dev) {
      assert.equal(await purpose.count(), 0)
      assert.equal(await page.getByRole('radio').count(), 0)
      await save.click()
      assert.ok(!Object.hasOwn(await last(), 'partyClientId'))
      assert.ok(!Object.hasOwn(await last(), 'customPurpose'))
      return
    }

    await page.getByRole('group', {name:'Кто заплатил'}).waitFor()
    assert.equal(await page.getByRole('radio').count(), 2)
    await page.getByRole('radio', { name: /Иван.*Организатор/ }).check()
    await purpose.fill('  Сверхурочная работа  ')
    await page.getByPlaceholder('Комментарий').fill('Отдельная заметка')
    await save.click()
    const result = await last()
    assert.equal(result.clientId, 'primary')
    assert.equal(result.eventId, 'one')
    assert.equal(result.partyClientId, 'other')
    assert.equal(result.customPurpose, 'Сверхурочная работа')
    assert.equal(result.comment, 'Отдельная заметка')
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))

    await page.goto(harness.origin + '?dark')
    await button('Первый заказ').click()
    await page.getByRole('radio', { name: /Иван/ }).check()
    await button('Второй заказ').click()
    await button('Расход').click()
    await page.getByRole('group', {name:'Кому заплатили'}).waitFor()
    assert.equal(await page.getByRole('radio', {name:/Фёдор/}).isChecked(), true)
    await save.click()
    assert.equal((await last()).partyClientId, null)
    assert.equal((await last()).clientId, 'next')

    await page.goto(harness.origin)
    await purpose.fill('А'.repeat(90))
    assert.equal((await purpose.inputValue()).length, 80)
    await save.click()
    assert.equal((await last()).customPurpose, 'А'.repeat(80))
    assert.equal((await last()).eventId, null)

    await page.setViewportSize({width:1365, height:900})
    await page.goto(harness.origin + '?edit')
    const historical = page.getByRole('radio', { name:/Анна/ })
    assert.equal(await historical.isChecked(), true)
    await page.getByPlaceholder('Комментарий').fill('Описание')
    await save.click()
    assert.equal((await last()).partyClientId, 'historical')
    assert.equal((await last()).customPurpose, 'Аренда')

    await page.goto(harness.origin + '?edit&dark')
    await page.getByRole('radio', {name:/Мария/}).check()
    assert.equal(await save.isDisabled(), true)
    await page.getByRole('checkbox', {name:/Подтверждаю смену/}).check()
    await save.click()
    assert.equal((await last()).partyClientId, null)
    assert.equal((await last()).clientId, 'primary')

    await page.goto(harness.origin + '?edit')
    await page.getByRole('button', {name:/Распределить по нескольким/}).click()
    assert.equal(await page.getByRole('radio').count(), 0)
    assert.equal(await purpose.count(), 0)
    assert.equal(await save.isDisabled(), true)
    await button('Отменить распределение').click()
    assert.equal(await page.getByRole('radio', {name:/Мария/}).isChecked(), true)
    assert.deepEqual(errors, [])
  })
}
