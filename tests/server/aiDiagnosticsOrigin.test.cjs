const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

// Здесь проверяется настоящий обработчик с синтетической авторизацией и
// подменой хранилища. Реальную Mongo проверяет aiDiagnosticsConsent.test.cjs.
test('источник согласия за прокси и при локальном доступе', async t => {
  let authType = 'web'
  let reads = 0, writes = 0
  const data = { available: true, status: 'denied', version: '1', revision: 'synthetic-revision', decidedAt: null, audioEligible: false, audioUntil: null }
  const { load } = await createLoader({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@server/getRequestContext': async () => ({ authType }),
    '@server/dbConnect': async () => {},
    './aiDiagnostics.mjs': {
      diagnosticIdentity: async () => ({ tenantId: 'synthetic-tenant', userId: 'synthetic-user' }),
      getDiagnosticConsent: async () => { reads++; return data },
      changeDiagnosticConsent: async (_db, _pair, body) => {
        writes++
        assert.deepEqual(body, { action: 'deny', version: '1', revision: data.revision })
        return data
      },
    },
  })
  const routes = [load('app/api/ai/diagnostics-consent/route.js'), load('app/api/mobile/v1/ai/diagnostics-consent/route.js')]
  const invoke = async ({ url = 'http://internal:3000', method = 'POST', headers = {}, mobile = false, actor = 'web' } = {}) => {
    authType = actor
    const beforeReads = reads, beforeWrites = writes
    const response = await routes[Number(mobile)][method](new Request(`${url}/api/ai/diagnostics-consent`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(method === 'POST' ? { body: JSON.stringify({ action: 'deny', version: '1', revision: data.revision }) } : {}),
    }))
    assert.match(response.headers.get('cache-control'), /no-store/)
    if (!response.ok) {
      assert.equal(reads, beforeReads, 'Запрещённый источник не читает согласие')
      assert.equal(writes, beforeWrites, 'Запрещённый источник не меняет согласие')
    } else {
      const json = await response.json()
      assert.deepEqual(mobile ? json.data : json, data)
      assert.equal(reads - beforeReads, method === 'GET' ? 1 : 0)
      assert.equal(writes - beforeWrites, method === 'POST' ? 1 : 0)
    }
    return response.status
  }
  const external = { host: 'vedelo.ru', 'x-forwarded-proto': 'https' }
  await t.test('внешний HTTPS при другом внутреннем адресе: GET и POST', async () => {
    assert.equal(await invoke({ method: 'GET', headers: external }), 200)
    for (const method of ['GET', 'POST']) {
      assert.equal(await invoke({ method, headers: { ...external, origin: 'https://vedelo.ru', 'sec-fetch-site': 'same-origin' } }), 200)
    }
  })
  await t.test('127.0.0.1 вместо внутреннего localhost, порт обязателен', async () => {
    assert.equal(await invoke({ url: 'http://localhost:3000', headers: { host: '127.0.0.1:3000', origin: 'http://127.0.0.1:3000' } }), 200)
    for (const origin of ['http://127.0.0.1', 'http://127.0.0.1:3001', 'https://127.0.0.1:3000', 'http://localhost:3000']) {
      assert.equal(await invoke({ url: 'http://localhost:3000', headers: { host: '127.0.0.1:3000', origin } }), 403)
    }
  })
  await t.test('без Host используется адрес запроса, HTTPS и порт совпадают точно', async () => {
    assert.equal(await invoke({ url: 'http://local:3000', headers: { origin: 'http://local:3000' } }), 200)
    assert.equal(await invoke({ headers: { host: 'vedelo.ru:8443', 'x-forwarded-proto': 'https', origin: 'https://vedelo.ru:8443' } }), 200)
    assert.equal(await invoke({ headers: { host: 'vedelo.ru:8443', 'x-forwarded-proto': 'https', origin: 'https://vedelo.ru' } }), 403)
  })
  await t.test('чужой, null, пустой, отсутствующий и подменённый Origin', async () => {
    for (const origin of ['https://evil.example', 'null', '', 'http://vedelo.ru', 'https://vedelo.ru:8443', 'https://vedelo.ru.evil.example', 'https://vedelo.ru@evil.example', 'https://vedelo.ru/path', 'http://internal:3000']) {
      assert.equal(await invoke({ headers: { ...external, origin } }), 403)
    }
    assert.equal(await invoke({ headers: external }), 403)
    assert.equal(await invoke({ headers: { ...external, origin: 'https://evil.example', 'x-forwarded-host': 'evil.example' } }), 403)
    assert.equal(await invoke({ headers: { ...external, origin: 'https://vedelo.ru', 'x-forwarded-host': 'evil.example' } }), 200)
    assert.equal(await invoke({ headers: { host: 'internal:3000', 'x-forwarded-host': 'vedelo.ru', 'x-forwarded-proto': 'https', origin: 'https://vedelo.ru' } }), 403)
    assert.equal(await invoke({ headers: { host: 'vedelo.ru', 'x-forwarded-proto': 'https, http', origin: 'https://vedelo.ru' } }), 403)
  })
  await t.test('Sec-Fetch-Site не позволяет обойти проверку Origin', async () => {
    for (const site of ['same-site', 'cross-site', 'invalid']) {
      for (const method of ['GET', 'POST']) {
        assert.equal(await invoke({ method, headers: { ...external, origin: 'https://vedelo.ru', 'sec-fetch-site': site } }), 403)
      }
    }
    for (const site of ['same-origin', 'none']) {
      assert.equal(await invoke({ headers: { ...external, origin: 'https://vedelo.ru', 'sec-fetch-site': site } }), 200)
      assert.equal(await invoke({ headers: { ...external, origin: 'https://evil.example', 'sec-fetch-site': site } }), 403)
    }
    assert.equal(await invoke({ method: 'GET', headers: { ...external, origin: 'null' } }), 403)
    assert.equal(await invoke({ method: 'GET', headers: { ...external, origin: 'https://evil.example' } }), 403)
  })
  await t.test('мобильный Bearer без Origin работает в обеих обёртках', async () => {
    for (const mobile of [false, true]) {
      for (const method of ['GET', 'POST']) {
        assert.equal(await invoke({ mobile, method, actor: 'mobile', headers: { authorization: 'Bearer synthetic' } }), 200)
      }
      for (const headers of [{ origin: 'null' }, { origin: 'https://evil.example' }, { 'sec-fetch-site': 'cross-site' }]) {
        assert.equal(await invoke({ mobile, actor: 'mobile', headers: { authorization: 'Bearer synthetic', ...headers } }), 403)
      }
    }
    assert.equal(await invoke({ mobile: true, actor: 'web', headers: { origin: 'http://internal:3000' } }), 401)
    assert.equal(await invoke({ mobile: true, actor: 'mobile' }), 401)
  })
})
