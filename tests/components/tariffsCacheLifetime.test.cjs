const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { setTimeout: delay } = require('node:timers/promises')
const { createStore } = require('jotai')
const { QueryClient, QueryObserver } = require('@tanstack/react-query')
const { loadBindings, transformSync } = require('next/dist/build/swc')

let bridge, tariffsAtom, getUserTariffAccess
before(async () => {
  await loadBindings()
  const load = (path) => {
    const { code } = transformSync(fs.readFileSync(path, 'utf8'), {
      filename: path, jsc: { parser: { syntax: 'ecmascript' } }, module: { type: 'commonjs' },
    })
    const m = { exports: {} }
    new Function('require', 'module', 'exports', code)(
      id => id === '../queryCollectionBridge' ? bridge : require(id), m, m.exports
    )
    return m.exports
  }
  bridge = load('state/queryCollectionBridge.js')
  tariffsAtom = load('state/atoms/tariffsAtom.js').default
  getUserTariffAccess = load('helpers/tariffAccess.js').getUserTariffAccess
})

const key = ['tariffs', {}]
const plan = { _id: 'synthetic-plan', allowDocuments: true }
const user = { _id: 'synthetic-user', tariffId: plan._id }
function setup(t) {
  const client = new QueryClient({ defaultOptions: { queries: { gcTime: 10, staleTime: 20, retry: false } } })
  const store = createStore()
  const disconnect = bridge.bindQueryStore(store, client)
  t.after(() => { disconnect(); client.clear() })
  return { client, store }
}
const documents = store => getUserTariffAccess(user, store.get(tariffsAtom)).allowDocuments
const cached = client => client.getQueryCache().find({ queryKey: key, exact: true })

test('открытая форма сохраняет тариф после GC; последний Jotai-подписчик освобождает Query', async t => {
  const { client, store } = setup(t)
  client.setQueryData(key, [plan])
  const off = store.sub(tariffsAtom, () => {})
  t.after(off)
  assert.equal(documents(store), true)
  await delay(60)
  assert.equal(documents(store), true, 'GC не должен превращать действующий тариф в запрет документов')
  assert.equal(cached(client).getObserversCount(), 1)
  assert.equal(store.get(tariffsAtom), client.getQueryData(key), 'данные не дублируются')
  const offSecond = store.sub(tariffsAtom, () => {})
  off()
  await delay(60)
  assert.equal(documents(store), true)
  offSecond()
  await delay(60)
  assert.equal(client.getQueryData(key), undefined, 'после закрытия формы GC снова работает')
})

test('подписка до гидратации, удаление и повторная загрузка не теряют удержание', async t => {
  const { client, store } = setup(t)
  const off = store.sub(tariffsAtom, () => {})
  t.after(off)
  assert.deepEqual(store.get(tariffsAtom), [])
  assert.equal(client.getQueryCache().getAll().length, 0, 'чтение не создаёт данные или пустой Query')
  client.setQueryData(key, [plan])
  await delay(60)
  assert.equal(documents(store), true)
  client.removeQueries({ queryKey: key, exact: true })
  assert.equal(documents(store), false, 'явное удаление не отменяется удержанием')
  client.setQueryData(key, [plan])
  await delay(60)
  assert.equal(documents(store), true)
  assert.equal(cached(client).getObserversCount(), 1)
})

test('реальные запрет, отзыв и окончание предложения не обходятся', async t => {
  const { client, store } = setup(t)
  client.setQueryData(key, [plan])
  const off = store.sub(tariffsAtom, () => {})
  t.after(off)
  client.setQueryData(key, [{ ...plan, allowDocuments: false }])
  assert.equal(documents(store), false)
  client.setQueryData(key, [])
  assert.equal(documents(store), false)
  client.setQueryData(key, [plan])
  assert.equal(documents(store), true)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  const ends = now + 30
  const offerUser = { ...user, registrationOffer: { tariffId: plan._id, endsAt: new Date(ends).toISOString() } }
  assert.equal(getUserTariffAccess(offerUser, store.get(tariffsAtom)).allowDocuments, true)
  await delay(60)
  now += 31
  assert.equal(getUserTariffAccess(offerUser, store.get(tariffsAtom)).allowDocuments, false)
  assert.ok(cached(client), 'отказ вызван сроком, а не GC')
})

test('удержание не меняет свежесть, не запрашивает сеть и не удваивает штатный запрос', async t => {
  const { client, store } = setup(t)
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  let requests = 0
  const options = { queryKey: key, queryFn: async () => { requests++; return [plan] }, staleTime: 20 }
  await client.fetchQuery(options)
  const updatedAt = client.getQueryState(key).dataUpdatedAt
  const off = store.sub(tariffsAtom, () => {})
  t.after(off)
  assert.equal(requests, 1, 'подписка на свежий Query не выполняет запрос')
  await delay(60)
  now += 21
  await client.invalidateQueries({ queryKey: key })
  assert.equal(requests, 1, 'Jotai-подписчик не запускает refetch')
  assert.equal(client.getQueryState(key)?.dataUpdatedAt, updatedAt)
  assert.equal(client.getQueryState(key)?.isInvalidated, true)
  const observer = new QueryObserver(client, options)
  const offQuery = observer.subscribe(() => {})
  t.after(offQuery)
  await delay(5)
  assert.equal(requests, 2, 'устаревший тариф обновляется ровно одним штатным запросом')
  assert.equal(client.getQueryState(key).isInvalidated, false)
  assert.equal(documents(store), true)
  await client.fetchQuery(options)
  assert.equal(requests, 2, 'свежий кэш используется повторно')
  observer.setOptions({ ...options, queryFn: async () => {
    requests++
    return [{ ...plan, allowDocuments: false }]
  } })
  await client.invalidateQueries({ queryKey: key })
  assert.equal(requests, 3, 'активный Query обновляется один раз, без дубля от Jotai')
  assert.equal(documents(store), false, 'штатный GET действительно отзывает доступ')
})

test('clear и смена QueryClient не возвращают старый кабинет и не оставляют наблюдателей', async t => {
  const { client, store } = setup(t)
  client.setQueryData(key, [plan])
  const off = store.sub(tariffsAtom, () => {})
  t.after(off)
  const oldQuery = cached(client)
  client.clear()
  assert.equal(documents(store), false)
  assert.equal(client.getQueryCache().getAll().length, 0)
  client.setQueryData(key, [plan])
  const retained = cached(client)
  const next = new QueryClient({ defaultOptions: { queries: { gcTime: 10 } } })
  t.after(() => next.clear())
  const disconnect = bridge.bindQueryStore(store, next)
  t.after(disconnect)
  assert.equal(documents(store), false)
  assert.equal(oldQuery.getObserversCount(), 0)
  assert.equal(retained.getObserversCount(), 0)
  next.setQueryData(key, [{ ...plan, allowDocuments: false }])
  client.setQueryData(key, [plan])
  await delay(60)
  assert.equal(documents(store), false)
  assert.equal(cached(next).getObserversCount(), 1)
  off()
  assert.equal(cached(next).getObserversCount(), 0)
})

test('граница: только чтение без подписки не удерживает тариф', async t => {
  const { client, store } = setup(t)
  client.setQueryData(key, [plan])
  assert.equal(documents(store), true)
  await delay(60)
  assert.equal(documents(store), false)
})

test('пользователь с тарифом не пропадает при GC и очищается при выходе', async t => {
  const { client, store } = setup(t)
  const currentUser = bridge.queryValueAtom(['loggedUser'], null, { retainWhileMounted: true })
  const off = store.sub(tariffsAtom, () => {})
  const offUser = store.sub(currentUser, () => {})
  t.after(() => { off(); offUser() })
  client.setQueryData(['loggedUser'], user)
  client.setQueryData(key, [plan])
  const allowed = () => getUserTariffAccess(store.get(currentUser), store.get(tariffsAtom)).allowDocuments
  await delay(60)
  assert.equal(allowed(), true)
  client.removeQueries({ queryKey: ['loggedUser'], exact: true })
  assert.equal(store.get(currentUser), null)
  assert.equal(allowed(), false)
})
