import { isSileroVoice, savedSileroVoice } from '@helpers/sileroVoices.mjs'
import { Buffer } from 'node:buffer'
import { getTenantAiSettings, isLocalAiDeveloper } from '@server/aiSettings'
import { normalizeSpeechText } from '@server/speechKitTts'

export const getDevSileroVoice = async (tenantId, user, savedUser, previewVoice) => {
  if (process.env.VEDELO_SILERO_DEV_OWNER !== String(tenantId) ||
      !isLocalAiDeveloper(user, tenantId) || !isLocalAiDeveloper(savedUser, tenantId)) return false
  if (isSileroVoice(previewVoice)) return previewVoice
  const settings = await getTenantAiSettings(tenantId, { user })
  return settings.aiIntegrationEnabled && settings.localAiEnabled && settings.localAiFu02Selected
    ? savedSileroVoice(settings.localAiSileroVoice) : null
}

export const synthesizeDevSilero = async (value, voice, signal) => {
  const input = normalizeSpeechText(value)
  const timeout = AbortSignal.timeout(10000)
  try {
    const response = await fetch('http://127.0.0.1:19815/v1/audio/speech', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ input, voice, response_format: 'mp3' }),
      redirect: 'error',
      cache: 'no-store',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    if (!response.ok || response.headers.get('content-type')?.split(';')[0] !== 'audio/mpeg') {
      await response.body?.cancel()
      throw new Error('Некорректный ответ синтезатора')
    }
    const audio = Buffer.from(await response.arrayBuffer())
    if (!audio.length) throw new Error('Пустой ответ синтезатора')
    return { audio, contentType: 'audio/mpeg' }
  } catch {
    throw Object.assign(new Error('Локальная озвучка недоступна'), {
      code: 'TTS_PROVIDER_FAILED', status: timeout.aborted ? 504 : 502,
    })
  }
}
