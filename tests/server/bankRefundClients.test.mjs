import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import {
  getOzonFullRefundPositions,
  getOzonPayOrderDetails,
  getOzonRefundOperationStatus,
  refundOzonPayOrder,
} from '../../server/ozonPayClient.mjs'
import { createTochkaRefund, getTochkaRefundStatus } from '../../server/tochka.js'
import { createYookassaRefund, getYookassaRefund, listYookassaRefunds } from '../../server/yookassa.js'

const paymentId = 'c91e24f2-dc54-4b2e-aa94-da202eb7ead4'
const refundId = '678a07fb-94d2-43fa-83fd-6ecb963a27ca'
const bankKopecks = (value) => ({ currencyCode: '643', value })

function fixtureEnv(t, values) {
  const keys = Object.keys(values)
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  Object.assign(process.env, values)
  t.after(() => {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key]
      else process.env[key] = previous[key]
    }
  })
}

test('Ozon Pay signs a full refund using its own stable extId and exact line amounts', async () => {
  const order = {
    id: paymentId,
    extId: 'original-merchant-order',
    status: 'STATUS_PAID',
    mode: 'MODE_FULL',
    remainingAmount: bankKopecks('1825'),
    items: [{ positions: [
      { id: '9223372036854775807', price: bankKopecks('1400'), remainingAmount: bankKopecks('1400'), refundType: 'TYPE_FULL' },
      { id: '2', price: bankKopecks('425'), remainingAmount: bankKopecks('425'), refundType: 'TYPE_PARTIAL' },
    ] }],
  }
  const operation = {
    extId: 'merchant-refund', operationType: 'REFUND', status: 'REFUND_SUCCESS', amount: bankKopecks('1825'),
  }
  const details = await getOzonPayOrderDetails({ accessKey: 'merchant-access', secretKey: 'merchant-secret', extId: order.extId }, {
    fetchImpl: async (url) => {
      assert.equal(url, 'https://payapi.ozon.ru/v1/getOrderDetails')
      return Response.json({ item: order, operations: operation })
    },
  })
  assert.deepEqual(details.operations, [operation])
  assert.equal(getOzonRefundOperationStatus(details, operation.extId, 1825), 'REFUND_SUCCESS')
  assert.equal(getOzonRefundOperationStatus(details, 'another-attempt', 1825), null)
  assert.equal(getOzonRefundOperationStatus(details, operation.extId, 1824), null)
  assert.equal(getOzonRefundOperationStatus({
    operations: [{ ...operation, status: 'REFUND_FAILED' }, { ...operation, amount: { currencyCode: '840', value: '1825' } }],
  }, operation.extId, 1825), 'REFUND_FAILED')
  const positions = getOzonFullRefundPositions(details, 1825)
  assert.deepEqual(positions, [{ id: '9223372036854775807', amountKopecks: 1400 }, { id: '2', amountKopecks: 425 }])

  const input = {
    accessKey: 'merchant-access', secretKey: 'merchant-secret', id: paymentId,
    extId: 'merchant-refund', amountKopecks: 1825, positions,
  }
  const sent = []
  const fetchImpl = async (url, options) => {
    assert.equal(url, 'https://payapi.ozon.ru/v1/refundOrder')
    assert.equal(options.method, 'POST')
    assert.equal(options.cache, 'no-store')
    sent.push(JSON.parse(options.body))
    return Response.json({})
  }
  assert.deepEqual(await refundOzonPayOrder(input, { fetchImpl }), {})
  await refundOzonPayOrder(input, { fetchImpl })
  const fingerprint = `${paymentId}merchant-refundmerchant-access6431825merchant-secret`
  assert.deepEqual(sent[0], {
    accessKey: 'merchant-access', id: paymentId, extId: 'merchant-refund', amount: bankKopecks('1825'),
    positions: [{ id: '9223372036854775807', amount: bankKopecks('1400') }, { id: '2', amount: bankKopecks('425') }],
    requestSign: createHash('sha256').update(fingerprint).digest('hex'),
  })
  assert.deepEqual(sent[1], sent[0])
  assert.throws(() => getOzonFullRefundPositions({ ...details, remainingAmount: bankKopecks('1824') }, 1825), { kind: 'rejected' })
  for (const inconsistent of [
    { remainingAmount: bankKopecks('399') },
    { price: { currencyCode: '840', value: '425' } },
    { refundType: 'TYPE_RESTRICTED' },
  ]) {
    const changedPosition = { ...order.items[0].positions[1], ...inconsistent }
    const changedOrder = { ...details, items: [{ positions: [order.items[0].positions[0], changedPosition] }] }
    assert.throws(() => getOzonFullRefundPositions(changedOrder, 1825), { kind: 'rejected' })
  }
  for (const change of [{ extId: '' }, { amountKopecks: 1824 }, { positions: [...positions, positions[0]] }]) {
    await assert.rejects(refundOzonPayOrder({ ...input, ...change }, { fetchImpl }), { kind: 'rejected' })
  }
  assert.equal(sent.length, 2)
})

test('Точка принимает рубли, а сверка читает нужную оплату с историей возвратов', async (t) => {
  fixtureEnv(t, { TOCHKA_API_TOKEN: 'fixture-token', TOCHKA_API_URL: 'https://enter.tochka.com/uapi' })
  const paymentPath = `https://enter.tochka.com/uapi/acquiring/v1.0/payments/${paymentId}`
  const payment = { operationId: paymentId, amount: 18.25, status: 'REFUNDED', Order: [
    { orderId: '7', type: 'refund', amount: 18.25, time: '2026-12-10T09:00:00Z' },
  ] }
  const refund = { operationId: paymentId, amount: '18.25', isRefund: true, orderId: 7, date: '2026-12-10' }
  let postCount = 0
  const fetchImpl = async (url, { method, headers, body }) => {
    assert.equal(headers.Authorization, 'Bearer fixture-token')
    if (method === 'POST') {
      postCount += 1
      assert.equal(url, `${paymentPath}/refund`)
      assert.deepEqual(JSON.parse(body), { Data: { amount: 18.25 } })
      return Response.json({ Data: refund })
    }
    assert.equal(method, 'GET')
    assert.equal(url, paymentPath)
    assert.equal(body, undefined)
    return Response.json({ Data: { Operation: [{ operationId: 'unrelated' }, payment] } })
  }
  assert.deepEqual(await createTochkaRefund({ operationId: paymentId, amountKopecks: 1825 }, { fetchImpl }), refund)
  assert.deepEqual(await getTochkaRefundStatus(paymentId, { fetchImpl }), payment)
  assert.equal(postCount, 1)

  await assert.rejects(createTochkaRefund({ operationId: paymentId, amountKopecks: 1825 }, {
    fetchImpl: async () => Response.json({ Data: { ...refund, amount: '18.24' } }),
  }), { kind: 'invalid_response' })
  let failedCount = 0
  await assert.rejects(createTochkaRefund({ operationId: paymentId, amountKopecks: 1825 }, {
    fetchImpl: async () => {
      failedCount += 1
      return Response.json({ message: 'private bank response' }, { status: 424 })
    },
  }), (error) => {
    assert.equal(error.kind, 'unavailable')
    assert.doesNotMatch(error.message, /private bank response/)
    return true
  })
  assert.equal(failedCount, 1)
})

test('ЮKassa повторяет тело и UUID, затем проверяет возврат и список через GET', async (t) => {
  fixtureEnv(t, { YOOKASSA_SHOP_ID: 'fixture-shop', YOOKASSA_SECRET_KEY: 'fixture-secret' })
  const idempotenceKey = '9b395337-d69a-45b7-9b5b-1a2e3b0fbe0f'
  const amount = { value: '18.25', currency: 'RUB' }
  const pending = { id: refundId, payment_id: paymentId, status: 'pending', amount }
  const succeeded = { ...pending, status: 'succeeded', receipt_registration: 'pending' }
  const sent = []
  const fetchImpl = async (url, options) => {
    assert.equal(options.headers.Authorization, `Basic ${Buffer.from('fixture-shop:fixture-secret').toString('base64')}`)
    if (options.method === 'POST') {
      assert.equal(url, 'https://api.yookassa.ru/v3/refunds')
      assert.equal(options.headers['Idempotence-Key'], idempotenceKey)
      sent.push(JSON.parse(options.body))
      return Response.json(pending)
    }
    assert.equal(options.method, 'GET')
    assert.equal(options.body, undefined)
    assert.equal(options.headers['Idempotence-Key'], undefined)
    const path = new URL(url)
    if (path.pathname === '/v3/refunds') {
      assert.equal(path.searchParams.get('payment_id'), paymentId)
      assert.equal(path.searchParams.get('cursor'), 'opaque & cursor')
      return Response.json({ items: [succeeded], next_cursor: 'next' })
    }
    assert.equal(path.pathname, `/v3/refunds/${refundId}`)
    return Response.json(succeeded)
  }
  const input = { paymentId, amountKopecks: 1825, idempotenceKey }
  assert.deepEqual(await createYookassaRefund(input, { fetchImpl }), pending)
  assert.deepEqual(await createYookassaRefund(input, { fetchImpl }), pending)
  assert.deepEqual(sent, [{ payment_id: paymentId, amount }, { payment_id: paymentId, amount }])
  assert.deepEqual(await getYookassaRefund(refundId, { fetchImpl }), succeeded)
  assert.deepEqual(await listYookassaRefunds({ paymentId, cursor: 'opaque & cursor' }, { fetchImpl }), {
    items: [succeeded], next_cursor: 'next',
  })

  await assert.rejects(createYookassaRefund({ ...input, idempotenceKey: undefined }, { fetchImpl }), { kind: 'rejected' })
  await assert.rejects(createYookassaRefund(input, {
    fetchImpl: async () => Response.json({ ...pending, payment_id: 'another-payment' }),
  }), { kind: 'invalid_response' })
  await assert.rejects(getYookassaRefund(refundId, {
    fetchImpl: async () => Response.json({ ...succeeded, amount: { ...amount, currency: 'USD' } }),
  }), { kind: 'invalid_response' })
  await assert.rejects(createYookassaRefund(input, {
    fetchImpl: async () => new Response('private response', { status: 500 }),
  }), { kind: 'unavailable', status: 500 })
  assert.equal(sent.length, 2)
})
