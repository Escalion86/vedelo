import {
  failPlatformAiUsage,
  markPlatformAiDispatched,
  rememberPlatformVoiceRequest,
  rejectPlatformVoiceUsage,
  reservePlatformAiUsage,
  settlePlatformAiUsage,
} from '@server/aiBilling'
import { AITUNNEL_TRANSCRIPTION_URL, isAitunnelRequestId, isNumericAitunnelCost, safeVoiceProviderCategory } from './aitunnelVoiceJournal.mjs'
import { getLocalAiProvider, isLocalAiEnabled, tryLocalAiProvider } from './localAiProvider.mjs'

const TRANSCRIPTION_PROVIDERS = Object.freeze({
  artistcrm: {
    apiUrl: AITUNNEL_TRANSCRIPTION_URL,
    apiKeyEnv: 'AITUNNEL_KEY',
    modelEnv: 'AITUNNEL_TRANSCRIPTION_MODEL',
    defaultModel: 'whisper-1',
  },
  openai: {
    apiUrl: 'https://api.openai.com/v1/audio/transcriptions',
    apiKeyEnv: 'OPENAI_API_KEY',
    modelEnv: 'OPENAI_TRANSCRIPTION_MODEL',
    defaultModel: 'whisper-1',
  },
  aitunnel: {
    apiUrl: AITUNNEL_TRANSCRIPTION_URL,
    apiKeyEnv: 'AITUNNEL_KEY',
    modelEnv: 'AITUNNEL_TRANSCRIPTION_MODEL',
    defaultModel: 'whisper-1',
  },
})

const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const DOWNLOAD_TIMEOUT_MS = 15000
const CLOUD_TIMEOUT_MS = 45000
const VOICE_DRAFT_WHISPER_PROMPT = 'Заказ, мероприятие, заявка, заказчик, предоплата, задаток, выезд, площадка, смета, коммерческое предложение.'
const VOICE_COMMAND_CONTEXT = 'Голосовая команда или уточнение для CRM «Ведело» на русском языке. В речи встречаются имена клиентов, даты, время, суммы в рублях и способы оплаты.'
const VOICE_COMMAND_TERMS = ['мероприятие', 'заказ', 'заявка', 'задача', 'транзакция', 'доход', 'расход', 'задаток', 'предоплата']
const CALL_CONTEXT = 'Телефонный разговор на русском языке между специалистом и клиентом. В разговоре могут обсуждаться услуги, даты и время, адреса, количество гостей, цены и условия оплаты.'
const CALL_TERMS = ['мероприятие', 'площадка', 'смета', 'предоплата', 'задаток', 'договор']

const normalizeProviderName = (value) => String(value ?? '').trim().toLowerCase()

const getSelectedLocalTranscription = (settings) =>
  normalizeProviderName(settings.aiTranscriptionProvider) === 'local' && isLocalAiEnabled(settings)
    ? getLocalAiProvider('transcription', process.env, settings)
    : null

const getTranscriptionProviderConfig = (settings = {}, { feature = 'call_transcription', live = false } = {}) => {
  const choice = normalizeProviderName(settings.aiTranscriptionProvider)
  const savedCloud = choice === 'local' ? normalizeProviderName(settings.aiTranscriptionFallbackProvider) : choice
  const configuredCloud = normalizeProviderName(process.env.AI_TRANSCRIPTION_PROVIDER)
  const providerName = (savedCloud === 'local' ? '' : savedCloud) ||
    (configuredCloud === 'local' ? '' : configuredCloud) || 'aitunnel'
  const provider = Object.hasOwn(TRANSCRIPTION_PROVIDERS, providerName) && TRANSCRIPTION_PROVIDERS[providerName]
  if (!provider) {
    return {
      name: providerName,
      error: 'TRANSCRIPTION_PROVIDER_UNSUPPORTED',
    }
  }
  // Live fragments share a billing feature with recordings but have a much
  // shorter deadline. Keep their existing model and personal keys independent.
  let model = settings.aiTranscriptionModel || process.env[provider.modelEnv] || provider.defaultModel
  if (providerName === 'artistcrm' && !live) {
    if (feature === 'voice_transcription')
      model = process.env.AITUNNEL_VOICE_TRANSCRIPTION_MODEL?.trim() || 'gpt-transcribe'
    if (feature === 'call_transcription')
      model = process.env.AITUNNEL_CALL_TRANSCRIPTION_MODEL?.trim() || 'gpt-transcribe'
  }
  const apiUrl = process.env.AI_TRANSCRIPTION_API_URL || provider.apiUrl
  // Не отправляем диктовку и общий ключ на подменённый адрес.
  if (providerName === 'artistcrm' && feature === 'voice_transcription' && !live && apiUrl !== AITUNNEL_TRANSCRIPTION_URL)
    return { name: providerName, error: 'TRANSCRIPTION_PROVIDER_UNSUPPORTED' }
  return {
    name: providerName,
    apiUrl,
    apiKey:
      providerName === 'aitunnel'
        ? settings.aitunnelKey || ''
        : process.env[provider.apiKeyEnv],
    model,
  }
}

export const isCallTranscriptionConfigured = (settings = {}) => {
  const provider = getTranscriptionProviderConfig(settings)
  return settings.aiIntegrationEnabled !== false &&
    Boolean(getSelectedLocalTranscription(settings) || (!provider.error && provider.apiKey))
}

const getFileNameFromUrl = (url) => {
  try {
    const parsed = new URL(url)
    const name = parsed.pathname.split('/').filter(Boolean).pop()
    return name || 'recording.mp3'
  } catch (error) {
    return 'recording.mp3'
  }
}

const fetchRecordingBlob = async (recordingUrl) => {
  const response = await fetch(recordingUrl, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!response.ok) {
    throw new Error(`RECORDING_DOWNLOAD_FAILED:${response.status}`)
  }

  const contentLength = Number(response.headers.get('content-length') || 0)
  if (contentLength > MAX_AUDIO_BYTES) {
    throw new Error('RECORDING_TOO_LARGE')
  }

  const arrayBuffer = await response.arrayBuffer()
  if (arrayBuffer.byteLength > MAX_AUDIO_BYTES) {
    throw new Error('RECORDING_TOO_LARGE')
  }

  const contentType = response.headers.get('content-type') || 'audio/mpeg'
  return new Blob([arrayBuffer], { type: contentType })
}

const transcribeBlobWithOpenAiCompatible = async ({
  provider,
  audioBlob,
  fileName,
  settings = {},
  feature = 'call_transcription',
  operationId,
  groupId = '',
  timeoutMs,
  allowEmpty = false,
  live = false,
}) => {
  let reservation = null
  if (provider.name === 'artistcrm') {
    reservation = await reservePlatformAiUsage({
      tenantId: settings.tenantId,
      userId: settings.userId,
      feature,
      model: provider.model,
      operationId,
      groupId,
    })
  }
  const formData = new FormData()
  formData.set('model', provider.model)
  const gptTranscribe = provider.name !== 'local' &&
    ['gpt-transcribe', 'openai/gpt-transcribe'].includes(provider.model)
  formData.set(gptTranscribe ? 'languages[]' : 'language', 'ru')
  formData.set('response_format', 'json')
  formData.set('file', audioBlob, fileName || 'recording.webm')
  if (gptTranscribe && !live) {
    const dictation = feature === 'voice_transcription'
    formData.set('prompt', dictation ? VOICE_COMMAND_CONTEXT : CALL_CONTEXT)
    for (const term of dictation ? VOICE_COMMAND_TERMS : CALL_TERMS) formData.append('keywords[]', term)
  } else if (feature === 'voice_transcription' && provider.name !== 'local' && provider.model === 'whisper-1') {
    formData.set('prompt', VOICE_DRAFT_WHISPER_PROMPT)
  }

  let response
  let payload
  const dictation = feature === 'voice_transcription' && !live && !allowEmpty
  const platformVoice = provider.name === 'artistcrm' && dictation && provider.apiUrl === AITUNNEL_TRANSCRIPTION_URL
  const coveredVoice = platformVoice && reservation?.coveredByTariff
  let voiceSession
  try {
    voiceSession = reservation && await markPlatformAiDispatched(reservation, { trackVoiceJournal: coveredVoice })
    response = await fetch(provider.apiUrl, {
      method: 'POST',
      headers: {
        ...(provider.apiKey ? { Authorization: `Bearer ${provider.apiKey}` } : {}),
        ...(typeof voiceSession === 'string' ? { 'x-session-id': voiceSession } : {}),
      },
      signal: AbortSignal.timeout(Math.min(provider.timeoutMs || CLOUD_TIMEOUT_MS, timeoutMs ?? Infinity)),
      ...(provider.name === 'local' || (provider.name === 'artistcrm' && provider.apiUrl === AITUNNEL_TRANSCRIPTION_URL)
        ? { redirect: 'error' } : {}),
      body: formData,
    })
    if (coveredVoice && typeof voiceSession === 'string') {
      const requestId = response.headers.get('x-request-id')
      if (isAitunnelRequestId(requestId)) await rememberPlatformVoiceRequest(reservation, voiceSession, requestId)
    }
    payload = await response.json().catch(() => null)
  } catch (error) {
    if (coveredVoice) {
      try { await failPlatformAiUsage(reservation, 'AI_PROVIDER_NETWORK_FAILED') }
      catch { /* Сбой БД не подтверждает отсутствие расхода и не раскрывается. */ }
      throw Object.assign(new Error('AI_PROVIDER_NETWORK_FAILED'), { code: 'AI_RECONCILIATION_REQUIRED' })
    }
    await failPlatformAiUsage(reservation, 'AI_PROVIDER_NETWORK_FAILED')
    throw error
  }

  if (!response.ok) {
    if (coveredVoice) {
      let rejected
      const category = safeVoiceProviderCategory(payload?.error?.type)
      try {
        rejected = await rejectPlatformVoiceUsage(reservation, voiceSession, response, payload)
        if (!rejected) await failPlatformAiUsage(reservation,
          `AI_PROVIDER_HTTP_${response.status}${category ? `_${category.toUpperCase()}` : ''}`)
      } catch {
        // Ошибки БД могут содержать запрос и приватные данные журнала.
        throw Object.assign(new Error('AI_VOICE_OUTCOME_UNCONFIRMED'), { code: 'AI_RECONCILIATION_REQUIRED' })
      }
      throw Object.assign(new Error(rejected ? 'VOICE_PROVIDER_REJECTED' : 'VOICE_PROVIDER_UNCONFIRMED'), {
        code: rejected ? 'VOICE_PROVIDER_REJECTED' : 'VOICE_PROVIDER_UNCONFIRMED',
        category, providerStatus: response.status,
      })
    }
    await failPlatformAiUsage(reservation, `AI_PROVIDER_HTTP_${response.status}`)
    throw new Error(`TRANSCRIPTION_HTTP_${response.status}`)
  }

  const transcript = typeof payload?.text === 'string' ? payload.text.trim() : ''
  const raw = payload?.usage?.cost_rub
  const knownVoiceCost = (typeof raw === 'number' || (typeof raw === 'string' && /^\d+(?:\.\d+)?$/.test(raw))) &&
    isNumericAitunnelCost(Number(raw)) && !response.headers.has('x-aitunnel-cost-pending')
  if (!transcript) {
    if (reservation) {
      // Пустой текст не означает нулевой расход. Для включённой диктовки
      // учитываем только подтверждённую стоимость; с кошелька за пустую
      // запись ничего автоматически не списываем и не возвращаем.
      if (coveredVoice && typeof payload?.text === 'string' && knownVoiceCost) {
        await settlePlatformAiUsage(reservation, payload.usage)
      } else {
        await failPlatformAiUsage(reservation, 'TRANSCRIPTION_EMPTY')
        if (dictation) {
          throw Object.assign(new Error('TRANSCRIPTION_EMPTY'), { code: 'VOICE_COST_UNCONFIRMED' })
        }
      }
    }
    // Пауза между репликами не должна переводить локальный узел в режим отказа.
    if (!allowEmpty || typeof payload?.text !== 'string') throw new Error('TRANSCRIPTION_EMPTY')
  } else if (reservation) {
    await settlePlatformAiUsage(reservation, coveredVoice && !knownVoiceCost ? {} : payload?.usage)
  }
  return { transcript, provider: provider.name, model: provider.model }
}

export const transcribeAudioBlob = async (
  audioBlob,
  fileName = 'recording.webm',
  settings = {},
  options = {}
) => {
  if (!audioBlob) throw new Error('AUDIO_FILE_REQUIRED')
  if (audioBlob.size > MAX_AUDIO_BYTES) throw new Error('RECORDING_TOO_LARGE')

  if (settings.aiIntegrationEnabled === false) throw new Error('TRANSCRIPTION_API_KEY_REQUIRED')
  const send = (provider) => transcribeBlobWithOpenAiCompatible({ ...options, provider, audioBlob, fileName, settings })
  if (options.feature === 'voice_transcription' && settings.localAiFu02Selected === true) {
    const fu02 = isLocalAiEnabled(settings) && getLocalAiProvider('transcription', process.env, settings)
    if (!fu02) throw new Error('FU02_TRANSCRIPTION_NOT_CONFIGURED')
    const result = await tryLocalAiProvider(fu02, send)
    if (!result) throw new Error('FU02_TRANSCRIPTION_UNAVAILABLE')
    return options.includeProvider ? { ...result, provider: 'fu02' } : result.transcript
  }
  const cloud = getTranscriptionProviderConfig(settings, options)
  let result = await tryLocalAiProvider(getSelectedLocalTranscription(settings), send, undefined, () => {
    console.warn('[local-ai] transcription fallback', { provider: cloud.name })
  })
  if (!result) {
    if (cloud.error) throw new Error(cloud.error)
    if (!cloud.apiKey) throw new Error('TRANSCRIPTION_API_KEY_REQUIRED')
    result = await send(cloud)
  }

  return options.includeProvider ? result : result.transcript
}

export const transcribeCallRecording = async (
  recordingUrl,
  settings = {},
  options = {}
) => {
  if (!recordingUrl) throw new Error('RECORDING_URL_REQUIRED')

  if (!isCallTranscriptionConfigured(settings)) throw new Error('TRANSCRIPTION_API_KEY_REQUIRED')
  return transcribeAudioBlob(await fetchRecordingBlob(recordingUrl), getFileNameFromUrl(recordingUrl), settings, options)
}
