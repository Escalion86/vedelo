const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const owner = { _id: 'owner', role: 'dev' }
const query = (value) => ({ select: () => ({ lean: async () => value }) })
const request = async ({ user = owner, saved = owner, selected = true, voice, previewVoice, allowAi = true } = {}) => {
  const { load } = await createLoader({
    '@server/getRequestContext': async () => ({ tenantId: 'owner', user }),
    '@server/dbConnect': async () => {},
    '@server/getUserTariffAccess': async () => ({ user: saved, allowAi, hasTariff: true }),
    '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    '@models/Users': { findById: () => query(saved) },
    '@models/SiteSettings': { findOne: () => query({ custom: {
      localAiSileroVoice: voice, localAiFu02Selected: selected, localAiEnabled: true,
    } }) },
  })
  return load('app/api/events/ai-voice/tts/route.js').POST(new Request('https://vedelo.ru/api/events/ai-voice/tts', {
    method: 'POST', body: JSON.stringify({ text: 'На какое время поставить мероприятие?', previewVoice, provider: 'silero', voice: 'other' }),
  }))
}

test('Озвучка разработчика ограничена своим кабинетом и выбранным режимом', async (t) => {
  const env = { ...process.env }
  t.after(() => { process.env = env })
  process.env.VEDELO_SILERO_DEV_OWNER = 'owner'
  delete process.env.YANDEX_SPEECHKIT_API_KEY
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    calls.push({ url, opts })
    return new Response('audio', { headers: { 'Content-Type': 'audio/mpeg' } })
  })
  assert.equal((await request({ selected: false, previewVoice: 'aidar' })).status, 200)
  assert.equal(JSON.parse(calls.pop().opts.body).voice, 'aidar')
  assert.equal((await request({ previewVoice: 'bad' })).status, 400)
  assert.equal((await request({ user: { ...owner, _id: 'other' }, previewVoice: 'aidar' })).status, 403)
  assert.equal((await request({ voice: 'eugene' })).status, 200)
  assert.equal(JSON.parse(calls.pop().opts.body).voice, 'eugene')
  const response = await request()
  assert.equal(response.status, 200)
  assert.equal(await response.text(), 'audio')
  assert.equal(calls[0].url, 'http://127.0.0.1:19815/v1/audio/speech')
  assert.deepEqual(JSON.parse(calls[0].opts.body), {
    input: 'На какое время поставить мероприятие?', voice: 'xenia', response_format: 'mp3',
  })
  assert.equal((await request({ allowAi: false })).status, 403)
  for (const args of [{ selected: false }, { user: { ...owner, _id: 'other' } },
    { user: { ...owner, impersonation: { active: true } } }, { saved: { ...owner, role: 'user' } },
    { saved: { ...owner, archive: true } }]) {
    assert.equal((await request(args)).status, 503)
  }
  delete process.env.VEDELO_SILERO_DEV_OWNER
  assert.equal((await request()).status, 503)
  assert.equal(calls.length, 1)
  process.env.VEDELO_SILERO_DEV_OWNER = 'owner'
  process.env.YANDEX_SPEECHKIT_API_KEY = 'test'
  process.env.YANDEX_SPEECHKIT_FOLDER_ID = 'test'
  assert.equal((await request({ selected: false })).status, 200)
  assert.match(calls[1].url, /yandex/)
  globalThis.fetch.mock.mockImplementation(async (url) => {
    calls.push({ url })
    return new Response(null, { status: 503 })
  })
  assert.equal((await request()).status, 502)
  assert.equal(calls.length, 3)
  assert.equal(calls[2].url, calls[0].url)
})
