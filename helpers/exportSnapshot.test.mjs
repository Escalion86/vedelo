import test from 'node:test'
import assert from 'node:assert/strict'
import { loadExportSnapshot } from './exportSnapshot.mjs'
const row = (_id, extra = {}) => ({ _id, tenantId: 'owner', ...extra })
const stats = { success: true, data: { events: [row('work')], clients: [], services: [], transactions: [row('payment')], filters: { year: null, town: '', status: 'all' } } }
const ledger = { success: true, data: [row('payment'), row('orphan', { amount: 777, eventId: 'missing' }), row('split', { amount: 875, allocations: [{ eventId: 'work', amount: 400 }, { eventId: 'other', amount: 475 }] }), row('promise', { amount: 265, paymentMethod: 'obligation' })] }
test('Допуск, затем полный журнал без фильтров: 777, распределение и обязательство сохранены исходными строками', async () => {
  const calls = []
  const result = await loadExportSnapshot({ tenant: 'owner', read: async (url, options) => { calls.push(url); assert.equal(options.cache, 'no-store'); return calls.length === 1 ? stats : ledger } })
  assert.deepEqual(calls, ['/api/statistics', '/api/transactions'])
  assert.deepEqual(result.transactions, ledger.data)
  assert.deepEqual(stats.data.transactions, [row('payment')])
})
for (const bad of [{ success: false }, { success: true, data: {} }, { ...stats, data: { ...stats.data, filters: { year: 2026 } } }]) test('Отказ/неполнота допуска не вызывает журнал', async () => {
  let calls = 0
  await assert.rejects(loadExportSnapshot({ tenant: 'owner', read: async () => { calls++; return bad } }))
  assert.equal(calls, 1)
})
for (const bad of [{ success: false }, { success: true, data: null }, { ...ledger, meta: { hasMore: true } }, { ...ledger, meta: { complete: false } }, { success: true, data: [row('same'), row('same')] }, { success: true, data: [row('foreign', { tenantId: 'other' })] }, { success: true, data: [{ tenantId: 'owner' }] }]) test('Неполный, чужой, повторный или ошибочный журнал блокирует выгрузку', async () => {
  await assert.rejects(loadExportSnapshot({ tenant: 'owner', read: async url => url === '/api/statistics' ? stats : bad }))
})
test('Отмена и повтор не возвращают старую выгрузку', async () => {
  const c = new AbortController(); c.abort()
  await assert.rejects(loadExportSnapshot({ tenant: 'owner', signal: c.signal, read: async url => url === '/api/statistics' ? stats : ledger }))
  const result = await loadExportSnapshot({ tenant: 'owner', read: async url => url === '/api/statistics' ? stats : ledger })
  assert.deepEqual(result.transactions, ledger.data)
})
