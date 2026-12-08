import assert from 'node:assert/strict'
import test from 'node:test'
import {
  createOzonPayOrder,
  getOzonPayOrderDetails,
  getOzonPayOrderStatus,
  OzonPayApiError,
  verifyOzonPayNotificationSignature,
} from '../../server/ozonPayClient.mjs'

const orderId = '0f6da6a0-d15c-42d7-bb47-c36e1721064e'
const credentials = {
  accessKey: 'test-access',
  secretKey: 'signature-test-secret',
  extId: 'order-123',
}
const order = {
  id: orderId,
  extId: credentials.extId,
  status: 'STATUS_PAID',
  isTestMode: false,
  originalAmount: { currencyCode: '643', value: '10050' },
}

test('createOrder подписывает заказ как в документации и передаёт фискальную позицию услуги', async () => {
  const input = {
    accessKey: '63fd43a4-f16d-4c3a-9bdf-50f2328781db',
    secretKey: 'PnHtbKc0lLiTlo4WITnWB44Qb1kpygRl',
    extId: 'MyOrderID-1',
    expiresAt: '2025-10-01T20:00:00.000Z',
    amountKopecks: 100,
    serviceName: 'Оказанная услуга',
    vat: 'VAT_NONE',
    receiptEmail: 'customer@example.test',
    notificationUrl: 'https://vedelo.example.test/ozon-webhook',
    successUrl: 'https://vedelo.example.test/success',
    failUrl: 'https://vedelo.example.test/fail',
  }
  const createdOrder = {
    id: orderId,
    extId: input.extId,
    status: 'STATUS_PAYMENT_PENDING',
    payLink: 'https://checkout.example.test/order',
    isTestMode: true,
  }
  const bodies = []
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://payapi.ozon.ru/v1/createOrder')
    assert.equal(options.method, 'POST')
    assert.equal(options.redirect, 'error')
    assert.ok(options.signal instanceof AbortSignal)
    bodies.push(JSON.parse(options.body))
    return Response.json({ order: createdOrder })
  }

  assert.deepEqual(await createOzonPayOrder(input, { fetchImpl }), createdOrder)
  assert.deepEqual(await createOzonPayOrder(input, { fetchImpl }), createdOrder)
  assert.deepEqual(bodies[0], bodies[1])
  const amount = { currencyCode: '643', value: '100' }
  assert.deepEqual(bodies[0], {
    accessKey: input.accessKey,
    expiresAt: input.expiresAt,
    extId: input.extId,
    amount,
    paymentAlgorithm: 'PAY_ALGO_SMS',
    fiscalizationType: 'FISCAL_TYPE_SINGLE',
    enableFiscalization: true,
    mode: 'MODE_FULL',
    items: [{ name: input.serviceName, price: amount, quantity: 1, type: 'TYPE_SERVICE', vat: 'VAT_NONE' }],
    receiptEmail: input.receiptEmail,
    notificationUrl: input.notificationUrl,
    successUrl: input.successUrl,
    failUrl: input.failUrl,
    requestSign: '406d29c45ffcb991eb40c3fbce98e714c1ed8963fee0024d7c3ba80dabc407bd',
  })
})

test('сверка и восстановление используют подписанный extId одного заказа', async () => {
  const paths = []
  const fetchImpl = async (url, { method, body, cache }) => {
    assert.equal(method, 'POST')
    assert.equal(cache, 'no-store')
    assert.deepEqual(JSON.parse(body), {
      accessKey: credentials.accessKey,
      extId: credentials.extId,
      requestSign: 'b60fb832d0dbe85082d6592bbcae6a124a063b3db694d8a9a3a19cc14a67f5ed',
    })
    const path = new URL(url).pathname
    paths.push(path)
    return Response.json(path === '/v1/getOrderStatus' ? order : { order })
  }
  assert.deepEqual(await getOzonPayOrderStatus(credentials, { fetchImpl }), order)
  assert.deepEqual(await getOzonPayOrderDetails(credentials, { fetchImpl }), order)
  assert.deepEqual(paths, ['/v1/getOrderStatus', '/v1/getOrderDetails'])
})

test('сверка отклоняет несовпадающий extId и некорректный ответ', async () => {
  for (const payload of [null, {}, { ...order, extId: 'another-order' }]) {
    await assert.rejects(getOzonPayOrderStatus(credentials, {
      fetchImpl: async () => Response.json(payload),
    }), { name: 'OzonPayApiError', kind: 'invalid_response' })
  }
})

test('ошибки банка классифицируются без передачи исходного сообщения', async () => {
  const testCases = [
    [400, 16, 'auth'],
    [400, 3, 'rejected'],
    [404, 5, 'not_found'],
    [404, 2, 'invalid_response'],
    [429, 13, 'unavailable'],
    [500, 13, 'unavailable'],
  ]
  for (const [status, code, kind] of testCases) {
    await assert.rejects(getOzonPayOrderStatus(credentials, {
      fetchImpl: async () => Response.json({ code, message: 'private bank response' }, { status }),
    }), (error) => {
      assert.ok(error instanceof OzonPayApiError)
      assert.equal(error.status, status)
      assert.equal(error.kind, kind)
      assert.doesNotMatch(error.message, /private bank response/)
      return true
    })
  }
  await assert.rejects(getOzonPayOrderStatus(credentials, {
    fetchImpl: async () => new Response('unusable body'),
  }), { kind: 'invalid_response' })
  await assert.rejects(getOzonPayOrderStatus(credentials, {
    fetchImpl: async () => { throw new Error('network error') },
  }), { kind: 'unavailable' })
})

test('уведомление сверяет подпись подписанных полей, включая отсутствующий transactionID', () => {
  const secrets = { accessKey: 'test-access', notificationSecretKey: 'notification-test-secret' }
  const payload = {
    orderID: orderId,
    transactionID: 123456,
    extOrderID: 'order-123',
    amount: 10050,
    currencyCode: '643',
    requestSign: 'd09406d4635dc59f8deda15bc0e34a3fb6fcf933f0b4959e3194ef6db6a0dfbe',
  }
  assert.equal(verifyOzonPayNotificationSignature(payload, secrets), true)
  assert.equal(verifyOzonPayNotificationSignature({
    ...payload,
    transactionID: undefined,
    requestSign: '9d128052f21adce5305c61cc8e6b22718987082c699b606abfbb751ba117672f',
  }, secrets), true)
  for (const change of [
    { orderID: 'other-order' },
    { extOrderID: 'other-tenant' },
    { accessKey: 'other-key' },
    { amount: 10051 },
    { transactionID: [] },
    { currencyCode: '840' },
    { requestSign: 'invalid' },
  ]) {
    assert.equal(verifyOzonPayNotificationSignature({ ...payload, ...change }, secrets), false)
  }
  assert.equal(verifyOzonPayNotificationSignature(payload, {
    ...secrets,
    notificationSecretKey: 'incorrect-secret',
  }), false)
})
