import test from 'node:test'
import assert from 'node:assert/strict'
import {
  MAX_SPEECH_TEXT_LENGTH,
  getSpeechKitConfig,
  normalizeSpeechText,
  synthesizeSpeechKit,
} from '../../server/speechKitTts.js'

const env = {
  YANDEX_SPEECHKIT_API_KEY: 'test-api-key',
  YANDEX_SPEECHKIT_FOLDER_ID: 'folder-1',
  YANDEX_SPEECHKIT_VOICE: 'filipp',
  YANDEX_SPEECHKIT_SPEED: '0.95',
  YANDEX_SPEECHKIT_TTS_URL: 'https://speechkit.test/tts',
  YANDEX_SPEECHKIT_TIMEOUT_MS: '5000',
}

test('SpeechKit config requires key and folder and applies safe defaults', () => {
  assert.equal(getSpeechKitConfig({}), null)
  assert.equal(getSpeechKitConfig({ YANDEX_SPEECHKIT_API_KEY: 'key' }), null)
  assert.equal(getSpeechKitConfig({ YANDEX_SPEECHKIT_FOLDER_ID: 'folder' }), null)
  const config = getSpeechKitConfig(env)
  assert.equal(config.apiKey, 'test-api-key')
  assert.equal(config.folderId, 'folder-1')
  assert.equal(config.voice, 'filipp')
  assert.equal(config.speed, 0.95)
  assert.equal(config.url, 'https://speechkit.test/tts')
  assert.equal(config.timeoutMs, 5000)
  const defaults = getSpeechKitConfig({
    YANDEX_SPEECHKIT_API_KEY: 'key',
    YANDEX_SPEECHKIT_FOLDER_ID: 'folder',
  })
  assert.equal(defaults.voice, 'alena')
  assert.equal(defaults.speed, 1)
  assert.match(defaults.url, /tts\.api\.cloud\.yandex\.net/)
  assert.equal(getSpeechKitConfig({ ...env, YANDEX_SPEECHKIT_VOICE: 'bad voice!' }).voice, 'alena')
})

test('SpeechKit synthesis sends text and voice parameters and returns audio bytes', async () => {
  const calls = []
  const fetchImpl = async (url, init) => {
    calls.push({ url, init })
    return new Response(new Uint8Array([1, 2, 3]), {
      status: 200,
      headers: { 'content-type': 'audio/mpeg; charset=binary' },
    })
  }
  const result = await synthesizeSpeechKit('  Как   получена оплата?  ', { env, fetchImpl })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'https://speechkit.test/tts')
  assert.equal(calls[0].init.method, 'POST')
  assert.equal(calls[0].init.headers.Authorization, 'Api-Key test-api-key')
  assert.equal(calls[0].init.headers['Content-Type'], 'application/x-www-form-urlencoded')
  const params = new URLSearchParams(calls[0].init.body)
  assert.equal(params.get('text'), 'Как получена оплата?')
  assert.equal(params.get('lang'), 'ru-RU')
  assert.equal(params.get('voice'), 'filipp')
  assert.equal(params.get('format'), 'mp3')
  assert.equal(params.get('folderId'), 'folder-1')
  assert.equal(params.get('speed'), '0.95')
  assert.deepEqual([...result.audio], [1, 2, 3])
  assert.equal(result.contentType, 'audio/mpeg')
})

test('SpeechKit synthesis refuses missing config and invalid text without network calls', async () => {
  let called = 0
  await assert.rejects(
    () => synthesizeSpeechKit('Текст', { env: {}, fetchImpl: async () => { called++ } }),
    { code: 'TTS_NOT_CONFIGURED', status: 503 }
  )
  await assert.rejects(
    () => synthesizeSpeechKit('   ', { env, fetchImpl: async () => { called++ } }),
    { code: 'TTS_TEXT_REQUIRED', status: 400 }
  )
  assert.equal(called, 0)
  assert.equal(normalizeSpeechText('  один\n\nдва  '), 'один два')
  assert.throws(
    () => normalizeSpeechText('а'.repeat(MAX_SPEECH_TEXT_LENGTH + 1)),
    { code: 'TTS_TEXT_TOO_LONG', status: 413 }
  )
})

test('SpeechKit upstream failures become safe server errors without leaking the API key', async () => {
  const fetchImpl = async () => new Response('bad key', { status: 401 })
  await assert.rejects(
    () => synthesizeSpeechKit('Вопрос', { env, fetchImpl }),
    (error) => {
      assert.equal(error.code, 'TTS_PROVIDER_FAILED')
      assert.equal(error.status, 502)
      assert.equal(error.providerStatus, 401)
      assert.doesNotMatch(error.message, /test-api-key/)
      return true
    }
  )
  await assert.rejects(
    () => synthesizeSpeechKit('Вопрос', {
      env,
      fetchImpl: async () => new Response('', { status: 200, headers: { 'content-type': 'audio/mpeg' } }),
    }),
    { code: 'TTS_EMPTY', status: 502 }
  )
})
