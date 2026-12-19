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
const settings = {
  OZON_BILLING_ACCESS_KEY: 'platform-fixture-access',
  OZON_BILLING_SECRET_KEY: 'platform-fixture-secret',
  OZON_BILLING_NOTIFICATION_SECRET_KEY: 'platform-fixture-notification',
  OZON_BILLING_VAT: 'VAT_NONE',
}

const request = (method, body) => new Request(`https://vedelo.ru/api/billing/ozon-pay/${method}`, {
  method: 'POST', body: JSON.stringify(body),
})

const signedNotification = (order, overrides = {}) => {
  const body = { orderID: order.id, extOrderID: order.extId, transactionID: 8,
    amount: order.originalAmount.value, currencyCode: '643', ...overrides }
  body.requestSign = createHash('sha256').update([
    settings.OZON_BILLING_ACCESS_KEY, body.orderID, body.transactionID, body.extOrderID, body.amount,
    body.currencyCode, settings.OZON_BILLING_NOTIFICATION_SECRET_KEY,
  ].join('|')).digest('hex')
  return body
}

test('Биллинг Ozon проверяет владельца, сверяет банк и зачисляет один раз', { skip: !binary, timeout: 90000 }, async (t) => {
  const tempRoot = path.resolve(os.tmpdir())
  const directory = fs.mkdtempSync(path.join(tempRoot, 'vedelo-ozon-billing-'))
  const portProbe = net.createServer()
  await new Promise((resolve) => portProbe.listen(0, '127.0.0.1', resolve))
  const port = portProbe.address().port
  await new Promise((resolve) => portProbe.close(resolve))
  const mongo = spawn(binary, ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port), '--quiet'], {
    stdio: 'ignore', windowsHide: true,
  })
  const exited = once(mongo, 'exit')
  const originalSettings = Object.fromEntries(Object.keys(settings).map((name) => [name, process.env[name]]))
  Object.assign(process.env, settings)

  try {
    await mongoose.connect(`mongodb://127.0.0.1:${port}/ozon_billing_test`, { serverSelectionTimeoutMS: 30000 })
    const objectId = mongoose.Schema.Types.ObjectId
    const Users = mongoose.model('OzonBillingTestUsers', new mongoose.Schema({
      tenantId: { type: objectId, default: null }, email: String, balance: { type: Number, default: 10 },
      tariffId: { type: objectId, default: null }, allowedTariffIds: [objectId],
      billingRevision: { type: Number, default: 0 }, tariffActiveUntil: Date, nextChargeAt: Date,
      billingStatus: String, pendingTariffChange: mongoose.Schema.Types.Mixed,
      tariffPeriods: { type: [mongoose.Schema.Types.Mixed], select: false, default: undefined },
      walletSources: { type: [mongoose.Schema.Types.Mixed], select: false, default: undefined },
      bonusBalance: { type: Number, default: 0 }, tariffAutoRenew: Boolean,
      pendingBillingReceipt: { type: mongoose.Schema.Types.Mixed, select: false, default: null },
      ozonBillingCredits: { type: mongoose.Schema.Types.Mixed, select: false },
    }))
    const Tariffs = mongoose.model('OzonBillingTestTariffs', new mongoose.Schema({
      title: String, price: Number, hidden: Boolean, allowedMonths: { type: [Number], default: undefined },
    }))
    const author = await Users.create({ email: 'fixture@example.test' })
    const tenantId = String(author._id)
    const other = await Users.create({})
    const teammate = await Users.create({ tenantId })
    const tariff = await Tariffs.create({ title: 'Профессионал', price: 600.25 })
    const privateTariff = await Tariffs.create({ title: 'Персональный', price: 239.50, hidden: true })
    const originContext = { tenantId, user: { _id: author._id, role: 'user' } }
    let context = originContext
    let provider = 'ozon-pay'
    let createOrderState = 'STATUS_PAYMENT_PENDING'
    let testMode = false
    let loseResponse = false
    const bank = new Map()
    const issued = []
    let readCount = 0
    const fetchImpl = async (url, { body }) => {
      assert.equal(new URL(url).origin, 'https://payapi.ozon.ru')
      const { extId, amount, ...rest } = JSON.parse(body)
      if (url.endsWith('/createOrder')) {
        issued.push({ extId, amount, ...rest })
        if (!bank.has(extId)) bank.set(extId, { id: randomUUID(), extId, originalAmount: amount,
          payLink: `https://pay.ozon.ru/${extId}`, status: createOrderState, isTestMode: testMode })
        if (loseResponse) { loseResponse = false; throw new Error('dropped response') }
        return Response.json({ order: bank.get(extId) })
      }
      readCount++
      return Response.json(bank.get(extId))
    }
    const adapter = await import('../../server/ozonPayClient.mjs')
    const loader = await createLoader({
      '@models/Users': Users, '@models/Tariffs': Tariffs,
      '@models/SiteSettings': {},
      '@server/getRequestContext': async () => context,
      '@server/getTenantContext': async () => context,
      '@server/dbConnect': async () => {},
      '@server/getUserTariffAccess': async () => ({}),
      '@server/billingConfig': { getBillingConfig: async () => ({ paymentProvider: provider, tariffDiscounts: { 6: 10, 12: 20 } }) },
      '@server/acquisitionFunnel': { recordPaymentSucceeded: async () => {} },
      '@server/referralRewards': { createReferralRewardForBalanceTopup: async () => {} },
      './ozonPayClient.mjs': { ...adapter,
        createOzonPayOrder: (data) => adapter.createOzonPayOrder(data, { fetchImpl }),
        getOzonPayOrderStatus: (data) => adapter.getOzonPayOrderStatus(data, { fetchImpl }),
      },
    })
    const Payments = loader.load('models/Payments.js').default
    await Payments.init()
    const create = loader.load('app/api/billing/ozon-pay/create/route.js').POST
    const sync = loader.load('app/api/billing/ozon-pay/sync/route.js').POST
    const webhook = loader.load('app/api/billing/ozon-pay/webhook/route.js').POST
    const issue = async (body) => (await (await create(request('create', body))).json()).data
    const ownBalance = async () => (await Users.findById(author._id).lean()).balance

    await t.test('сервер берёт цену доступного тарифа и восстанавливает потерянный ответ', async () => {
      const forbidden = await create(request('create', { purpose: 'tariff', tariffId: String(privateTariff._id) }))
      const semiannual = await Tariffs.create({ title: 'Только полгода', price: 400, allowedMonths: [6] })
      for (const months of [undefined, 1, 3, 12]) {
        const invalid = await create(request('create', {
          purpose: 'tariff', tariffId: String(semiannual._id), months, idempotenceKey: randomUUID(),
        }))
        assert.equal(invalid.status, 409)
      }
      assert.equal(issued.length, 0)
      assert.equal(forbidden.status, 404)
      const body = { purpose: 'tariff', tariffId: String(tariff._id), amount: 100, idempotenceKey: randomUUID() }
      loseResponse = true
      assert.equal((await create(request('create', body))).status, 503)
      const payment = await issue(body)
      assert.equal(payment.amount, '600.25')
      assert.equal((await issue(body)).paymentId, payment.paymentId)
      assert.equal(issued.length, 2)
      assert.equal(issued[0].extId, issued[1].extId)
      assert.equal(issued[0].expiresAt, issued[1].expiresAt)
      assert.equal(issued[0].amount.value, '60025')
      assert.match(issued[0].notificationUrl, /^https:\/\/vedelo\.ru\/api\/billing\/ozon-pay\/webhook$/)
      assert.equal(new URL(issued[0].successUrl).searchParams.get('paymentId'), payment.paymentId)
      assert.equal(new URL(issued[0].successUrl).searchParams.get('payment'), 'ozon-pay')
      assert.equal(await Payments.countDocuments({ tenantId, userId: author._id }), 1)

      const callsBefore = readCount
      for (const actor of [teammate, other]) {
        context = { tenantId: actor.tenantId || String(actor._id), user: { _id: actor._id, role: 'user' } }
        assert.equal((await sync(request('sync', { paymentId: payment.paymentId }))).status, 404)
        assert.equal((await sync(request('sync', { paymentId: payment.paymentId, targetUserId: tenantId }))).status, 404)
      }
      context = originContext
      assert.equal(readCount, callsBefore)

      const order = bank.get(issued[0].extId)
      order.status = 'STATUS_PAID'
      provider = 'tochka'
      assert.equal((await create(request('create', { amount: 100 }))).status, 409)
      const realUpdate = Payments.findOneAndUpdate
      let interrupted = false
      Payments.findOneAndUpdate = function (filter, update, options) {
        if (!interrupted && update.$set?.status === 'succeeded') {
          interrupted = true
          throw new Error('simulated outage after durable credit and tariff activation')
        }
        return realUpdate.call(this, filter, update, options)
      }
      try {
        assert.equal((await webhook(request('webhook', signedNotification(order)))).status, 503)
      } finally {
        Payments.findOneAndUpdate = realUpdate
      }
      assert.equal(await ownBalance(), 10)
      assert.equal(String((await Users.findById(author._id)).tariffId), String(tariff._id))
      const sent = await webhook(request('webhook', signedNotification(order)))
      assert.equal(sent.status, 200)
      assert.equal(await sent.text(), 'OK')
      assert.equal((await sync(request('sync', { paymentId: payment.paymentId }))).status, 200)
      assert.equal(await ownBalance(), 10)
      assert.equal(await Payments.countDocuments({ tenantId, userId: author._id, purpose: 'tariff', type: 'charge' }), 1)
      provider = 'ozon-pay'
    })

    await t.test('ответ create со статусом PAID не заменяет проверку банка', async () => {
      createOrderState = 'STATUS_PAID'
      const payment = await issue({ amount: 125.25 })
      createOrderState = 'STATUS_PAYMENT_PENDING'
      const order = bank.get(issued.at(-1).extId)
      order.originalAmount = { value: '999999', currencyCode: '643' }
      assert.equal(await ownBalance(), 10)
      assert.equal((await sync(request('sync', { paymentId: payment.paymentId }))).status, 502)
      assert.equal(await ownBalance(), 10)
      order.originalAmount = { value: '12525', currencyCode: '643' }
      const otherTenantOrder = `vb_${Buffer.from(`${other._id}${payment.paymentId}`, 'hex').toString('base64url')}`
      assert.equal((await webhook(request('webhook', signedNotification(order, { extOrderID: otherTenantOrder })))).status, 404)
      assert.equal((await webhook(request('webhook', { ...signedNotification(order), amount: '1' }))).status, 403)
      const results = await Promise.all([
        sync(request('sync', { paymentId: payment.paymentId })),
        webhook(request('webhook', signedNotification(order))),
      ])
      assert.deepEqual(results.map(({ status }) => status), [200, 200])
      assert.equal(await ownBalance(), 135.25)
    })

    await t.test('тестовый платёж не меняет баланс даже при подмене флага уведомления', async () => {
      testMode = true
      const payment = await issue({ amount: 175 })
      testMode = false
      const order = bank.get(issued.at(-1).extId)
      order.status = 'STATUS_PAID'
      const callback = await webhook(request('webhook', { ...signedNotification(order), testMode: false }))
      assert.equal(callback.status, 200)
      const row = await Payments.findOne({ tenantId, _id: payment.paymentId }).lean()
      assert.equal(row.status, 'canceled')
      assert.equal(row.rawProviderStatus, 'TEST_PAID')
      assert.equal(await ownBalance(), 135.25)
    })

    await t.test('годовое продление оплачивается за вычетом баланса по цене заказа даже после подорожания', async () => {
      const readBilling = loader.load('server/mobile/billingStore.js').loadMobileBilling
      const billing = await readBilling({ userId: author._id, tenantId })
      const plan = billing.tariffs.find((t) => t._id === String(tariff._id))
      const annual = plan.quotes[12]
      assert.equal(annual.chargeAmount, 5762.4)
      assert.equal(annual.paymentAmount, 5627.15)
      const body = {
        purpose: 'tariff', tariffId: plan._id, months: 12, amount: 1, discountPercent: 99,
        quoteKey: annual.quoteKey, idempotenceKey: randomUUID(),
      }
      const payment = await issue(body)
      assert.equal(payment.amount, '5627.15')
      assert.equal((await create(request('create', { ...body, months: 6, quoteKey: plan.quotes[6].quoteKey }))).status, 409)
      const bankOrder = bank.get(issued.at(-1).extId)
      tariff.price = 1300
      await tariff.save()
      bankOrder.status = 'STATUS_PAID'
      for (let attempt = 0; attempt < 2; attempt++)
        assert.equal((await sync(request('sync', { paymentId: payment.paymentId }))).status, 200)
      const account = await Users.findById(author._id).select('+tariffPeriods').lean()
      assert.equal(account.balance, 0)
      assert.equal(account.tariffPeriods.length, 2)
      const extension = account.tariffPeriods[1]
      assert.equal(extension.months, 12)
      assert.equal(extension.amount, 5762.4)
      assert.equal(extension.monthlyPrice, 600.25)
      assert.equal(+extension.startsAt, +billing.account.tariffActiveUntil)
      assert.equal(+account.nextChargeAt, +extension.endsAt)
      assert.equal(await Payments.countDocuments({ tenantId, userId: author._id, type: 'charge' }), 2)
    })
    await t.test('продление на три месяца без настройки скидки добавляется после годового', async () => {
      const billing = await loader.load('server/mobile/billingStore.js').loadMobileBilling({ userId: author._id, tenantId })
      const plan = billing.tariffs.find((t) => t._id === String(tariff._id))
      const quote = plan.quotes[3]
      assert.equal(quote.discountPercent, 0)
      const payment = await issue({
        purpose: 'tariff', tariffId: plan._id, months: 3, quoteKey: quote.quoteKey,
        amount: 1, discountPercent: 99, idempotenceKey: randomUUID(),
      })
      assert.equal(payment.amount, '3900.00')
      bank.get(issued.at(-1).extId).status = 'STATUS_PAID'
      assert.equal((await sync(request('sync', { paymentId: payment.paymentId }))).status, 200)
      const account = await Users.findOne({ _id: author._id, tenantId: author.tenantId }).select('+tariffPeriods').lean()
      const extension = account.tariffPeriods.at(-1)
      assert.equal(extension.months, 3)
      assert.equal(extension.amount, 3900)
      assert.equal(+extension.startsAt, +billing.account.tariffActiveUntil)
      assert.equal(+account.nextChargeAt, +extension.endsAt)
    })
  } finally {
    await mongoose.disconnect()
    mongo.kill()
    await exited
    if (path.dirname(directory) === tempRoot) fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
    for (const [name, value] of Object.entries(originalSettings)) {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
  }
})
