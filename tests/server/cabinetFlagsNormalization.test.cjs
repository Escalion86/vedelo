const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

test('страница пропускает только подтверждённые признаки и область истории', async () => {
  const user = { _id: '123456789012345678901234', tenantId: '123456789012345678901234' }
  let input
  const { load } = await createLoader({
    'next-auth': { getServerSession: async () => ({ user }) },
    'next/navigation': { redirect: () => { throw Error('unexpected redirect') } },
    './cabinet': () => null,
    '@helpers/constants': { pages: [] },
    '@server/fetchProps': async () => input,
    '@server/getTenantContext': async () => ({ user, tenantId: user.tenantId }),
    '../../api/auth/[...nextauth]/_options': {},
  })
  const previous = global.React
  global.React = require('react')
  try {
    const Cabinet = load('app/cabinet/[page]/page.js').default
    const render = async () => (await Cabinet({ params: Promise.resolve({ page: 'eventsPast' }) })).props
    input = { events: [], eventsLoaded: true, eventsPaging: { scope: 'past', hasMore: true, nextBefore: 'next' }, clients: [], services: [], servicesComplete: true, users: [], usersComplete: true, serviceGroups: [], serviceGroupsComplete: true, transactions: [], transactionsComplete: true }
    const result = await render()
    assert.equal(result.eventsLoaded, true)
    assert.deepEqual(result.eventsPaging, input.eventsPaging)
    for (const key of ['servicesComplete', 'usersComplete', 'serviceGroupsComplete', 'transactionsComplete']) assert.equal(result[key], true)
    assert.deepEqual(result.clients, [])
    input = { eventsLoaded: true, servicesComplete: true, usersComplete: true, serviceGroupsComplete: true, transactionsComplete: true }
    const missing = await render()
    for (const key of ['eventsLoaded', 'servicesComplete', 'usersComplete', 'serviceGroupsComplete', 'transactionsComplete']) assert.equal(missing[key], false)
    assert.equal(missing.clients, null)
  } finally { global.React = previous }
})
