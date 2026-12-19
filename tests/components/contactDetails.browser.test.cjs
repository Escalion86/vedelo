const assert = require('node:assert/strict')
const path = require('node:path')
const test = require('node:test')
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
  import { createRoot } from 'react-dom/client'
  import { createStore, Provider } from 'jotai'
  import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
  import { modalsFuncAtom } from '@state/atoms'
  import groups from '@state/atoms/serviceGroupsAtom'
  import services from '@state/atoms/servicesAtom'
  import addModal from '@state/selectors/addModalSelector'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import select from './layouts/modals/modalsFunc/clientSelectFunc'
  import merge from './layouts/modals/modalsFunc/clientContactMergeFunc'
  import chat from './layouts/modals/modalsFunc/clientMessengerFunc'
  import view from './layouts/modals/modalsFunc/serviceViewFunc'
  const store = createStore()
  store.set(services,[{_id:'s', groupId:'g', price:1200, duration:90, title:'Моя услуга', description:'Тестовое описание'}])
  store.set(groups,[{_id:'g', title:'Консультации'}])
  store.set(modalsFuncAtom, {service:{edit:id=>window.edit=id},client:{view:id=>window.view=id}})
  const dialogs = {
    select: select(id=>window.picked=id,'Выбор контакта',{clientTypes:['colleague'],createClient:(_,options)=>window.initial=options.initialPhone}),
    merge: merge('a'), chat: chat('a'), service: view('s'),
  }
  store.set(addModal, dialogs[location.pathname.slice(1)])
  createRoot(document.querySelector('#root')).render(<Provider store={store}>
    <QueryClientProvider client={new QueryClient()}><ModalsPortal/></QueryClientProvider>
  </Provider>)
`
const empty = 'export default () => null'
const mocks = {
  'next/navigation': 'export const useRouter = () => ({refresh(){}})',
  '@state/atoms': `import {atom} from 'jotai'
    export {default as modalsAtom} from '@state/atoms/modalsAtom'
    export const modalsFuncAtom=atom({})`,
  '@helpers/useClientsQuery': `
    const data=[{_id:'a',firstName:'Первый',phone:79000000000},{_id:'b',firstName:'Второй',phone:79000000001,clientType:'colleague'}]
    export const useClientsQuery=()=>({data})
    export const useClientQuery=id=>({data:data.find(c=>c._id===id)})`,
  '@helpers/useSnackbar':
    'const api={success(){},error:msg=>window.error=msg}; export default ()=>api',
  '@components/CardButtons': empty,
  '@components/ImageGallery': empty,
  '@components/AudioPlayer': empty,
  '@components/ContactsIconsButtons': empty,
  '@components/NovofonCallButton': empty,
}

test(
  'Контакты · выбор коллеги, направление объединения, каналы ответа и карточка услуги',
  { timeout: 240000 },
  async () => {
    process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
    process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
    if (process.platform === 'win32')
      process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||=
        'C:/Program Files/Google/Chrome/Application/chrome.exe'
    const harness = await startHarness(entry, mocks)
    try {
      for (const [width, dark] of [
        [320, true],
        [390, false],
        [1365, true],
      ]) {
        const page = await harness.browser.newPage({
          viewport: { width, height: 810 },
        })
        const errors = []
        const posts = []
        page.setDefaultTimeout(5000)
        page.on('pageerror', (err) => errors.push(err.message))
        page.on('console', (msg) => {
          if (msg.type() === 'error') errors.push(msg.text())
        })
        await page.addInitScript(
          (dark) =>
            document.addEventListener('DOMContentLoaded', () =>
              document.body.classList.toggle('theme-dark', dark)
            ),
          dark
        )
        await page.route('**/api/**', (route) => {
          const request = route.request()
          const url = new URL(request.url())
          if (request.method() === 'POST')
            posts.push([url.pathname, request.postDataJSON()])
          const data = url.pathname.endsWith('/merge')
            ? {
                targetPreview: { events: 2, total: 2 },
                duplicatePreview: { events: 1, total: 1 },
                recommendedTargetClientId: 'a',
              }
            : {
                conversations: [
                  { provider: 'vk', _id: 'v', title: 'Второй диалог' },
                  { provider: 'telegram', _id: 't', canReply: false },
                ],
                messages: [
                  { _id: 'm', provider: 'vk', text: 'Пример сообщения' },
                ],
              }
          return route.fulfill({ json: { success: true, data } })
        })
        const button = (name) => page.getByRole('button', { name })
        const checkWidth = async () => {
          assert.equal(
            await page.evaluate(
              () =>
                document.documentElement.scrollWidth <= innerWidth &&
                [...document.querySelectorAll('.cabinet-dialog')].every(
                  (el) => el.scrollWidth <= el.clientWidth + 1
                )
            ),
            true
          )
          assert.equal(await page.evaluate(() => window.error), undefined)
        }
        try {
          await page.goto(harness.origin + '/select')
          await page.getByPlaceholder('Имя или телефон').fill('9000000001')
          assert.equal(await button(/Первый/).count(), 0)
          await button('Создать нового коллегу').click()
          assert.equal(await page.evaluate(() => window.initial), 79000000001)
          await checkWidth()
          await button(/Второй/).click()
          assert.equal(await page.evaluate(() => window.picked), 'b')
          await page.goto(harness.origin + '/merge')
          const confirm = button('Объединить в указанном направлении')
          await button(/Второй/).click()
          assert.equal(await confirm.isDisabled(), true)
          await button('Проверить связи').click()
          await button('Поменять направление').click()
          await page.getByText('Будет перенесено записей · 2').waitFor()
          await checkWidth()
          await button('Переписки').click()
          await page.getByText('Второй диалог').waitFor()
          await button('Объединение').click()
          await Promise.all([
            page.waitForResponse('**/api/clients/b/merge'),
            confirm.click(),
          ])
          assert.deepEqual(posts.shift(), [
            '/api/clients/b/merge',
            { duplicateClientId: 'a' },
          ])
          await page.goto(harness.origin + '/chat')
          await page.getByText('Пример сообщения').waitFor()
          const channel = page.getByRole('combobox', { name: 'Ответить через' })
          await channel.selectOption('telegram:t')
          assert.equal(await channel.inputValue(), 'telegram:t')
          assert.equal(await button('Отправить').isDisabled(), true)
          await checkWidth()
          await channel.selectOption('vk:v')
          await page.getByPlaceholder('Написать клиенту').fill('Тест')
          await button('Отправить').click()
          await page.waitForFunction(
            () => document.querySelector('textarea').value === ''
          )
          assert.deepEqual(posts.shift(), [
            '/api/clients/a/messenger',
            { provider: 'vk', conversationId: 'v', text: 'Тест' },
          ])
          await page.goto(harness.origin + '/service')
          await page.getByText('Консультации').waitFor()
          await page.getByText('1 200 ₽').waitFor()
          await page.getByText('Тестовое описание').waitFor()
          await checkWidth()
          await button('Изменить').click()
          assert.equal(await page.evaluate(() => window.edit), 's')
          assert.deepEqual(errors, [])
        } finally {
          await page.close()
        }
      }
    } finally {
      await harness.close()
    }
  }
)
