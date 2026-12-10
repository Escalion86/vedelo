const assert = require('node:assert/strict')
const test = require('node:test')
const { createLoader } = require('./loadWithAliases.cjs')

const paymentId = '66a000000000000000000001'
const tenantId = '66a000000000000000000002'
const userId = '66a000000000000000000003'

const setup = async () => {
  const calls = []
  const state = { selected: 'ozon-pay', configured: true, payment: null }
  class OzonBillingError extends Error {}
  const checkout = { paymentId, status: 'pending', amount: 500, confirmationUrl: 'https://pay.ozon.ru/fixture' }
  const { load } = await createLoader({
    '@models/Payments': {
      findOne: (filter) => {
        calls.push(['find', filter])
        return { lean: async () => state.payment }
      },
    },
    '@models/Users': {},
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async () => ({ user: { _id: userId }, tenantId }),
    '@server/billingConfig': { getBillingConfig: async () => ({ paymentProvider: state.selected, paymentProviderConfigured: state.configured }) },
    '@server/mobile/billingStore': { loadMobileBilling: async () => ({ account: { balance: 500 } }) },
    '@server/ozonBilling': {
      OzonBillingError,
      createOzonBillingPayment: async (params) => {
        calls.push(['create', params])
        return { data: checkout, status: 201 }
      },
      syncOzonBillingPayment: async (params) => {
        calls.push(['sync-ozon', params])
        return { ok: true, status: 'succeeded' }
      },
    },
    '@server/tochka': {},
    '@server/yookassa': {},
    '@server/tochkaPaymentProcessing': {
      syncTochkaPayment: async () => {
        calls.push(['sync-tochka'])
        return { ok: true }
      },
    },
    '@server/yookassaPaymentProcessing': {},
  })
  return {
    state,
    calls,
    checkout,
    create: load('app/api/mobile/v1/billing/topup/route.js').POST,
    sync: load('app/api/mobile/v1/billing/topup/[id]/sync/route.js').POST,
  }
}

test('Android создаёт пополнение в выбранном Ozon Pay с областью текущего аккаунта', async () => {
  const { create, checkout, calls, state } = await setup()
  const request = () => new Request('https://vedelo.ru/api/mobile/v1/billing/topup', {
    method: 'POST',
    body: JSON.stringify({ amount: 500, provider: 'tochka', tenantId: 'foreign', purpose: 'tariff' }),
  })
  const response = await create(request())
  assert.equal(response.status, 201)
  assert.deepEqual((await response.json()).data, checkout)
  assert.deepEqual(calls, [['create', {
    body: { purpose: 'balance', amount: 500, idempotenceKey: undefined },
    userId, tenantId, returnUrl: 'https://vedelo.ru/payment?mobile=1',
  }]])
  state.configured = false
  assert.equal((await create(request())).status, 503)
  assert.equal(calls.length, 1)
  state.selected = 'tochka'
  state.configured = true
  const retry = new Request('https://vedelo.ru/api/mobile/v1/billing/topup', {
    method: 'POST',
    body: JSON.stringify({ amount: 500, expectedPaymentProvider: 'ozon-pay' }),
  })
  assert.equal((await create(retry)).status, 409)
  assert.equal(calls.length, 1)
})

test('Android проверяет доступ до обращения к банку и сверяет исходного провайдера после переключения', async () => {
  const { sync, state, calls } = await setup()
  const routeContext = { params: Promise.resolve({ id: paymentId }) }
  const foreign = await sync({}, routeContext)
  assert.equal(foreign.status, 404)
  assert.deepEqual(calls, [['find', {
    _id: paymentId, userId, tenantId, purpose: 'balance', provider: { $in: ['tochka', 'yookassa', 'ozon-pay'] },
  }]])
  state.selected = 'tochka'
  state.payment = { provider: 'ozon-pay' }
  assert.equal((await (await sync({}, routeContext)).json()).data.paymentStatus, 'succeeded')
  assert.deepEqual(calls.at(-1), ['sync-ozon', { paymentId, userId, tenantId }])
  state.payment = { provider: 'tochka' }
  assert.equal((await (await sync({}, routeContext)).json()).data.paymentStatus, 'succeeded')
  assert.deepEqual(calls.at(-1), ['sync-tochka'])
})
