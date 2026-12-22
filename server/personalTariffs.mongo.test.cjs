const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const mongoose = require('mongoose')
const { loadBindings, transformSync } = require('next/dist/build/swc')
const { createLoader } = require('../tests/server/loadWithAliases.cjs')

async function load(file, mocks) {
  const { code } = transformSync(await fs.readFile(file, 'utf8'), {
    filename: file,
    jsc: { parser: { syntax: 'ecmascript' }, target: 'es2022' },
    module: { type: 'commonjs' },
  })
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', code)(
    (name) => {
      if (name in mocks) return mocks[name]
      throw new Error(`Unexpected import ${name}`)
    },
    loaded,
    loaded.exports
  )
  return loaded.exports
}

test(
  'personal tariffs: real Mongo, API isolation, grants, schedule, money and recovery',
  { timeout: 90000 },
  async (t) => {
    await loadBindings()
    const { createPersonalTariffService } =
      await import('./personalTariffService.js')
    const access = await import('../helpers/personalTariffs.mjs')
    const protectedAuthFields = await import('../helpers/protectedAuthFields.mjs')
    const usersSchema = (
      await load('schemas/usersSchema.js', {
        mongoose,
        '@helpers/constants': {
          DEFAULT_GOOGLE_CALENDAR_REMINDERS: {
            overrides: [],
            useDefault: false,
          },
          DEFAULT_USERS_NOTIFICATIONS: {},
        },
        '@helpers/maxContact': { isValidMaxContact: () => true },
      })
    ).default
    const tariffsSchema = (await import('../schemas/tariffsSchema.js')).default
    const paymentsSchema = (await import('../schemas/paymentsSchema.js'))
      .default
    const directory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'vedelo-personal-tariffs-')
    )
    const probe = net.createServer()
    await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const port = probe.address().port
    await new Promise((resolve) => probe.close(resolve))
    const child = spawn(
      process.env.TARIFF_TEST_MONGOD || 'mongod',
      [
        '--dbpath',
        directory,
        '--bind_ip',
        '127.0.0.1',
        '--port',
        String(port),
        '--quiet',
      ],
      { windowsHide: true, stdio: 'ignore' }
    )
    const exited = once(child, 'exit')
    let connection
    try {
      connection = await mongoose
        .createConnection(`mongodb://127.0.0.1:${port}/tariff_test`, {
          serverSelectionTimeoutMS: 30000,
        })
        .asPromise()
      const Users = connection.model('Users', new mongoose.Schema(usersSchema))
      const Tariffs = connection.model(
        'Tariffs',
        new mongoose.Schema(tariffsSchema)
      )
      const ps = new mongoose.Schema(paymentsSchema, { timestamps: true })
      ps.index({ tenantId: 1, userId: 1, idempotenceKey: 1 }, { unique: true })
      const Payments = connection.model('Payments', ps)
      await Promise.all([Users.init(), Tariffs.init(), Payments.init()])
      const discounts = { 3: 5, 6: 10, 12: 20 }
      const service = createPersonalTariffService({
        Users, Tariffs, Payments, getBillingConfig: async () => ({ tariffDiscounts: discounts }),
      })
      const [business, bro, secret, free] = await Tariffs.create([
        { title: 'БИЗНЕС', price: 1000 },
        { title: 'BRO', price: 200, hidden: true },
        { title: 'SECRET', price: 100, hidden: true },
        { title: 'FREE', price: 0 },
      ])
      const now = new Date('2026-10-17T00:00:00Z'),
        end = new Date('2026-10-20T00:00:00Z')
      const fresh = async () => {
        const id = new mongoose.Types.ObjectId()
        return (
          await Users.create({
            _id: id,
            tenantId: id,
            tariffId: business._id,
            tariffActiveUntil: end,
            nextChargeAt: end,
            balance: 1000,
          })
        ).toObject()
      }
      const read = (id) => Users.findById(id).lean()
      await t.test('developer discounts persist globally and do not overwrite workspace settings', async () => {
        const schema = (await import('../schemas/siteSettingsSchema.js')).default
        const Settings = connection.model('SiteSettings', new mongoose.Schema(schema))
        const tenantId = new mongoose.Types.ObjectId()
        await Settings.create({ tenantId, tariffDiscounts: { 6: 1, 12: 2 } })
        const { load } = await createLoader({
          '@models/SiteSettings': Settings, '@server/dbConnect': async () => {},
          '@server/getTenantContext': async () => ({ user: { _id: tenantId, role: 'dev' }, tenantId }),
          './tochka': { isTochkaConfigured: () => false },
          './yookassa': { isYookassaConfigured: () => false },
          './ozonBillingConfig.js': { isOzonBillingConfigured: () => false },
        })
        const api = load('app/api/site/billing-provider/route.js')
        assert.deepEqual((await (await api.GET()).json()).data.tariffDiscounts, { 3: 0, 6: 10, 12: 20 })
        const saved = await api.PUT(new Request('https://example.test/api/site/billing-provider', {
          method: 'PUT', body: JSON.stringify({ tariffDiscounts: discounts, tenantId }),
        }))
        assert.equal(saved.status, 200)
        assert.deepEqual((await (await api.GET()).json()).data.tariffDiscounts, discounts)
        const legacy = await api.PUT(new Request('https://example.test/api/site/billing-provider', {
          method: 'PUT', body: JSON.stringify({ tariffDiscounts: { 6: 12, 12: 22 } }),
        }))
        assert.deepEqual((await legacy.json()).data.tariffDiscounts, { 3: 5, 6: 12, 12: 22 })
        assert.deepEqual((await Settings.findOne({ tenantId }).lean()).tariffDiscounts, { 6: 1, 12: 2 })
      })
      let context
      const routes = await load('app/api/billing/preferences/route.js', {
        'next/server': {
          NextResponse: { json: (data, init) => Response.json(data, init) },
        },
        mongoose,
        '@models/Users': Users,
        '@models/Tariffs': Tariffs,
        '@server/getRequestContext': async () => context,
        '@server/dbConnect': async () => {},
        '@server/personalTariffs': service,
        '@server/aiIncludedEstimate': {
          withAiIncludedEstimates: async (items) => items,
        },
        '@helpers/personalTariffs.mjs': access,
      })
      const request = (userId, body) =>
        new Request(
          `http://test/api/billing/preferences${userId ? `?userId=${userId}` : ''}`,
          body ? { method: 'POST', body: JSON.stringify(body) } : {}
        )
      await t.test(
        'only explicitly granted tariff is visible; foreign user and self-grant forbidden',
        async () => {
          const user = await fresh(),
            other = await fresh()
          const beforeOther = await read(other._id)
          context = { user, tenantId: String(user.tenantId) }
          assert.equal((await routes.GET(request(other._id))).status, 403)
          assert.equal(
            (
              await routes.POST(
                request(null, {
                  action: 'grant',
                  tariffId: String(bro._id),
                  enabled: true,
                })
              )
            ).status,
            403
          )
          assert.equal(
            (
              await routes.POST(
                request(null, {
                  action: 'schedule',
                  tariffId: String(secret._id),
                })
              )
            ).status,
            403
          )
          let data = (await (await routes.GET(request())).json()).data
          assert.deepEqual(data.tariffs.map((t) => t.title).sort(), [
            'FREE',
            'БИЗНЕС',
          ])
          const updated = await service.grant({
            user,
            tariff: bro,
            enabled: true,
          })
          assert.ok(updated.ok)
          context.user = updated.user
          data = (await (await routes.GET(request())).json()).data
          assert.ok(data.tariffs.some((t) => t.title === 'BRO'))
          assert.ok(!data.tariffs.some((t) => t.title === 'SECRET'))
          assert.equal(
            (await service.change({ user: updated.user, tariff: secret, now }))
              .status,
            403
          )
          assert.deepEqual(await read(other._id), beforeOther)
          context = {
            user: { ...updated.user, role: 'dev' },
            tenantId: String(user.tenantId),
          }
          assert.equal(
            (
              await routes.POST(
                request(other._id, {
                  action: 'grant',
                  tariffId: String(bro._id),
                  enabled: true,
                })
              )
            ).status,
            200
          )
          assert.deepEqual(
            (await read(other._id)).allowedTariffIds.map(String),
            [String(bro._id)]
          )
        }
      )
      await t.test(
        'legacy user PUT cannot buy ungranted hidden tariff or inject it through profile update',
        async () => {
          const route = await load('app/api/users/[id]/route.js', {
            'next/server': {
              NextResponse: { json: (data, init) => Response.json(data, init) },
            },
            mongoose,
            '@models/Users': Users,
            '@models/Histories': {},
            '@models/Tariffs': Tariffs,
            '@models/Events': { aggregate: async () => [] },
            '@server/dbConnect': async () => {},
            '@server/getTenantContext': async () => context,
            bcryptjs: {},
            '@helpers/maxContact': {},
            '@helpers/protectedAuthFields.mjs': protectedAuthFields,
            '@helpers/userEventStats': {
              applyUserEventStats: (users) => users,
            },
            '@server/personalTariffs': service,
            '@helpers/personalTariffs.mjs': access,
          })
          const user = await fresh()
          context = { user, tenantId: String(user.tenantId) }
          const call = (body) =>
            route.PUT(
              new Request('http://test/api/users/' + user._id, {
                method: 'PUT',
                body: JSON.stringify(body),
              }),
              { params: Promise.resolve({ id: String(user._id) }) }
            )
          assert.equal(
            (await call({ tariffId: String(secret._id) })).status,
            403
          )
          assert.equal(
            (await call({ tariffId: String(secret._id), firstName: 'test' }))
              .status,
            403
          )
          assert.equal(
            (await call({ allowedTariffIds: [String(secret._id)] })).status,
            400
          )
          assert.equal((await call({ ozonBillingCredits: {} })).status, 400)
          assert.equal((await call({ tariffPeriods: [{ amount: 10000 }] })).status, 400)
          assert.equal((await call({ tariffGifts: [{ count: 100 }] })).status, 400)
          assert.equal((await call({ tariffTrialAdjustments: [{ days: 100 }] })).status, 400)
          assert.equal((await call({ tariffActiveUntil: '2099-01-01' })).status, 403)
          const limited = await Tariffs.create({ title: 'Год без помесячной оплаты', price: 2500, allowedMonths: [12] })
          assert.equal((await call({ tariffId: String(limited._id) })).status, 409)
          assert.equal((await call({ tariffId: String(business._id), months: '6' })).status, 400)
          const allowed = await service.grant({
            user,
            tariff: bro,
            enabled: true,
          })
          context.user = allowed.user
          await Users.updateOne({ _id: user._id }, {
            $set: { tariffId: null, tariffActiveUntil: null, nextChargeAt: null, balance: 3000 },
          })
          const offers = (await (await routes.GET(request())).json()).data
          const quote = offers.tariffs.find((t) => t.title === 'BRO').quotes[12]
          assert.equal(quote.chargeAmount, 1920)
          const purchase = { tariffId: String(bro._id), months: 12, quoteKey: quote.quoteKey }
          assert.equal((await call({ ...purchase, months: 6 })).status, 409)
          assert.equal((await call({ ...purchase, tenantId: 'foreign' })).status, 403)
          const result = await call(purchase)
          assert.equal(result.status, 200)
          const payload = await result.json()
          assert.equal(payload.data.tariffId, String(bro._id))
          assert.equal(payload.data.balance, 1080)
          assert.equal('tariffPeriods' in payload.data, false)
          assert.equal((await call(purchase)).status, 409)
          assert.equal((await read(user._id)).balance, 1080)
          assert.equal('password' in payload.data, false)
          assert.equal('pendingBillingReceipt' in payload.data, false)
        }
      )
      await t.test(
        'both payment providers enforce exact grant before creating a payment',
        async () => {
          let user = await fresh()
          await Users.updateOne({ _id: user._id }, { $set: { tariffId: null, tariffActiveUntil: null, nextChargeAt: null } })
          context = { user, tenantId: String(user.tenantId) }
          for (const provider of ['tochka', 'yookassa']) {
            let claims = 0
            const route = await load(
              `app/api/billing/${provider}/create/route.js`,
              {
                'next/server': {
                  NextResponse: {
                    json: (data, init) => Response.json(data, init),
                  },
                },
                mongoose,
                '@models/Users': Users,
                '@models/Tariffs': Tariffs,
                '@models/Payments': Payments,
                '@server/personalTariffs': service,
                '@server/dbConnect': async () => {},
                '@server/getTenantContext': async () => context,
                '@server/billingConfig': {
                  canCreateBillingPayment: async (id) => id === provider,
                },
                '@helpers/personalTariffs.mjs': access,
                ['@server/' + provider]: {
                  isTochkaConfigured: () => true,
                  isYookassaConfigured: () => true,
                },
                '@server/trustedOrigin': {},
                '@server/paymentIntent': {
                  resolvePaymentIdempotenceKey: () => ({ key: 'test-key' }),
                  claimPaymentIntent: async () => {
                    claims++
                    return { claimed: false, payment: {} }
                  },
                  getReusablePaymentIntentData: () => ({
                    confirmationUrl: 'https://example.test/payment',
                  }),
                },
              }
            )
            const call = (tariffId) =>
              route.POST(
                new Request('http://test/pay', {
                  method: 'POST',
                  body: JSON.stringify({ purpose: 'tariff', tariffId }),
                })
              )
            assert.equal((await call(String(secret._id))).status, 404)
            assert.equal((await call({ $ne: null })).status, 400)
            assert.equal(claims, 0)
            user = (
              await service.grant({
                user: await read(user._id),
                tariff: bro,
                enabled: true,
              })
            ).user
            assert.equal((await call(String(bro._id))).status, 200)
            assert.equal(claims, 1)
          }
        }
      )
      await t.test(
        'legacy users without billingRevision can schedule; API rejects malformed IDs',
        async () => {
          let user = await fresh()
          await Users.updateOne(
            { _id: user._id },
            { $unset: { billingRevision: 1 } }
          )
          user = (await Users.findById(user._id)).toObject()
          assert.ok(
            (await service.schedule({ user, tariff: bro, admin: true, now })).ok
          )
          context = { user, tenantId: String(user.tenantId) }
          assert.equal(
            (
              await routes.POST(
                request(null, { action: 'schedule', tariffId: { $ne: null } })
              )
            ).status,
            400
          )
          context = { user: null, tenantId: null }
          assert.equal((await routes.GET(request())).status, 401)
        }
      )
      await t.test(
        'schedule keeps current period/balance; concurrent renewal charges once',
        async () => {
          const user = await fresh()
          const result = await service.schedule({
            user,
            tariff: bro,
            admin: true,
            now,
          })
          assert.ok(result.ok)
          assert.equal(String(result.user.tariffId), String(business._id))
          assert.equal(result.user.balance, 1000)
          assert.equal(+result.user.tariffActiveUntil, +end)
          assert.deepEqual(result.user.allowedTariffIds.map(String), [
            String(bro._id),
          ])
          await service.renewScheduled(now)
          assert.equal((await read(user._id)).balance, 1000)
          await Promise.all([
            service.renewScheduled(end),
            service.renewScheduled(end),
          ])
          const after = await read(user._id)
          assert.equal(after.balance, 800)
          assert.equal(String(after.tariffId), String(bro._id))
          assert.equal(
            +after.tariffActiveUntil,
            +new Date('2026-11-20T00:00:00Z')
          )
          assert.equal(after.pendingTariffChange, null)
          assert.equal(
            await Payments.countDocuments({ userId: user._id, type: 'charge' }),
            1
          )
        }
      )
      await t.test(
        'real renewal route applies pending BRO instead of charging BUSINESS',
        async () => {
          let user = await fresh()
          const expired = new Date(Date.now() - 1000)
          await Users.updateOne(
            { _id: user._id },
            { $set: { tariffActiveUntil: expired, nextChargeAt: expired } }
          )
          user = await read(user._id)
          await service.schedule({
            user,
            tariff: bro,
            admin: true,
            now: new Date(+expired - 1000),
          })
          context = {
            user: { ...user, role: 'dev' },
            tenantId: String(user.tenantId),
          }
          const route = await load('app/api/billing/renew/route.js', {
            'next/server': {
              NextResponse: { json: (data, init) => Response.json(data, init) },
            },
            '@models/Users': Users,
            '@models/Tariffs': Tariffs,
            '@models/Payments': Payments,
            '@models/SiteSettings': {},
            '@server/dbConnect': async () => {},
            '@server/getTenantContext': async () => context,
            '@server/personalTariffs': service,
            '@helpers/personalTariffs.mjs': access,
            '@helpers/tariffMonths.mjs': await import('../helpers/tariffMonths.mjs'),
            '@server/billingRenewalState':
              await import('./billingRenewalState.js'),
            '@server/referralRewards': {
              retryPendingReferralRewards: async () => ({}),
            },
            '@server/telefonipBalance': {
              checkTelefonipBalance: async () => ({}),
            },
          })
          const req = () =>
            new Request('http://test/api/billing/renew', { method: 'POST' })
          const stopped = await fresh()
          const special = await Tariffs.create({ title: 'Смена условий', price: 200 })
          const scheduled = await fresh()
          const assigned = await service.schedule({ user: scheduled, tariff: special, now })
          assert.equal(assigned.ok, true)
          await Users.updateOne({ _id: scheduled._id }, { $set: {
            tariffActiveUntil: expired, nextChargeAt: expired, 'pendingTariffChange.startsAt': expired,
          } })
          const limited = await fresh()
          await Users.updateOne({ _id: limited._id }, { $set: {
            tariffId: special._id, tariffActiveUntil: expired, nextChargeAt: expired, tariffAutoRenew: true,
          } })
          special.allowedMonths = [6]
          await special.save()
          await Users.updateOne({ _id: stopped._id }, { $set: { tariffActiveUntil: expired, nextChargeAt: expired } })
          const paused = await service.setAutoRenew({
            user: await read(stopped._id), enabled: false, now: new Date(+expired - 1000),
          })
          assert.equal(+paused.user.tariffActiveUntil, +expired)
          assert.equal(String(paused.user.tariffId), String(business._id))
          assert.equal((await route.POST(req())).status, 200)
          assert.equal((await route.POST(req())).status, 200)
          const after = await read(stopped._id)
          for (const account of [scheduled, limited]) {
            const ended = await read(account._id)
            assert.equal(ended.balance, 1000)
            assert.equal(String(ended.tariffId), String(free._id))
            assert.equal(ended.pendingTariffChange, null)
            assert.equal(ended.nextChargeAt, null)
            assert.equal(await Payments.countDocuments({ userId: account._id }), 0)
          }
          assert.equal(after.balance, 1000)
          assert.equal(String(after.tariffId), String(free._id))
          assert.equal(after.nextChargeAt, null)
          assert.equal(await Payments.countDocuments({ userId: stopped._id }), 0)
          assert.equal((await read(user._id)).balance, 800)
          assert.equal(
            await Payments.countDocuments({
              userId: user._id,
              tariffId: business._id,
            }),
            0
          )
          assert.equal(
            await Payments.countDocuments({
              userId: user._id,
              tariffId: bro._id,
            }),
            1
          )
        }
      )
      await t.test(
        'insufficient funds preserves proposal and retries after topup',
        async () => {
          let user = await fresh()
          await Users.updateOne({ _id: user._id }, { $set: { balance: 0 } })
          user = await read(user._id)
          await service.schedule({ user, tariff: bro, admin: true, now })
          await service.renewScheduled(end)
          let after = await read(user._id)
          assert.equal(String(after.tariffId), String(free._id))
          assert.equal(after.balance, 0)
          assert.ok(after.pendingTariffChange)
          await Users.updateOne({ _id: user._id }, { $set: { balance: 300 } })
          await service.renewScheduled(new Date('2026-10-21T00:00:00Z'))
          after = await read(user._id)
          assert.equal(after.balance, 100)
          assert.equal(String(after.tariffId), String(bro._id))
        }
      )
      await t.test(
        'revocation cancels selected proposal only; stale selection cannot beat revocation',
        async () => {
          let user = await fresh()
          user = (
            await service.schedule({ user, tariff: bro, admin: true, now })
          ).user
          const revoked = await service.grant({
            user,
            tariff: bro,
            enabled: false,
          })
          assert.ok(revoked.ok)
          assert.equal(revoked.user.pendingTariffChange, null)
          assert.equal(
            (
              await service.change({
                user,
                tariff: bro,
                scheduled: true,
                now: end,
              })
            ).ok,
            false
          )
          assert.equal((await read(user._id)).balance, 1000)
        }
      )
      await t.test(
        'cancel and replacement preserve paid period; free schedule requires no balance',
        async () => {
          let user = await fresh()
          user = (
            await service.schedule({ user, tariff: bro, admin: true, now })
          ).user
          user = (await service.schedule({ user, tariff: free, now })).user
          assert.equal(
            String(user.pendingTariffChange.tariffId),
            String(free._id)
          )
          user = (await service.cancel(user)).user
          assert.equal(user.pendingTariffChange, null)
          assert.equal(user.balance, 1000)
          await service.schedule({ user, tariff: free, now })
          await service.renewScheduled(end)
          const after = await read(user._id)
          assert.equal(after.balance, 1000)
          assert.equal(after.nextChargeAt, null)
        }
      )
      await t.test(
        'receipt failure recovers without charging twice',
        async () => {
          let user = await fresh()
          user = (
            await service.schedule({ user, tariff: bro, admin: true, now })
          ).user
          const broken = createPersonalTariffService({
            Users,
            Tariffs,
            Payments: {
              updateOne: async () => {
                throw new Error('ledger unavailable')
              },
            },
          })
          await assert.rejects(
            broken.change({ user, tariff: bro, scheduled: true, now: end }),
            /ledger unavailable/
          )
          assert.equal((await read(user._id)).balance, 800)
          await service.renewScheduled(end)
          assert.equal((await read(user._id)).balance, 800)
          assert.equal(
            await Payments.countDocuments({ userId: user._id, type: 'charge' }),
            1
          )
          assert.equal(
            (
              await Users.findById(user._id)
                .select('+pendingBillingReceipt')
                .lean()
            ).pendingBillingReceipt,
            null
          )
        }
      )
      await t.test(
        'mobile quote and POST use the same tenant, prices and revision',
        async () => {
          const id = new mongoose.Types.ObjectId()
          const account = await Users.create({ _id: id, tenantId: id, balance: 6000 })
          let tenantId = String(id)
          const { load } = await createLoader({
            '@models/Users': Users, '@models/Tariffs': Tariffs, '@models/Payments': Payments,
            '@server/personalTariffs': service,
            '@server/getRequestContext': async () => ({ user: account, tenantId }),
            '@server/dbConnect': async () => {},
            '@server/aiIncludedEstimate': { getAiIncludedExampleRates: async () => ({}) },
            '@server/billingConfig': { getBillingConfig: async () => ({ tariffDiscounts: discounts }) },
          })
          const endpoint = load('app/api/mobile/v1/billing/route.js')
          const before = (await (await endpoint.GET(request())).json()).data
          const quarter = before.tariffs.find((t) => t.title === 'БИЗНЕС').quotes[3]
          assert.equal(quarter.chargeAmount, 2850)
          const quote = before.tariffs.find((t) => t.title === 'БИЗНЕС').quotes[6]
          assert.equal(quote.chargeAmount, 5400)
          const payload = {
            tariffId: String(business._id), months: 6, quoteKey: quote.quoteKey,
            price: 1, discountPercent: 99, tariffPeriods: [{ amount: 50000 }],
          }
          tenantId = String(new mongoose.Types.ObjectId())
          assert.equal((await endpoint.POST(request(null, payload))).status, 404)
          tenantId = String(id)
          const result = await endpoint.POST(request(null, payload))
          assert.equal(result.status, 200)
          const after = (await result.json()).data
          assert.equal(after.account.balance, 600)
          assert.equal(after.currentTariff._id, String(business._id))
          assert.equal((await endpoint.POST(request(null, payload))).status, 409)
          assert.equal((await read(id)).balance, 600)
          await Users.updateOne({ _id: id, tenantId: id }, { $set: { balance: 3000 } })
          const refreshed = (await (await endpoint.GET(request())).json()).data
          const renewal = refreshed.tariffs.find((t) => t.title === 'БИЗНЕС').quotes[3]
          const extended = await endpoint.POST(request(null, { ...payload, months: 3, quoteKey: renewal.quoteKey }))
          assert.equal(extended.status, 200)
          const paid = (await extended.json()).data
          assert.equal(paid.account.balance, 150)
          assert.ok(new Date(paid.account.tariffActiveUntil) > new Date(after.account.tariffActiveUntil))
        }
      )
      for (const provider of ['tochka', 'yookassa']) await t.test(
        `${provider} applies discounted six-month order once, with server amounts and a fixed price`,
        async () => {
          const id = new mongoose.Types.ObjectId()
          const account = await Users.create({ _id: id, tenantId: id, balance: 250 })
          const target = await Tariffs.create({ title: provider, price: 500 })
          const confirmationUrl = 'https://example.test/checkout'
          const normalizeAmount = (value) => Number(value).toFixed(2)
          const { load } = await createLoader({
            '@models/Users': Users, '@models/Tariffs': Tariffs, '@models/Payments': Payments,
            '@models/SiteSettings': {}, '@server/dbConnect': async () => {},
            '@server/getTenantContext': async () => ({ user: account, tenantId: String(id) }),
            '@server/personalTariffs': service,
            '@server/billingConfig': { canCreateBillingPayment: async () => true },
            '@server/trustedOrigin': { resolveTrustedRequestOrigin: () => 'https://example.test' },
            '@server/acquisitionFunnel': { recordPaymentSucceeded: async () => {} },
            '@server/referralRewards': {},
            '@server/tochka': {
              isTochkaConfigured: () => true, normalizeAmount, createTochkaPayment: async () => ({}),
              getTochkaOperationId: () => String(id), getTochkaPaymentUrl: () => confirmationUrl,
            },
            '@server/yookassa': {
              isYookassaConfigured: () => true, normalizeAmount,
              createYookassaPayment: async () => ({
                id: String(id), status: 'pending', confirmation: { confirmation_url: confirmationUrl },
              }),
            },
          })
          const { POST } = load(`app/api/billing/${provider}/create/route.js`)
          const sixOnly = await Tariffs.create({ title: provider + ' 6', price: 500, allowedMonths: [6] })
          for (const months of [undefined, 1, 3, 12]) {
            const denied = await POST(request(null, {
              purpose: 'tariff', tariffId: String(sixOnly._id), months,
              allowedMonths: [1, 6, 12], idempotenceKey: require('node:crypto').randomUUID(),
            }))
            assert.equal(denied.status, 409)
          }
          assert.equal(await Payments.countDocuments({ userId: id }), 0)
          const methods = load(`server/${provider}PaymentProcessing.js`)
          const settle = methods.processSucceededTochkaPayment ?? methods.processSucceededYookassaPayment
          const { tariffs } = await service.offers({ user: account, tariffs: [target.toObject()] })
          const body = {
            purpose: 'tariff', tariffId: String(target._id), amount: 999, months: 6,
            quoteKey: tariffs[0].quotes[6].quoteKey, idempotenceKey: require('node:crypto').randomUUID(),
          }
          const created = await POST(request(null, body))
          assert.equal(created.status, 201)
          const paymentId = (await created.json()).data.paymentId
          assert.equal((await (await POST(request(null, body))).json()).data.paymentId, paymentId)
          const filter = { tenantId: id, userId: id, _id: paymentId }
          const payment = await Payments.findOne(filter)
          assert.equal(payment.amount, 2450)
          assert.equal(payment.tariffOrder.chargeAmount, 2700)
          target.price = 800
          await target.save()
          const providerPayment = {
            amount: { value: '2450.00', currency: 'RUB' },
            status: provider === 'tochka' ? 'APPROVED' : 'succeeded',
          }
          const updatePayment = Payments.updateOne
          Payments.updateOne = function (match, update, options) {
            if (match._id && String(match._id) === String(payment._id) && update.$set?.status === 'succeeded')
              throw new Error('simulated outage before payment status update')
            return updatePayment.call(this, match, update, options)
          }
          try {
            await assert.rejects(settle({ payment, providerPayment }), /simulated outage/)
          } finally {
            Payments.updateOne = updatePayment
          }
          assert.equal((await Payments.findOne(filter)).status, 'pending')
          assert.equal((await settle({ payment: await Payments.findOne(filter), providerPayment })).ok, true)
          assert.equal((await settle({ payment: await Payments.findOne(filter), providerPayment })).alreadyProcessed, true)
          assert.equal(await Payments.countDocuments({ tenantId: id, userId: id, type: 'charge' }), 1)
          const saved = await Users.findById(id).select('+tariffPeriods').lean()
          assert.equal(saved.balance, 0)
          assert.equal(saved.tariffPeriods[0].amount, 2700)
          assert.equal(saved.tariffPeriods[0].monthlyPrice, 500)
          assert.equal(saved.tariffPeriods[0].months, 6)
          const next = await service.offers({ user: saved, tariffs: [target.toObject()] })
          const later = await POST(request(null, {
            ...body, quoteKey: next.tariffs[0].quotes[6].quoteKey, idempotenceKey: require('node:crypto').randomUUID(),
          }))
          assert.equal(later.status, 201)
          const secondId = (await later.json()).data.paymentId
          const latePayment = await Payments.findOne({ ...filter, _id: secondId })
          assert.equal(latePayment.amount, 4320)
          await service.schedule({ user: saved, tariff: free })
          const lateBank = { ...providerPayment, amount: { value: '4320.00', currency: 'RUB' } }
          const late = await settle({ payment: latePayment, providerPayment: lateBank })
          assert.match(late.warning, /зачислен на баланс/)
          const unchanged = await read(id)
          assert.equal(unchanged.balance, 4320)
          assert.equal(+unchanged.nextChargeAt, +saved.nextChargeAt)
          assert.equal(String(unchanged.pendingTariffChange.tariffId), String(free._id))
          assert.equal(unchanged.tariffPaymentCredits, undefined)
          assert.equal(unchanged.tariffPeriods, undefined)
          const higher = await Tariffs.create({ title: provider + ' Pro', price: 1700 })
          const offer = await service.offers({ user: unchanged, tariffs: [target.toObject(), higher.toObject()] })
          const upgrade = offer.tariffs[1].upgrade
          const invoice = await POST(request(null, {
            purpose: 'tariff', tariffId: String(higher._id), upgrade: true, quoteKey: upgrade.quoteKey,
            amount: 1, idempotenceKey: require('node:crypto').randomUUID(),
          }))
          assert.equal(invoice.status, 201)
          const extra = await Payments.findOne({ ...filter, _id: (await invoice.json()).data.paymentId })
          assert.equal(extra.tariffOrder.upgrade, true)
          assert.ok(Math.abs(extra.amount - 2160) < 0.1)
          assert.equal(extra.amount, upgrade.paymentAmount)
          higher.price = 2100
          await higher.save()
          const extraBank = { ...providerPayment, amount: { value: extra.amount.toFixed(2), currency: 'RUB' } }
          assert.equal((await settle({ payment: extra, providerPayment: extraBank })).ok, true)
          const upgraded = await Users.findOne({ _id: id, tenantId: id }).select('+tariffPeriods').lean()
          assert.equal(upgraded.balance, 0)
          assert.equal(+upgraded.nextChargeAt, +saved.nextChargeAt)
          assert.equal(upgraded.tariffPeriods[0].monthlyPrice, 1700)
          assert.equal(upgraded.tariffPeriods[0].discountPercent, 10)
          assert.equal(upgraded.tariffPeriods[0].funding.sources.length, 3)
          assert.equal(String(upgraded.pendingTariffChange.tariffId), String(free._id))
          higher.allowedMonths = [6]
          await higher.save()
          const extension = (await service.offers({ user: upgraded, tariffs: [higher.toObject()] })).tariffs[0]
          const specialInvoice = await POST(request(null, {
            purpose: 'tariff', tariffId: String(higher._id), months: 6,
            quoteKey: extension.quotes[6].quoteKey, idempotenceKey: require('node:crypto').randomUUID(),
          }))
          assert.equal(specialInvoice.status, 201)
          const specialFilter = { ...filter, _id: (await specialInvoice.json()).data.paymentId }
          const charge = await Payments.findOne(specialFilter)
          assert.equal(charge.tariffOrder.autoRenewAvailable, false)
          assert.equal(charge.amount, 11340)
          higher.allowedMonths = [12]
          await higher.save()
          const paid = { ...providerPayment, amount: { value: '11340.00', currency: 'RUB' } }
          const credited = await settle({ payment: charge, providerPayment: paid })
          assert.match(credited.warning, /зачислен на баланс/)
          assert.equal((await settle({ payment: await Payments.findOne(specialFilter), providerPayment: paid })).alreadyProcessed, true)
          const accountAfter = await read(id)
          assert.equal(accountAfter.balance, 11340)
          assert.equal(+accountAfter.nextChargeAt, +upgraded.nextChargeAt)
          assert.equal(String(accountAfter.pendingTariffChange.tariffId), String(free._id))
        }
      )
      await t.test('a special offer requires a full term even when upgrading, scheduling or replaying an invoice', async () => {
        const standard = await Tariffs.create({ title: 'Обычный', price: 300 })
        const special = await Tariffs.create({ title: 'Спецпредложение', price: 500, allowedMonths: [6] })
        const id = new mongoose.Types.ObjectId()
        const user = (await Users.create({ _id: id, tenantId: id, balance: 20000 })).toObject()
        const list = async (account) => (await service.offers({
          user: account, tariffs: [standard.toObject(), special.toObject()], now,
        })).tariffs
        const first = await list(user)
        const six = { user, tariff: special, months: 6, now, quoteKey: first[1].quotes[6].quoteKey }
        assert.deepEqual(Object.keys(first[1].quotes), ['6'])
        assert.equal(first[1].quotes[6].chargeAmount, 2700)
        const pending = await service.prepare(six)
        assert.equal(pending.ok, true)
        special.allowedMonths = [12]
        await special.save()
        assert.equal((await service.change(six)).code, 'TARIFF_QUOTE_CHANGED')
        assert.equal((await service.change({ user, tariff: special, now, paidOrder: pending.order })).code, 'TARIFF_QUOTE_CHANGED')
        special.allowedMonths = [6]
        await special.save()
        const active = await service.change({ user, tariff: standard, now, months: 12, quoteKey: first[0].quotes[12].quoteKey })
        assert.equal(active.ok, true)
        const blocked = (await list(active.user))[1]
        assert.equal(blocked.upgrade, undefined)
        assert.match(blocked.quotes[6].blockedReason, /полный срок/)
        const attempt = { user: active.user, tariff: special, now }
        for (const admin of [false, true]) {
          assert.equal((await service.schedule({ ...attempt, admin })).status, 409)
          assert.equal((await service.change({ ...attempt, admin })).status, 409)
          assert.equal((await service.change({ ...attempt, admin, months: 6, quoteKey: blocked.quotes[6].quoteKey })).status, 409)
        }
        special.allowedMonths = [1, 6]
        await special.save()
        const incompatible = (await list(active.user))[1]
        assert.equal(incompatible.upgrade, undefined)
        assert.match(incompatible.quotes[1].blockedReason, /Срок действующей/)
        assert.equal((await service.change(attempt)).status, 409)
        assert.equal((await read(id)).balance, active.user.balance)
        assert.equal((await service.schedule(attempt)).ok, true)
      })
      await t.test(
        'discounted prepayments keep exact prices through extensions, repricing, upgrade and monthly renewal',
        async () => {
          const standard = await Tariffs.create({ title: 'Стандарт', price: 500 })
          const pro = await Tariffs.create({ title: 'Про', price: 900 })
          const id = new mongoose.Types.ObjectId()
          const user = (await Users.create({ _id: id, tenantId: id, balance: 20000 })).toObject()
          const start = new Date('2026-01-31T12:00:00Z')
          const offers = async (account, date) =>
            (await service.offers({ user: account, tariffs: await Tariffs.find({}).lean(), now: date })).tariffs
          const initial = (await offers(user, start)).find((v) => v.title === 'Стандарт')
          const buy = { user, tariff: standard, now: start, months: 6, quoteKey: initial.quotes[6].quoteKey }
          discounts[6] = 20
          assert.equal((await service.change(buy)).code, 'TARIFF_QUOTE_CHANGED')
          discounts[6] = 10
          assert.equal((await service.change({ ...buy, now: new Date(+start + 901000) })).status, 409)
          assert.equal((await service.change({ ...buy, months: 2 })).status, 400)
          const first = await service.change(buy)
          assert.equal(first.ok, true)
          assert.equal(first.user.balance, 17300)
          assert.equal(first.user.nextChargeAt.toISOString(), '2026-07-31T12:00:00.000Z')
          standard.price = 600
          await standard.save()
          const secondQuote = (await offers(first.user, start)).find((v) => v.title === 'Стандарт').quotes[12]
          const renew = { user: first.user, now: start, tariff: standard, months: 12, quoteKey: secondQuote.quoteKey }
          const repeated = await Promise.all([service.change(renew), service.change(renew)])
          assert.equal(repeated.filter((r) => r.ok).length, 1)
          const second = await read(id)
          assert.equal(second.balance, 11540)
          assert.equal(second.nextChargeAt.toISOString(), '2027-07-31T12:00:00.000Z')
          standard.price = 800
          await standard.save()
          const middle = new Date((+start + +first.user.nextChargeAt) / 2)
          discounts[6] = 0
          discounts[12] = 0
          const offer = (await offers(second, middle)).find((v) => v.title === 'Про')
          discounts[6] = 10
          discounts[12] = 20
          const quote = offer.upgrade
          assert.equal(offer.quotes[6], undefined)
          assert.equal(quote.creditAmount, 1350 + 5760)
          assert.equal(quote.chargeAmount, 2430 + 8640)
          const upgrade = await service.change({ user: second, tariff: pro, upgrade: true, quoteKey: quote.quoteKey, now: middle })
          assert.equal(upgrade.ok, true)
          assert.equal(upgrade.user.balance, 7580)
          assert.equal((await Payments.findOne({ userId: id, type: 'refund' })).amount, 7110)
          const due = upgrade.user.nextChargeAt
          assert.equal(+due, +second.nextChargeAt)
          assert.equal((await service.change({ user: upgrade.user, tariff: pro, renewal: true, now: middle })).ok, false)
          const monthly = await service.change({ user: upgrade.user, tariff: pro, renewal: true, now: due })
          assert.equal(monthly.user.balance, 6680)
          const snapshots = (await Users.findById(id).select('+tariffPeriods').lean()).tariffPeriods
          assert.equal(snapshots.length, 1)
          assert.equal(snapshots[0].months, 1)
          assert.equal(snapshots[0].amount, 900)
        }
      )
      await t.test('cancellation after upgrade splits two bank sources, legacy money and bonus exactly once', async () => {
        const standard = await Tariffs.create({ title: 'Годовой', price: 500 })
        const higher = await Tariffs.create({ title: 'Старший', price: 900 })
        const id = new mongoose.Types.ObjectId()
        const topups = await Payments.create([4000, 1920].map((amount, i) => ({
          tenantId: id, userId: id, type: 'topup', purpose: 'balance', source: 'yookassa',
          amount, walletTracked: true, status: 'succeeded', idempotenceKey: 'deposit-' + i,
        })))
        await Users.create({
          _id: id, tenantId: id, balance: 6720, bonusBalance: 400,
          walletSources: topups.map((p) => ({ paymentId: String(p._id), amountKopecks: p.amount * 100 })),
        })
        const user = await read(id)
        const start = new Date('2026-01-01T00:00:00Z')
        const get = (user, now) => service.offers({ user, tariffs: [standard.toObject(), higher.toObject()], now })
        const initial = await get(user, start)
        assert.equal(initial.subscription.ownBalance, 5920)
        const first = await service.change({ user, tariff: standard, now: start,
          months: 12, quoteKey: initial.tariffs[0].quotes[12].quoteKey })
        assert.equal(first.user.balance, 1920)
        const mid = new Date((+start + +first.user.nextChargeAt) / 2)
        const paused = await service.setAutoRenew({ user: first.user, enabled: false, now: mid })
        standard.price = 700
        await standard.save()
        const quote = (await get(paused.user, mid)).tariffs[1].upgrade
        assert.equal(quote.creditAmount, 2400)
        assert.equal(quote.chargeAmount, 4320)
        const up = await service.change({ user: paused.user, tariff: higher, upgrade: true, now: mid, quoteKey: quote.quoteKey })
        assert.equal(up.user.balance, 0)
        assert.equal(up.user.tariffAutoRenew, false)
        assert.equal(+up.user.nextChargeAt, +first.user.nextChargeAt)
        assert.equal(await Payments.countDocuments({ userId: id, subscriptionFunding: true }), 2)
        const late = new Date((+mid + +up.user.nextChargeAt) / 2)
        const { subscription } = await get(up.user, late)
        assert.equal(subscription.prepaidAmount, 2160)
        const { quoteKey, ...amounts } = subscription.cancellation
        assert.deepEqual(amounts, { refundAmount: 1960, bonusAmount: 100, manualAmount: 100 })
        const args = { user: up.user, quoteKey, now: late }
        assert.equal((await service.terminate({ ...args, quoteKey: quoteKey + 'x' })).status, 409)
        assert.equal((await service.terminate({ ...args, now: new Date(+late + 901000) })).status, 409)
        const both = await Promise.all([service.terminate(args), service.terminate(args)])
        assert.equal(both.filter((v) => v.ok).length, 1)
        const closed = await read(id)
        assert.equal(closed.balance, 100)
        assert.equal(closed.bonusBalance, 100)
        assert.equal(closed.subscriptionCancellations, undefined)
        assert.equal(String(closed.tariffId), String(free._id))
        assert.equal(closed.nextChargeAt, null)
        assert.equal((await get(closed, late)).subscription.lastCancellation.status, 'requested')
        const calls = []
        const api = await load('app/api/billing/cancellations/route.js', {
          'node:crypto': require('node:crypto'),
          '@models/Users': Users,
          '@server/getTenantContext': async () => context,
          '@server/dbConnect': async () => {},
          '@server/platformRefunds': {
            PlatformRefundError: Error,
            processSubscriptionRefund: async (data) => {
              calls.push(data)
              return { status: calls.length === 1 ? 'pending' : 'succeeded', amountKopecks: data.amountKopecks }
            },
          },
        })
        const actor = await fresh()
        context = { user: { ...actor, role: 'admin' }, tenantId: String(actor.tenantId) }
        const list = () => api.GET(request())
        assert.equal((await list()).status, 403)
        context.user.role = 'dev'
        context.session = { user: { impersonation: { active: true } } }
        assert.equal((await list()).status, 403)
        delete context.session
        assert.equal((await routes.POST(request(id, { action: 'terminate', quoteKey }))).status, 403)
        assert.equal((await routes.POST(request(id, { action: 'autoRenew', enabled: true }))).status, 403)
        const [row] = (await (await list()).json()).data
        assert.deepEqual(row.parts.map((v) => v.amountKopecks), [100000, 96000])
        const base = { userId: row.userId, tenantId: row.tenantId, cancellationId: row.cancellationId }
        const post = (values) => api.POST(request(null, { ...base, ...values }))
        const send = { action: 'start', paymentId: row.parts[0].paymentId, amountKopecks: 999999 }
        assert.equal((await post({ ...send, tenantId: context.tenantId })).status, 404)
        assert.equal((await post({ ...send, paymentId: String(actor._id) })).status, 404)
        assert.equal((await post({ ...send, userId: { $ne: null } })).status, 400)
        assert.equal((await post({ ...send, action: 'sync' })).status, 409)
        assert.equal(calls.length, 0)
        assert.equal((await post(send)).status, 200)
        assert.equal(calls[0].amountKopecks, 100000)
        assert.equal((await post({ ...send, action: 'sync' })).status, 200)
        assert.equal((await post(send)).status, 200)
        assert.equal(calls.length, 2)
        const send2 = { ...send, paymentId: row.parts[1].paymentId }
        await Promise.all([post(send2), post(send2)])
        assert.equal(calls.length, 3)
        assert.equal(calls[2].amountKopecks, 96000)
        assert.equal((await get(closed, late)).subscription.lastCancellation.status, 'review')
        assert.equal((await post({ action: 'resolveManual' })).status, 400)
        assert.equal((await post({ action: 'resolveManual', confirmed: true })).status, 200)
        assert.equal((await get(closed, late)).subscription.lastCancellation.status, 'succeeded')
        assert.equal((await (await list()).json()).data.length, 0)
        assert.equal((await read(id)).balance, 100)
      })
      await t.test(
        'unconfirmed legacy terms cannot be credited from another tenant or an unrelated charge',
        async () => {
          const user = await fresh()
          const higher = await Tariffs.create({ title: 'Премиум', price: 1800 })
          await Payments.create({
            tenantId: new mongoose.Types.ObjectId(), userId: user._id, tariffId: business._id,
            type: 'charge', source: 'system', purpose: 'tariff', amount: 1000,
            paidAt: new Date('2026-09-20T00:00:00Z'),
          })
          await Payments.create({
            tenantId: user.tenantId, userId: user._id, tariffId: business._id,
            type: 'charge', source: 'system', purpose: 'tariff', amount: 1000,
            paidAt: new Date('2026-08-20T00:00:00Z'),
          })
          const { tariffs } = await service.offers({ user, tariffs: [business.toObject(), higher.toObject()], now })
          assert.equal(tariffs[1].quotes[1].creditAmount, 0)
          assert.match(tariffs[1].quotes[1].blockedReason, /подтвердить стоимость/)
          assert.match(tariffs[0].quotes[6].blockedReason, /подтвердить стоимость/)
          assert.equal((await service.change({ user, tariff: higher, now })).status, 409)
          assert.equal((await read(user._id)).balance, 1000)
        }
      )
      await t.test('developer gifts use the target snapshot and cannot be replayed or forged', async () => {
        const owner = await fresh()
        const actor = await fresh()
        const until = new Date(Date.now() + 10 * 86400000)
        const target = await Users.findOneAndUpdate(access.billingIdentity(owner), {
          $set: { tariffActiveUntil: until, nextChargeAt: until, tariffAutoRenew: false },
        }, { returnDocument: 'after' }).lean()
        const cmd = {
          action: 'gift', tariffId: String(business._id), unit: 'days', count: 7,
          expectedUntil: until.toISOString(),
        }
        const send = (patch = {}) => routes.POST(request(owner._id, { ...cmd, ...patch }))
        context = { user: target, tenantId: String(target.tenantId) }
        assert.equal((await send()).status, 403)
        for (const extra of [
          { role: 'user' }, { role: 'admin' }, { archive: true }, { impersonation: { active: true } },
        ]) {
          context = { user: { ...actor, role: 'dev', ...extra }, tenantId: String(actor.tenantId) }
          assert.equal((await send()).status, 403)
        }
        context = { user: { ...actor, role: 'dev' }, tenantId: String(owner.tenantId) }
        assert.equal((await send()).status, 403)
        context.tenantId = String(actor.tenantId)
        context.session = { user: { impersonation: { active: true } } }
        assert.equal((await send()).status, 403)
        context.session = null
        assert.equal((await (await routes.GET(request(owner._id))).json()).data.canGiftTariff, true)
        for (const patch of [
          { count: 0 }, { count: -1 }, { count: '5' }, { count: 2.5 }, { count: 3651 },
          { count: { $gt: 1 } }, { unit: 'months', count: 121 }, { unit: 'weeks' },
          { tenantId: String(actor._id) }, { balance: 10000 }, { developerId: String(actor._id) },
        ]) assert.equal((await send(patch)).status, 400)
        assert.equal((await send({ tariffId: String(secret._id) })).status, 409)
        assert.equal((await send({ expectedUntil: null })).status, 409)
        assert.deepEqual(await read(owner._id), target)
        const replies = await Promise.all([send(), send()])
        assert.deepEqual(replies.map((r) => r.status).sort(), [200, 409])
        const { data } = await replies.find((r) => r.ok).json()
        const expected = new Date(until)
        expected.setDate(expected.getDate() + 7)
        assert.equal(data.tariffActiveUntil, expected.toISOString())
        assert.equal(data.nextChargeAt, expected.toISOString())
        assert.equal(data.tariffGifts, undefined)
        assert.equal((await send()).status, 409)
        const after = await Users.findOne(access.billingIdentity(owner)).select('+tariffGifts').lean()
        assert.equal(after.tariffAutoRenew, false)
        assert.equal(after.balance, target.balance)
        assert.equal(after.billingRevision, target.billingRevision + 1)
        assert.equal(after.tariffGifts.length, 1)
        assert.equal(String(after.tariffGifts[0].developerId), String(actor._id))
        assert.equal((await read(owner._id)).tariffGifts, undefined)
        assert.equal(await Payments.countDocuments({ userId: owner._id }), 0)
        assert.equal(+(await read(actor._id)).tariffActiveUntil, +end)
        await Users.updateOne(access.billingIdentity(owner), { $set: { archive: true } })
        assert.equal((await send({ expectedUntil: data.tariffActiveUntil })).status, 403)
      })
      const createTrial = async (update = {}) => {
        const id = new mongoose.Types.ObjectId()
        const startedAt = new Date(Date.now() - 3_600_000)
        const endsAt = new Date(+startedAt + 14 * 86_400_000)
        await Users.create({
          _id: id, tenantId: id, balance: 1500, tariffId: business._id, trialUsed: true,
          trialActivatedAt: startedAt, trialEndsAt: endsAt, tariffActiveUntil: endsAt,
          registrationOffer: {
            tariffId: business._id, tariffTitle: business.title, startedAt, endsAt,
            welcomeMessage: 'Прежние условия', featureKeys: ['allowAi'], featureLabels: ['ИИ'],
          },
          ...update,
        })
        return read(id)
      }
      const createTrialDeveloper = async () => {
        const actor = await fresh()
        await Users.updateOne(access.billingIdentity(actor), { $set: { role: 'dev' } })
        return { user: { ...actor, role: 'dev' }, tenantId: String(actor.tenantId), authType: 'web' }
      }
      const trialCommand = (user, fields = {}) => ({
        action: 'switchTrial', tariffId: String(free._id), expectedTariffId: String(user.tariffId),
        expectedUntil: user.trialEndsAt.toISOString(), expectedRevision: user.billingRevision ?? 0, ...fields,
      })
      await t.test('developer switches and extends a registration trial without payment; reload, rights and atomic audit', async () => {
        const { getUserTariffAccess } = await import('../helpers/tariffAccess.js')
        const target = await createTrial()
        const alternative = await Tariffs.create({ title: 'Документы', price: 1800, allowedMonths: [6], allowDocuments: true })
        context = await createTrialDeveloper()
        const send = (body) => routes.POST(request(target._id, body))
        const reload = async () => (await (await routes.GET(request(target._id))).json()).data
        const choice = trialCommand(target, { tariffId: String(alternative._id) })
        assert.equal((await reload()).registrationTrial?.endsAt, choice.expectedUntil)
        assert.equal(getUserTariffAccess(target, [business, alternative]).allowDocuments, false)
        const switched = await send(choice)
        assert.equal(switched.status, 200)
        const { data } = await switched.json()
        assert.deepEqual((await reload()).registrationTrial, data.registrationTrial)
        assert.equal(data.canGiftTariff, false)
        assert.equal(data.tariffTrialAdjustments, undefined)
        const after = await read(target._id)
        assert.equal(String(after.tariffId), String(alternative._id))
        assert.equal(+after.trialEndsAt, +target.trialEndsAt)
        assert.equal(+after.tariffActiveUntil, +target.trialEndsAt)
        assert.equal(+after.trialActivatedAt, +target.trialActivatedAt)
        assert.equal(+after.registrationOffer.startedAt, +target.registrationOffer.startedAt)
        assert.equal(String(after.registrationOffer.tariffId), String(after.tariffId))
        assert.equal(after.registrationOffer.tariffTitle, alternative.title)
        assert.ok(after.registrationOffer.featureKeys.includes('allowDocuments'))
        assert.ok(!after.registrationOffer.featureKeys.includes('allowAi'))
        assert.equal(after.registrationOffer.welcomeMessage, '')
        assert.equal(getUserTariffAccess(after, [business, alternative]).allowDocuments, true)
        assert.equal(getUserTariffAccess(after, [business, alternative]).registrationOfferActive, true)
        const { tariffId: _destination, ...extend } = trialCommand(after, { action: 'extendTrial', days: 7 })
        const replies = await Promise.all([send(extend), send(extend)])
        assert.deepEqual(replies.map((reply) => reply.status).sort(), [200, 409])
        assert.equal((await send(extend)).status, 409)
        assert.equal((await send(choice)).status, 409)
        const saved = await Users.findOne(access.billingIdentity(target))
          .select('+tariffTrialAdjustments +tariffGifts +tariffPeriods +walletSources').lean()
        const expected = +target.trialEndsAt + 7 * 86_400_000
        for (const date of [saved.trialEndsAt, saved.tariffActiveUntil, saved.registrationOffer.endsAt])
          assert.equal(+date, expected)
        assert.equal((await reload()).registrationTrial.endsAt, new Date(expected).toISOString())
        assert.equal(String(saved.tariffId), String(alternative._id))
        assert.equal(saved.balance, target.balance)
        assert.equal(saved.bonusBalance, target.bonusBalance)
        assert.equal(saved.nextChargeAt, null)
        assert.equal(saved.pendingTariffChange, null)
        assert.equal(saved.trialUsed, true)
        assert.equal(saved.tariffGifts, undefined)
        assert.equal(saved.tariffPeriods, undefined)
        assert.equal(saved.walletSources, undefined)
        assert.equal((await read(target._id)).tariffTrialAdjustments, undefined)
        const audits = saved.tariffTrialAdjustments
        assert.deepEqual(audits.map((entry) => [entry.action, String(entry.developerId), +entry.previousUntil, +entry.endsAt]), [
          ['switchTrial', String(context.user._id), +target.trialEndsAt, +target.trialEndsAt],
          ['extendTrial', String(context.user._id), +target.trialEndsAt, expected],
        ])
        assert.equal(String(audits[0].previousTariffId), String(business._id))
        assert.equal(String(audits[0].tariffId), String(alternative._id))
        assert.equal(audits[1].days, 7)
        assert.equal(await Payments.countDocuments({ tenantId: target.tenantId, userId: target._id }), 0)
      })
      await t.test('registration trial commands reject permissions, stale data and ineligible subscriptions', async () => {
        const target = await createTrial()
        const developer = await createTrialDeveloper()
        const send = (fields = {}, user = target) => routes.POST(request(user._id, trialCommand(user, fields)))
        context = {}
        assert.equal((await send()).status, 401)
        for (const denied of [
          { ...developer, user: target, tenantId: String(target.tenantId) },
          { ...developer, user: { ...developer.user, role: 'admin' } },
          { ...developer, user: { ...developer.user, archive: true } },
          { ...developer, user: { ...developer.user, impersonation: { active: true } } },
          { ...developer, session: { user: { impersonation: { active: true } } } },
          { ...developer, authType: 'mobile' },
          { ...developer, tenantId: String(target.tenantId) },
        ]) {
          context = denied
          assert.equal((await send()).status, 403)
        }
        context = developer
        for (const invalid of [
          { tariffId: { $ne: null } }, { expectedTariffId: 'broken' }, { expectedUntil: null },
          { expectedRevision: '0' }, { expectedRevision: -1 }, { balance: 0 }, { tenantId: String(target._id) },
        ]) assert.equal((await send(invalid)).status, 400)
        const { tariffId: _destination, ...extend } = trialCommand(target, { action: 'extendTrial' })
        for (const days of [undefined, '1', 0, 1.5, 366, { $gt: 1 }])
          assert.equal((await routes.POST(request(target._id, { ...extend, days }))).status, 400)
        assert.equal((await send({ tariffId: String(secret._id) })).status, 403)
        assert.equal((await send({ tariffId: String(new mongoose.Types.ObjectId()) })).status, 404)
        assert.equal((await send({ tariffId: String(business._id) })).status, 409)
        assert.equal((await send({ expectedRevision: target.billingRevision + 1 })).status, 409)
        assert.equal((await send({ expectedUntil: new Date(+target.trialEndsAt + 1).toISOString() })).status, 409)
        assert.deepEqual(await read(target._id), target)
        const expired = new Date(Date.now() - 60_000)
        const gift = { tariffId: business._id, startsAt: new Date(), endsAt: target.trialEndsAt }
        for (const fields of [
          { nextChargeAt: target.trialEndsAt },
          { tariffActiveUntil: expired, trialEndsAt: expired, registrationOffer: { ...target.registrationOffer, endsAt: expired } },
          { pendingTariffChange: { tariffId: free._id, startsAt: target.trialEndsAt } },
          { registrationOffer: null }, { trialUsed: false }, { pendingBillingReceipt: { key: 'pending' } },
          { tariffPeriods: [{ ...gift, months: 1, amount: 1000 }] },
          { tariffPeriods: [{ ...gift, gift: true, amount: 0 }] }, { tariffGifts: [gift] },
        ]) {
          const user = await createTrial(fields)
          const { data } = await (await routes.GET(request(user._id))).json()
          assert.equal(data.registrationTrial, null)
          assert.equal((await send({}, user)).status, 409)
          assert.deepEqual(await read(user._id), user)
        }
        const arch = await createTrial({ archive: true })
        assert.equal((await send({}, arch)).status, 403)
        await Users.updateOne(access.billingIdentity(developer.user), { $set: { role: 'admin' } })
        assert.equal((await send()).status, 403)
      })
      await t.test('switch accepts a granted hidden plan and rejects an old request after returning to the same plan', async () => {
        context = await createTrialDeveloper()
        const user = await createTrial({ allowedTariffIds: [bro._id] })
        const command = trialCommand(user, { tariffId: String(bro._id) })
        const send = (body) => routes.POST(request(user._id, body))
        const forged = { ...user, tenantId: context.user.tenantId }
        assert.equal((await service.adjustRegistrationTrial({
          user: forged, developerId: context.user._id, command,
        })).status, 409)
        assert.equal((await send(command)).status, 200)
        const hidden = await read(user._id)
        assert.equal(String(hidden.tariffId), String(bro._id))
        assert.deepEqual(hidden.allowedTariffIds, user.allowedTariffIds)
        assert.equal((await send(trialCommand(hidden, { tariffId: String(business._id) }))).status, 200)
        assert.equal((await send(command)).status, 409)
        const current = await read(user._id)
        assert.equal(String(current.tariffId), String(user.tariffId))
        assert.equal(+current.trialEndsAt, +user.trialEndsAt)
        assert.equal(current.billingRevision, user.billingRevision + 2)
      })
      await t.test('registration trial edit and a concurrent purchase cannot both apply the same billing snapshot', async () => {
        context = await createTrialDeveloper()
        const user = await createTrial()
        const paid = await Tariffs.create({ title: 'Покупка', price: 700 })
        const { tariffId: _destination, ...extend } = trialCommand(user, { action: 'extendTrial', days: 1 })
        const [trial, purchase] = await Promise.all([
          routes.POST(request(user._id, extend)), service.change({ user, tariff: paid }),
        ])
        assert.equal(Number(trial.ok) + Number(purchase.ok), 1)
        const current = await read(user._id)
        assert.equal(current.billingRevision, user.billingRevision + 1)
        if (purchase.ok) {
          assert.equal(String(current.tariffId), String(paid._id))
          assert.equal(current.trialEndsAt, null)
          assert.ok(current.nextChargeAt)
          assert.equal(current.balance, user.balance - 700)
        } else {
          assert.equal(+current.trialEndsAt, +user.trialEndsAt + 86_400_000)
          assert.equal(current.balance, user.balance)
        }
        assert.equal((await routes.POST(request(user._id, extend))).status, 409)
      })
      await t.test('three-month purchase, calendar month gift and renewal preserve prepaid value', async () => {
        const developerId = new mongoose.Types.ObjectId()
        const id = new mongoose.Types.ObjectId()
        const account = (await Users.create({ _id: id, tenantId: id, balance: 10000 })).toObject()
        const start = new Date(2027, 9, 31, 10)
        const offer = async (user, at = start) => service.offers({ user, tariffs: [business], now: at })
        const buy = async (user) => {
          const quote = (await offer(user)).tariffs[0].quotes[3]
          assert.equal(quote.chargeAmount, 2850)
          return service.change({ user, tariff: business, months: 3, quoteKey: quote.quoteKey, now: start })
        }
        const paid = (await buy(account)).user
        assert.equal(+paid.tariffActiveUntil, +new Date(2028, 0, 31, 10))
        const before = (await offer(paid)).subscription
        const queued = (await service.schedule({ user: paid, tariff: free, now: start })).user
        const params = {
          user: queued, developerId, tariffId: String(business._id), now: start,
          expectedUntil: queued.tariffActiveUntil.toISOString(), unit: 'months', count: 1,
        }
        const foreign = { ...queued, tenantId: developerId }
        assert.equal((await service.gift({ ...params, user: foreign })).status, 409)
        const result = await service.gift(params)
        assert.equal(result.ok, true)
        const gifted = result.user
        assert.equal(gifted.balance, 7150)
        assert.equal(+gifted.tariffActiveUntil, +new Date(2028, 1, 29, 10))
        assert.equal(+gifted.nextChargeAt, +gifted.tariffActiveUntil)
        assert.equal(+gifted.pendingTariffChange.startsAt, +gifted.tariffActiveUntil)
        assert.equal(String(gifted.pendingTariffChange.tariffId), String(free._id))
        const after = (await offer(gifted)).subscription
        assert.equal(after.prepaidAmount, 2850)
        assert.equal(after.cancellation.manualAmount, before.cancellation.manualAmount)
        assert.equal((await service.terminate({ user: gifted, quoteKey: before.cancellation.quoteKey, now: start })).status, 409)
        const duringGift = await service.offers({ user: gifted, tariffs: [business, free], now: new Date(2028, 1, 5) })
        assert.equal(duringGift.subscription.prepaidAmount, 0)
        assert.equal(duringGift.subscription.cancellation, null)
        assert.equal(duringGift.tariffs[0].quotes[3].blockedReason, '')
        assert.match(duringGift.tariffs[1].quotes[1].blockedReason, /подаренного срока/)
        const renewed = (await buy(gifted)).user
        assert.equal(+renewed.tariffActiveUntil, +new Date(2028, 4, 29, 10))
        assert.equal(renewed.balance, 4300)
        const saved = await Users.findOne(access.billingIdentity(account)).select('+tariffPeriods').lean()
        assert.deepEqual(saved.tariffPeriods.map((p) => p.amount), [2850, 0, 2850])
        assert.deepEqual(saved.tariffPeriods.map((p) => p.months), [3, undefined, 3])
        assert.equal(saved.tariffPeriods[1].gift, true)
        assert.equal(await Payments.countDocuments({ userId: id }), 2)
        const higher = await Tariffs.create({ title: 'Выше', price: 2000 })
        const upgrade = (await service.offers({ user: renewed, tariffs: [higher], now: start })).tariffs[0].upgrade
        assert.equal(upgrade.creditAmount, 5700)
        assert.equal(upgrade.chargeAmount, 11400)
        const middle = new Date(2028, 0, 1, 10)
        const next = (await service.offers({ user: renewed, tariffs: [higher], now: middle })).tariffs[0].upgrade
        const upgraded = await service.change({ user: renewed, tariff: higher, quoteKey: next.quoteKey, now: middle })
        assert.equal(+upgraded.user.tariffActiveUntil, +renewed.tariffActiveUntil)
      })
      await t.test('expired assigned tariff and trial start from today without a new debit', async () => {
        const developerId = new mongoose.Types.ObjectId()
        const expired = await fresh()
        const today = new Date(2027, 0, 31, 14)
        const params = {
          developerId, tariffId: String(business._id), now: today, unit: 'months', count: 1,
          expectedUntil: end.toISOString(),
        }
        const restored = await service.gift({ ...params, user: expired })
        assert.equal(+restored.user.tariffActiveUntil, +new Date(2027, 1, 28, 14))
        const trial = await fresh()
        const user = await Users.findOneAndUpdate(access.billingIdentity(trial), {
          $set: { nextChargeAt: null, trialEndsAt: end, registrationOffer: { tariffId: business._id, endsAt: end } },
        }, { returnDocument: 'after' }).lean()
        const extended = (await service.gift({ ...params, user })).user
        assert.equal(+extended.registrationOffer.endsAt, +restored.user.tariffActiveUntil)
        assert.equal(+extended.trialEndsAt, +extended.tariffActiveUntil)
        assert.equal(extended.nextChargeAt, null)
        assert.equal(extended.balance, trial.balance)
        const switched = await service.change({ user: extended, tariff: free, now: today })
        assert.equal(switched.ok, true)
        assert.equal(switched.user.trialEndsAt, null)
        const unpaid = await Users.findOneAndUpdate(access.billingIdentity(trial), {
          $set: { tariffId: free._id, tariffActiveUntil: null },
        }, { returnDocument: 'after' }).lean()
        assert.equal((await service.gift({
          ...params, user: unpaid, tariffId: String(free._id), expectedUntil: null,
        })).status, 409)
      })
      await t.test(
        'legacy upgrade uses historical payment, keeps schedule and rejects injected tenant',
        async () => {
          let user = await fresh()
          user = (
            await service.schedule({ user, tariff: bro, admin: true, now })
          ).user
          const forged = { ...user, tenantId: new mongoose.Types.ObjectId() }
          const higher = await Tariffs.create({ title: 'Выше', price: 1050 })
          await Payments.create({
            tenantId: user.tenantId, userId: user._id, tariffId: business._id,
            type: 'charge', source: 'system', purpose: 'tariff', amount: 800,
            paidAt: new Date('2026-09-20T00:00:00Z'), idempotenceKey: 'legacy',
          })
          assert.equal(
            (await service.change({ user: forged, tariff: higher, now })).ok,
            false
          )
          assert.equal((await service.change({ user, tariff: bro, now })).status, 409)
          const results = await Promise.all([
            service.change({ user, tariff: higher, now }),
            service.change({ user, tariff: higher, now }),
          ])
          assert.equal(results.filter((x) => x.ok).length, 1)
          const after = await read(user._id)
          assert.equal(String(after.pendingTariffChange.tariffId), String(bro._id))
          assert.equal(after.balance, 975)
          assert.equal(await Payments.countDocuments({ userId: user._id }), 3)
        }
      )
    } finally {
      if (connection) await connection.close()
      child.kill()
      await exited
      const target = path.resolve(directory)
      assert.equal(path.dirname(target), path.resolve(os.tmpdir()))
      assert.ok(path.basename(target).startsWith('vedelo-personal-tariffs-'))
      await fs.rm(target, { recursive: true, force: true })
    }
  }
)
