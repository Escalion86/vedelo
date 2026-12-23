const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const { startHarness } = require('../components/periodPickerHarness.cjs')

const avitoPath = '/api/integrations/avito/conversations'
const routeParams = (id) => ({ params: Promise.resolve({ id: decodeURIComponent(id) }) })

// Маршруты HTTP выполняются на тестовой Mongo; внешние запросы подменены в общем загрузчике.
module.exports = async ({ api, panel, av, direct, fixtures, receipts }) => {
  const empty = 'export default () => null'
  const clients = fixtures.map(({ clientId }) => ({ _id: clientId, firstName: 'Клиент для проверки' }))
  const harness = await startHarness(`
    import {createRoot} from 'react-dom/client'
    import {useState} from 'react'
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
    import ClientsContent from './layouts/content/ClientsContent'
    import AvitoPanel from './components/AvitoConversationsPanel'
    import chat from './layouts/modals/modalsFunc/clientMessengerFunc'
    import Modal from './layouts/modals/Modal'
    const params=new URLSearchParams(location.search)
    document.body.classList.toggle('theme-dark', window.testDark)
    function Test(){
      const [modal,open]=useState(null)
      window.showChat=(id,options)=>open(chat(id,options))
      return <main className="cabinet-canvas" style={{padding:12,maxWidth:650,margin:'auto'}}>
        {location.pathname==='/cabinet/clients' ? modal ? <Modal {...modal} id={0}/> : <ClientsContent/> :
          <AvitoPanel clientId={params.get('client')} eventId={params.get('event')}/>}
      </main>
    }
    createRoot(document.querySelector('#root')).render(<QueryClientProvider client={new QueryClient()}><Test/></QueryClientProvider>)`, {
    '@state/atoms': `import {atom} from 'jotai';
      export const modalsFuncAtom=atom({client:{messenger:(...args)=>window.showChat(...args)}})`,
    '@state/atoms/loggedUserAtom': `import {atom} from 'jotai'; export default atom(null)`,
    '@helpers/useRadistAccess': 'export default () => false',
    '@helpers/useUiDensity': 'export default () => ({isCompact:true})',
    '@helpers/useWorkItemTerminology': 'export default () => ({pluralInstrumental:"заказами"})',
    '@helpers/useClientsQuery': `const rows=${JSON.stringify(clients)};
      export const useClientsQuery=()=>({data:rows});
      export const useClientQuery=id=>({data:rows.find(client=>client._id===id)})`,
    '@helpers/useEventsQuery': 'export const useEventsQuery=()=>({})',
    '@helpers/useSnackbar': 'const api={success(){},error:message=>window.lastError=message}; export default ()=>api',
    '@components/ContactsIconsButtons': 'export const ContactCallButton=()=>null; export default ()=>null',
    '@components/NovofonCallButton': empty,
    '@components/AudioPlayer': empty,
    '@layouts/cards/ClientCard': empty,
    '@layouts/modals/modalsFunc/clientViewFunc': empty,
    'next/navigation': 'const params=new URLSearchParams(location.search); export const useSearchParams=()=>params; export const useRouter=()=>({refresh(){}})',
  })
  try {
    for (const { width, dark, chat, sibling, retry, clientId, pushUrl } of fixtures) {
      const page = await harness.browser.newPage({ viewport: { width, height: 810 } })
      try {
        const errors = [], patches = []
        const chatId = String(chat.thread._id), eventId = String(chat.thread.eventId)
        const patchPath = pushUrl ? `/api/clients/${clientId}/messenger` : `${avitoPath}/${chatId}`
        const historyPath = pushUrl ? patchPath : `${patchPath}/messages`
        let defaultConversationId
        page.setDefaultTimeout(7500)
        page.on('pageerror', (error) => errors.push(error.message))
        page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()) })
        await page.addInitScript((dark) => {
          window.testDark = dark
          window.testVisibility = 'hidden'
          Object.defineProperty(document, 'visibilityState', { get: () => window.testVisibility })
        }, dark)
        await page.route('**/api/**', async (route) => {
          const browserReq = route.request(), method = browserReq.method()
          const req = new Request(browserReq.url(), {
            method, headers: browserReq.headers(), body: browserReq.postData() || undefined,
          })
          const url = new URL(req.url)
          const clientRoute = url.pathname.match(/^\/api\/clients\/([^/]+)\/messenger$/)
          const avitoRoute = url.pathname.match(/^\/api\/integrations\/avito\/conversations\/([^/]+)(\/messages)?$/)
          let res
          if (clientRoute && (method === 'GET' || method === 'PATCH')) {
            res = await api[method](req, routeParams(clientRoute[1]))
          } else if (url.pathname === avitoPath && method === 'GET') {
            res = await panel.GET(req)
          } else if (avitoRoute?.[2] && method === 'GET') {
            res = await av.GET(req, routeParams(avitoRoute[1]))
          } else if (avitoRoute && !avitoRoute[2] && method === 'PATCH') {
            res = await direct.PATCH(req, routeParams(avitoRoute[1]))
          } else {
            errors.push(`${method} ${url.pathname}`)
            return route.abort()
          }
          const payload = await res.json()
          if (clientRoute && method === 'GET') defaultConversationId = payload.data?.defaultConversationId
          if (method === 'PATCH') patches.push({ url, body: browserReq.postDataJSON(), payload, status: res.status })
          return route.fulfill({ status: res.status, json: payload })
        })
        const expectRead = ({ url, body, payload, status }, externalRead) => {
          assert.equal(url.pathname, patchPath)
          assert.equal(url.searchParams.get('eventId'), eventId)
          assert.deepEqual(body, pushUrl
            ? { provider: 'avito', conversationId: chatId, messageIds: chat.ids }
            : { markRead: true, messageIds: chat.ids })
          assert.equal(status, 200)
          assert.equal(payload.success, true)
          assert.equal(payload.data.externalRead, externalRead)
        }
        const start = receipts.calls.length
        if (retry) receipts.onRead = () => Response.json({ ok: false })
        if (retry === 'automatic') await page.clock.install()
        await page.goto(harness.origin + (pushUrl || `/panel?client=${clientId}&event=${eventId}`))
        const message = page.getByText(chat.text, { exact: true })
        await message.waitFor()
        if (sibling) {
          assert.equal(defaultConversationId, String(sibling.thread._id), 'история по умолчанию выбирает более свежий чат')
          assert.equal(await page.getByText(sibling.text, { exact: true }).count(), 0, 'из пуша открывается только целевой чат')
        }
        await page.waitForTimeout(300)
        assert.equal(patches.length, 0, 'открытие и загрузка скрытой вкладки')
        assert.equal(receipts.calls.length, start)
        await page.evaluate(() => {
          const cover = document.createElement('div')
          cover.id = 'cover'
          cover.style.cssText = 'position:fixed;inset:0;z-index:5000;background:white'
          document.body.append(cover)
          window.testVisibility = 'visible'
          document.dispatchEvent(new Event('visibilitychange'))
        })
        await page.waitForTimeout(300)
        assert.equal(patches.length, 0, 'перекрытый диалог')
        const visibleResponse = page.waitForResponse((response) => response.request().method() === 'PATCH')
        await page.evaluate(() => {
          document.querySelector('#cover').remove()
          window.dispatchEvent(new Event('focus'))
        })
        await visibleResponse
        assert.equal(patches.length, 1)
        expectRead(patches[0], retry ? 'pending' : 'confirmed')
        assert.equal((await chat.current()).unreadCount, 0)
        assert.equal(await chat.unread(), 0)
        assert.equal(receipts.calls.length, start + 1)
        if (retry) {
          receipts.onRead = null
          await chat.releaseCooldown()
          if (retry === 'reopen') {
            // Повторное открытие читает уже локально прочитанное сообщение.
            await page.reload()
            await message.waitFor()
            await page.waitForTimeout(250)
          } else {
            // Таймер повтора сам по себе не отправляет из скрытой вкладки.
            await page.evaluate(() => {
              window.testVisibility = 'hidden'
              document.dispatchEvent(new Event('visibilitychange'))
            })
            await page.clock.fastForward(25000)
          }
          assert.equal(patches.length, 1)
          const confirmed = page.waitForResponse((response) => response.request().method() === 'PATCH')
          await page.evaluate(() => {
            window.testVisibility = 'visible'
            document.dispatchEvent(new Event('visibilitychange'))
          })
          await confirmed
          assert.equal(patches.length, 2)
          expectRead(patches[1], 'confirmed')
        }
        const refreshed = page.waitForResponse((response) => response.request().method() === 'GET' && new URL(response.url()).pathname === historyPath)
        const refresh = page.getByTitle('Обновить сообщения', { exact: true })
        assert.equal(await refresh.evaluate((button) => getComputedStyle(button).cursor), 'pointer')
        await refresh.click()
        assert.equal((await refreshed).status(), 200)
        await page.waitForTimeout(250)
        assert.equal(patches.length, retry ? 2 : 1)
        assert.deepEqual(receipts.calls.slice(start).map((call) => call.path),
          Array(patches.length).fill(`/messenger/v1/accounts/${chat.thread.avitoAccountId}/chats/${chat.thread.avitoChatId}/read`))
        if (sibling) {
          assert.equal((await sibling.current()).unreadCount, 1)
          assert.equal(await sibling.unread(), 1)
        }
        assert.deepEqual(errors, [])
        assert.equal(await page.evaluate(() => window.lastError), undefined)
        if (process.env.VMX_QA_DIR) {
          const name = `avito-read-${width}-${dark ? 'dark' : 'light'}-${pushUrl ? 'push' : 'panel'}`
          await fs.mkdir(process.env.VMX_QA_DIR, { recursive: true })
          const html = await page.evaluate(() => {
            const clone = document.documentElement.cloneNode(true)
            clone.querySelectorAll('script').forEach((node) => node.remove())
            return '<!doctype html>' + clone.outerHTML
          })
          await fs.writeFile(path.join(process.env.VMX_QA_DIR, `${name}.html`), html)
          await page.screenshot({ path: path.join(process.env.VMX_QA_DIR, `${name}.png`) })
        }
      } finally {
        receipts.onRead = null
        await page.close()
      }
    }
  } finally {
    await harness.close()
  }
}
