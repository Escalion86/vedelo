const assert = require('node:assert/strict')
const test = require('node:test')
const { createLoader } = require('./loadWithAliases.cjs')

test('редактор тарифа проверяет права и сроки при создании и изменении', async () => {
  const request = (body) => new Request('https://example.test/api/tariffs', {
    method: 'POST', body: JSON.stringify(body),
  })
  const params = Promise.resolve({ id: '67e7646359cf082adefa0c1a' })
  let role = 'user'
  const context = () => ({ user: { role }, tenantId: '67e7646359cf082adefa0c1b' })
  const writes = []
  const { load } = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': context,
    '@server/aiIncludedEstimate': {},
    '@models/Tariffs': {
      create: async (fields) => { writes.push(fields); return fields },
      findOneAndUpdate: async (filter, update, options) => {
        assert.deepEqual(filter, { _id: (await params).id })
        assert.equal(options.runValidators, true)
        writes.push(update.$set)
        return update.$set
      },
    },
  })
  const { POST } = load('app/api/tariffs/route.js')
  const { PUT } = load('app/api/tariffs/[id]/route.js')
  const update = (body) => PUT(request(body), { params })
  const plan = { title: 'Специальный', price: 500, allowedMonths: [6], allowCallCoach: true }
  assert.equal((await POST(request(plan))).status, 403)
  assert.equal((await update(plan)).status, 403)
  role = 'dev'
  for (const allowCallCoach of ['true', 'false', 1, null, { $ne: false }]) {
    assert.equal((await POST(request({ ...plan, allowCallCoach }))).status, 400)
    assert.equal((await update({ allowCallCoach })).status, 400)
  }
  for (const invalid of [[], [2], [12, 12], 6, ['6'], null, [true], { $in: [1] }]) {
    const body = { ...plan, allowedMonths: invalid }
    assert.equal((await POST(request(body))).status, 400)
    assert.equal((await update(body)).status, 400)
  }
  for (const body of [
    { $set: { allowedMonths: [] } }, { 'allowedMonths.0': 6 },
    [{ $unset: 'allowedMonths' }], { price: { $gt: 0 } },
  ]) assert.equal((await update(body)).status, 400)
  assert.equal(writes.length, 0)
  assert.equal((await POST(request({ ...plan, _id: 'forged', tenantId: 'other' }))).status, 201)
  assert.deepEqual(writes.at(-1), plan)
  role = 'admin'
  assert.equal((await update({ allowCallCoach: false })).status, 200)
  assert.deepEqual(writes.at(-1), { allowCallCoach: false })
  assert.equal((await update({ allowedMonths: [12, 3, 1] })).status, 200)
  assert.deepEqual(writes.at(-1), { allowedMonths: [1, 3, 12] })
  assert.equal((await POST(request({ ...plan, allowedMonths: [3] }))).status, 201)
  assert.deepEqual(writes.at(-1).allowedMonths, [3])
  assert.equal((await update({ title: 'Переименован' })).status, 200)
  assert.deepEqual(writes.at(-1), { title: 'Переименован' })
})
