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
      bonusBalance: Number,
      walletSources: { type: [mongoose.Schema.Types.Mixed], select: false, default: undefined },
      subscriptionCancellations: { type: [mongoose.Schema.Types.Mixed], select: false, default: undefined },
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
    const { processSubscriptionRefund } = loader.load('server/platformRefunds.js')
    const { bankRefundManagement } = loader.load('helpers/bankRefunds.mjs')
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
    const refund = (payment, fields = {}) => processSubscriptionRefund({
      tenantId, userId: customer._id, actorId: actor, paymentId: payment._id, action: 'start',
      amountKopecks: 4132, cancellationId: 'contract-1', ...fields,
    })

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

    await t.test('отмена подписки проверяет владельца, tenant, источник и сумму в копейках', async () => {
      const topup = await createPayment({ walletTracked: true })
      await assert.rejects(refund(topup), { status: 409 })
      for (const fields of [
        { subscriptionFunding: true, walletTracked: true },
        { purpose: 'tariff', tariffOrder: { months: 6 } },
      ]) {
        const payment = await createPayment(fields)
        const before = submissions.length
        assert.equal(bankRefundManagement(payment).canRefund, false)
        assert.equal((await request(payment)).status, 409)
        for (const filter of [{ tenantId: foreign }, { userId: foreign }, { action: 'sync' }])
          await assert.rejects(refund(payment, filter), { status: 404 })
        for (const input of [{ amountKopecks: 0 }, { amountKopecks: 1.5 }, { userId: { $ne: null } },
          { actorId: null }, { cancellationId: '' }]) await assert.rejects(refund(payment, input), { status: 400 })
        await assert.rejects(refund(payment, { amountKopecks: 12526 }), { status: 409 })
        assert.equal(submissions.length, before)
      }
    })

    await t.test('остаток одного платежа можно вернуть по двум подпискам без повторного списания', async () => {
      const payment = await createPayment({ subscriptionFunding: true, walletTracked: true })
      const before = await Users.findById(customer._id).select('+walletSources').lean()
      const success = { status: 'succeeded', amountKopecks: 4132 }
      await Promise.all([refund(payment), refund(payment)])
      assert.deepEqual(await refund(payment, { action: 'sync' }), success)
      assert.equal((await request(payment)).status, 409)
      await assert.rejects(refund(payment, { amountKopecks: 4133 }), { status: 409 })
      await assert.rejects(refund(payment, { amountKopecks: 8394, cancellationId: 'next' }), { status: 409 })
      bank.delete(String(payment._id))
      assert.deepEqual(await refund(payment, { amountKopecks: 8393, cancellationId: 'next' }),
        { status: 'succeeded', amountKopecks: 8393 })
      assert.deepEqual(await refund(payment), success)
      await assert.rejects(refund(payment, { amountKopecks: 1, cancellationId: 'extra' }), { status: 409 })
      assert.equal(submissions.filter((id) => id === String(payment._id)).length, 2)
      assert.deepEqual(await Users.findById(customer._id).select('+walletSources').lean(), before)
      const entries = await Payments.find({ bankRefundOf: payment._id, tenantId, purpose: 'tariff' }).sort({ amount: 1 })
      assert.deepEqual(entries.map(({ amount }) => amount), [41.32, 83.93])
      assert.equal((await Payments.findById(payment._id)).subscriptionRefunds, undefined)
    })

    await t.test('потерянный ответ, ручной возврат и отказ банка требуют сверки без повторной отправки', async () => {
      const payment = await createPayment({ purpose: 'tariff', tariffOrder: { months: 12 } })
      loseResponse = true
      assert.equal((await refund(payment)).status, 'reconciliation_required')
      loseResponse = false
      assert.equal((await refund(payment)).status, 'reconciliation_required')
      await assert.rejects(refund(payment, { cancellationId: 'next' }), { status: 409 })
      bank.set(String(payment._id), 'refunded')
      assert.equal((await refund(payment, { action: 'sync' })).status, 'succeeded')
      assert.equal(submissions.filter((id) => id === String(payment._id)).length, 1)
      const manual = await createPayment({ subscriptionFunding: true, paymentMethodType: 'sbp' })
      bank.set(String(manual._id), 'review')
      assert.equal((await refund(manual)).status, 'reconciliation_required')
      bank.set(String(manual._id), 'refunded')
      assert.equal((await refund(manual, { action: 'sync' })).status, 'succeeded')
      assert.equal((await data(manual, 'sync')).bankRefundAdjustmentRequired, true)
      assert.equal(submissions.includes(String(manual._id)), false)
      const failed = await createPayment({ subscriptionFunding: true })
      rejectRefund = true
      assert.equal((await refund(failed)).status, 'failed')
      assert.equal((await refund(failed)).status, 'failed')
      rejectRefund = false
      assert.equal(submissions.filter((id) => id === String(failed._id)).length, 1)
    })

    await t.test('после сбоя записи подтверждённая сумма восстанавливается без повторного вызова банка', async () => {
      const payment = await createPayment({ purpose: 'tariff', tariffOrder: { months: 6 } })
      const originalUpdate = Payments.updateOne
      Payments.updateOne = function (filter, patch, options) {
        if (String(filter._id) === String(payment._id) && patch?.$addToSet?.subscriptionRefunds)
          throw new Error('partial ledger interrupted')
        return originalUpdate.call(this, filter, patch, options)
      }
      try {
        await assert.rejects(refund(payment), /partial ledger interrupted/)
      } finally {
        Payments.updateOne = originalUpdate
      }
      bank.set(String(payment._id), 'review')
      assert.equal((await refund(payment, { action: 'sync' })).status, 'succeeded')
      assert.equal(submissions.filter((id) => id === String(payment._id)).length, 1)
      assert.equal(await Payments.countDocuments({ bankRefundOf: payment._id, tenantId }), 1)
      const record = await Payments.findById(payment._id).select('+subscriptionRefunds').lean()
      assert.equal(record.subscriptionRefunds.length, 1)
      assert.equal(record.subscriptionRefunds[0].amountKopecks, 4132)
    })

    await t.test('API заявок передаёт в банк только сохранённую сумму и не подтверждает потерянный ответ', async () => {
      const { POST: approve } = loader.load('app/api/billing/cancellations/route.js')
      const payment = await createPayment({ purpose: 'tariff', tariffOrder: { months: 12 }, subscriptionFunding: true })
      const before = await balance()
      const cancellationId = '374dcda5-0540-460e-9af0-42e02653de41'
      const paymentId = String(payment._id)
      const userId = customer._id
      await Users.updateOne({ _id: userId, tenantId }, { $set: { subscriptionCancellations: [{
        id: cancellationId, status: 'requested', parts: [{ status: 'requested', amountKopecks: 3507, paymentId }],
      }] } })
      const run = (input = {}) => approve(new Request('https://vedelo.test/api/billing/cancellations', {
        method: 'POST', body: JSON.stringify({
          action: 'start', tenantId, userId, paymentId, cancellationId, amountKopecks: 12525, ...input,
        }),
      }))
      assert.equal((await run({ tenantId: foreign })).status, 404)
      assert.equal((await run({ paymentId: foreign })).status, 404)
      assert.equal((await run({ action: 'sync' })).status, 409)
      assert.equal(submissions.includes(paymentId), false)
      loseResponse = true
      const pending = await run()
      loseResponse = false
      assert.equal((await pending.json()).data.status, 'review')
      assert.equal((await Payments.findById(paymentId).select('+bankRefund')).bankRefund.amountKopecks, 3507)
      assert.equal(await Payments.countDocuments({ bankRefundOf: paymentId, tenantId }), 0)
      bank.set(paymentId, 'refunded')
      const synced = await run({ action: 'sync' })
      assert.equal((await synced.json()).data.status, 'succeeded')
      assert.equal((await run()).status, 200)
      assert.equal(submissions.filter((id) => id === paymentId).length, 1)
      assert.equal(await Payments.countDocuments({ bankRefundOf: paymentId, tenantId, amount: 35.07 }), 1)
      assert.equal(await balance(), before)
    })

    await t.test('возврат повторной покупки списывает только собственное неиспользованное пополнение', async () => {
      const payment = await createPayment({
        purpose: 'tariff', tariffOrder: { months: 6 }, walletTracked: true, billingWarning: 'changed-order',
      })
      const spent = await createPayment({ walletTracked: true })
      const other = { paymentId: String(spent._id), amountKopecks: 10000 }
      const revision = 25
      await Users.updateOne({ _id: customer._id, tenantId }, { $set: {
        balance: 350.25, bonusBalance: 125, billingRevision: revision,
        walletSources: [other, { paymentId: String(payment._id), amountKopecks: 12525 }],
      } })
      assert.equal((await request(spent)).status, 409)
      assert.equal(submissions.includes(String(spent._id)), false)
      assert.equal((await Payments.findById(spent._id).select('+bankRefund')).bankRefund, undefined)
      assert.equal(bankRefundManagement(payment).canRefund, true)
      assert.equal((await data(payment)).bankRefundAdjustmentRequired, false)
      assert.equal((await data(payment)).bankRefundStatus, 'succeeded')
      const user = await Users.findById(customer._id).select('+walletSources').lean()
      assert.deepEqual(user.walletSources, [other])
      assert.equal(user.balance, 225)
      assert.equal(user.bonusBalance, 125)
      assert.equal(user.billingRevision, revision + 1)
      // Older payments may require manual reconciliation but must not take
      // a different deposit's remaining cash or a promotional balance.
      const legacy = await createPayment({ amount: 60 })
      assert.equal((await data(legacy)).bankRefundAdjustmentRequired, true)
      assert.equal(await balance(), 225)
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
