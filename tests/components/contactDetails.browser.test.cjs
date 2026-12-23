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
  import { bindQueryStore } from '@state/queryCollectionBridge'
  import addModal from '@state/selectors/addModalSelector'
  import ModalsPortal from './layouts/modals/ModalsPortal'
  import select from './layouts/modals/modalsFunc/clientSelectFunc'
  import merge from './layouts/modals/modalsFunc/clientContactMergeFunc'
  import chat from './layouts/modals/modalsFunc/clientMessengerFunc'
  import view from './layouts/modals/modalsFunc/serviceViewFunc'
  const store = createStore(), cache = new QueryClient()
  bindQueryStore(store, cache)
  store.set(services,[{_id:'s', groupId:'g', price:1200, duration:90, title:'Моя услуга', description:'Тестовое описание'}])
  store.set(groups,[{_id:'g', title:'Консультации'}])
  store.set(modalsFuncAtom, {service:{edit:id=>window.edit=id},client:{view:id=>window.view=id}})
  const dialogs = {
    select: select(id=>window.picked=id,'Выбор контакта',{clientTypes:['colleague'],createClient:(_,options)=>window.initial=options.initialPhone}),
    merge: merge('a'), chat: chat('a'), service: view('s'),
  }
  store.set(addModal, dialogs[location.pathname.slice(1)])
  createRoot(document.querySelector('#root')).render(<Provider store={store}>
    <QueryClientProvider client={cache}><ModalsPortal/></QueryClientProvider>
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
  '@components/ContactsIconsButtons': 'export const ContactCallButton=()=>null; export default ()=>null',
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
                  { _id: 'm', provider: 'vk', conversationId: 'v', text: 'Пример сообщения' },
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
          const channel = page.getByRole('combobox', { name: 'Канал ответа' })
          await channel.click()
          await page.getByRole('option', { name:'Телеграм' }).click()
          assert.equal(await channel.innerText(), 'Телеграм')
          assert.equal(await button('Отправить').isDisabled(), true)
          await checkWidth()
          await channel.click()
          await page.getByRole('option', { name:'ВКонтакте' }).click()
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

test(
  'Диалог: ошибка, скрытая вкладка, видимая часть истории, повтор ответа и ранняя страница',
  { timeout: 90000 },
  async () => {
    const { capture } = require('./periodPickerHarness.cjs')
    const harness = await startHarness(entry, mocks)
    const page = await harness.browser.newPage({
      viewport: { width: 390, height: 810 },
    })
    try {
      page.setDefaultTimeout(4500)
      const receipts = [],
        sends = [],
        gets = [],
        errors = []
      page.on('pageerror', (err) => errors.push(err.message))
      const id = (n) => String(n).padStart(24, '0')
      const row = (n, provider = 'avito') => ({
        _id: id(n),
        conversationId: provider === 'vk' ? 'v' : 'a',
        provider,
        text: 'Реплика ' + n,
        direction: 'incoming',
        sentAt: new Date(Date.UTC(2026, 11, 20, 7, n)).toISOString(),
      })
      const data = {
        conversations: [
          { provider: 'vk', _id: 'v', unreadCount: 1 },
          { provider: 'avito', _id: 'a', itemTitle: 'Фокусы', unreadCount: 31 },
        ],
        defaultProvider: 'avito',
        defaultConversationId: 'a',
        older: { avito: '123:' + id(2) },
        messages: [
          row(1, 'vk'),
          ...Array.from({ length: 30 }, (_, i) => row(i + 2)),
        ],
      }
      await page.addInitScript(() => {
        Object.defineProperty(document, 'visibilityState', {
          configurable: true,
          get: () => (window.shown ? 'visible' : 'hidden'),
        })
      })
      await page.route('**/api/**', (route) => {
        const req = route.request(),
          url = new URL(req.url()),
          method = req.method()
        if (method === 'PATCH') {
          receipts.push(req.postDataJSON())
          return route.fulfill({
            json: { success: true, data: { unreadCount: 20 } },
          })
        }
        if (method === 'POST') {
          sends.push([req.headers()['idempotency-key'], req.postDataJSON()])
          if (sends.length === 1) return route.abort('failed')
          return route.fulfill({ json: { success: true, data } })
        }
        gets.push(url)
        if (gets.length === 1)
          return route.fulfill({ status: 503, json: { success: false } })
        if (url.searchParams.has('before'))
          return route.fulfill({
            json: {
              success: true,
              data: { older: {}, messages: [row(0), row(2)] },
            },
          })
        return route.fulfill({ json: { success: true, data } })
      })
      await page.goto(harness.origin + '/chat')
      await page.getByRole('button', { name: 'Повторить загрузку' }).click()
      await page.getByText('Реплика 31', { exact: true }).waitFor()
      await page.waitForTimeout(350)
      assert.deepEqual(receipts, [])
      await page.evaluate(() => {
        window.shown = true
        document.dispatchEvent(new Event('visibilitychange'))
      })
      await page.waitForRequest((r) => r.method() === 'PATCH')
      await page.waitForTimeout(180)
      assert.ok(receipts.some((r) => r.messageIds.includes(id(31))))
      assert.ok(
        receipts.every(
          (r) =>
            r.provider === 'avito' &&
            r.conversationId === 'a' &&
            !r.messageIds.includes(id(2))
        )
      )
      await capture(page, 'avito-dialog')
      const stream = page.getByRole('log')
      await stream.evaluate((el) => (el.scrollTop = 0))
      await page
        .getByRole('button', { name: 'Показать более ранние сообщения' })
        .click()
      await page.getByText('Реплика 0', { exact: true }).waitFor()
      assert.equal(
        await page.getByText('Реплика 2', { exact: true }).count(),
        1
      )
      assert.equal(gets.at(-1).searchParams.get('provider'), 'avito')
      assert.equal(gets.at(-1).searchParams.get('before'), data.older.avito)
      assert.ok(
        await stream.evaluate((el) => el.scrollTop < el.scrollHeight / 2)
      )
      await page.getByPlaceholder('Написать клиенту').fill('Можно')
      const send = page.getByRole('button', { name: 'Отправить', exact: true })
      await send.click()
      await send.click()
      await page.waitForFunction(
        () => document.querySelector('textarea').value === ''
      )
      assert.equal(sends.length, 2)
      assert.ok(sends[0][0]?.length >= 8)
      assert.deepEqual(sends[0], sends[1])
      assert.equal(sends[0][1].conversationId, 'a')
      assert.deepEqual(errors, [])
    } finally {
      await harness.close()
    }
  }
)

test(
  'Авито: приоритетная кнопка чата без телефона, привязка старой заявки только по нажатию',
  { timeout: 90000 },
  async () => {
    const { capture } = require('./periodPickerHarness.cjs')
    const body = `
    import {createRoot} from 'react-dom/client'
    import {createStore,Provider} from 'jotai'
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
    import {modalsFuncAtom} from '@state/atoms'
    import ClientChatButton from '@components/ClientChatButton'
    import AvitoDraftChat from '@components/AvitoDraftChat'
    import chat from './layouts/modals/modalsFunc/clientMessengerFunc'
    import {useState} from 'react'
    const store=createStore()
    function Demo(){
      const [modal,open]=useState(null)
      store.set(modalsFuncAtom,{client:{messenger:(...args)=>{window.args=args;open(chat(...args))}}})
      const event={_id:'event-one',status:'draft',clientData:{lead:{source:'avito',avitoChatId:'external'}}}
      if(modal)return <div style={{display:'flex',flexDirection:'column',height:'70vh'}}><modal.Children/></div>
      return <div style={{padding:12}}><ClientChatButton clientId="a" preferredChannel="avito" avitoEventId="event-one"/>
        <AvitoDraftChat event={event} allowed/>
        <AvitoDraftChat event={{...event,status:'closed'}} allowed/>
        <AvitoDraftChat event={{...event,clientId:'a'}} allowed/>
        <AvitoDraftChat event={event} allowed={false}/></div>
    }
    createRoot(document.querySelector('#root')).render(<Provider store={store}><QueryClientProvider client={new QueryClient()}><Demo/></QueryClientProvider></Provider>)`
    const harness = await startHarness(body, mocks)
    const page = await harness.browser.newPage({
      viewport: { width: 320, height: 680 },
    })
    try {
      const attempts = [],
        history = [],
        errors = []
      page.setDefaultTimeout(4500)
      page.on('pageerror', (err) => errors.push(err.message))
      await page.route('**/api/**', (route) => {
        const req = route.request(),
          url = new URL(req.url())
        const ok = (data) => route.fulfill({ json: { success: true, data } })
        if (url.pathname.endsWith('messenger-summary'))
          return ok({
            byClientId: {
              a: { hasAvito: true, conversationCount: 2, unreadCount: 2 },
            },
          })
        if (url.pathname.endsWith('link-client')) {
          attempts.push(req.postDataJSON())
          if (attempts.length === 1)
            return route.fulfill({
              status: 409,
              json: {
                success: false,
                error: { message: 'Другое подключение' },
              },
            })
          return ok({ clientId: 'a', conversationId: 'thread-one' })
        }
        history.push(url)
        return ok({
          conversations: [
            {
              provider: 'avito',
              _id: 'thread-one',
              eventId: 'event-one',
              itemTitle: 'Аренда',
            },
          ],
          messages: [
            {
              _id: '1',
              provider: 'avito',
              text: 'Вопрос про аренду',
              conversationId: 'thread-one',
            },
          ],
        })
      })
      await page.goto(harness.origin)
      const chat = page.locator('button[data-preferred-contact=true]')
      await chat.waitFor()
      assert.match(await chat.getAttribute('aria-label'), /Авито/)
      const link = page.getByRole('button', {
        name: 'Привязать клиента и открыть чат Авито',
      })
      assert.equal(await link.count(), 1)
      assert.deepEqual(attempts, [])
      await capture(page, 'avito-link')
      await link.click()
      await page.getByText('Другое подключение').waitFor()
      assert.deepEqual(history, [])
      await link.click()
      await page.getByText('Вопрос про аренду').waitFor()
      assert.deepEqual(attempts, [
        { eventId: 'event-one' },
        { eventId: 'event-one' },
      ])
      const readScopes = (rows) => rows.map((url) => url.search).sort()
      assert.deepEqual(readScopes(history), ['', '?provider=avito&eventId=event-one'])
      await page.reload()
      await chat.click()
      await page.getByText('Вопрос про аренду').waitFor()
      assert.deepEqual(readScopes(history.slice(2)), ['', '?provider=avito&eventId=event-one'])
      assert.equal(attempts.length, 2)
      assert.deepEqual(errors, [])
    } finally {
      await harness.close()
    }
  }
)

test(
  'Панель Авито: смена диалога, задержанный ответ, ранняя страница и адресат',
  { timeout: 90000 },
  async () => {
    const body = `import {createRoot} from 'react-dom/client'
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
    import Panel from '@components/AvitoConversationsPanel'
    createRoot(document.querySelector('#root')).render(<QueryClientProvider client={new QueryClient()}><Panel clientId="client"/></QueryClientProvider>)`
    const h = await startHarness(body, mocks)
    const page = await h.browser.newPage({
      viewport: { width: 390, height: 740 },
    })
    const rows = ['one', 'two'].map((_id, i) => ({
      _id,
      avitoItemTitle: i ? 'Второе' : 'Первое',
      unreadCount: 0,
    }))
    const posts = []
    const answer = (i, text, before) => ({
      success: true,
      data: {
        conversation: rows[i],
        messages: [
          {
            _id: text,
            text,
            conversationId: rows[i]._id,
            direction: 'incoming',
          },
        ],
        before,
      },
    })
    try {
      page.setDefaultTimeout(4000)
      let release,
        first = false
      const waiting = new Promise((r) => (release = r))
      await page.route('**/api/**', async (route) => {
        const req = route.request(),
          u = new URL(req.url())
        if (u.pathname.endsWith('/conversations'))
          return route.fulfill({ json: { success: true, data: rows } })
        if (u.pathname.endsWith('/one/messages')) {
          first = true
          await waiting
          return route
            .fulfill({ json: answer(0, 'Старый чат') })
            .catch(() => {})
        }
        if (req.method() === 'POST') {
          posts.push([u.pathname, req.headers()['idempotency-key']])
          return route.fulfill({
            json: {
              success: true,
              data: {
                message: {
                  _id: 'sent',
                  text: 'Отправлено',
                  direction: 'outgoing',
                },
              },
            },
          })
        }
        if (u.searchParams.has('before'))
          return route.fulfill({ json: answer(1, 'Начало') })
        return route.fulfill({ json: answer(1, 'Нужный чат', 'cursor') })
      })
      await page.goto(h.origin)
      await page.getByRole('button', { name: /Второе/ }).waitFor()
      await page.waitForTimeout(100)
      assert.ok(first)
      await page.getByRole('button', { name: /Второе/ }).click()
      await page.getByText('Нужный чат').waitFor()
      release()
      await page.waitForTimeout(200)
      assert.equal(await page.getByText('Старый чат').count(), 0)
      await page
        .getByRole('button', { name: 'Показать более ранние сообщения' })
        .click()
      await page.getByText('Начало').waitFor()
      assert.equal(await page.getByText('Нужный чат').count(), 1)
      await page.getByRole('textbox').fill('Привет')
      await page.getByRole('button', { name: /Отправить в/ }).click()
      await page.getByText('Отправлено').waitFor()
      assert.equal(posts.length, 1)
      assert.equal(
        posts[0][0],
        '/api/integrations/avito/conversations/two/messages'
      )
      assert.ok(posts[0][1]?.length >= 8)
    } finally {
      await h.close()
    }
  }
)
