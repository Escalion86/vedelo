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
import loader from './loadWithAliases.cjs'

const paymentId = 'c91e24f2-dc54-4b2e-aa94-da202eb7ead4'
const refundId = '678a07fb-94d2-43fa-83fd-6ecb963a27ca'
const bankKopecks = (value) => ({ currencyCode: '643', value })
const subscriptionPayment = (provider) => ({
  source: provider, provider, providerPaymentId: paymentId, amount: 18.25,
  bankRefund: { key: '90000000-0000-4000-8000-000000000001', cancellationId: 'request', amountKopecks: 425 },
})
const adapters = async (mocks) => (await loader.createLoader({
  './ozonBillingConfig': { getOzonBillingCredentials: () => ({}) },
  './ozonBilling': { getOzonBillingOrderIdentity: () =>
    ({ _id: 'source', bankOrderId: paymentId, isTest: false, amountKopecks: 1825 }) },
  './tochka': {}, './yookassa': {}, './ozonPayClient.mjs': {},
  ...mocks,
})).load('server/platformRefundProviders.js')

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

test('ЮKassa сверяет исходную сумму и не переиспользует прошлый возврат той же суммы', async () => {
  const rub = (value) => ({ currency: 'RUB', value })
  const payment = subscriptionPayment('yookassa')
  const bank = { id: paymentId, test: false, amount: rub('18.25'), status: 'succeeded', refundable: true }
  const refunds = { items: [] }
  const { inspectPlatformRefund: inspect, submitPlatformRefund: submit } = await adapters({
    './yookassa': {
      getYookassaPayment: async () => bank,
      listYookassaRefunds: async () => refunds,
      createYookassaRefund: async (input) => {
        assert.deepEqual(input, { paymentId, amountKopecks: 425, idempotenceKey: payment.bankRefund.key })
        return { id: 'new' }
      },
    },
  })
  const state = async () => (await inspect(payment)).state
  bank.payment_method = { type: 'b2b_sberbank' }
  assert.equal(await state(), 'review')
  bank.payment_method = { type: 'sbp' }
  for (const amountKopecks of [99, 1750]) {
    payment.bankRefund.amountKopecks = amountKopecks
    assert.equal(await state(), 'review')
  }
  payment.bankRefund.amountKopecks = 425
  bank.amount = rub('4.25')
  await assert.rejects(inspect(payment))
  bank.amount = rub('18.25')
  assert.equal(await state(), 'paid')
  assert.equal(await submit(payment), 'new')
  const previous = { id: 'previous', payment_id: paymentId, amount: rub('4.25'), status: 'succeeded' }
  bank.refunded_amount = rub('4.25')
  refunds.items.push(previous)
  payment.subscriptionRefunds = [{ providerRefundId: previous.id, amountKopecks: 425 }]
  assert.equal(await state(), 'paid')
  const current = { ...previous, id: 'new', status: 'pending' }
  refunds.items.push(current)
  assert.equal(await state(), 'pending')
  current.status = 'succeeded'
  assert.equal(await state(), 'review')
  bank.refunded_amount = rub('8.50')
  assert.deepEqual(await inspect(payment), { state: 'refunded', providerRefundId: 'new' })
  payment.bankRefund.providerRefundId = 'different'
  assert.equal(await state(), 'review')
  payment.bankRefund.providerRefundId = 'new'
  refunds.next_cursor = 'more'
  assert.equal(await state(), 'review')
  delete refunds.next_cursor
  refunds.items.push(current)
  assert.equal(await state(), 'review')
})

test('Точка подтверждает сумму частичного возврата по Order и статусу исходной операции', async () => {
  const payment = subscriptionPayment('tochka')
  const bank = { operationId: paymentId, amount: 18.25, status: 'APPROVED' }
  const { inspectPlatformRefund: inspect, submitPlatformRefund: submit } = await adapters({
    './tochka': {
      getTochkaRefundStatus: async () => bank,
      createTochkaRefund: async (input) => {
        assert.deepEqual(input, { operationId: paymentId, amountKopecks: 425 })
        return { isRefund: true, orderId: 7 }
      },
    },
  })
  const state = async () => (await inspect(payment)).state
  bank.paymentType = 'digitalRuble'
  assert.equal(await state(), 'review')
  bank.paymentType = 'sbp'
  assert.equal(await state(), 'paid')
  assert.equal(await submit(payment), '7')
  bank.status = 'ON-REFUND'
  assert.equal(await state(), 'pending')
  bank.status = 'REFUNDED_PARTIALLY'
  assert.equal(await state(), 'review')
  bank.Order = [{ orderId: '7', type: 'refund', amount: 4.26 }]
  assert.equal(await state(), 'review')
  bank.Order[0].amount = 4.25
  assert.deepEqual(await inspect(payment), { state: 'refunded', providerRefundId: '7' })
  payment.bankRefund.providerRefundId = 'other'
  assert.equal(await state(), 'review')
  delete payment.bankRefund.providerRefundId
  bank.status = 'REFUNDED'
  assert.equal(await state(), 'review')
  payment.subscriptionRefunds = [{ providerRefundId: '7', amountKopecks: 425 }]
  payment.bankRefund.amountKopecks = 1400
  bank.Order.push({ orderId: '8', type: 'refund', amount: 14 })
  assert.deepEqual(await inspect(payment), { state: 'refunded', providerRefundId: '8' })
})

test('Ozon принимает частичный возврат только для явно разрешённой позиции с проверенным остатком', async () => {
  const payment = subscriptionPayment('ozon-pay')
  const position = { id: '4', price: bankKopecks('1825'), remainingAmount: bankKopecks('1825'), refundType: 'TYPE_FULL' }
  const bank = {
    id: paymentId, extId: 'source', status: 'STATUS_PAID', mode: 'MODE_FULL', isTestMode: false,
    originalAmount: bankKopecks('1825'), remainingAmount: bankKopecks('1825'),
    items: [{ type: 'TYPE_SERVICE', positions: [position] }], operations: [],
  }
  const sent = []
  const { inspectPlatformRefund: inspect, preparePlatformRefundSubmission: prepare,
    submitPlatformRefund: submit } = await adapters({
    './ozonPayClient.mjs': {
      ...await import('../../server/ozonPayClient.mjs'),
      getOzonPayOrderStatus: async () => bank,
      getOzonPayOrderDetails: async () => bank,
      refundOzonPayOrder: async (request) => sent.push(request),
    },
  })
  const verified = await inspect(payment)
  assert.equal(verified.state, 'paid')
  await assert.rejects(prepare(payment, verified), { kind: 'rejected' })
  position.refundType = 'TYPE_PARTIAL'
  position.remainingAmount = bankKopecks('1824')
  await assert.rejects(prepare(payment, verified), { kind: 'rejected' })
  position.remainingAmount = bankKopecks('1825')
  await submit(payment, verified, await prepare(payment, verified))
  const extId = payment.bankRefund.key.replaceAll('-', '')
  assert.deepEqual(sent, [{ id: paymentId, extId, amountKopecks: 425, positions: [{ id: '4', amountKopecks: 425 }] }])
  payment.bankRefund.attemptedAt = new Date()
  bank.operations.push({ operationType: 'REFUND', extId, status: 'REFUND_SUCCESS', amount: bankKopecks('425') })
  assert.equal((await inspect(payment)).state, 'review')
  bank.remainingAmount = position.remainingAmount = bankKopecks('1400')
  assert.deepEqual(await inspect(payment), { state: 'refunded', providerRefundId: extId })
  bank.operations[0].extId = 'external'
  assert.equal((await inspect(payment)).state, 'review')
  delete payment.bankRefund.attemptedAt
  assert.deepEqual(await inspect(payment), { state: 'refunded', providerRefundId: 'external' })
  payment.subscriptionRefunds = [{ providerRefundId: 'external', amountKopecks: 425 }]
  const remainder = await inspect(payment)
  assert.equal(remainder.state, 'paid')
  assert.deepEqual(await prepare(payment, remainder), [{ id: '4', amountKopecks: 425 }])
  bank.status = 'STATUS_REFUNDED'
  assert.equal((await inspect(payment)).state, 'review')
})
