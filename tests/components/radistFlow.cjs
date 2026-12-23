const assert = require('node:assert/strict')
const { startHarness, capture } = require('./periodPickerHarness.cjs')

// Настоящие настройки, модальное окно, обработчики кабинета и временная БД.
// Сетевой транспорт Радиста подменён в вызывающем тесте.
exports.exerciseRadist = async ({ api, messenger, clientId, threadId }) => {
  const harness = await startHarness(
    `
  import {createRoot} from 'react-dom/client'
  import {useState} from 'react'
  import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
  import ClientChatButton from './components/ClientChatButton'
  import chat from './layouts/modals/modalsFunc/clientMessengerFunc'
  const cache=new QueryClient()
  function View(){
   const [modal,open]=useState(null)
   window.showChat=(id,options)=>open(chat(id,options))
   return <div className="cabinet-canvas" style={{padding:12,maxWidth:650,margin:'auto'}}>
    {modal?<div style={{height:'82dvh',display:'flex',flexDirection:'column'}}><modal.Children/></div>:<ClientChatButton clientId="${clientId}"/>}
   </div>
  }
  createRoot(document.querySelector('#root')).render(<QueryClientProvider client={cache}><View/></QueryClientProvider>)`,
    {
      jotai: 'export const useAtomValue=value=>value',
      '@state/atoms/loggedUserAtom': "export default {_id:'owner',role:'user',tariffId:'plan'}",
      '@state/atoms/siteSettingsAtom': "export default {timeZone:'Asia/Krasnoyarsk'}",
      '@state/atoms/tariffsAtom': "export default [{_id:'plan',allowAvitoIntegration:true,allowTelegramIntegration:true,allowVkIntegration:true}]",
      '@state/atoms':
        'export const modalsFuncAtom={client:{messenger:(...args)=>window.showChat(...args)}}',
      '@helpers/useClientsQuery': `const client={_id:'${clientId}',firstName:'Клиент'};export const useClientQuery=()=>({data:client});export const useClientsQuery=()=>({data:[client]})`,
      '@helpers/useSnackbar':
        'const s={success(){},error:msg=>window.error=msg};export default ()=>s',
      '@components/ContactsIconsButtons': 'export const ContactCallButton=()=>null; export default ()=>null',
      '@components/AudioPlayer': 'export default ()=>null',
    }
  )
  try {
    const page = await harness.browser.newPage({
        viewport: { width: 390, height: 860 },
      }),
      errors = []
    page.on('pageerror', (err) => errors.push(err.message))
    page.setDefaultTimeout(5000)
    await page.route('**/api/**', async (route) => {
      const original = route.request(),
        method = original.method(),
        url = new URL(original.url())
      const req = new Request(original.url(), {
        method,
        headers: original.headers(),
        body: original.postData() || undefined,
      })
      let res
      if (url.pathname === '/api/integrations/radist')
        res = await api[method](req)
      else if (url.pathname === `/api/clients/${clientId}/messenger`)
        res = await messenger[method](req, { params: { id: clientId } })
      else if (url.pathname === '/api/clients/messenger-summary') {
        const history = await messenger.GET(new Request(`${url.origin}/api/clients/${clientId}/messenger`), { params: { id: clientId } })
        const { data } = await history.json()
        return route.fulfill({ status: history.status, json: { success: history.ok, data: {
          byClientId: { [clientId]: { conversationCount: data?.conversations.length || 0 } },
        } } })
      }
      else {
        errors.push(url.pathname)
        return route.abort()
      }
      return route.fulfill({ status: res.status, json: await res.json() })
    })
    await page.goto(harness.origin)
    await page.getByRole('button', { name: 'Открыть чат с клиентом', exact: true }).click()
    await page.getByText('Добрый день', { exact: true }).first().waitFor()
    const accounts = page.getByRole('combobox', { name: 'Канал ответа' })
    await accounts.click()
    const option = page.locator(`[role=option][data-value="radist:${threadId}"]`)
    assert.match(await option.innerText(), /ВКонтакте/)
    await option.click()
    assert.match(await accounts.innerText(), /ВКонтакте/)
    await page.getByPlaceholder('Написать клиенту').fill('Из веб-кабинета')
    await page.getByRole('button', { name: 'Отправить', exact: true }).click()
    await page.getByText('Из веб-кабинета', { exact: true }).waitFor()
    assert.equal(await page.evaluate(() => window.error), undefined)
    assert.deepEqual(errors, [])
    await capture(page, 'radist-messenger')
  } finally {
    await harness.close()
  }
}
