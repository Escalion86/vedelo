const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const { readFileSync } = require('node:fs')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const { spawn, spawnSync } = require('node:child_process')
const { once } = require('node:events')
const mongoose = require('mongoose')
const { loadBindings, transformSync } = require('next/dist/build/swc')

const compile = (file, mocks = {}) => {
  const filename = path.resolve(file)
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    jsc: { parser: { syntax: 'ecmascript' } },
    module: { type: 'commonjs' },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', code)(
    (name) => {
      if (name in mocks) return mocks[name]
      if (name.startsWith('@') || name.startsWith('.'))
        throw Error(`Unexpected import: ${name}`)
      return require(name)
    },
    mod,
    mod.exports
  )
  return mod.exports
}

const binary = process.env.MONGOD_BINARY || 'mongod'
const available =
  spawnSync(binary, ['--version'], { stdio: 'ignore', windowsHide: true })
    .status === 0
test(
  'referrals: real standalone Mongo, VK registration, races and failure recovery',
  {
    timeout: 60000,
    skip: available ? false : 'mongod unavailable',
  },
  async (t) => {
    // Never read .env or connect to the application database.
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'vedelo-referrals-')
    )
    const server = net.createServer()
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const port = server.address().port
    await new Promise((resolve) => server.close(resolve))
    const mongo = spawn(
      binary,
      ['--dbpath', directory, '--bind_ip', '127.0.0.1', '--port', String(port)],
      {
        stdio: 'ignore',
        windowsHide: true,
      }
    )
    const db = mongoose.createConnection(
      `mongodb://127.0.0.1:${port}/referral_test`,
      {
        retryWrites: false,
        serverSelectionTimeoutMS: 15000,
      }
    )
    try {
      await db.asPromise()
      await loadBindings()
      const usersSchema = compile('schemas/usersSchema.js', {
        '@helpers/maxContact': { isValidMaxContact: () => true },
        '@helpers/constants': {
          DEFAULT_USERS_NOTIFICATIONS: {},
          DEFAULT_GOOGLE_CALENDAR_REMINDERS: {
            useDefault: true,
            overrides: [],
          },
        },
      }).default
      const Users = db.model('Users', new mongoose.Schema(usersSchema))
      const paymentsSchema = compile('schemas/paymentsSchema.js').default
      const Payments = compile('models/Payments.js', {
        mongoose: {
          Schema: mongoose.Schema,
          models: db.models,
          model: db.model.bind(db),
        },
        '@schemas/paymentsSchema': paymentsSchema,
      }).default
      await Payments.init() // Also verifies the real partial unique index on MongoDB 6.
      const SiteSettings = db.model(
        'SiteSettings',
        new mongoose.Schema({
          tenantId: mongoose.Schema.Types.ObjectId,
          referralProgram: { percent: Number },
        })
      )
      await SiteSettings.create({
        tenantId: null,
        referralProgram: { percent: 5 },
      })
      const rewards = compile('server/referralRewards.js')
      const models = {
        UsersModel: Users,
        PaymentsModel: Payments,
        SiteSettingsModel: SiteSettings,
      }
      const invite = async () => {
        const referrerId = new mongoose.Types.ObjectId()
        const referredId = new mongoose.Types.ObjectId()
        const otherId = new mongoose.Types.ObjectId()
        await Users.create([
          { _id: referrerId, tenantId: referrerId, balance: 100 },
          { _id: referredId, tenantId: referredId, referrerId, balance: 0 },
          { _id: otherId, tenantId: otherId, balance: 77 },
        ])
        const payment = await Payments.create({
          userId: referredId,
          tenantId: referredId,
          amount: 1000,
          type: 'topup',
          source: 'yookassa',
          purpose: 'balance',
          status: 'succeeded',
          referralRewardPending: true,
        })
        return { referrerId, referredId, otherId, payment }
      }
      const award = (payment, overrides = {}) =>
        rewards.createReferralRewardForBalanceTopup({
          payment,
          ...models,
          ...overrides,
        })
      const balance = async (id) => (await Users.findById(id)).balance

      const wallet = await import('../../server/billingWallet.mjs')
      const charges = compile('server/manualBalanceCharge.js', { './billingWallet.mjs': wallet })
      const adminId = new mongoose.Types.ObjectId()
      let billingContext = { user: { _id: adminId, role: 'admin' }, tenantId: adminId }
      const paymentRoutes = compile('app/api/payments/route.js', {
        '@server/billingWallet.mjs': wallet,
        '@server/dbConnect': async () => {},
        '@server/getTenantContext': async () => billingContext,
        '@models/Users': Users, '@models/Payments': Payments, '@models/SiteSettings': SiteSettings,
        '@server/referralRewards': rewards,
        '@server/mongoCapabilities': { supportsMongoTransactions: () => false },
      })
      const removePayment = (paymentId) => paymentRoutes.DELETE(new Request('http://localhost/api/payments', {
        method: 'DELETE', body: JSON.stringify({ paymentId: String(paymentId) }),
      }))
      const chargeInput = (userId, extra = {}) => ({
        userId: String(userId), amount: 12.34, purpose: 'tariff', comment: 'Тариф за август',
        paidAt: '2026-08-10T12:00:00.000Z', idempotenceKey: 'manual-charge-test-0001', ...extra,
      })
      const charge = (body, overrides = {}) => charges.createManualCharge({
        context: billingContext, body, UsersModel: Users, PaymentsModel: Payments, ...overrides,
      })

      const funds = async (id) => wallet.walletFields(
        await Users.findById(id).select('+walletSources').lean()
      )

      await t.test('отмена ручного списания возвращает бонусы и остаток исходного платежа ровно один раз', async () => {
        const { otherId } = await invite()
        const paymentId = String(new mongoose.Types.ObjectId())
        const before = {
          balance: 77, bonusBalance: 10, walletSources: [{ paymentId, amountKopecks: 6000 }],
        }
        await Users.updateOne({ _id: otherId }, { $set: before })
        const { payment } = await charge(chargeInput(otherId, { amount: 27 }))
        assert.deepEqual(await funds(otherId), {
          balance: 50, bonusBalance: 0, walletSources: [{ paymentId, amountKopecks: 5000 }],
        })
        assert.equal((await removePayment(payment._id)).status, 200)
        assert.deepEqual(await funds(otherId), before)
        assert.equal((await removePayment(payment._id)).status, 404)
        assert.deepEqual(await funds(otherId), before)
      })

      await t.test('manual charge: concurrent retries debit once; target tenant and historical date are preserved', async () => {
        const { otherId, referredId } = await invite()
        const input = chargeInput(otherId, { tenantId: referredId, type: 'topup', source: 'system' })
        const results = await Promise.all(Array.from({ length: 10 }, () => charge(input)))
        assert.equal(await balance(otherId), 64.66)
        assert.equal(await balance(referredId), 0)
        const payment = await Payments.findById(results[0].payment._id)
        assert.equal(String(payment.tenantId), String(otherId))
        assert.equal(payment.type, 'charge')
        assert.equal(payment.source, 'manual')
        assert.equal(payment.status, 'succeeded')
        assert.equal(payment.createdAt.toISOString(), input.paidAt)
        assert.equal(payment.paidAt.toISOString(), input.paidAt)
        assert.equal(await Payments.countDocuments({ userId: otherId }), 1)
        assert.equal((await Users.findById(otherId).lean()).manualBalanceCharges, undefined)
        await assert.rejects(charge({ ...input, amount: 20 }), { status: 409 })
        const responses = await Promise.all(Array.from({ length: 8 }, () => removePayment(payment._id)))
        assert.ok(responses.every((result) => [200, 404].includes(result.status)))
        assert.equal(await balance(otherId), 77)
        assert.equal(await Payments.findById(payment._id), null)
        await assert.rejects(charge(input), { status: 409 })
        assert.equal(await balance(otherId), 77)
      })

      await t.test('manual charge: retry after failed payment finalization does not debit again', async () => {
        const { otherId } = await invite()
        const input = chargeInput(otherId)
        await assert.rejects(charge(input, { PaymentsModel: {
          findOneAndUpdate: (filter, update, options) => {
            if (update.$set?.status === 'succeeded') throw Error('simulated write failure')
            return Payments.findOneAndUpdate(filter, update, options)
          },
        } }), /simulated write failure/)
        assert.equal(await balance(otherId), 64.66)
        await charge(input)
        assert.equal(await balance(otherId), 64.66)
        assert.equal(await Payments.countDocuments({ userId: otherId, status: 'succeeded' }), 1)
      })

      await t.test('manual charge: insufficient balance, malformed amount/date/reason are rejected', async () => {
        const { otherId } = await invite()
        const input = chargeInput(otherId)
        for (const extra of [{ amount: 0 }, { amount: -1 }, { amount: 1.234 }, { amount: Infinity },
          { comment: '' }, { comment: { $ne: null } }, { paidAt: 'bad-date' },
          { paidAt: '2099-01-01T00:00:00Z' }, { userId: { $ne: null } }, { purpose: 'ai' }])
          await assert.rejects(charge({ ...input, ...extra }), { status: 400 })
        await assert.rejects(charge({ ...input, amount: 78 }), { status: 409 })
        assert.equal(await balance(otherId), 77)
        const pending = await Payments.findOne({ userId: otherId })
        assert.equal((await removePayment(pending._id)).status, 400)
      })

      await t.test('manual billing: ordinary users cannot debit or delete own/foreign payments; mismatched tenants cannot be reversed', async () => {
        const { otherId, referredId } = await invite()
        const { payment } = await charge(chargeInput(otherId))
        const saved = billingContext
        try {
          for (const userId of [otherId, referredId]) {
            billingContext = { user: { _id: userId, role: 'user' }, tenantId: userId }
            await assert.rejects(charge(chargeInput(otherId)), { status: 403 })
            assert.equal((await removePayment(payment._id)).status, 403)
          }
          billingContext = { user: saved.user, tenantId: null }
          await assert.rejects(charge(chargeInput(otherId)), { status: 403 })
          assert.equal((await removePayment(payment._id)).status, 401)
        } finally { billingContext = saved }
        await Payments.updateOne({ _id: payment._id }, { $set: { tenantId: referredId } })
        assert.equal((await removePayment(payment._id)).status, 404)
        assert.equal(await balance(otherId), 64.66)
        assert.equal(await balance(referredId), 0)
      })

      await t.test('manual topup uses target tenant when legacy user has no tenant and cascaded deletion is applied once', async () => {
        const { referrerId, referredId } = await invite()
        await Users.updateOne({ _id: referredId }, { $set: { tenantId: null } })
        const response = await paymentRoutes.POST(new Request('http://localhost/api/payments', {
          method: 'POST', body: JSON.stringify({ userId: referredId, amount: 100, rewardReferrer: true }),
        }))
        assert.equal(response.status, 201)
        const payload = await response.json()
        assert.equal(payload.data.payment.tenantId, String(referredId))
        assert.equal(await balance(referredId), 100)
        assert.equal(await balance(referrerId), 105)
        assert.equal((await funds(referrerId)).bonusBalance, 5)
        await Promise.all(Array.from({ length: 6 }, () => removePayment(payload.data.payment._id)))
        assert.equal(await balance(referredId), 0)
        assert.equal(await balance(referrerId), 100)
        assert.equal((await funds(referrerId)).bonusBalance, 0)
        assert.equal(await Payments.countDocuments({ 'referralReward.sourcePaymentId': payload.data.payment._id }), 0)
      })

      await t.test('отмена потраченного реферального бонуса не списывает деньги с баланса', async () => {
        const { payment, referrerId } = await invite()
        await award(payment)
        await charge(chargeInput(referrerId, { amount: 25 }))
        const before = await funds(referrerId)
        assert.equal(before.bonusBalance, 25)
        assert.equal(before.balance, 125)
        const reward = await Payments.findOne({ 'referralReward.sourcePaymentId': payment._id })
        assert.equal((await removePayment(reward._id)).status, 409)
        assert.deepEqual(await funds(referrerId), before)
      })

      // Clear only the manual-billing fixtures in this disposable test database.
      await Payments.deleteMany({})
      await Users.deleteMany({})

      await t.test(
        'concurrent rewards credit once, preserve tenants, and hide receipts from user payloads',
        async () => {
          const { payment, referrerId, otherId } = await invite()
          await Promise.all(Array.from({ length: 12 }, () => award(payment)))
          assert.equal(await balance(referrerId), 150)
          assert.equal(await balance(otherId), 77)
          assert.equal(
            await Payments.countDocuments({
              'referralReward.sourcePaymentId': payment._id,
            }),
            1
          )
          assert.equal(
            (await Payments.findById(payment._id)).referralRewardPending,
            false
          )
          assert.equal(
            (await Users.findById(referrerId).lean()).referralRewardCredits,
            undefined
          )
          assert.equal(
            (await award({ ...payment.toObject(), tenantId: otherId })).error,
            'payment_tenant_mismatch'
          )
          assert.equal(await balance(referrerId), 150)
        }
      )

      await t.test(
        'failure before balance write is retried using the original reward amount',
        async () => {
          const { payment, referrerId } = await invite()
          await assert.rejects(
            award(payment, {
              UsersModel: {
                findById: Users.findById.bind(Users),
                updateOne: async () => {
                  throw Error('write failed')
                },
              },
            }),
            /write failed/
          )
          const pending = await Payments.findOne({
            'referralReward.sourcePaymentId': payment._id,
          })
          assert.equal(pending.status, 'pending')
          assert.equal(await balance(referrerId), 100)
          await SiteSettings.updateOne(
            { tenantId: null },
            { $set: { 'referralProgram.percent': 9 } }
          )
          assert.deepEqual(await rewards.retryPendingReferralRewards(models), {
            completed: 1,
            failed: 0,
          })
          assert.equal(await balance(referrerId), 150)
          await SiteSettings.updateOne(
            { tenantId: null },
            { $set: { 'referralProgram.percent': 5 } }
          )
        }
      )

      await t.test(
        'uncertain balance acknowledgement and failed reward finalization cannot double-credit',
        async () => {
          for (const failure of ['balance-response', 'reward-status']) {
            const { payment, referrerId } = await invite()
            const overrides =
              failure === 'balance-response'
                ? {
                    UsersModel: {
                      findById: Users.findById.bind(Users),
                      updateOne: async (...args) => {
                        await Users.updateOne(...args)
                        throw Error('lost response')
                      },
                    },
                  }
                : {
                    PaymentsModel: {
                      findOne: Payments.findOne.bind(Payments),
                      create: Payments.create.bind(Payments),
                      updateOne: async () => {
                        throw Error('lost response')
                      },
                    },
                  }
            await assert.rejects(award(payment, overrides), /lost response/)
            assert.equal(await balance(referrerId), 150)
            await Promise.all(Array.from({ length: 5 }, () => award(payment)))
            assert.equal(await balance(referrerId), 150)
            assert.equal(
              (
                await Payments.findOne({
                  'referralReward.sourcePaymentId': payment._id,
                })
              ).status,
              'succeeded'
            )
          }
        }
      )

      await t.test(
        'pending or canceled source payments do not award money',
        async () => {
          const { payment, referrerId } = await invite()
          for (const status of ['pending', 'canceled', 'failed'])
            assert.equal(
              (await award({ ...payment.toObject(), status })).skipped,
              'payment_not_succeeded'
            )
          assert.equal(await balance(referrerId), 100)
          await Payments.updateOne(
            { _id: payment._id },
            { $set: { referralRewardPending: false } }
          )
        }
      )

      await t.test(
        'administrator deletion retains a receipt; pending awards cannot be deleted',
        async () => {
          const { payment, referrerId } = await invite()
          const admin = { _id: new mongoose.Types.ObjectId(), role: 'dev' }
          const { DELETE } = compile('app/api/payments/route.js', {
            '@server/billingWallet.mjs': wallet,
            '@server/dbConnect': async () => {},
            '@server/getTenantContext': async () => ({
              user: admin,
              tenantId: admin._id,
            }),
            '@models/Users': Users,
            '@models/Payments': Payments,
            '@models/SiteSettings': SiteSettings,
            '@server/referralRewards': rewards,
            '@server/mongoCapabilities': {
              supportsMongoTransactions: () => false,
            },
          })
          await assert.rejects(
            award(payment, {
              UsersModel: {
                findById: Users.findById.bind(Users),
                updateOne: async () => {
                  throw Error('fail')
                },
              },
            })
          )
          const reward = await Payments.findOne({
            'referralReward.sourcePaymentId': payment._id,
          })
          const remove = () =>
            DELETE(
              new Request('http://localhost/api/payments', {
                method: 'DELETE',
                body: JSON.stringify({ paymentId: reward._id }),
              })
            )
          assert.equal((await remove()).status, 409)
          await award(payment)
          assert.equal((await remove()).status, 200)
          assert.equal(await balance(referrerId), 100)
          assert.equal((await award(payment)).skipped, 'already_rewarded')
          assert.equal(await balance(referrerId), 100)
          assert.equal(
            await Payments.countDocuments({
              'referralReward.sourcePaymentId': payment._id,
            }),
            0
          )
        }
      )

      await t.test(
        'both providers retry failed referrals without reapplying source balance topup',
        async () => {
          for (const provider of ['yookassa', 'tochka']) {
            const { payment, referrerId, referredId } = await invite()
            payment.status = 'pending'
            payment.source = provider
            payment.referralRewardPending = false
            await payment.save()
            let fail = true
            let failFinalization = true
            const fn = compile(`server/${provider}PaymentProcessing.js`, {
              '@models/Users': Users,
              '@models/Payments': new Proxy(Payments, {
                get(target, key) {
                  if (key === 'findOneAndUpdate' && failFinalization) {
                    return async () => { throw new Error('test finalization failure') }
                  }
                  const value = target[key]
                  return typeof value === 'function' ? value.bind(target) : value
                },
              }),
              './billingWallet.mjs': wallet,
              '@models/SiteSettings': SiteSettings,
              '@server/billing': {
                applyTariffPurchase: async () => ({ ok: true }),
              },
              '@server/billingConfig': { getSbpBonusAmount: () => 20 },
              '@server/acquisitionFunnel': {
                recordPaymentSucceeded: async () => {},
              },
              '@server/referralRewards': {
                createReferralRewardForBalanceTopup: async (args) => {
                  if (fail) throw Error('test failure')
                  return rewards.createReferralRewardForBalanceTopup(args)
                },
              },
              [`@server/${provider}`]: {
                normalizeAmount: (value) => Number(value).toFixed(2),
              },
            })[
              provider === 'yookassa'
                ? 'processSucceededYookassaPayment'
                : 'processSucceededTochkaPayment'
            ]
            const providerPayment = {
              status: provider === 'yookassa' ? 'succeeded' : 'APPROVED',
              amount: { value: '1000.00', currency: 'RUB' },
              paymentType: 'sbp',
              payment_method: { type: 'sbp' },
            }
            await assert.rejects(fn({ payment, providerPayment }), /test finalization failure/)
            assert.equal((await Payments.findById(payment._id)).status, 'pending')
            assert.equal(await balance(referredId), 1020)
            assert.equal((await Users.findById(referredId).lean()).walletCredits, undefined)
            failFinalization = false
            const log = console.error
            try {
              console.error = () => {}
              await Promise.all(Array.from({ length: 4 }, () => fn({ payment, providerPayment })))
            } finally {
              console.error = log
            }
            assert.equal(await balance(referredId), 1020)
            assert.equal((await funds(referredId)).bonusBalance, 20)
            assert.equal(await balance(referrerId), 100)
            assert.equal(
              (await Payments.findById(payment._id)).referralRewardPending,
              true
            )
            fail = false
            await fn({
              payment: await Payments.findById(payment._id),
              providerPayment,
            })
            await fn({
              payment: await Payments.findById(payment._id),
              providerPayment,
            })
            assert.equal(await balance(referredId), 1020)
            assert.equal((await funds(referredId)).bonusBalance, 20)
            assert.equal(await balance(referrerId), 150)
            assert.equal((await funds(referrerId)).bonusBalance, 50)
            assert.equal((await Payments.findById(payment._id)).walletTracked, true)
            assert.equal(await Payments.countDocuments({
              userId: referredId, tenantId: referredId, source: 'system', amount: 20,
            }), 1)
            assert.deepEqual((await funds(referredId)).walletSources, [
              { paymentId: String(payment._id), amountKopecks: 100000 },
            ])

            const card = await invite()
            card.payment.status = 'pending'
            card.payment.source = provider
            card.payment.referralRewardPending = false
            await card.payment.save()
            const cardProviderPayment = {
              ...providerPayment, paymentType: 'card', payment_method: { type: 'bank_card' },
            }
            await Promise.all(Array.from({ length: 4 }, () =>
              fn({ payment: card.payment, providerPayment: cardProviderPayment })
            ))
            assert.deepEqual(await funds(card.referredId), {
              balance: 1000, bonusBalance: 0,
              walletSources: [{ paymentId: String(card.payment._id), amountKopecks: 100000 }],
            })
            assert.equal((await funds(card.referrerId)).bonusBalance, 50)

            const mismatched = await invite()
            mismatched.payment.status = 'pending'
            mismatched.payment.source = provider
            mismatched.payment.tenantId = mismatched.otherId
            mismatched.payment.referralRewardPending = false
            await mismatched.payment.save()
            const rejected = await fn({ payment: mismatched.payment, providerPayment })
            assert.equal(rejected.error, 'user_not_found')
            assert.equal(await balance(mismatched.referredId), 0)
            assert.equal(await balance(mismatched.otherId), 77)
          }
        }
      )

      await t.test(
        'real VK route creates referrals only for new users and ignores invalid IDs',
        async () => {
          const referrer = await Users.create({ balance: 0 })
          let phone = '79000000001'
          const phones = {
            findUserByPhone: (value) => Users.findOne({ phone: value }),
            normalizePhone: String,
            isValidNormalizedPhone: (value) => /^7\d{10}$/.test(value),
          }
          const { ensureVkUser } = compile('server/ensureVkUser.js', {
            '@models/Users': Users,
            '@server/phoneVerification': phones,
            '@server/registrationTrial': {
              buildRegistrationTrialUserFields: async () => ({}),
            },
            '@server/registrationNotifications': {
              notifyDevelopersAboutNewUser: async () => {},
            },
            '@helpers/legalDocuments.mjs': {
              buildLegalAcceptanceFields: () => ({
                consentTermsAccepted: true,
              }),
            },
          })
          const { POST } = compile('app/api/vk-id/auth/route.js', {
            '@server/socialAuthSettings': { getSocialAuthSettings: async () => ({ allowVkAuth: true }) },
            '@server/dbConnect': async () => {},
            '@server/ensureVkUser': { ensureVkUser },
            '@server/vkIdAuth': {
              fetchVkUserInfo: async () => ({
                success: true,
                data: { vkId: phone, phone },
              }),
            },
            '@server/vkidAuthToken': {
              createVkIdAuthToken: () => 'test-token',
            },
            '@server/getAuthSecret': () => 'test-secret',
            '@server/phoneVerification': phones,
            '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
            '@helpers/registrationSource.mjs': {
              getRegistrationSourceFromRequest: () => '',
              getAcquisitionFromRequest: () => null,
            },
          })
          const post = (body) =>
            POST(
              new Request('http://localhost/api/vk-id/auth', {
                method: 'POST',
                body: JSON.stringify({ accessToken: 'mock', ...body }),
              })
            )
          const register = {
            mode: 'register',
            referrerId: String(referrer._id),
            consentTerms: true,
            consentPrivacyPolicy: true,
            consentPersonalData: true,
          }
          assert.equal(
            (await post({ ...register, consentTerms: false })).status,
            400
          )
          assert.equal(await Users.findOne({ phone }), null)
          assert.equal((await post(register)).status, 200)
          let user = await Users.findOne({ phone })
          assert.equal(String(user.referrerId), String(referrer._id))
          const payment = await Payments.create({
            userId: user._id,
            tenantId: user.tenantId,
            amount: 1000,
            type: 'topup',
            source: 'yookassa',
            status: 'succeeded',
          })
          await award(payment)
          assert.equal(await balance(referrer._id), 50)
          await Users.updateOne(
            { _id: user._id },
            { $set: { referrerId: null } }
          )
          for (const mode of ['login', 'register']) {
            assert.equal((await post({ ...register, mode })).status, 200)
            assert.equal((await Users.findById(user._id)).referrerId, null)
          }
          for (const invalid of [
            'bad-id',
            String(new mongoose.Types.ObjectId()),
          ]) {
            phone = String(Number(phone) + 1)
            assert.equal(
              (await post({ ...register, referrerId: invalid })).status,
              200
            )
            user = await Users.findOne({ phone })
            assert.equal(user.referrerId, null)
          }
        }
      )
      await t.test(
        'adding a phone password cannot attach an existing VK account as a new referral',
        async () => {
          const referrer = await Users.create({ balance: 0 })
          const { POST } = compile('app/api/phone/verify/finalize/route.js', {
            '@server/dbConnect': async () => {},
            '@models/Users': Users,
            '@models/PhoneConfirms': {
              findOne: async () => ({
                confirmed: true,
                expiresAt: new Date(Date.now() + 60000),
              }),
              deleteMany: async () => {},
            },
            '@server/registrationTrial': {
              buildRegistrationTrialUserFields: async () => ({}),
            },
            '@server/registrationNotifications': {
              notifyDevelopersAboutNewUser: async () => {},
            },
            '@server/phoneVerification': {
              findUserByPhone: (phone) => Users.findOne({ phone }),
              normalizePhone: String,
              isValidNormalizedPhone: () => true,
              validateFlow: () => true,
            },
            '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
            '@helpers/registrationSource.mjs': {
              getRegistrationSourceFromRequest: () => '',
              getAcquisitionFromRequest: () => null,
            },
            '@helpers/legalDocuments.mjs': {
              buildLegalAcceptanceFields: () => ({
                consentTermsAccepted: true,
              }),
            },
          })
          for (const [index, profile] of [
            { registrationType: 'vk', vkId: 'existing-vk' },
            { registrationType: 'phone' },
          ].entries()) {
            const phone = String(79000000010 + index)
            const user = await Users.create({ phone, password: '', ...profile })
            const response = await POST(
              new Request('http://localhost/api/phone/verify/finalize', {
                method: 'POST',
                body: JSON.stringify({
                  phone,
                  password: 'Password123!',
                  flow: 'register',
                  referrerId: referrer._id,
                  consentTerms: true,
                  consentPrivacyPolicy: true,
                  consentPersonalData: true,
                }),
              })
            )
            assert.equal(response.status, 200)
            const saved = await Users.findById(user._id)
            assert.ok(saved.password)
            assert.equal(
              String(saved.referrerId),
              index === 0 ? 'null' : String(referrer._id)
            )
          }
        }
      )

      await t.test(
        'referral API excludes pending bonuses and rejects foreign/admin access',
        async () => {
          const { payment, referrerId, otherId } = await invite()
          await assert.rejects(
            award(payment, {
              UsersModel: {
                findById: Users.findById.bind(Users),
                updateOne: async () => {
                  throw Error('fail')
                },
              },
            })
          )
          let user = null
          const summary = compile('server/referralSummary.js', {
            './referralRewards.js': rewards,
          })
          const { GET } = compile('app/api/referrals/route.js', {
            '@models/Users': Users,
            '@models/Payments': Payments,
            '@server/dbConnect': async () => {},
            '@server/getRequestContext': async () => ({ user }),
            '@server/referralSummary': summary,
            '@server/referralRewards': rewards,
          })
          const get = (query = '') =>
            GET(new Request('http://localhost/api/referrals' + query))
          assert.equal((await get()).status, 401)
          user = { _id: referrerId, tenantId: referrerId, role: 'user' }
          assert.equal((await get('?scope=admin')).status, 403)
          const result = await (
            await get(`?userId=${otherId}&tenantId=${otherId}`)
          ).json()
          assert.equal(result.data.referralsCount, 1)
          assert.equal(result.data.rewardsTotal, 0)
          await award(payment)
          assert.equal((await (await get()).json()).data.rewardsTotal, 50)
        }
      )
    } finally {
      await db.close().catch(() => {})
      if (mongo.exitCode === null) {
        const exited = once(mongo, 'exit')
        mongo.kill()
        await exited
      }
      // Only the freshly created temporary database directory is removed.
      assert.ok(
        path.resolve(directory).startsWith(path.resolve(os.tmpdir()) + path.sep)
      )
      await fs.rm(directory, { recursive: true, force: true })
    }
  }
)
