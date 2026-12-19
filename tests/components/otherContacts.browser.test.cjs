const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(require('node:os').tmpdir(), 'vedelo-other-contacts')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

// Настоящая форма заказа и стек модальных окон. Данные и запись заказа локальные.
const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import { DEFAULT_EVENT } from '@helpers/constants'
  import { queryKeys } from '@helpers/queryKeys'
  import { modalsFuncAtom } from '@state/atoms'
  import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
  import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
  import loggedUserAtom from '@state/atoms/loggedUserAtom'
  import addModalSelector from '@state/selectors/addModalSelector'
  import ModalsPortal from '@layouts/modals/ModalsPortal'
  import confirmFunc from '@layouts/modals/confirmFunc'
  import eventFunc from '@layouts/modals/modalsFunc/eventFunc'
  import clientSelectFunc from '@layouts/modals/modalsFunc/clientSelectFunc'

  const store = createStore()
  const client = new QueryClient({defaultOptions:{queries:{retry:false,staleTime:Infinity,enabled:false}}})
  const closed = location.search === '?closed'
  const order = {...DEFAULT_EVENT, _id:'order', clientId:'main', eventType:'Свадьба',
    eventDate:'2099-12-24T11:00:00Z', dateEnd:'2099-12-24T13:00:00Z',
    description:'Встреча в фойе', calendarImportChecked:true}
  if (closed) Object.assign(order, {
    status:'closed', otherContacts:[{clientId:'first',comment:'Координатор'}],
  })
  client.setQueryData(queryKeys.event(order._id), order)
  client.setQueryData(queryKeys.clients(), [
    {_id:'main',firstName:'Ирина',secondName:'Орлова'},
    {_id:'first',firstName:'Ольга',secondName:'Морозова'},
    {_id:'next',firstName:'Марина',secondName:'Соколова'},
    {_id:'phone',phone:79001234561},
  ])
  client.setQueryData(queryKeys.services(), [])
  client.setQueryData(queryKeys.eventTransactions(order._id), [])
  store.set(loggedUserAtom,{_id:'user',role:'user',createdAt:'2026-10-01T10:00:00Z'})
  store.set(siteSettingsAtom,{custom:{eventFormVariant:'compact',primaryEntityTerminology:'orders'}})
  window.saved = []
  store.set(itemsFuncAtom,{event:{set:async row=>{window.saved.push(row);return row}}})
  const add = props => store.set(addModalSelector,props)
  store.set(modalsFuncAtom,{
    add, custom:add, confirm:props=>add(confirmFunc(props)),
    client:{select:(...args)=>add(clientSelectFunc(...args))},
  })
  if (innerWidth===320) document.body.classList.add('theme-dark')
  add(eventFunc(order._id))
  createRoot(document.querySelector('#root')).render(
    <Provider store={store}><QueryClientProvider client={client}><ModalsPortal/></QueryClientProvider></Provider>
  )
`
const mocks = {
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom = atom({})`,
  '@helpers/useSnackbar': 'export default () => ({success(){},error:message=>{throw Error(message)}})',
  '@helpers/tariffAccess': 'export const getUserTariffAccess = () => ({})',
  'next/navigation': 'export const useRouter = () => ({refresh(){}})',
  'next/image': 'export default () => null',
}

test('Дополнительные контакты меняются только после подтверждения и сохраняются в заказе', {timeout: 180000}, async t => {
  const harness = await startHarness(entry, mocks)
  t.after(() => harness.close())
  for (const width of [320, 390, 1365]) {
    const mobile = width < 600
    const page = await harness.browser.newPage({
      viewport:{width, height:width === 320 ? 640 : 844}, hasTouch:mobile, reducedMotion:'reduce',
    })
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    page.on('console', message => { if (message.type() === 'error') errors.push(message.text()) })
    page.setDefaultTimeout(7500)
    await page.route('**/api/**', route => route.fulfill({json:{success:true, data:[]}}))
    await page.goto(harness.origin + '/cabinet/eventsUpcoming')
    const press = locator => mobile ? locator.tap() : locator.click()
    const dialog = page.locator('.cabinet-dialog[aria-modal="true"]')
    const button = name => dialog.getByRole('button', {name, exact:typeof name === 'string'})
    const add = button('Добавить контакт')
    const search = dialog.getByRole('textbox', {name:'Поиск клиента'})
    const role = dialog.getByRole('textbox', {name:'Кем является'})
    const block = page.locator('.compact-client-block')
    const rows = block.locator('[data-extra-contact-row]')
    const actions = page.locator('button[aria-label^="Действия контакта"]')
    const choose = async (term, name) => {
      await search.fill(term)
      await press(button(name))
      await role.waitFor()
    }
    const edit = async () => {
      await press(actions.first())
      await press(page.getByText('Редактировать', {exact:true}))
      await role.waitFor()
    }

    assert.equal(await add.innerText(), 'Дополнительный контакт')
    await press(add)
    await search.waitFor()
    assert.equal(await button(/Ирина Орлова/).count(), 0)
    assert.equal(await actions.count(), 0)
    await page.evaluate(() => history.back())
    await add.waitFor()
    assert.equal(await actions.count(), 0)

    await press(add)
    await choose('Морозова', /Ольга Морозова/)
    assert.match(await dialog.innerText(), /Ольга Морозова/)
    assert.equal(await dialog.locator('input:visible, textarea:visible').count(), 1)
    assert.equal(await actions.count(), 0)
    if (width === 390) await page.evaluate(() => history.back())
    else await press(button('Отмена'))
    await add.waitFor()
    assert.equal(await actions.count(), 0)

    await press(add)
    await choose('Морозова', /Ольга Морозова/)
    await role.fill('Координатор')
    await press(button('Добавить'))
    await actions.first().waitFor()
    await add.waitFor()
    assert.match(await block.innerText(), /Ольга Морозова/)
    assert.match(await block.innerText(), /Координатор/)
    assert.equal(await role.count(), 0)

    await edit()
    assert.equal(await role.inputValue(), 'Координатор')
    await role.fill('Черновик')
    await press(button('Отмена'))
    await add.waitFor()
    assert.doesNotMatch(await block.innerText(), /Черновик/)
    await edit()
    assert.equal(await role.inputValue(), 'Координатор')
    await press(button(/^Выбрать (клиента|контакт)/))
    await choose('Соколова', /Марина Соколова/)
    await role.fill('Сестра невесты')
    await press(button('Сохранить'))
    await add.waitFor()
    assert.match(await block.innerText(), /Марина Соколова/)
    assert.doesNotMatch(await block.innerText(), /Ольга Морозова/)

    await press(add)
    await search.waitFor()
    assert.equal(await button(/Марина Соколова/).count(), 0)
    await choose('1234561', /Без имени/)
    assert.equal(await role.inputValue(), '')
    await press(button('Добавить'))
    await actions.nth(1).waitFor()
    await add.waitFor()
    assert.equal((await rows.nth(1).innerText()).replace(/\D/g,''), '79001234561')
    assert.doesNotMatch(await rows.nth(1).innerText(), /Без имени|Кем является/)
    assert.match(await block.innerText(), /Сестра невесты/)
    assert.equal(await block.evaluate(el => el.scrollWidth > el.clientWidth + 1), false)
    assert.equal(await page.evaluate(() => window.saved.length), 0)

    const expected = [{clientId:'next', comment:'Сестра невесты'}, {clientId:'phone', comment:''}]
    if (width === 320) {
      await press(actions.first())
      await press(page.getByText('Удалить', {exact:true}))
      await actions.nth(1).waitFor({state:'detached'})
      assert.doesNotMatch(await block.innerText(), /Марина Соколова/)
      expected.shift()
    }
    await press(button('Сохранить'))
    await page.waitForFunction(() => window.saved.length > 0)
    const [order] = await page.evaluate(() => window.saved)
    assert.deepEqual(order.otherContacts, expected)
    assert.equal(order.clientId, 'main')
    assert.equal(order.description, 'Встреча в фойе')
    if (width === 390) {
      await page.goto(harness.origin + '/cabinet/eventsUpcoming?closed')
      await block.getByText('Координатор', {exact:true}).waitFor()
      assert.equal(await actions.and(page.locator(':enabled')).count(), 0)
      assert.equal(await block.getByRole('button', {name:/Дополнительный контакт|Добавить контакт/,disabled:false}).count(), 0)
    }
    assert.deepEqual(errors, [])
    await page.close()
  }
})
