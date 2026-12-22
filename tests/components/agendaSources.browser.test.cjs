const assert = require('node:assert/strict')
const path = require('node:path')
const os = require('node:os')
const test = require('node:test')

process.env.ESBUILD_MODULE ||= path.resolve('mobile/node_modules/esbuild')
process.env.PLAYWRIGHT_MODULE ||= path.resolve('node_modules/playwright')
process.env.PERIOD_QA_DIR ||= path.join(os.tmpdir(), 'vedelo-agenda-count')
process.env.PERIOD_GLOBAL_CSS ||= path.resolve('app/globals.css')
if (process.platform === 'win32') {
  process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ||= 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
}
const { startHarness } = require('./periodPickerHarness.cjs')

const entry = `
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { createStore, Provider } from 'jotai'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useAgendaEvents, useAgendaNow, useAgendaTransactions, useOverdueTaskCount, usePersonalItems,
  usePersonalMutation } from '@helpers/usePersonalItems'
import { useEventActions } from '@helpers/useEventsQuery'
import { useCreateTransactionMutation } from '@helpers/useTransactionsQuery'
import { queryKeys } from '@helpers/queryKeys'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { buildAgenda } from '@layouts/content/WorkAgendaData.mjs'
const cache = new QueryClient({defaultOptions:{queries:{retry:false}}})
import { bindQueryStore } from '@state/queryCollectionBridge'
const store = createStore()
bindQueryStore(store, cache)
window.account = (_id, tenantId) => store.set(loggedUserAtom, {_id, tenantId})
window.account('owner','one')
window.partial = () => {
  cache.setQueryData(queryKeys.events({scope:'all'}), {data:[]})
  cache.setQueryData(queryKeys.events({scope:'upcoming'}), {data:[]})
  cache.setQueryData(queryKeys.transactionsAll, [])
}
function List(){
  const personal = usePersonalItems()
  const events = useAgendaEvents()
  const tx = useAgendaTransactions()
  const now = useAgendaNow()
  if(!personal.isSuccess || !events.isSuccess || !tx.isSuccess) return null
  const agenda = buildAgenda({personal:personal.data, events:events.data.data,
    contacts:new Map(),transactions:tx.data,now})
  return <div id="list">{agenda.tasks.filter(row=>row.overdue).length}</div>
}
function App(){
  const [shown, show] = useState(true)
  window.show = show
  window.setWork = useEventActions().set
  window.payment = useCreateTransactionMutation().mutateAsync
  window.save = usePersonalMutation().mutateAsync
  const count = useOverdueTaskCount(true)
  return <><div id="count">{count}</div>{shown && <List/>}</>
}
createRoot(document.getElementById('root')).render(<Provider store={store}>
  <QueryClientProvider client={cache}><App/></QueryClientProvider></Provider>)
`

test('«Важное» и меню используют одну полную выборку, видят изменения и разделяют аккаунты', { timeout: 90000 }, async () => {
  const harness = await startHarness(entry)
  try {
    const page = await harness.browser.newPage()
    page.setDefaultTimeout(7500)
    await page.clock.setFixedTime(new Date('2026-12-16T09:00:00Z'))
    const errors = []
    page.on('pageerror', e => errors.push(e.message))
    const late = '2026-12-16T07:00:00Z'
    const linked = { _id: 'task', date: late, done: false }
    const work = { _id: 'work', tenantId: 'one', status: 'active', additionalEvents: [linked] }
    const deposit = { _id: 'wait', tenantId: 'one', status: 'active', waitDeposit: true, depositDueAt: late }
    const personal = { _id: 'personal', tenantId: 'one', ownerUserId: 'owner', status: 'open', remindAt: late, syncVersion: 1 }
    const rows = {
      events: [work, deposit, { ...deposit, _id: 'paid' }, { ...work, _id: 'old', status: 'closed' }],
      'personal-items': [personal],
      transactions: [
        { eventId: 'wait', type: 'income', amount: 100, category: 'deposit', paymentMethod: 'obligation' },
        { type: 'income', amount: 400, allocations: [
          { eventId: 'paid', amount: 300, category: 'advance' },
          { eventId: 'old', amount: 100, category: 'final_payment' },
        ] },
      ],
    }
    const calls = {}
    await page.route('**/api/**', route => {
      const request = route.request()
      const key = new URL(request.url()).pathname.split('/')[2]
      if (request.method() === 'GET') {
        calls[key] = (calls[key] || 0) + 1
        return route.fulfill({ json: { success: true, data: rows[key] } })
      }
      const payload = request.postDataJSON()
      const saved = key === 'personal-items' ? { ...personal, ...payload } :
        key === 'transactions' ? { ...payload, _id: 'new' } : payload
      rows[key] = [...rows[key].filter(row => row._id !== saved._id), saved]
      return route.fulfill({ json: { success: true, data: saved } })
    })
    const expectCount = (n, listVisible = true) => page.waitForFunction(([expected, visible]) => {
      const list = document.querySelector('#list')
      return document.querySelector('#count')?.textContent === String(expected) &&
        (visible ? list?.textContent === String(expected) : !list)
    }, [n, listVisible]).catch(async error => {
      const actual = await page.locator('#root').innerText()
      assert.fail(JSON.stringify({ expected: n, actual, calls, errors, message: error.message }))
    })
    await page.goto(harness.origin + '/cabinet/attention')
    await expectCount(3)
    await page.evaluate(() => { window.show(false); window.partial() })
    await expectCount(3, false)
    await page.evaluate(() => window.show(true))
    await expectCount(3)
    assert.deepEqual(calls, { 'personal-items': 1, events: 1, transactions: 1 })
    await page.evaluate(item => window.setWork(item), { ...work, additionalEvents: [{ ...linked, done: true }] })
    await expectCount(2)
    await page.evaluate(() => window.payment({ eventId: 'wait', type: 'income', amount: 100, category: 'deposit' }))
    await expectCount(1)
    await page.evaluate(item => window.save({item, fields: {status:'completed'}}), personal)
    await expectCount(0)
    // Срок наступил на уже открытом экране, без сохранения и повторной загрузки.
    const soon = { ...linked, date: '2026-12-16T09:00:15Z' }
    await page.evaluate(item => window.setWork(item), { ...work, additionalEvents: [soon] })
    await expectCount(0)
    await page.clock.setFixedTime(new Date('2026-12-16T09:00:30Z'))
    await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    await expectCount(1)
    await page.evaluate(() => window.show(false))
    await expectCount(1, false)
    const txCalls = calls.transactions
    rows.events = [{ ...work, _id: 'base', tenantId: 'two', additionalEvents: [linked, { ...linked, _id: 'extra' }] }]
    rows['personal-items'] = []
    await page.evaluate(() => window.account('other','two'))
    await expectCount(2, false)
    await page.evaluate(item => window.setWork(item), { ...work, _id: 'second', tenantId: 'two' })
    await expectCount(3, false)
    assert.equal(calls.transactions, txCalls)
    await page.evaluate(() => window.account('owner','one'))
    await expectCount(1, false)
    assert.equal(calls.events, 2)
    assert.deepEqual(errors, [])
  } finally {
    await harness.close()
  }
})
