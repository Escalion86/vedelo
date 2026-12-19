const assert = require('node:assert/strict')
const test = require('node:test')
const { createLoader } = require('./loadWithAliases.cjs')

test('Поддержка участника доступна только в авторизованном кабинете', async () => {
  let context = {}
  const push = async () => {}
  const { load } = await createLoader({
    '@server/getRequestContext': async () => context,
    '../push/route': { POST: push },
  })
  const { GET, POST } = load('app/api/mobile/v1/sync/participants/route.js')
  const req = new Request('http://localhost/api/mobile/v1/sync/participants')
  assert.equal(POST, push)
  for (context of [{}, { tenantId: 'company' }, { user: { _id: 'member' } }]) {
    const response = await GET(req)
    assert.equal(response.status, 401)
    assert.equal((await response.json()).success, false)
  }
  context = { tenantId: 'company', user: { _id: 'member' } }
  const response = await GET(req)
  assert.equal(response.status, 200)
  assert.match(response.headers.get('Cache-Control'), /no-store/)
  assert.deepEqual(await response.json(), {
    success: true, data: { transactionParticipants: true },
  })
})
