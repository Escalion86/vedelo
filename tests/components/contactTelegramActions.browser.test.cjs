const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { startHarness } = require('./periodPickerHarness.cjs')

// Настоящие кнопки контактов и стек диалогов. Проверяем адрес, передаваемый
// операционной системе, а не доступность внешнего мессенджера.
const entry = `
  import {createRoot} from 'react-dom/client'
  import {createStore,Provider} from 'jotai'
  import {modalsFuncAtom} from '@state/atoms'
  import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
  import addModal from '@state/selectors/addModalSelector'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import Contacts from './components/ContactsIconsButtons'
  const store=createStore()
  window.opened=[]; window.copied=[]; window.saved=[]
  window.open=url=>{window.opened.push(url);return null}
  Object.defineProperty(navigator,'clipboard',{value:{writeText: async value=>window.copied.push(value)}})
  store.set(modalsFuncAtom,{custom:props=>store.set(addModal,props)})
  store.set(itemsFuncAtom,{client:{set:async value=>{
    window.saved.push(value)
    if(value.telegramPhone)await new Promise(resolve=>{window.finish=resolve})
    return value
  }}})
  const rows=[{telegram:'test_contact'},{telegramPhone:'70000000001'},{phone:'70000000002'}]
  createRoot(document.querySelector('#root')).render(<Provider store={store}>
    {rows.map((row,i)=><Contacts key={i} user={{_id:'contact-'+i,...row}} showChat compactButtons cabinetIcons forceWhatsApp={false} forceMax={false}/>)}
    <ModalsPortal/>
  </Provider>)`
const empty = 'export default ()=>null'
const mocks = {
  '@state/atoms': `import {atom} from 'jotai';export const modalsFuncAtom=atom({});export {default as modalsAtom} from '@state/atoms/modalsAtom'`,
  '@state/atoms/itemsFuncAtom': `import {atom} from 'jotai';export default atom({})`,
  'next/navigation': 'export const useRouter=()=>({refresh(){}})',
  '@components/Tooltip': 'export default ({children})=>children',
  '@helpers/useSnackbar': 'export default ()=>({success(){},warning(){}})',
  '@components/NovofonCallButton': empty,
  '@components/ClientChatButton': empty,
}

let harness
test.before(async () => {
  process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
  process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
  harness = await startHarness(entry, mocks)
})
test.after(async () => harness?.close())

async function open(t) {
  const page = await harness.browser.newPage({
    viewport: { width: 390, height: 810 },
  })
  page.setDefaultTimeout(5000)
  const problems = []
  page.on('pageerror', (err) => problems.push(err.message))
  await page.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === harness.origin)
      return route.continue()
    problems.push('Внешний запрос')
    return route.abort()
  })
  t.after(async () => {
    await page.close()
    assert.deepEqual(problems, [])
  })
  await page.goto(harness.origin)
  return {
    page,
    button: (name) => page.getByRole('button', { name, exact: true }),
  }
}

test('Телеграм: обычный клик открывает приложение, удержание только копирует ссылку', async (t) => {
  const { page, button } = await open(t)
  const byName = button('@test_contact')
  await byName.click({ delay: 620 })
  assert.deepEqual(await page.evaluate(() => window.copied), [
    'https://t.me/test_contact',
  ])
  assert.deepEqual(await page.evaluate(() => window.opened), [])
  await byName.click()
  await button('+70000000001').click()
  await button('+70000000002').click()
  assert.deepEqual(await page.evaluate(() => window.opened), [
    'tg://resolve?domain=test_contact',
    'tg://resolve?phone=70000000001',
    'tg://resolve?phone=70000000002',
  ])
  assert.deepEqual(await page.evaluate(() => window.copied), [
    'https://t.me/test_contact',
  ])
})

test('Телеграм: закрытие не означает отказ, при сохранении нельзя закрыть окно или повторить запись', async (t) => {
  const { page, button } = await open(t)
  const dialog = page.getByRole('dialog', { name: 'Контакт в Telegram' })
  const ask = async () => {
    await button('+70000000002').click()
    await dialog.waitFor()
  }
  const closed = () => dialog.waitFor({ state: 'detached' })
  const saved = () => page.evaluate(() => window.saved)
  for (const name of ['Закрыть окно', 'Не знаю', 'Escape']) {
    await ask()
    if (name === 'Escape') await page.keyboard.press('Escape')
    else await button(name).click()
    await closed()
    assert.deepEqual(await saved(), [])
  }
  await ask()
  await button('Да и сделай основным').click()
  await page.waitForFunction(() => typeof window.finish === 'function')
  for (const name of ['Закрыть окно', 'Нет', 'Не знаю', 'Да и сделай основным'])
    assert.ok(await button(name).isDisabled(), name)
  await page.keyboard.press('Escape')
  assert.ok(await dialog.isVisible())
  assert.deepEqual(await saved(), [
    {
      _id: 'contact-2',
      telegramPhone: '70000000002',
      telegramPhoneUnavailable: false,
      preferredContactChannel: 'telegram',
      preferredContactChannelOther: '',
    },
  ])
  await page.evaluate(() => window.finish())
  await closed()
  assert.equal((await saved()).length, 1)
  await ask()
  await button('Нет').click()
  await closed()
  assert.deepEqual((await saved())[1], {
    _id: 'contact-2',
    telegramPhoneUnavailable: true,
  })
})
