const assert = require('node:assert/strict')
const { startHarness, capture } = require('./periodPickerHarness.cjs')

// Настоящие карточка, кнопка, история и отправка. HTTP-запросы направляются
// обработчикам тестовой базы. Ни одна вкладка не обращается к рабочему сайту.
exports.exerciseLeadCard = async ({
  event,
  client,
  api,
  summary,
  threadId,
}) => {
  const empty = 'export default ()=>null'
  const body = `
    import {createRoot} from 'react-dom/client'
    import {useState} from 'react'
    import {QueryClient,QueryClientProvider} from '@tanstack/react-query'
    import EventCard from './layouts/cards/EventCard'
    import chat from './layouts/modals/modalsFunc/clientMessengerFunc'
    const event=${JSON.stringify(event)}
    const query=new QueryClient()
    function Test(){
      const [modal,open]=useState(null)
      window.showChat=(id,options)=>open(chat(id,options))
      return <div className="cabinet-canvas" style={{padding:12,maxWidth:650,margin:'auto'}}>
        {modal?<div style={{height:'78dvh',display:'flex',flexDirection:'column'}}><modal.Children/></div>:<EventCard eventId={event._id} event={event} transactions={[]}/>}
      </div>
    }
    createRoot(document.querySelector('#root')).render(<QueryClientProvider client={query}><Test/></QueryClientProvider>)`
  const harness = await startHarness(body, {
    jotai: 'export const useAtomValue=value=>value',
    '@state/atoms': `export const modalsFuncAtom={client:{messenger:(...args)=>window.showChat(...args)},event:{view:()=>window.wrongAction=true}}`,
    '@state/atoms/itemsFuncAtom': 'export default {client:{}}',
    '@state/atoms/siteSettingsAtom': 'export default {}',
    '@state/atoms/servicesAtom': 'export default []',
    '@state/atoms/loadingAtom': 'export default ()=>false',
    '@state/atoms/errorAtom': 'export default ()=>false',
    '@state/atoms/loggedUserAtom': 'export default null',
    '@state/atoms/tariffsAtom': 'export default []',
    '@helpers/useClientsQuery': `const client=${JSON.stringify(client)};export const useClientsQuery=()=>({data:[client]});export const useClientQuery=()=>({data:client})`,
    '@helpers/useEventsQuery': 'export const useEventQuery=()=>({})',
    '@helpers/useTransactionsQuery':
      'export const useTransactionsQuery=()=>({data:[]})',
    '@helpers/useSnackbar':
      'const s={success(){},warning(){},error:message=>window.error=message};export default ()=>s',
    '@components/CardButtons': empty,
    '@components/CardActions': empty,
    '@components/CardOverlay': empty,
    '@components/AudioPlayer': empty,
    '@components/NovofonCallButton': empty,
    '@components/EventProposalStatus': empty,
    '@components/EventClientReviewStatus': empty,
    'next/image': empty,
  })
  const page = await harness.browser.newPage({
    viewport: { width: 390, height: 810 },
  })
  const errors = [],
    posts = []
  try {
    page.setDefaultTimeout(5000)
    page.on('pageerror', (err) => errors.push(err.message))
    await page.route('**/api/**', async (route) => {
      const request = route.request(),
        method = request.method(),
        url = new URL(request.url())
      const req = new Request(request.url(), {
        method,
        body: request.postData() || undefined,
        headers: request.headers(),
      })
      const { pathname } = url
      if (method === 'POST')
        posts.push({
          eventId: url.searchParams.get('eventId'),
          ...request.postDataJSON(),
        })
      let res
      if (pathname === '/api/clients/messenger-summary')
        res = await summary.GET(req)
      else if (pathname === '/api/clients/' + client._id + '/messenger')
        res = await api[method](req, {
          params: Promise.resolve({ id: String(client._id) }),
        })
      else {
        errors.push('Непредусмотренный маршрут: ' + pathname)
        return route.abort()
      }
      return route.fulfill({ status: res.status, json: await res.json() })
    })
    await page.goto(harness.origin)
    await page.evaluate(() => document.body.classList.add('theme-dark'))
    const button = page.getByRole('button', {
      name: /Открыть чат Авито по заявке/,
    })
    await button.waitFor()
    assert.equal(await button.getAttribute('data-preferred-contact'), 'true')
    assert.match(
      await button.getAttribute('aria-label'),
      /Непрочитанных сообщений: 1$/
    )
    assert.equal(await page.getByLabel('Клиент не указан').count(), 0)
    await capture(page, 'avito-real-card')
    await button.click()
    await page.getByText('Вопрос по первой заявке', { exact: true }).waitFor()
    assert.equal(
      await page.getByText('Вопрос по второй заявке', { exact: true }).count(),
      0
    )
    const channel = page.getByRole('combobox', { name:'Канал ответа' })
    await channel.click()
    assert.equal(await page.locator(`[role=option][data-value="avito:${threadId}"]`).getAttribute('aria-selected'), 'true')
    await page.keyboard.press('Escape')
    assert.equal(await page.evaluate(() => window.wrongAction), undefined)
    await page
      .getByPlaceholder('Написать клиенту')
      .fill('Отвечаю по первой заявке')
    await capture(page, 'avito-real-chat')
    await page.waitForTimeout(350)
    await page.getByRole('button', { name: 'Отправить', exact: true }).click()
    await page.getByText('Отвечаю по первой заявке', { exact: true }).waitFor()
    assert.deepEqual(posts, [
      {
        eventId: String(event._id),
        provider: 'avito',
        conversationId: threadId,
        text: 'Отвечаю по первой заявке',
      },
    ])
    assert.equal(await page.evaluate(() => window.error), undefined)
    assert.deepEqual(errors, [])
  } finally {
    await harness.close()
  }
}
