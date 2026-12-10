const assert = require('node:assert/strict')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const fs = require('node:fs')
const net = require('node:net')
const os = require('node:os')
const path = require('node:path')
const test = require('node:test')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')

const binary = process.env.OZON_PAY_TEST_MONGOD

test('Банковский возврат проверяет права, не отправляет деньги повторно и ведёт отдельный учёт', {
  skip: !binary, timeout: 90000,
}, async (t) => {
  const root = path.resolve(os.tmpdir())
  const directory = fs.mkdtempSync(path.join(root, 'vedelo-bank-refund-'))
  const probe = net.createServer()
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  const mongo = spawn(binary, ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port), '--quiet'], {
    stdio: 'ignore', windowsHide: true,
  })
  const exited = once(mongo, 'exit')
  try {
    await mongoose.connect(`mongodb://127.0.0.1:${port}/vedelo_refund_test`, { serverSelectionTimeoutMS: 30000 })
    const objectId = mongoose.Schema.Types.ObjectId
    const Users = mongoose.model('RefundTestUsers', new mongoose.Schema({
      tenantId: { type: objectId, default: null },
      balance: Number,
      billingRevision: Number,
      referrerId: objectId,
      bankRefundAdjustments: { type: mongoose.Schema.Types.Mixed, select: false },
    }))
    const actor = new mongoose.Types.ObjectId()
    const tenantId = new mongoose.Types.ObjectId()
    const foreign = new mongoose.Types.ObjectId()
    const customer = await Users.create({ balance: 500, tenantId })
    let context = { tenantId: actor, user: { _id: actor, role: 'dev' } }
    const bank = new Map()
    const submissions = []
    let loseResponse = false
    let rejectRefund = false
    const loader = await createLoader({
      '@models/Users': Users,
      '@server/dbConnect': async () => {},
      '@server/getTenantContext': async () => context,
      './mobile/billingStore': { getMobileBillingUserFilter: ({ userId, tenantId }) => ({ _id: userId, tenantId }) },
      './platformRefundProviders': {
        inspectPlatformRefund: async (payment) => ({
          state: bank.get(String(payment._id)) || (rejectRefund && payment.bankRefund.attemptedAt ? 'failed' : 'paid'),
        }),
        preparePlatformRefundSubmission: async () => null,
        submitPlatformRefund: async (payment) => {
          submissions.push(String(payment._id))
          if (loseResponse) throw new Error('dropped response')
          if (!rejectRefund) bank.set(String(payment._id), 'refunded')
          return 'confirmed-refund'
        },
      },
    })
    const Payments = loader.load('models/Payments.js').default
    const { POST } = loader.load('app/api/billing/refunds/[paymentId]/route.js')
    const { serializePaymentHistoryItem } = loader.load('server/paymentHistory.js')
    await Payments.init()
    const createPayment = (fields = {}) => Payments.create({
      tenantId, userId: customer._id, type: 'topup', status: 'succeeded',
      source: 'tochka', provider: 'tochka', providerPaymentId: 'original', purpose: 'balance', amount: 125.25,
      ...fields,
    })
    const request = (payment, action = 'start', workspace = String(tenantId)) => POST(
      new Request('https://vedelo.test/api/billing/refunds/id', { method: 'POST', body: JSON.stringify({ action, tenantId: workspace }) }),
      { params: Promise.resolve({ paymentId: String(payment._id) }) },
    )
    const data = async (...args) => {
      const response = await request(...args)
      assert.equal(response.status, 200)
      return (await response.json()).data
    }
    const balance = async () => (await Users.findById(customer._id)).balance

    await t.test('отклоняет чужой tenant, пользователя, подмену и сверку до создания', async () => {
      const payment = await createPayment()
      assert.equal((await request(payment, 'start', String(foreign))).status, 404)
      assert.equal((await request(payment, 'sync')).status, 404)
      const dev = context
      context = { ...dev, user: { ...dev.user, role: 'admin' } }
      assert.equal((await request(payment)).status, 403)
      context = { ...dev, session: { user: { impersonation: { active: true } } } }
      assert.equal((await request(payment)).status, 403)
      context = dev
      assert.equal(submissions.length, 0)
    })

    await t.test('конкурентные запросы создают один исходящий возврат и один раз снимают пополнение', async () => {
      const payment = await createPayment()
      await Promise.all([data(payment), data(payment)])
      const result = await data(payment, 'sync')
      assert.deepEqual(result, { bankRefundStatus: 'succeeded', bankRefundAmount: 125.25, bankRefundAdjustmentRequired: false })
      assert.equal(submissions.filter((id) => id === String(payment._id)).length, 1)
      assert.equal(await balance(), 374.75)
      const rows = await Payments.find({ bankRefundOf: payment._id, tenantId }).lean()
      assert.equal(rows.length, 1)
      assert.equal(serializePaymentHistoryItem(rows[0]).direction, 'out')
      assert.equal(serializePaymentHistoryItem(rows[0]).title, 'Банковский возврат')
      assert.equal((await Payments.findById(payment._id)).status, 'succeeded')
      const dtoFields = await Payments.findById(payment._id).select('bankRefund.status bankRefund.adjustmentRequired').lean()
      assert.equal(dtoFields.bankRefund.status, 'succeeded')
      assert.equal(dtoFields.bankRefund.key, undefined)
    })

    await t.test('потерянный ответ проверяется через банк без повторного запроса на возврат', async () => {
      const payment = await createPayment({ amount: 130 })
      loseResponse = true
      assert.equal((await data(payment)).bankRefundStatus, 'reconciliation_required')
      loseResponse = false
      assert.equal((await data(payment)).bankRefundStatus, 'reconciliation_required')
      assert.equal(submissions.filter((id) => id === String(payment._id)).length, 1)
      assert.equal(await balance(), 374.75)
      bank.set(String(payment._id), 'refunded')
      assert.equal((await data(payment, 'sync')).bankRefundStatus, 'succeeded')
      assert.equal(await balance(), 244.75)
    })

    await t.test('подтверждённый отказ позволяет начать новый возврат с другим ключом', async () => {
      const payment = await createPayment({ purpose: 'tariff' })
      rejectRefund = true
      assert.equal((await data(payment)).bankRefundStatus, 'failed')
      const firstAttempt = await Payments.findById(payment._id).select('+bankRefund').lean()
      assert.equal((await data(payment, 'sync')).bankRefundStatus, 'failed')
      rejectRefund = false
      assert.equal((await data(payment)).bankRefundStatus, 'succeeded')
      const secondAttempt = await Payments.findById(payment._id).select('+bankRefund').lean()
      assert.notEqual(firstAttempt.bankRefund.key, secondAttempt.bankRefund.key)
      assert.equal(submissions.filter((id) => id === String(payment._id)).length, 2)
    })

    await t.test('расчёты по тарифу, потраченный баланс и внешний возврат помечаются для сверки', async () => {
      const tariff = await createPayment({ amount: 700, purpose: 'tariff' })
      const spent = await createPayment({ amount: 300 })
      const external = await createPayment({ amount: 100 })
      bank.set(String(external._id), 'refunded')
      for (const payment of [tariff, spent, external]) {
        const result = await data(payment)
        assert.equal(result.bankRefundStatus, 'succeeded')
        assert.equal(result.bankRefundAdjustmentRequired, true)
      }
      assert.equal(submissions.includes(String(external._id)), false)
      assert.equal(await balance(), 244.75)
    })

    await t.test('падение после корректировки баланса восстанавливает историю без двойного списания', async () => {
      const payment = await createPayment({ amount: 125 })
      const originalUpdate = Payments.updateOne
      Payments.updateOne = function (filter, patch, options) {
        if (String(patch?.$setOnInsert?.bankRefundOf) === String(payment._id)) {
          Payments.updateOne = originalUpdate
          throw new Error('simulated unavailable ledger')
        }
        return originalUpdate.call(this, filter, patch, options)
      }
      assert.equal((await request(payment)).status, 503)
      assert.equal(await balance(), 119.75)
      assert.equal((await data(payment, 'sync')).bankRefundStatus, 'succeeded')
      assert.equal(await balance(), 119.75)
      assert.equal(await Payments.countDocuments({ bankRefundOf: payment._id, tenantId }), 1)
    })
  } finally {
    await mongoose.disconnect()
    if (mongo.exitCode === null) mongo.kill()
    await exited
    if (path.dirname(directory) === root && path.basename(directory).startsWith('vedelo-bank-refund-')) {
      fs.rmSync(directory, { recursive: true, force: true, maxRetries: 3 })
    }
  }
})
