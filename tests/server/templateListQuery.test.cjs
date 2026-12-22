const test = require('node:test')
const assert = require('node:assert/strict')
const { loadBindings } = require('next/dist/build/swc')
const { loader, json } = require('./stageFLoader.cjs')
const content = require('../../helpers/proposalContent.js')

test.before(() => loadBindings())

test('список шаблонов читает только нужные услуги своего кабинета', async () => {
  const a = 'a'.repeat(24), b = 'b'.repeat(24), c = 'c'.repeat(24)
  const items = [{ defaults: { servicesIds: [a, b] } }, { defaults: { packages: [{ id: 'p', title: 'Пакет', lines: [] }] } }]
  const services = [{ _id: a, title: 'Услуга', description: 'Описание', price: 42, huge: 'x'.repeat(1000) }]
  let filter, fields, currentTenant = 'own', allowed = true, fail = false, calls = 0
  const query = value => ({ sort() { return this }, select(v) { fields = v; return this }, async lean() { if (fail) throw Error('db failure'); return value } })
  const route = loader({
    'next/server': { NextResponse: json },
    '@models/ProposalTemplates': { find: f => query(f.tenantId === 'own' ? items : []) },
    '@models/Services': { find: f => { calls++; filter = f; return query(services.filter(s => f.tenantId === 'own' && (!f._id || f._id.$in.includes(s._id)))) } },
    '@server/dbConnect': async () => {},
    '@server/proposalRequestContext': async () => ({ tenantId: currentTenant, user: currentTenant ? { _id: 'u' } : null }),
    '@server/getUserTariffAccess': async () => ({ allowProposals: allowed }),
    '@helpers/proposalAccess': { canUseProposalBuilder: x => x.allowProposals, PROPOSAL_BUILDER_ACCESS_ERROR: 'tariff' },
    '@helpers/proposalContent': content,
    '@helpers/proposalAppearance.mjs': { normalizeProposalAppearance: x => x },
    '@server/idempotentResourceCreation': { withCreationErrors: fn => fn },
  })('app/api/proposal-templates/route.js')
  const result = await route.GET({})
  assert.deepEqual(result.body.data, items.map(item => ({ ...item, defaults: content.materializeProposalTemplateDefaults(item.defaults, services) })))
  assert.deepEqual(filter, { tenantId: 'own', _id: { $in: [a, b] } })
  assert.equal(fields, '_id title description price')
  currentTenant = 'foreign'
  assert.deepEqual((await route.GET({})).body.data, [])
  assert.equal(calls, 1)
  currentTenant = 'own'; allowed = false
  assert.equal((await route.GET({})).status, 403)
  currentTenant = null
  assert.equal((await route.GET({})).status, 401)
  currentTenant = 'own'; allowed = true; fail = true
  await assert.rejects(route.GET({}), /db failure/)
  assert.notEqual(a, c)
})
