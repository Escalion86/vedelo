const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('Радист: роль владельца, эффективный тариф и отзыв каждого права', { skip: !process.env.MESSENGER_TEST_MONGOD }, async (t) => {
  await startTestMongo(t, process.env.MESSENGER_TEST_MONGOD)
  const { load } = await createLoader({
    './dbConnect': async () => {},
  })
  const Users = load('models/Users.js').default
  const Tariffs = load('models/Tariffs.js').default
  const getAccess = load('server/getUserTariffAccess.js').default
  const { canUseRadist, hasRadistAccess } = load('helpers/radistAccess.js')
  const permissions = { allowAvitoIntegration: true, allowTelegramIntegration: true, allowVkIntegration: true }
  const tariff = await Tariffs.create({ title: 'Тестовый тариф', ...permissions })
  const owner = await Users.create({ role: 'user', tariffId: tariff._id })
  const ordinary = owner.toObject()
  const ordinaryId = String(owner._id)
  assert.equal(hasRadistAccess(ordinary, permissions), false)
  assert.equal(canUseRadist({ tenantId: ordinaryId, user: ordinary, session: { user: ordinary } }, await getAccess(ordinaryId)), false)
  owner.role = 'dev'
  await owner.save()
  const user = owner.toObject()
  const tenantId = String(owner._id)
  const context = { tenantId, user, session: { user } }
  assert.equal(canUseRadist(context, await getAccess(tenantId)), true)
  assert.equal(hasRadistAccess(user, permissions, tenantId), true)
  for (const permission of Object.keys(permissions)) {
    await Tariffs.updateOne({ _id: tariff._id }, { $set: { [permission]: false } })
    assert.equal(canUseRadist(context, await getAccess(tenantId)), false)
    await Tariffs.updateOne({ _id: tariff._id }, { $set: { [permission]: true } })
    for (const value of [undefined, false, 1, 'true']) {
      assert.equal(hasRadistAccess(user, { ...permissions, [permission]: value }, tenantId), false)
    }
  }
  const access = await getAccess(tenantId)
  assert.equal(canUseRadist({ ...context, tenantId: '000000000000000000000001' }, access), false)
  assert.equal(canUseRadist({ ...context, session: { user: { ...user, role: 'user' } } }, access), false)
  assert.equal(canUseRadist({ ...context, user: { ...user, role: 'admin' } }, access), false)
  assert.equal(canUseRadist(context, { ...access, user: { ...user, role: 'user' } }), false)
  for (const patch of [{ archive: true }, { impersonation: { active: true } }]) {
    assert.equal(canUseRadist(context, { ...access, user: { ...user, ...patch } }), false)
  }
  assert.equal(hasRadistAccess(user, {}), false)
})
