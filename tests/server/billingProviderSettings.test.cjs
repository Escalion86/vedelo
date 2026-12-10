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
