const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const makeRequest = (body = { text: 'Как получена оплата?' }) =>
  new Request('https://vedelo.ru/api/events/ai-voice/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })

const harness = async (overrides = {}) => {
  const calls = []
  const { load } = await createLoader({
    '@server/getRequestContext': async () => ({ tenantId: 'tenant-1', user: { _id: 'user-1' } }),
    '@server/dbConnect': async () => {},
    '@server/getUserTariffAccess': async () => ({ allowAi: true, hasTariff: true }),
    '@server/rateLimit': {
      checkRateLimit: async (args) => {
        calls.push(args)
        return { ok: true, count: 1 }
      },
      rateLimitResponse: (NextResponse) => NextResponse.json({ error: 'rate' }, { status: 429 }),
    },
    '@server/speechKitTts': {
      MAX_SPEECH_TEXT_LENGTH: 1000,
      getSpeechKitConfig: () => ({ configured: true }),
      synthesizeSpeechKit: async (text) => {
        calls.push({ synthesize: text })
        return { audio: Buffer.from('mp3-bytes'), contentType: 'audio/mpeg' }
      },
    },
    ...overrides,
  })
  return { load: load('app/api/events/ai-voice/tts/route.js'), calls }
}

test('voice TTS route requires an authenticated tenant', async () => {
  const { load } = await harness({
    '@server/getRequestContext': async () => ({ tenantId: null, user: null }),
  })
  const response = await load.POST(makeRequest())
  assert.equal(response.status, 401)
  assert.equal((await response.json()).code, 'UNAUTHORIZED')
})

test('voice TTS route reports not configured without calling the provider', async () => {
  let synthesized = 0
  const { load } = await harness({
    '@server/speechKitTts': {
      MAX_SPEECH_TEXT_LENGTH: 1000,
      getSpeechKitConfig: () => null,
      synthesizeSpeechKit: async () => { synthesized++ },
    },
  })
  const response = await load.POST(makeRequest())
  assert.equal(response.status, 503)
  assert.equal((await response.json()).code, 'TTS_NOT_CONFIGURED')
  assert.equal(synthesized, 0)
})

test('voice TTS route returns audio bytes for an authorized AI tariff', async () => {
  const { load, calls } = await harness()
  const response = await load.POST(makeRequest({ text: '  Уточните дату  ' }))
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('content-type'), 'audio/mpeg')
  assert.equal(response.headers.get('cache-control'), 'private, max-age=600')
  assert.equal(await response.text(), 'mp3-bytes')
  assert.deepEqual(calls.find((item) => item.synthesize), { synthesize: 'Уточните дату' })
  assert.equal(calls.find((item) => item.scope === 'ai_voice_tts').limit, 60)
})

test('voice TTS route rejects empty and oversized text before synthesis', async () => {
  const { load, calls } = await harness()
  const empty = await load.POST(makeRequest({ text: '   ' }))
  assert.equal(empty.status, 400)
  assert.equal((await empty.json()).code, 'TTS_TEXT_REQUIRED')
  const long = await load.POST(makeRequest({ text: 'а'.repeat(1001) }))
  assert.equal(long.status, 413)
  assert.equal((await long.json()).code, 'TTS_TEXT_TOO_LONG')
  assert.equal(calls.some((item) => item.synthesize), false)
})

test('voice TTS route denies accounts without an active AI tariff', async () => {
  const { load } = await harness({
    '@server/getUserTariffAccess': async () => ({ allowAi: false }),
  })
  const response = await load.POST(makeRequest())
  assert.equal(response.status, 403)
  assert.equal((await response.json()).code, 'AI_ACCESS_REQUIRED')
})
