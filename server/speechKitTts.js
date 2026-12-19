import { Buffer } from 'node:buffer'

const DEFAULT_TTS_URL = 'https://tts.api.cloud.yandex.net/speech/v1/tts:synthesize'
const DEFAULT_VOICE = 'alena'
const DEFAULT_TIMEOUT_MS = 10000
export const MAX_SPEECH_TEXT_LENGTH = 1000

const speechError = (code, message, status) =>
  Object.assign(new Error(message), { code, status, safe: true })

const normalizeUrl = (value) => {
  try {
    const url = new URL(String(value || DEFAULT_TTS_URL))
    if (!['http:', 'https:'].includes(url.protocol)) return DEFAULT_TTS_URL
    return url.toString()
  } catch {
    return DEFAULT_TTS_URL
  }
}

const normalizeVoice = (value) => {
  const voice = String(value || '').trim()
  return /^[a-z0-9_-]{1,32}$/i.test(voice) ? voice : DEFAULT_VOICE
}

const normalizeSpeed = (value) => {
  const speed = Number(value)
  if (!Number.isFinite(speed)) return 1
  return Math.min(3, Math.max(0.1, Math.round(speed * 100) / 100))
}

const normalizeTimeout = (value) => {
  const timeout = Number(value)
  if (!Number.isFinite(timeout) || timeout <= 0) return DEFAULT_TIMEOUT_MS
  return Math.min(30000, Math.max(1000, Math.round(timeout)))
}

export const getSpeechKitConfig = (env = process.env) => {
  const apiKey = String(env?.YANDEX_SPEECHKIT_API_KEY || '').trim()
  const folderId = String(env?.YANDEX_SPEECHKIT_FOLDER_ID || '').trim()
  if (!apiKey || !folderId) return null
  return {
    apiKey,
    folderId,
    voice: normalizeVoice(env?.YANDEX_SPEECHKIT_VOICE),
    speed: normalizeSpeed(env?.YANDEX_SPEECHKIT_SPEED),
    url: normalizeUrl(env?.YANDEX_SPEECHKIT_TTS_URL),
    timeoutMs: normalizeTimeout(env?.YANDEX_SPEECHKIT_TIMEOUT_MS),
  }
}

export const isSpeechKitConfigured = (env = process.env) =>
  Boolean(getSpeechKitConfig(env))

export const normalizeSpeechText = (value) => {
  const text = String(value || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (!text) throw speechError('TTS_TEXT_REQUIRED', 'Текст для озвучки не передан', 400)
  if (text.length > MAX_SPEECH_TEXT_LENGTH)
    throw speechError('TTS_TEXT_TOO_LONG', `Текст для озвучки длиннее ${MAX_SPEECH_TEXT_LENGTH} символов`, 413)
  return text
}

export const synthesizeSpeechKit = async (
  value,
  { env = process.env, fetchImpl = fetch, signal } = {}
) => {
  const config = getSpeechKitConfig(env)
  if (!config)
    throw speechError('TTS_NOT_CONFIGURED', 'Синтез речи SpeechKit не настроен', 503)
  const text = normalizeSpeechText(value)
  const params = new URLSearchParams({
    text,
    lang: 'ru-RU',
    voice: config.voice,
    format: 'mp3',
    sampleRateHertz: '48000',
    speed: String(config.speed),
    folderId: config.folderId,
  })

  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort()
  }, config.timeoutMs)
  const abortFromCaller = () => controller.abort()
  if (signal) {
    if (signal.aborted) controller.abort()
    else signal.addEventListener('abort', abortFromCaller, { once: true })
  }

  try {
    const response = await fetchImpl(config.url, {
      method: 'POST',
      headers: {
        Authorization: `Api-Key ${config.apiKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
      signal: controller.signal,
    })
    if (!response.ok) {
      let details = ''
      try { details = String(await response.text()).slice(0, 300) } catch {}
      throw Object.assign(
        speechError('TTS_PROVIDER_FAILED', 'SpeechKit не синтезировал речь', 502),
        { providerStatus: response.status, providerDetails: details }
      )
    }
    const audio = Buffer.from(await response.arrayBuffer())
    if (!audio.length)
      throw speechError('TTS_EMPTY', 'SpeechKit вернул пустое аудио', 502)
    const contentType =
      String(response.headers?.get?.('content-type') || 'audio/mpeg')
        .split(';')[0]
        .trim() || 'audio/mpeg'
    return { audio, contentType }
  } catch (error) {
    if (error?.code) throw error
    if (timedOut || error?.name === 'AbortError')
      throw speechError('TTS_TIMEOUT', 'SpeechKit не ответил вовремя', 504)
    throw speechError('TTS_PROVIDER_ERROR', 'Не удалось получить озвучку из SpeechKit', 502)
  } finally {
    clearTimeout(timer)
    if (signal) signal.removeEventListener('abort', abortFromCaller)
  }
}
