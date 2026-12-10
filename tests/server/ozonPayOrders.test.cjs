const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { createHash, randomUUID } = require('node:crypto')
const { once } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')

const binary = process.env.OZON_PAY_TEST_MONGOD
const secretKey = 'fixture-merchant-secret'
const notificationSecretKey = 'fixture-notification-secret'
const accessKey = 'fixture-access-key'

function makeNotification(order, overrides = {}) {
  const body = {
    orderID: order.bankOrderId,
    extOrderID: String(order._id),
    transactionID: 12345,
    amount: order.amountKopecks,
    currencyCode: '643',
    operationType: 'Payment',
    status: 'Completed',
    testMode: 0,
    ...overrides,
  }
  const signedFields = [
    accessKey, body.orderID, body.transactionID, body.extOrderID, body.amount, body.currencyCode,
    notificationSecretKey,
  ]
  body.requestSign = createHash('sha256').update(signedFields.join('|')).digest('hex')
  return body
}

test('Ozon Pay persists and reconciles tenant-scoped orders with MongoDB', {
  skip: !binary,
  timeout: 90000,
}, async (t) => {
  const tempRoot = path.resolve(os.tmpdir())
  const directory = fs.mkdtempSync(path.join(tempRoot, 'vedelo-ozon-pay-'))
  const portProbe = net.createServer()
  await new Promise((resolve) => portProbe.listen(0, '127.0.0.1', resolve))
  const port = portProbe.address().port
  await new Promise((resolve) => portProbe.close(resolve))
  const mongo = spawn(binary, [
    '--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port), '--quiet',
  ], { stdio: 'ignore', windowsHide: true })
  const exited = once(mongo, 'exit')
  const previousKey = process.env.OZON_PAY_ENCRYPTION_KEY
  process.env.OZON_PAY_ENCRYPTION_KEY = '2a'.repeat(32)

  try {
    await mongoose.connect(`mongodb://127.0.0.1:${port}/ozon_pay_test`, { serverSelectionTimeoutMS: 30000 })
    const objectId = mongoose.Schema.Types.ObjectId
    const Events = mongoose.model('OzonPayTestEvents', new mongoose.Schema({
      tenantId: objectId, clientId: objectId, status: String,
    }))
    const Clients = mongoose.model('OzonPayTestClients', new mongoose.Schema({ tenantId: objectId }))
    const tenantId = String(new mongoose.Types.ObjectId())
    const foreignTenant = String(new mongoose.Types.ObjectId())
    const tariffAccess = new Map([[tenantId, true], [foreignTenant, true]])
    let context = { tenantId, user: { _id: tenantId } }
    const getContext = async () => context
    const bankOrders = new Map()
    const createCalls = []
    const refundCalls = []
    let statusCalls = 0
    let loseCreateResponse = false
    let nextTestMode = false
    let nextRefundResponse = 'confirmed'
    const fetchImpl = async (url, { method, body }) => {
      assert.equal(method, 'POST')
      assert.equal(new URL(url).origin, 'https://payapi.ozon.ru')
      const { extId, amount, id, positions } = JSON.parse(body)
      const endpoint = new URL(url).pathname
      if (endpoint === '/v1/createOrder') {
        createCalls.push(body)
        if (!bankOrders.has(extId)) {
          bankOrders.set(extId, {
            id: randomUUID(), extId, status: 'STATUS_PAYMENT_PENDING',
            payLink: `https://pay.ozon.ru/test/${extId}`,
            originalAmount: amount, remainingAmount: amount, isTestMode: nextTestMode,
            mode: 'MODE_FULL', items: [{ positions: [{ id: '917', price: amount, remainingAmount: amount }] }],
          })
          nextTestMode = false
        }
        if (loseCreateResponse) {
          loseCreateResponse = false
          throw new Error('simulated network loss')
        }
        return Response.json({ order: bankOrders.get(extId) })
      }
      if (endpoint === '/v1/refundOrder') {
        const order = [...bankOrders.values()].find((item) => item.id === id)
        assert.ok(order)
        assert.deepEqual(amount, order.originalAmount)
        assert.deepEqual(positions, [{ id: '917', amount }])
        refundCalls.push({ id, extId })
        const result = nextRefundResponse
        nextRefundResponse = 'confirmed'
        if (result === 'failed_response_lost') {
          order.refundOperation = { operationType: 'REFUND', status: 'REFUND_FAILED', extId, amount }
          throw new Error('simulated network loss before receiving the result')
        }
        order.status = 'STATUS_REFUNDED'
        if (result === 'unknown_after_request') throw new Error('simulated network loss after submission')
        return Response.json({})
      }
      const order = bankOrders.get(extId)
      if (!order) return Response.json({ code: 5 }, { status: 404 })
      if (endpoint === '/v1/getOrderDetails') return Response.json({ order, operations: order.refundOperation })
      assert.equal(endpoint, '/v1/getOrderStatus')
      statusCalls += 1
      const { payLink, ...status } = order
      return Response.json(status)
    }
    const adapter = await import('../../server/ozonPayClient.mjs')
    const bankClient = {
      ...adapter,
      createOzonPayOrder: (data) => adapter.createOzonPayOrder(data, { fetchImpl }),
      getOzonPayOrderStatus: (data) => adapter.getOzonPayOrderStatus(data, { fetchImpl }),
      getOzonPayOrderDetails: (data) => adapter.getOzonPayOrderDetails(data, { fetchImpl }),
      refundOzonPayOrder: (data) => adapter.refundOzonPayOrder(data, { fetchImpl }),
    }
    const activities = []
    const loader = await createLoader({
      '@models/Events': Events,
      '@models/Clients': Clients,
      '@server/dbConnect': async () => {},
      '@server/getRequestContext': getContext,
      '@server/getTenantContext': getContext,
      '@server/getUserTariffAccess': async (id) => ({ allowOzonPayIntegration: tariffAccess.get(String(id)) === true }),
      '@server/activityHistory': { recordActivityHistory: async (activity) => activities.push(activity) },
      './ozonPayClient.mjs': bankClient,
      '@server/ozonPayClient.mjs': bankClient,
    })
    const OzonPaySettings = loader.load('models/OzonPaySettings.js').default
    const OzonPayOrders = loader.load('models/OzonPayOrders.js').default
    const Transactions = loader.load('models/Transactions.js').default
    const { sealOzonCredentials } = loader.load('server/ozonPayDomain.mjs')
    const { handleOzonNotification, makeOzonPayment } = loader.load('server/ozonPayOrders.js')
    const eventRoute = loader.load('app/api/events/[id]/ozon-pay/route.js')
    const paymentRoute = loader.load('app/api/events/[id]/ozon-pay/[paymentId]/route.js')
    const refundRoute = loader.load('app/api/events/[id]/ozon-pay/[paymentId]/refund/route.js')
    const webhookRoute = loader.load('app/api/public/ozon-pay/webhook/[tenantId]/route.js')
    const settingsRoute = loader.load('app/api/integrations/ozon-pay/route.js')
    const client = await Clients.create({ tenantId })
    await OzonPaySettings.create({
      _id: tenantId, tenantId, enabled: true, revision: 1, vat: 'VAT_NONE', accessKey,
      credentials: sealOzonCredentials(tenantId, accessKey, { secretKey, notificationSecretKey }),
    })
    const event = await Events.create({ tenantId, clientId: client._id, status: 'active' })
    const createInput = () => ({
      amountKopecks: 193455, requestId: randomUUID(),
      serviceName: 'Оказанная услуга', receiptEmail: 'fixture@example.test',
    })
    const createPayment = (input = createInput()) => makeOzonPayment({ tenantId, event, input })
    const eventUrl = `https://vedelo.test/api/events/${event._id}/ozon-pay`
    const eventParams = { params: Promise.resolve({ id: String(event._id) }) }
    const post = (url, body) => new Request(url, { method: 'POST', body: JSON.stringify(body) })
    const webhook = (targetTenant, notification) => webhookRoute.POST(
      post(`https://vedelo.test/api/public/ozon-pay/webhook/${targetTenant}`, notification),
      { params: Promise.resolve({ tenantId: targetTenant }) },
    )
    const reread = (paymentId, action) => paymentRoute.POST(
      post(`${eventUrl}/${paymentId}`, { action }),
      { params: Promise.resolve({ id: String(event._id), paymentId }) },
    )
    const refund = (paymentId, eventId = event._id) => refundRoute.POST(
      post(`${eventUrl}/${paymentId}/refund`, { amount: 1 }),
      { params: Promise.resolve({ id: String(eventId), paymentId }) },
    )
    const getPaidOrder = async (amountKopecks) => {
      const order = await createPayment({ ...createInput(), amountKopecks })
      const id = String(order._id)
      const bank = bankOrders.get(id)
      bank.status = 'STATUS_PAID'
      const response = await reread(id)
      assert.equal(response.status, 200)
      const { payment } = await response.json()
      return { id, order, bank, payment }
    }

    await t.test('foreign tenant cannot apply a valid notification or read an event', async () => {
      const order = await createPayment()
      const callsBefore = statusCalls
      assert.equal((await webhook(foreignTenant, makeNotification(order))).status, 403)
      assert.equal(statusCalls, callsBefore)

      for (const [actor, expected] of [[{}, 401], [{ tenantId: foreignTenant, user: { _id: foreignTenant } }, 404]]) {
        context = actor
        assert.equal((await eventRoute.GET(new Request(eventUrl), eventParams)).status, expected)
        const request = post(eventUrl, { ...createInput(), amount: 1934.55 })
        assert.equal((await eventRoute.POST(request, eventParams)).status, expected)
        assert.equal((await reread(String(order._id))).status, expected)
      }
      context = { tenantId, user: { _id: tenantId } }
      const restored = await eventRoute.GET(new Request(eventUrl), eventParams)
      const responseJson = await restored.text()
      assert.equal(restored.status, 200)
      assert.doesNotMatch(responseJson, /secret|credentials|accessKey/i)
      assert.equal(JSON.parse(responseJson).payments[0].id, String(order._id))
    })

    await t.test('bank status controls settlement and a repeat does not duplicate income', async () => {
      const order = await createPayment()
      const notification = makeNotification(order, { testMode: 1 })
      const bank = bankOrders.get(String(order._id))
      assert.equal((await handleOzonNotification(tenantId, notification)).status, 'pending')
      assert.equal(await Transactions.countDocuments({ _id: order._id, tenantId }), 0)
      bank.status = 'STATUS_PAID'
      const paid = await handleOzonNotification(tenantId, { ...notification, status: 'Rejected' })
      assert.equal(paid.status, 'paid')
      assert.equal(String(paid.transactionId), String(order._id))
      const transaction = await Transactions.findOne({ _id: order._id, tenantId, eventId: event._id }).lean()
      assert.equal(transaction.amount, 1934.55)
      assert.equal(transaction.type, 'income')
      assert.equal(transaction.category, 'final_payment')
      assert.equal(transaction.paymentMethod, 'account')
      assert.equal(String(transaction.clientId), String(client._id))
      const retry = await webhook(tenantId, notification)
      assert.equal(retry.status, 200)
      assert.equal(await retry.text(), 'OK')
      assert.equal(await Transactions.countDocuments({ _id: order._id, tenantId }), 1)
      assert.equal(activities.filter((activity) => String(activity.entityId) === String(order._id)).length, 1)
    })

    await t.test('bank test mode cannot be overridden by a production flag in the notification', async () => {
      nextTestMode = true
      const order = await createPayment()
      bankOrders.get(String(order._id)).status = 'STATUS_PAID'
      const result = await handleOzonNotification(tenantId, makeNotification(order))
      assert.equal(result.status, 'test_paid')
      assert.equal(await Transactions.countDocuments({ _id: order._id, tenantId }), 0)
    })

    await t.test('signed notification and bank answer must match amount, currency and bank ID', async () => {
      const order = await createPayment()
      await assert.rejects(handleOzonNotification(tenantId, makeNotification(order, { amount: 1 })), { status: 409 })
      await assert.rejects(handleOzonNotification(tenantId, makeNotification(order, { currencyCode: '840' })), { status: 400 })
      const bank = bankOrders.get(String(order._id))
      bank.status = 'STATUS_PAID'
      for (const originalAmount of [{ currencyCode: '643', value: '1' }, { currencyCode: '840', value: '193455' }]) {
        bank.originalAmount = originalAmount
        assert.equal((await handleOzonNotification(tenantId, makeNotification(order))).status, 'review')
      }
      bank.id = randomUUID()
      await assert.rejects(handleOzonNotification(tenantId, makeNotification(order)), { status: 502 })
      assert.equal(await Transactions.countDocuments({ _id: order._id, tenantId }), 0)
    })

    await t.test('a lost bank response is recovered with the same order and signed request', async () => {
      const input = createInput()
      const count = bankOrders.size
      const firstCall = createCalls.length
      loseCreateResponse = true
      const requestInput = { ...input, amount: 1934.55 }
      const firstResponse = await eventRoute.POST(post(eventUrl, requestInput), eventParams)
      assert.equal(firstResponse.status, 503)
      const { payments } = await (await eventRoute.GET(new Request(eventUrl), eventParams)).json()
      const lostOrder = payments.find((payment) => !payment.payUrl && payment.status === 'pending')
      assert.ok(lostOrder)
      const retryResponse = await reread(lostOrder.id, 'resume')
      assert.equal(retryResponse.status, 200)
      const { payment } = await retryResponse.json()
      assert.equal(bankOrders.size, count + 1)
      assert.equal(createCalls.length, firstCall + 2)
      assert.equal(createCalls[firstCall], createCalls[firstCall + 1])
      const storedOrder = await OzonPayOrders.findOne({ _id: payment.id, tenantId }).lean()
      assert.equal(storedOrder.bankOrderId, bankOrders.get(payment.id).id)
      assert.equal(payment.id, lostOrder.id)
      assert.match(payment.payUrl, /^https:\/\//)
      const differentAmount = await eventRoute.POST(post(eventUrl, { ...requestInput, amount: 1 }), eventParams)
      assert.equal(differentAmount.status, 409)
    })

    await t.test('tariff downgrade blocks merchant settings and new links while settling previous orders', async () => {
      const callbackOrder = await createPayment()
      const manualOrder = await createPayment()
      const settingsUrl = 'https://vedelo.test/api/integrations/ozon-pay'
      const bankCreatesBefore = createCalls.length
      tariffAccess.set(tenantId, false)
      try {
        const settings = await settingsRoute.GET(new Request(settingsUrl))
        assert.equal(settings.status, 403)
        const update = await settingsRoute.PUT(new Request(settingsUrl, {
          method: 'PUT', body: JSON.stringify({ enabled: true }),
        }))
        assert.equal(update.status, 403)

        context = { tenantId, user: { _id: foreignTenant } }
        const overview = await eventRoute.GET(new Request(eventUrl), eventParams)
        assert.equal(overview.status, 200)
        const data = await overview.json()
        assert.equal(data.enabled, false)
        assert.ok(data.payments.some(({ id }) => id === String(manualOrder._id)))
        const create = await eventRoute.POST(post(eventUrl, { ...createInput(), amount: 1934.55 }), eventParams)
        assert.equal(create.status, 403)
        assert.equal((await reread(String(manualOrder._id), 'resume')).status, 403)
        assert.equal(createCalls.length, bankCreatesBefore)

        bankOrders.get(String(manualOrder._id)).status = 'STATUS_PAID'
        const checked = await reread(String(manualOrder._id))
        assert.equal(checked.status, 200)
        assert.equal((await checked.json()).payment.status, 'paid')
        bankOrders.get(String(callbackOrder._id)).status = 'STATUS_PAID'
        assert.equal((await webhook(tenantId, makeNotification(callbackOrder))).status, 200)
        assert.equal(await Transactions.countDocuments({
          _id: { $in: [manualOrder._id, callbackOrder._id] }, tenantId,
        }), 2)
      } finally {
        context = { tenantId, user: { _id: tenantId } }
        tariffAccess.set(tenantId, true)
      }
    })

    await t.test('only the owner can issue a full refund, even after the tariff is downgraded', async () => {
      const { id, order, bank, payment } = await getPaidOrder(100300)
      assert.equal(payment.canRefund, true)
      const callsBefore = refundCalls.length
      for (const [actor, expected] of [
        [{}, 401],
        [{ tenantId: foreignTenant, user: { _id: foreignTenant } }, 404],
        [{ tenantId, user: { _id: foreignTenant } }, 403],
        [{ tenantId, user: { _id: tenantId, impersonation: { active: true } } }, 403],
      ]) {
        context = actor
        assert.equal((await refund(id)).status, expected)
      }
      context = { tenantId, user: { _id: tenantId } }
      const anotherEvent = await Events.create({ tenantId, status: 'active' })
      assert.equal((await refund(id, anotherEvent._id)).status, 404)
      assert.equal(refundCalls.length, callsBefore)
      tariffAccess.set(tenantId, false)
      try {
        nextRefundResponse = 'unknown_after_request'
        const submitted = await refund(id)
        assert.equal(submitted.status, 200)
        const pending = (await submitted.json()).payment
        assert.equal(pending.refundStatus, 'pending')
        assert.equal(pending.canRefund, false)
        assert.equal(pending.refundTransactionId, null)
        assert.equal(bank.status, 'STATUS_REFUNDED')
        assert.equal((await webhook(tenantId, makeNotification(order))).status, 200)
        assert.equal(await Transactions.countDocuments({ tenantId, amount: 1003, type: 'expense' }), 0)
        const reconciled = await reread(id)
        const finished = (await reconciled.json()).payment
        assert.equal(finished.status, 'refunded')
        assert.equal(finished.refundStatus, 'succeeded')
        assert.equal(finished.refundAdjustmentRequired, false)
        assert.equal(String(finished.transactionId), id)
        assert.equal((await refund(id)).status, 200)
        assert.equal(refundCalls.length, callsBefore + 1)
        const entries = await Transactions.find({ tenantId, eventId: event._id, amount: 1003 }).lean()
        assert.equal(entries.length, 2)
        assert.ok(entries.some((entry) => entry.type === 'income' && String(entry._id) === id))
        assert.ok(entries.some((entry) => entry.type === 'expense' && entry.category === 'refund' &&
          String(entry._id) === finished.refundTransactionId && entry.paymentMethod === 'account'))
      } finally {
        tariffAccess.set(tenantId, true)
      }
    })

    await t.test('requests with unknown outcome wait for exact bank failure before retrying', async () => {
      const { id } = await getPaidOrder(100400)
      const callsBefore = refundCalls.length
      nextRefundResponse = 'failed_response_lost'
      assert.equal((await (await refund(id)).json()).payment.refundStatus, 'pending')
      assert.equal((await (await refund(id)).json()).payment.refundStatus, 'pending')
      assert.equal(refundCalls.length, callsBefore + 1)
      const failed = (await (await reread(id)).json()).payment
      assert.equal(failed.refundStatus, 'failed')
      assert.equal(failed.canRefund, true)
      assert.equal(await Transactions.countDocuments({ tenantId, amount: 1004, type: 'expense' }), 0)
      const finished = (await (await refund(id)).json()).payment
      assert.equal(finished.refundStatus, 'succeeded')
      assert.equal(refundCalls.length, callsBefore + 2)
      assert.notEqual(refundCalls[callsBefore + 1].extId, refundCalls[callsBefore].extId)
      assert.equal(await Transactions.countDocuments({ tenantId, amount: 1004, type: 'expense' }), 1)
    })

    await t.test('bank-side refunds preserve manual entries and skip historical settlements', async () => {
      const { id, bank } = await getPaidOrder(100500)
      await Transactions.create({ tenantId, eventId: event._id, clientId: client._id, amount: 1005,
        type: 'expense', category: 'refund', paymentMethod: 'account', comment: 'Ручной возврат' })
      bank.status = 'STATUS_REFUNDED'
      const manual = (await (await reread(id)).json()).payment
      assert.equal(manual.status, 'refunded')
      assert.equal(manual.refundAdjustmentRequired, true)
      assert.equal(manual.refundTransactionId, null)
      assert.equal(await Transactions.countDocuments({ tenantId, amount: 1005, type: 'expense' }), 1)

      const external = [await getPaidOrder(100550), await getPaidOrder(100550)]
      for (const { id, bank } of external) {
        bank.status = 'STATUS_REFUNDED'
        const checked = (await (await reread(id)).json()).payment
        assert.equal(checked.refundStatus, 'succeeded')
        assert.equal(checked.refundAdjustmentRequired, false)
        assert.ok(checked.refundTransactionId)
      }
      assert.equal(await Transactions.countDocuments({ tenantId, amount: 1005.5, type: 'expense' }), 2)

      const historical = await getPaidOrder(100600)
      historical.bank.status = 'STATUS_REFUNDED'
      await OzonPayOrders.updateOne({ _id: historical.id, tenantId }, { $set: { status: 'refunded' } })
      const old = (await (await reread(historical.id)).json()).payment
      assert.equal(old.refundStatus, null)
      assert.equal(await Transactions.countDocuments({ tenantId, amount: 1006, type: 'expense' }), 0)
    })

    await t.test('test mode, partial amounts and missing original income are handled safely', async () => {
      const callsBefore = refundCalls.length
      nextTestMode = true
      const testOrder = await getPaidOrder(100700)
      assert.equal(testOrder.payment.canRefund, false)
      assert.equal((await refund(testOrder.id)).status, 409)
      const partial = await getPaidOrder(100800)
      partial.bank.remainingAmount = { currencyCode: '643', value: '80000' }
      assert.equal((await refund(partial.id)).status, 422)
      assert.equal(refundCalls.length, callsBefore)

      const removed = await getPaidOrder(100900)
      await Transactions.deleteOne({ _id: removed.id, tenantId })
      const returned = (await (await refund(removed.id)).json()).payment
      assert.equal(returned.status, 'refunded')
      assert.equal(returned.refundAdjustmentRequired, true)
      assert.equal(await Transactions.countDocuments({ tenantId, amount: 1009, type: 'expense' }), 0)
    })

    await t.test('owner-only settings protect credentials and existing callbacks survive rotation and disabling', async () => {
      const order = await createPayment()
      const settingsUrl = 'https://vedelo.test/api/integrations/ozon-pay'
      const replaceKeys = () => settingsRoute.PUT(new Request(settingsUrl, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: true, accessKey: 'fixture-rotated-key', vat: 'VAT_NONE',
          secretKey: 'fixture-rotated-secret', notificationSecretKey: 'fixture-rotated-notification-secret',
        }),
      }))
      context = { tenantId, user: { _id: foreignTenant } }
      assert.equal((await settingsRoute.GET(new Request(settingsUrl))).status, 403)
      assert.equal((await replaceKeys()).status, 403)
      context = { tenantId, user: { _id: tenantId } }
      const ownerSettings = await settingsRoute.GET(new Request(settingsUrl))
      assert.equal(ownerSettings.status, 200)
      const ownerBody = await ownerSettings.text()
      assert.equal(JSON.parse(ownerBody).accessKey, accessKey)
      assert.doesNotMatch(ownerBody, /secret|credentials/i)
      const response = await replaceKeys()
      assert.equal(response.status, 200)
      const settings = await response.text()
      assert.equal(JSON.parse(settings).accessKey, 'fixture-rotated-key')
      assert.doesNotMatch(settings, /secret|credentials/i)
      const stored = await OzonPaySettings.findOne({ _id: tenantId, tenantId }).select('+credentials').lean()
      assert.doesNotMatch(stored.credentials, /fixture-rotated-secret|fixture-rotated-notification-secret/)

      const disabled = await settingsRoute.PUT(new Request(settingsUrl, {
        method: 'PUT', body: JSON.stringify({ enabled: false }),
      }))
      assert.equal(disabled.status, 200)
      const disabledSettings = await settingsRoute.GET(new Request(settingsUrl))
      const disabledBody = await disabledSettings.json()
      assert.equal(disabledBody.configured, true)
      assert.equal(disabledBody.enabled, false)
      assert.equal(disabledBody.accessKey, 'fixture-rotated-key')
      await assert.rejects(createPayment(), { status: 409 })
      assert.equal((await webhook(tenantId, makeNotification(order))).status, 200)
    })
  } finally {
    if (previousKey === undefined) delete process.env.OZON_PAY_ENCRYPTION_KEY
    else process.env.OZON_PAY_ENCRYPTION_KEY = previousKey
    await mongoose.disconnect()
    mongo.kill()
    await exited
    if (path.dirname(directory) === tempRoot && path.basename(directory).startsWith('vedelo-ozon-pay-')) {
      fs.rmSync(directory, { recursive: true, force: true })
    }
  }
})
