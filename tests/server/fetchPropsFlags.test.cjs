const { test, before } = require('node:test')
const assert = require('node:assert/strict')
const { loadBindings } = require('next/dist/build/swc')
const { loader } = require('./stageFLoader.cjs')
const user = { _id: '123456789012345678901234', tenantId: '123456789012345678901234' }
before(() => loadBindings())

test('признаки отличают успешную загрузку от отсутствия и ошибки', async () => {
  let fail = false
  const reads = []
  const model = name => ({
    updateMany: async () => {},
    find: () => { reads.push(name); const q = { select: () => q, sort: () => q, limit: () => q, lean: async () => { if (fail && name === 'Services') throw Error('read'); return [] } }; return q },
    findOne: () => ({ lean: async () => ({}) }),
    findById: () => ({ select: () => ({ lean: async () => user }) }),
    aggregate: async () => [],
  })
  const mocks = {
    './dbConnect': async () => ({}),
    '@server/pastEventsPage.mjs': { loadPastEventsPage: async () => ({ data: [], meta: { scope: 'past', hasMore: true } }) },
    '@server/userMutationActivity': { withUserMutationActivity: async x => x },
    '@server/aiIncludedEstimate': { withAiIncludedEstimates: async x => x },
    '@server/telegramBusiness': { sanitizeTelegramSiteSettings: x => x },
    '@helpers/userEventStats': { applyUserEventStats: x => x },
    '@helpers/personalTariffs.mjs': { canSelectTariff: () => true },
    '@helpers/eventScopeQueries.mjs': { buildUpcomingCompletionQuery: () => ({}) },
    '@helpers/eventImportantNote.mjs': { withEventImportantNote: x => x },
    '@helpers/transactionAllocations.mjs': { transactionEventFilter: () => ({}) },
    '@helpers/siteSettingsCustom.mjs': { sanitizeLocalAiSiteSettings: x => x },
    '@helpers/eventFormVariant.mjs': { filterEventFormSetting: (_, x) => x },
  }
  for (const name of ['Events', 'SiteSettings', 'Clients', 'Transactions', 'Services', 'Users', 'News', 'Tariffs']) mocks['@models/' + name] = model(name)
  const fetchProps = loader(mocks)('server/fetchProps.js').default
  const skipped = await fetchProps(user, 'profile')
  assert.equal(skipped.eventsLoaded, false)
  assert.equal(skipped.servicesComplete, false)
  assert.equal(skipped.usersComplete, true)
  const loaded = await fetchProps(user, 'eventsUpcoming')
  assert.equal(loaded.eventsLoaded, true)
  assert.equal(loaded.eventsPaging.scope, 'upcoming')
  assert.equal(loaded.servicesComplete, true)
  assert.equal(loaded.usersComplete, false)
  assert.deepEqual(loaded.clients, [])
  const past = await fetchProps(user, 'eventsPast')
  assert.equal(past.eventsLoaded, true)
  assert.equal(past.eventsPaging.hasMore, true)
  reads.length = 0
  const statistics = await fetchProps(user, 'statistics')
  assert.equal(statistics.eventsLoaded, false)
  assert.equal(statistics.clients, null)
  assert.equal(statistics.transactionsComplete, false)
  assert.equal(statistics.servicesComplete, false)
  assert.deepEqual(reads.filter(name => ['Events', 'Clients', 'Transactions', 'Services'].includes(name)), [])
  fail = true
  const failed = await fetchProps(user, 'eventsUpcoming')
  assert.equal(failed.eventsLoaded, false)
  assert.equal(failed.servicesComplete, false)
  assert.equal(failed.clients, null)
})
