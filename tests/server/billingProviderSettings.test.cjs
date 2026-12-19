const assert = require('node:assert/strict')
const test = require('node:test')
const { createLoader } = require('./loadWithAliases.cjs')

test('провайдера оплаты Ведело меняет разработчик и только на настроенный банк', async () => {
  let context = { tenantId: 'owner', user: { _id: 'owner', role: 'user' } }
  let paymentProvider
  let writes = 0
  let ozonConfigured = false
  const SiteSettings = {
    findOne(filter) {
      assert.deepEqual(filter, { tenantId: null })
      return { select: () => ({ lean: async () => ({ billingPaymentProvider: paymentProvider }) }) }
    },
    async findOneAndUpdate(filter, update) {
      assert.deepEqual(filter, { tenantId: null })
      assert.deepEqual(Object.keys(update.$set), ['billingPaymentProvider'])
      paymentProvider = update.$set.billingPaymentProvider
      writes += 1
    },
  }
  const load = await createLoader({
    '@models/SiteSettings': SiteSettings,
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': async () => context,
    './tochka': { isTochkaConfigured: () => true },
    './yookassa': { isYookassaConfigured: () => true },
    './ozonBillingConfig.js': { isOzonBillingConfigured: () => ozonConfigured },
  })
  const { GET, PUT } = load.load('app/api/site/billing-provider/route.js')
  const publicConfig = load.load('app/api/billing/config/route.js')
  const { canCreateBillingPayment } = load.load('server/billingConfig.js')
  const change = (paymentProvider) => PUT(new Request('https://vedelo.test/api/site/billing-provider', {
    method: 'PUT', body: JSON.stringify({ paymentProvider, tenantId: 'foreign', secretKey: 'ignored' }),
  }))

  assert.equal((await GET()).status, 403)
  assert.equal((await change('ozon-pay')).status, 403)
  const legacy = await (await publicConfig.GET()).json()
  assert.equal(legacy.data.paymentProvider, 'tochka')
  assert.deepEqual(legacy.data.tariffDiscounts, { 3: 0, 6: 10, 12: 20 })
  assert.equal(legacy.data.paymentProviderConfigured, true)
  assert.equal(await canCreateBillingPayment('yookassa', context.user), false)

  context = { ...context, user: { ...context.user, role: 'dev' }, session: { user: { impersonation: { active: true } } } }
  assert.equal((await change('tochka')).status, 403)
  context = { ...context, session: null }
  assert.equal((await GET()).status, 200)
  assert.equal((await change('__proto__')).status, 400)
  assert.equal((await change('ozon-pay')).status, 409)
  assert.equal(writes, 0)
  ozonConfigured = true
  const saved = await (await change('ozon-pay')).json()
  assert.equal(saved.data.paymentProvider, 'ozon-pay')
  assert.equal(saved.data.providers.find(({ id }) => id === 'ozon-pay').configured, true)
  assert.equal(writes, 1)

  const current = await (await publicConfig.GET()).json()
  assert.equal(current.data.paymentProvider, 'ozon-pay')
  assert.equal(current.data.paymentProviderConfigured, true)
  assert.equal(current.data.providers, undefined)
  assert.equal(await canCreateBillingPayment('tochka', context.user), false)
  assert.equal(await canCreateBillingPayment('ozon-pay', context.user), true)
  assert.equal(await canCreateBillingPayment('yookassa', context.user), true)

  context = { ...context, user: { ...context.user, role: 'user' } }
  for (const oldProvider of ['tochka', 'yookassa']) {
    const checkout = load.load(`app/api/billing/${oldProvider}/create/route.js`)
    const response = await checkout.POST(new Request(`https://vedelo.test/api/billing/${oldProvider}/create`, {
      method: 'POST', body: JSON.stringify({ amount: 500 }),
    }))
    assert.equal(response.status, 409)
  }
})

test('скидки доступны для чтения, меняются только разработчиком и независимо от банка', async () => {
  const context = { tenantId: 'owner', user: { _id: 'owner', role: 'dev' } }
  const row = { billingPaymentProvider: 'tochka', tariffDiscounts: { 6: -1, 12: 55, secret: 'private' } }
  const writes = []
  const load = await createLoader({
    '@models/SiteSettings': {
      findOne(filter) {
        assert.deepEqual(filter, { tenantId: null })
        return { select: () => ({ lean: async () => row }) }
      },
      async findOneAndUpdate(filter, update, options) {
        assert.deepEqual(filter, { tenantId: null })
        assert.deepEqual(update.$setOnInsert, filter)
        assert.equal(options.runValidators, true)
        writes.push(update.$set)
        Object.assign(row, update.$set)
      },
    },
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': async () => context,
    './tochka': { isTochkaConfigured: () => false },
    './yookassa': { isYookassaConfigured: () => true },
    './ozonBillingConfig.js': { isOzonBillingConfigured: () => false },
  })
  const { GET, PUT } = load.load('app/api/site/billing-provider/route.js')
  const publicConfig = load.load('app/api/billing/config/route.js')
  const readDiscounts = async () => (await (await publicConfig.GET()).json()).data.tariffDiscounts
  const save = (body) => PUT(new Request('https://vedelo.test/api/site/billing-provider', {
    method: 'PUT', body: JSON.stringify({ ...body, tenantId: 'foreign', secret: 'ignored' }),
  }))
  const tariffDiscounts = { 3: 5, 6: 10, 12: 20 }
  assert.deepEqual(await readDiscounts(), { 3: 0, 6: 0, 12: 55 })
  for (const user of [
    { role: 'user' }, { role: 'admin' }, { role: 'dev', archive: true },
    { role: 'dev', impersonation: { active: true } },
  ]) {
    context.user = { _id: 'owner', ...user }
    assert.equal((await GET()).status, 403)
    assert.equal((await save({ tariffDiscounts })).status, 403)
  }
  context.user = { _id: 'owner', role: 'dev' }
  context.tenantId = null
  assert.equal((await save({ tariffDiscounts })).status, 403)
  context.tenantId = 'owner'
  assert.equal((await save({})).status, 400)
  for (const invalid of [
    null, [], {}, { 6: 10 }, { 12: 10 }, { ...tariffDiscounts, 1: 5 },
    { ...tariffDiscounts, 3: 100 }, { ...tariffDiscounts, 3: '5' },
    { ...tariffDiscounts, 6: -1 }, { ...tariffDiscounts, 12: 100 },
    { ...tariffDiscounts, 12: 1.5 }, { ...tariffDiscounts, 6: '10' },
    { ...tariffDiscounts, 6: { $gt: 1 } }, { ...tariffDiscounts, 12: null },
  ]) {
    assert.equal((await save({ paymentProvider: 'yookassa', tariffDiscounts: invalid })).status, 400)
  }
  assert.equal((await save({ tariffDiscounts, paymentProvider: 'ozon-pay' })).status, 409)
  assert.equal(writes.length, 0)
  const changed = await (await save({ tariffDiscounts })).json()
  assert.deepEqual(changed.data.tariffDiscounts, tariffDiscounts)
  assert.deepEqual(writes, [{ tariffDiscounts }])
  assert.deepEqual(await readDiscounts(), tariffDiscounts)
  assert.equal((await save({ paymentProvider: 'yookassa' })).status, 200)
  assert.deepEqual((await (await GET()).json()).data.tariffDiscounts, tariffDiscounts)
  assert.deepEqual(writes[1], { billingPaymentProvider: 'yookassa' })
  assert.equal((await save({ tariffDiscounts: { 3: 0, 6: 0, 12: 99 } })).status, 200)
  assert.deepEqual(await readDiscounts(), { 3: 0, 6: 0, 12: 99 })
})
