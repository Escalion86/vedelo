const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { loadBindings, transformSync } = require('next/dist/build/swc')
const { QueryClient } = require('@tanstack/react-query')
let hydrateCabinetQueries, queryKeys, optimisticEventOptions, writeEventQueries
const cache = new Map()
function load(file) {
  if (cache.has(file)) return cache.get(file)
  const { code } = transformSync(fs.readFileSync(file, 'utf8'), { filename: file, jsc: { parser: { syntax: 'ecmascript' } }, module: { type: 'commonjs' } })
  const m = { exports: {} }
  new Function('require', 'module', 'exports', code)((id => {
      if (id === './queryKeys' || id === '@helpers/queryKeys') return load('helpers/queryKeys.js')
      if (id === '@helpers/apiClient') return { apiJson: () => { throw new Error('В этом модульном тесте сеть запрещена') } }
      return require(id)
    }), m, m.exports)
  cache.set(file, m.exports)
  return m.exports
}
before(async () => {
  await loadBindings()
  ;({ hydrateCabinetQueries } = load('helpers/hydrateCabinetQueries.js'))
  ;({ queryKeys } = load('helpers/queryKeys.js'))
  ;({ optimisticEventOptions, writeEventQueries } = load('helpers/eventQueryCache.js'))
})
for (const scope of ['none', 'upcoming', 'past', 'all']) test(`SSR ${scope}: не перезаписывает полный результат и экспорт`, () => {
  const q = new QueryClient()
  const full = { data: [{ _id: 'complete' }], meta: { scope: 'all' } }
  const stats = { events: [{ _id: 'complete' }], transactions: [{ _id: 'payment' }] }
  q.setQueryData(queryKeys.events({ scope: 'all' }), full)
  q.setQueryData(queryKeys.statistics(), stats)
  hydrateCabinetQueries(q, { events: [], eventsPaging: { scope }, transactions: [], transactionsComplete: false, clients: null, services: [], users: [] })
  assert.deepEqual(q.getQueryData(queryKeys.events({ scope: 'all' })), full)
  assert.deepEqual(q.getQueryData(queryKeys.statistics()), stats)
  assert.equal(q.getQueryData(queryKeys.transactionsList), undefined)
})
test('ошибочный all с [] и нормализованные [] не доказывают полноту', () => {
  for (const error of [undefined, { message: 'сбой' }]) {
    const q = new QueryClient()
    hydrateCabinetQueries(q, { error, events: [], eventsPaging: { scope: 'all' }, transactions: [], services: [], users: [] })
    for (const key of [queryKeys.events({ scope: 'all' }), queryKeys.services(), queryKeys.users(), queryKeys.transactionsList, queryKeys.statistics()]) assert.equal(q.getQueryData(key), undefined)
  }
})
test('null клиентов остаётся незагруженным; подтверждённый [] считается пустым', () => {
  const q = new QueryClient()
  hydrateCabinetQueries(q, { clients: null })
  assert.equal(q.getQueryData(queryKeys.clients()), undefined)
  hydrateCabinetQueries(q, { clients: [], transactions: [], transactionsComplete: true, events: [], eventsLoaded: true, eventsPaging: { scope: 'past', hasMore: true, nextBefore: 'cursor' } })
  assert.deepEqual(q.getQueryData(queryKeys.clients()), [])
  assert.deepEqual(q.getQueryData(queryKeys.transactionsList), [])
  assert.equal(q.getQueryData(queryKeys.events({ scope: 'past' })).meta.nextBefore, 'cursor')
  assert.equal(q.getQueryData(queryKeys.events({ scope: 'all' })), undefined)
})
test('оптимистичная правка меняет области и полностью откатывает ошибку', async () => {
  const q = new QueryClient()
  const event = { _id: 'one', status: 'active', eventDate: '2099-01-01' }
  q.setQueryData(queryKeys.events({ scope: 'all' }), { data: [event] })
  q.setQueryData(queryKeys.events({ scope: 'upcoming' }), { data: [event] })
  q.setQueryData(queryKeys.events({ scope: 'past' }), { data: [] })
  const opts = optimisticEventOptions(q)
  const vars = { item: { _id: 'one', eventDate: '2000-01-01' } }
  const ctx = await opts.onMutate(vars)
  assert.equal(q.getQueryData(queryKeys.events({ scope: 'upcoming' })).data.length, 0)
  assert.equal(q.getQueryData(queryKeys.events({ scope: 'past' })).data[0]._id, 'one')
  opts.onSettled(undefined, new Error('Сеть'), vars, ctx)
  assert.deepEqual(q.getQueryData(queryKeys.events({ scope: 'all' })).data, [event])
  assert.deepEqual(q.getQueryData(queryKeys.events({ scope: 'upcoming' })).data, [event])
  assert.deepEqual(q.getQueryData(queryKeys.events({ scope: 'past' })).data, [])
  assert.equal(q.getQueryData(queryKeys.event('one')), undefined)
})
test('платёж не попадает в чужой частичный журнал и перенос убирает прежнюю связь', () => {
  const { writeTransactionQueries } = load('helpers/transactionQueryCache.js')
  const q = new QueryClient()
  q.setQueryData(queryKeys.transactionsList, [])
  q.setQueryData(queryKeys.eventTransactions('a'), [])
  q.setQueryData(queryKeys.eventTransactions('b'), [])
  writeTransactionQueries(q, { _id: 'payment', eventId: 'a', amount: 10 })
  assert.equal(q.getQueryData(queryKeys.transactionsList).length, 1)
  assert.equal(q.getQueryData(queryKeys.eventTransactions('a')).length, 1)
  assert.deepEqual(q.getQueryData(queryKeys.eventTransactions('b')), [])
  writeTransactionQueries(q, { _id: 'payment', eventId: 'b', amount: 20 })
  assert.deepEqual(q.getQueryData(queryKeys.eventTransactions('a')), [])
  assert.equal(q.getQueryData(queryKeys.eventTransactions('b'))[0].amount, 20)
})
test('штатное удаление клиента убирает также legacy-строку, не трогая услуги', () => {
  const { deleteClientFromQueries } = load('helpers/useClientsQuery.js')
  const q = new QueryClient()
  q.setQueryData(['compat', 'clients'], [{ _id: 'one' }])
  q.setQueryData(queryKeys.clients(), [{ _id: 'one' }])
  q.setQueryData(queryKeys.client('one'), { _id: 'one' })
  q.setQueryData(queryKeys.services(), [{ _id: 'service' }])
  deleteClientFromQueries(q, 'one')
  assert.deepEqual(q.getQueryData(['compat', 'clients']), [])
  assert.deepEqual(q.getQueryData(queryKeys.clients()), [])
  assert.equal(q.getQueryData(queryKeys.client('one')), undefined)
  assert.equal(q.getQueryData(queryKeys.services())[0]._id, 'service')
})
test('первичная запись не создаёт фиктивную полную коллекцию', () => {
  const q = new QueryClient()
  writeEventQueries(q, { _id: 'one', status: 'draft' })
  assert.equal(q.getQueryData(queryKeys.events({ scope: 'all' })), undefined)
  assert.equal(q.getQueryData(queryKeys.event('one')).status, 'draft')
})
