const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { loadBindings, transformSync } = require('next/dist/build/swc')
const user = {
  _id: '123456789012345678901234',
  tenantId: '123456789012345678901234',
}
const event = { _id: 'event', clientId: 'client', status: 'draft' }
const expectedEvent = { ...event, importantNote: '' }
const service = { _id: 'show', title: 'Выступление' }
before(() => loadBindings())
function load(filename, resolve) {
  const { code } = transformSync(fs.readFileSync(filename, 'utf8'), {
    filename,
    jsc: {
      parser: { syntax: 'ecmascript', jsx: true },
      transform: { react: { runtime: 'automatic' } },
    },
    module: { type: 'commonjs' },
  })
  const compiledModule = { exports: {} }
  new Function('require', 'module', 'exports', code)(
    (id) => {
      const value = resolve(id)
      return value?.default ? { __esModule: true, ...value } : value
    },
    compiledModule,
    compiledModule.exports
  )
  return compiledModule.exports.default
}
function fetcher({
  dbUser = user,
  siteSettings = {},
  failClients = false,
  failDb = false,
  failTransactions = false,
  transactionReads = [],
  services = [service],
  failServices = false,
  serviceReads = [],
} = {}) {
  const model = (name) => ({
    updateMany: async () => {},
    find: (filter) => {
      if (name === 'Clients')
        assert.equal(String(filter.tenantId), user.tenantId)
      if (name === 'Transactions') {
        assert.equal(String(filter.tenantId), user.tenantId)
        transactionReads.push(filter)
      }
      if (name === 'Services') {
        assert.equal(String(filter.tenantId), user.tenantId)
        serviceReads.push(filter)
      }
      const chain = {
        select: () => chain,
        sort: () => chain,
        limit: () => chain,
        lean: async () => {
          if (name === 'Clients' && failClients)
            throw new Error('test read failure')
          if (name === 'Transactions' && failTransactions)
            throw new Error('test transactions read failure')
          if (name === 'Services') {
            if (failServices) throw new Error('test services read failure')
            return services
          }
          return name === 'Events' ? [event] : []
        },
      }
      return chain
    },
    findOne: () => ({ lean: async () => name === 'SiteSettings' ? siteSettings : {} }),
    findById: () => ({ select: () => ({ lean: async () => dbUser }) }),
    aggregate: async () => [],
  })
  return load('server/fetchProps.js', (id) => {
    if (id === './dbConnect')
      return {
        default: async () => {
          if (failDb) throw new Error('test db failure')
          return {}
        },
      }
    if (id.startsWith('@models/'))
      return { default: model(id.split('/').pop()) }
    if (id === '@server/pastEventsPage.mjs')
      return require('../../server/pastEventsPage.mjs')
    if (id === '@server/userMutationActivity')
      return { withUserMutationActivity: async (x) => x }
    if (id === '@server/aiIncludedEstimate')
      return { withAiIncludedEstimates: async (x) => x }
    if (id === '@server/telegramBusiness')
      return { sanitizeTelegramSiteSettings: (x) => x }
    if (id === '@helpers/userEventStats')
      return { applyUserEventStats: (x) => x }
    if (id === '@helpers/personalTariffs.mjs') return { canSelectTariff: () => true }
    if (id.startsWith('@helpers/') && id.endsWith('.mjs'))
      return require('../../helpers/' + id.slice('@helpers/'.length))
    return require(id)
  })
}

const loadPage = (payload) => load('app/cabinet/[page]/page.js', (id) => {
  if (id === 'next-auth') return { getServerSession: async () => ({ user }) }
  if (id === 'next/navigation')
    return {
      redirect: () => {
        throw new Error('unexpected redirect')
      },
    }
  if (id === './cabinet') return { default: () => null }
  if (id === '@server/fetchProps') return { default: async () => payload }
  if (id === '@helpers/constants')
    return { pages: ['clients', 'eventsUpcoming', 'transactions'].map(href => ({ href })) }
  if (id === '@server/getTenantContext')
    return { default: async () => ({ user, tenantId: user.tenantId }) }
  if (id.includes('_options')) return { default: {} }
  return require(id)
})
test('fetchProps: не загруженный список — null, успешный [] — []', async () => {
  const fetchProps = fetcher()
  assert.equal((await fetchProps(user, 'profile')).clients, null)
  assert.deepEqual((await fetchProps(user, 'eventsUpcoming')).clients, [])
})
test('fetchProps: ошибка клиентов сохраняет события и не выдаёт фиктивный []', async () => {
  const result = await fetcher({ failClients: true })(user, 'eventsUpcoming')
  assert.equal(result.clients, null)
  assert.deepEqual(result.events, [expectedEvent])
})
test('fetchProps: общий degraded payload не подтверждает пустой список клиентов', async () => {
  assert.equal((await fetcher({ failDb: true })(user)).clients, null)
})

test('fetchProps показывает настройку формы по дате регистрации пользователя из базы', async () => {
  const siteSettings = { custom: { eventFormVariant: 'classic', eventTypes: ['Праздник'] } }
  const early = { ...user, createdAt: new Date('2026-12-14T16:59:59.999Z') }
  const late = { ...user, createdAt: new Date('2026-12-14T17:00:00Z') }
  const existing = await fetcher({ dbUser: early, siteSettings })(user, 'settings')
  const recent = await fetcher({ dbUser: late, siteSettings })(early, 'settings')
  assert.equal(existing.siteSettings.custom.eventFormVariant, 'classic')
  assert.deepEqual(recent.siteSettings.custom, { eventTypes: ['Праздник'] })
  assert.equal(siteSettings.custom.eventFormVariant, 'classic')
})

test('fetchProps подтверждает только полный успешный список транзакций', async () => {
  const transactionReads = []
  const fetchProps = fetcher({ transactionReads })

  const full = await fetchProps(user, 'transactions')
  assert.deepEqual(full.transactions, [])
  assert.equal(full.transactionsComplete, true)
  assert.equal(transactionReads[0].eventId, undefined)

  const scoped = await fetchProps(user, 'attention')
  assert.equal(scoped.transactionsComplete, false)
  assert.deepEqual(transactionReads[1].$or, [
    { eventId: { $in: [event._id] } },
    { 'allocations.eventId': { $in: [event._id] } },
  ])

  const skipped = await fetchProps(user, 'profile')
  assert.equal(skipped.transactionsComplete, false)
  assert.equal(transactionReads.length, 2)

  const failed = await fetcher({ failTransactions: true })(user, 'transactions')
  assert.equal(failed.transactionsComplete, false)
  assert.deepEqual(failed.transactions, [])
  assert.deepEqual(failed.events, [expectedEvent])
  assert.equal((await fetcher({ failDb: true })(user, 'transactions')).transactionsComplete, false)
})
test('серверный page normalizer не превращает unavailable clients в []', async () => {
  for (const clients of [null, undefined, [], [{ _id: 'client' }]]) {
    const page = loadPage({ clients })
    const result = await page({ params: { page: 'eventsUpcoming' } })
    assert.deepEqual(
      result.props.clients,
      Array.isArray(clients) ? clients : null
    )
  }
})

test('«Клиенты»: сервер передаёт каталог услуг и подтверждает успешный пустой список', async () => {
  for (const services of [[service], []]) {
    const serviceReads = []
    const payload = await fetcher({ services, serviceReads })(user, 'clients')
    assert.deepEqual(payload.services, services)
    assert.equal(payload.servicesComplete, true)
    assert.deepEqual(payload.events, [expectedEvent])
    assert.equal(serviceReads.length, 1)
    const result = await loadPage(payload)({ params: Promise.resolve({ page: 'clients' }) })
    assert.deepEqual(result.props.services, services)
    assert.equal(result.props.servicesComplete, true)
  }
})

test('незагруженные услуги и сбои чтения не подтверждают полный каталог «Клиентов»', async () => {
  const serviceReads = []
  const skipped = await fetcher({ serviceReads })(user, 'profile')
  assert.deepEqual(skipped.services, [])
  assert.equal(skipped.servicesComplete, false)
  assert.equal(serviceReads.length, 0)
  for (const options of [{ failDb: true }, { failServices: true }]) {
    const payload = await fetcher(options)(user, 'clients')
    assert.ok(payload.error)
    assert.deepEqual(payload.services, [])
    assert.equal(payload.servicesComplete, false)
    const result = await loadPage(payload)({ params: Promise.resolve({ page: 'clients' }) })
    assert.deepEqual(result.props.services, [])
    assert.equal(result.props.servicesComplete, false)
  }
})

test('«Клиенты»: нормализатор не подтверждает отсутствующий каталог услуг', async () => {
  for (const [services, servicesComplete, expected] of [
    [[service], true, true],
    [[], true, true],
    [[service], false, false],
    [[], undefined, false],
    [undefined, true, false],
    [null, true, false],
    [{}, true, false],
  ]) {
    const result = await loadPage({ services, servicesComplete })({
      params: Promise.resolve({ page: 'clients' }),
    })
    assert.deepEqual(result.props.services, Array.isArray(services) ? services : [])
    assert.equal(result.props.servicesComplete, expected)
  }
})

test('серверный page normalizer передаёт полноту только при явном подтверждении массива', async () => {
  for (const [transactions, transactionsComplete, expected] of [
    [[], true, true],
    [[], false, false],
    [undefined, true, false],
  ]) {
    const page = loadPage({ transactions, transactionsComplete })
    const result = await page({ params: { page: 'transactions' } })
    assert.equal(result.props.transactionsComplete, expected)
  }
})
