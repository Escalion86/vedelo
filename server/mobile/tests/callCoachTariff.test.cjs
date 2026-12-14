const assert = require('node:assert/strict')
const test = require('node:test')

test('Тариф помощника меняется без нового входа в Web и APK', {
  skip: !process.env.MONGOD_BINARY && 'Укажите MONGOD_BINARY для отдельной тестовой базы',
}, async (t) => {
  const { fixture } = require('./apiCycleFixture.cjs')
  const { request, user, foreign, tariff, model, teardown } = await fixture('coach-tariff')
  t.after(teardown)
  const headers = { 'X-Coach-Owner': String(user._id) }
  const changePlan = async (allowCallCoach) => {
    const updated = await model('Tariffs').updateOne(
      { _id: tariff._id },
      { $set: { allowCallCoach, allowAi: !allowCallCoach, allowTelephony: !allowCallCoach } }
    )
    assert.equal(updated.matchedCount, 1)
  }
  const check = async (allowed) => {
    const status = allowed ? 200 : 403
    for (const actor of ['new', 'old', 'web']) {
      const line = await request(actor, '/calls/coach/line', 'GET', undefined, headers)
      assert.equal(line.status, status)
      const live = await request(actor, '/calls/coach/live', 'POST', { action: 'read' }, headers)
      assert.equal(live.status, status)
    }
    const me = await request('new', '/mobile/v1/auth/me')
    assert.equal(me.body.data.allowCallCoach, allowed)
    const boot = await request('new', '/mobile/v1/bootstrap')
    assert.equal(boot.body.data.user.allowCallCoach, allowed)
    const pull = await request('new', '/mobile/v1/sync/pull?allowCallCoach=true')
    assert.equal(pull.body.data.hasMore, false)
    assert.deepEqual(pull.body.data.access, { allowCallCoach: allowed })
  }

  await check(false)
  await changePlan(true)
  await check(true)
  const denied = await request('new', '/calls/coach/line', 'GET', undefined, {
    'X-Coach-Owner': String(foreign._id),
  })
  assert.equal(denied.status, 403)
  const forged = await request('new', '/calls/coach/line', 'PUT', {
    enabled: false, tenantId: String(foreign._id), allowCallCoach: true,
  }, headers)
  assert.equal(forged.status, 400)
  await changePlan(false)
  await model('Users').updateOne(
    { _id: user._id, tenantId: user._id }, { $set: { role: 'dev' } }
  )
  await check(false)
})
