const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const crypto = require('node:crypto')
const { fixture, reports } = require('./apiCycleFixture.cjs')
const run = process.env.AUTHOR_RUN || 'billing-post'
test('billing POST preserves purchase/readback and additive DTO for every client', { timeout: 180000 }, async (t) => {
  const paths = ['app/api/mobile/v1/billing/route.js', 'server/mobile/billing.js', 'server/billing.js', 'server/mobile/tests/billingPost.test.cjs', 'server/mobile/tests/apiCycleFixture.cjs', 'package.json', 'package-lock.json']
  fs.writeFileSync(`${reports}/AUTHOR-${run}-actual-source.json`, JSON.stringify({ sourceSHA: Object.fromEntries(paths.map((p) => [p, crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')])), startedAt: new Date().toISOString() }), { flag: 'wx' })
  const f = await fixture(run), cells = []
  try {
    for (const client of ['old', 'new', 'web']) await t.test(`${client}: real billing POST and GET exact tariff/rates readback`, async () => {
      const row = { client, testcase: `${client}: real billing POST and GET exact tariff/rates readback`, command: `AUTHOR-${run}`, status: 'executed' }
      cells.push(row)
      try {
        // Each client starts a fresh subscription. An equal-price switch during
        // an active paid period is deliberately disallowed.
        await f.model('Users').updateOne({ _id: f.user._id, tenantId: f.user._id }, {
          $set: { balance: 1000, tariffId: null, tariffPeriods: [], tariffActiveUntil: null, nextChargeAt: null },
        })
        const target = await f.model('Tariffs').create({ title: `Synthetic purchase ${client}`, price: 100, eventsPerMonth: 200, aiIncludedRubPerMonth: 321, allowProposals: true, allowClientReviews: true, allowAi: true, allowTelegramIntegration: true })
        const post = await f.request(client, '/mobile/v1/billing', 'POST', { tariffId: String(target._id) })
        assert.equal(post.status, 200, JSON.stringify(post.body)); assert.equal(post.body.success, true)
        assert.equal(post.body.data.currentTariff._id, String(target._id)); assert.equal(post.body.data.currentTariff.aiIncludedRubPerMonth, 321)
        for (const key of ['allowProposals', 'allowClientReviews', 'allowAi', 'allowTelegramIntegration']) assert.equal(post.body.data.currentTariff[key], true)
        assert.deepEqual(Object.keys(post.body.data.aiIncludedRates).sort(), ['eventDraftRub', 'fileRecordRub', 'transcriptionRubPerSecond', 'voiceNoteRub'].sort())
        const get = await f.request(client, '/mobile/v1/billing'); assert.equal(get.status, 200)
        assert.deepEqual(get.body.data.currentTariff, post.body.data.currentTariff)
        assert.deepEqual(get.body.data.aiIncludedRates, post.body.data.aiIncludedRates)
        assert.equal(String((await f.model('Users').findById(f.user._id).lean()).tariffId), String(target._id))
        assert.equal((await f.request(client, '/mobile/v1/billing', 'POST', { tariffId: String(target._id) })).status, 409)
        assert.equal((await f.request(client, '/mobile/v1/billing', 'POST', { tariffId: '$invalid' })).status, 400)
        row.status = 'passed'
      } catch (e) { row.status = 'failed'; row.error = e.message; throw e }
      finally { fs.writeFileSync(`${reports}/AUTHOR-${run}-cell-${client}.json`, JSON.stringify(row), { flag: 'wx' }) }
    })
    await t.test('six-month offer is consistent across clients and cannot be purchased or renewed monthly', async () => {
      const owner = { _id: f.user._id, tenantId: f.user._id }
      await f.model('Users').updateOne(owner, {
        $set: { balance: 10000, bonusBalance: 0, tariffId: null, tariffPeriods: [], tariffActiveUntil: null, nextChargeAt: null },
      })
      const plan = await f.model('Tariffs').create({ title: 'Six only', price: 500, allowedMonths: [6] })
      const tariffId = String(plan._id)
      const endpoint = '/mobile/v1/billing'
      const find = (data) => data.tariffs.find((t) => t._id === tariffId)
      for (const client of ['old', 'new', 'web']) {
        const get = await f.request(client, endpoint)
        const offer = find(get.body.data)
        assert.deepEqual(offer.allowedMonths, [6])
        assert.deepEqual(Object.keys(offer.quotes), ['6'])
        assert.equal(offer.quotes[6].chargeAmount, 2700)
        assert.equal(offer.upgrade, undefined)
        for (const payload of [{}, { months: 1 }, { months: 12, quoteKey: offer.quotes[6].quoteKey }]) {
          const denied = await f.request(client, endpoint, 'POST', { tariffId, allowedMonths: [1, 6, 12], ...payload })
          assert.equal(denied.status, 409)
        }
      }
      const before = (await f.request('new', '/billing/preferences')).body.data
      assert.equal(before.balance, 10000)
      const quoteKey = find(before).quotes[6].quoteKey
      const paid = await f.request('new', endpoint, 'POST', { tariffId, months: 6, quoteKey })
      assert.equal(paid.status, 200)
      const data = paid.body.data
      assert.equal(data.account.balance, 7300)
      assert.deepEqual(data.currentTariff.allowedMonths, [6])
      assert.equal(data.subscription.autoRenewAvailable, false)
      assert.equal(data.subscription.autoRenew, false)
      assert.equal(data.account.fundedUntil, data.account.tariffActiveUntil)
      const toggle = await f.request('new', '/billing/preferences', 'POST', { action: 'autoRenew', enabled: true })
      assert.equal(toggle.status, 409)
      const extension = await f.request('new', endpoint, 'POST', {
        tariffId, months: 6, quoteKey: find(data).quotes[6].quoteKey,
      })
      assert.equal(extension.status, 200)
      assert.equal(extension.body.data.account.balance, 4600)
      assert.ok(extension.body.data.account.tariffActiveUntil > data.account.tariffActiveUntil)
    })
    await t.test('annual purchase, opt-out, upgrade and prorated cancellation over HTTP', async () => {
      const owner = { _id: f.user._id, tenantId: f.user._id }
      await f.model('Users').updateOne(owner, {
        $set: { balance: 10000, bonusBalance: 960, tariffId: null, tariffPeriods: [], tariffActiveUntil: null, nextChargeAt: null },
      })
      const [starter, pro] = await f.model('Tariffs').create([
        { title: 'Starter', price: 500 }, { title: 'Pro', price: 900 },
      ])
      const call = async (endpoint, body) => {
        const response = await f.request('new', endpoint, body ? 'POST' : 'GET', body)
        assert.equal(response.status, 200, JSON.stringify(response.body))
        return response.body.data
      }
      const billing = '/mobile/v1/billing'
      const preferences = '/billing/preferences'
      const before = await call(billing)
      const annual = before.tariffs.find((t) => t.title === 'Starter').quotes[12]
      assert.equal(annual.chargeAmount, 4800)
      const paid = await call(billing, { tariffId: starter._id, months: 12, quoteKey: annual.quoteKey })
      assert.equal(paid.account.balance, 5200)
      const paused = await call(preferences, { action: 'autoRenew', enabled: false })
      assert.equal(paused.subscription.autoRenew, false)
      const upgrade = (await call(billing)).tariffs.find((t) => t.title === 'Pro').upgrade
      const upgraded = await call(billing, { tariffId: pro._id, upgrade: true, quoteKey: upgrade.quoteKey })
      assert.equal(upgraded.subscription.autoRenew, false)
      assert.equal(upgraded.account.tariffActiveUntil, paid.account.tariffActiveUntil)
      const { quoteKey, bonusAmount, manualAmount } = upgraded.subscription.cancellation
      assert.ok(bonusAmount > 959 && bonusAmount <= 960)
      assert.ok(manualAmount > 7679 && manualAmount <= 7680)
      const cancelled = await call(preferences, { action: 'terminate', quoteKey })
      assert.equal(cancelled.subscription.lastCancellation.status, 'review')
      assert.equal(cancelled.subscription.bonusBalance, bonusAmount)
      assert.equal(cancelled.subscription.activeUntil, null)
      assert.equal((await f.request('new', preferences, 'POST', { action: 'terminate', quoteKey })).status, 409)
    })
  } finally {
    await f.teardown()
    fs.writeFileSync(`${reports}/AUTHOR-${run}-matrix.json`, JSON.stringify(cells, null, 2), { flag: 'wx' })
  }
})
