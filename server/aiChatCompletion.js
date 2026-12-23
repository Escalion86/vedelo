import {
  getLocalAiProvider,
  isLocalAiEnabled,
  LOCAL_AI_ANALYSIS_PROVIDER,
  tryLocalAiProvider,
} from './localAiProvider.mjs'

const AI_ANALYSIS_PROVIDERS = Object.freeze({
  artistcrm: {
    apiUrl: 'https://api.aitunnel.ru/v1/chat/completions',
    apiKeyEnv: 'AITUNNEL_KEY',
    modelEnv: 'AITUNNEL_CALL_ANALYSIS_MODEL',
    defaultModel: 'gpt-4o-mini',
    settingsKey: '',
  },
  openai: {
    apiUrl: 'https://api.openai.com/v1/chat/completions',
    apiKeyEnv: 'OPENAI_API_KEY',
    modelEnv: 'OPENAI_CALL_ANALYSIS_MODEL',
    defaultModel: 'gpt-4o-mini',
    settingsKey: '',
  },
  deepseek: {
    apiUrl: 'https://api.deepseek.com/chat/completions',
    apiKeyEnv: 'DEEPSEEK_API_KEY',
    modelEnv: 'DEEPSEEK_CALL_ANALYSIS_MODEL',
    defaultModel: 'deepseek-v4-flash',
    settingsKey: 'deepseekKey',
  },
  aitunnel: {
    apiUrl: 'https://api.aitunnel.ru/v1/chat/completions',
    apiKeyEnv: 'AITUNNEL_KEY',
    modelEnv: 'AITUNNEL_CALL_ANALYSIS_MODEL',
    defaultModel: 'gpt-4o-mini',
    settingsKey: 'aitunnelKey',
  },
  local: LOCAL_AI_ANALYSIS_PROVIDER,
})

const normalizeProviderName = (value) =>
  String(value ?? '').trim().toLowerCase()

const getDefaultProviderName = (settings = {}) => {
  if (settings.deepseekKey) return 'deepseek'
  if (settings.aitunnelKey) return 'aitunnel'
  const configuredProvider = normalizeProviderName(
    process.env.AI_ANALYSIS_PROVIDER
  )
  if (configuredProvider !== 'local' && Object.hasOwn(AI_ANALYSIS_PROVIDERS, configuredProvider)) return configuredProvider
  if (process.env.DEEPSEEK_API_KEY) return 'deepseek'
  if (process.env.AITUNNEL_KEY) return 'aitunnel'
  return 'openai'
}
export const getAiAnalysisProviderConfig = (settings = {}, { allowLocal = true, purpose } = {}) => {
  let requestedName = normalizeProviderName(settings.aiAnalysisProvider)
  if (requestedName === 'local') {
    const local = allowLocal && isLocalAiEnabled(settings) && getLocalAiProvider('analysis', process.env, settings)
    if (local) return local
    const fallback = normalizeProviderName(settings.aiAnalysisFallbackProvider)
    requestedName = fallback !== 'local' && (fallback !== 'deepseek' || settings.isDeveloper === true)
      ? fallback
      : ''
  }
  requestedName ||= getDefaultProviderName(settings)
  const name = Object.hasOwn(AI_ANALYSIS_PROVIDERS, requestedName) ? requestedName : 'openai'
  const provider = AI_ANALYSIS_PROVIDERS[name]
  // Billing groups are shared with live advice, photos and questionnaires.
  // Only explicit CRM commands and completed calls use the new platform model.
  const crmAnalysis = name === 'artistcrm' && (purpose === 'command' || purpose === 'recorded_call')
  const explicitlyDisabled = settings.aiIntegrationEnabled === false
  const openAiBaseUrl = String(process.env.OPENAI_BASE_URL || '').replace(
    /\/+$/,
    ''
  )

  return {
    name,
    apiUrl:
      process.env.AI_ANALYSIS_API_URL ||
      process.env[`${name.toUpperCase()}_API_URL`] ||
      (name === 'openai' && openAiBaseUrl
        ? `${openAiBaseUrl}/chat/completions`
        : '') ||
      provider.apiUrl,
    apiKey: explicitlyDisabled
      ? ''
      : String(
          provider.settingsKey
            ? settings[provider.settingsKey] || ''
            : process.env[provider.apiKeyEnv] || ''
        ).trim(),
    model: crmAnalysis
      ? process.env.AITUNNEL_CRM_ANALYSIS_MODEL?.trim() || 'gpt-5.4-mini'
      : String(settings.aiAnalysisModel || '').trim() ||
        process.env[provider.modelEnv] ||
        (name === 'openai' ? process.env.OPENAI_MODEL : '') ||
        provider.defaultModel,
  }
}

// Консервативный перечень проверенных image-input моделей. Не менять провайдера
// и не подменять пользовательскую модель при неподдерживаемом vision.
export const isAiVisionProvider = (provider) =>
  ['artistcrm', 'aitunnel', 'openai'].includes(provider.name) &&
  ['gpt-4o-mini', 'gpt-4o-mini-2024-07-18', 'gpt-4o',
    'gpt-4o-2024-05-13', 'gpt-4o-2024-08-06', 'gpt-4o-2024-11-20'].includes(provider.model)

const aiProviderError = (code) => Object.assign(new Error(code), { code })

const normalizeAiMessages = (messages) => {
  const invalidMessage = () => aiProviderError('AI_PROVIDER_INVALID_MESSAGES')
  if (!Array.isArray(messages)) throw invalidMessage()
  return Array.from(messages, message => {
    const { role, content } = message ?? {}
    if (role !== 'system' && role !== 'user') throw invalidMessage()
    if (typeof content === 'string') return { role, content }
    if (role !== 'user' || !Array.isArray(content) || !content.length) throw invalidMessage()

    return { role, content: Array.from(content, part => {
      if (part?.type === 'text' && typeof part.text === 'string') return { type: 'text', text: part.text }
      if (part?.type === 'image_url') {
        const { url, detail } = part.image_url ?? {}
        if (typeof url === 'string' && /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url) &&
          (detail === undefined || ['auto', 'low', 'high'].includes(detail))) {
          return { type: 'image_url', image_url: { url, ...(detail === undefined ? {} : { detail }) } }
        }
      }
      throw invalidMessage()
    }) }
  })
}

const getCompletionContent = (payload) => {
  const choice = Array.isArray(payload?.choices) ? payload.choices[0] : null
  const message = choice?.message
  const tools = message?.tool_calls
  if (typeof message?.content !== 'string' || (message.role != null && message.role !== 'assistant') ||
    (tools != null && (!Array.isArray(tools) || tools.length > 0)) || message.function_call != null ||
    ['tool_calls', 'function_call'].includes(choice.finish_reason)) return ''
  return message.content.trim()
}

export const requestAiChatCompletion = async ({
  settings = {},
  messages,
  temperature = 0.1,
  maxTokens = 2000,
  jsonResponse = true,
  feature = 'call_analysis',
  purpose,
  operationId,
  groupId = '',
  prepaidImport = false,
  onDispatch,
  timeoutMs,
  requireVision = false,
}) => {
  const selected = getAiAnalysisProviderConfig(settings, { allowLocal: !requireVision && !prepaidImport, purpose })
  const local = selected.name === 'local' ? selected : null
  const provider = local ? getAiAnalysisProviderConfig(settings, { allowLocal: false, purpose }) : selected
  const localMessages = local && normalizeAiMessages(messages)
  const localResult = await tryLocalAiProvider(local, async ({ apiUrl, apiKey, model, timeoutMs: localTimeout }) => {
    const response = await fetch(apiUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(Math.min(localTimeout, timeoutMs || localTimeout)),
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, messages: localMessages, temperature, max_tokens: maxTokens,
        ...(jsonResponse ? { response_format: { type: 'json_object' } } : {}) }),
    })
    if (!response.ok) throw new Error('LOCAL_AI_HTTP')
    const payload = await response.json()
    const content = getCompletionContent(payload)
    if (!content) return null
    if (jsonResponse) {
      const value = JSON.parse(content)
      if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    }
    return { content, provider: 'local', model, usage: payload?.usage || null }
  }, undefined, () => {
    console.warn('[local-ai] analysis fallback', { provider: provider.name })
  })
  if (localResult) return localResult
  if (requireVision && (!isAiVisionProvider(provider) ||
    (settings.aiAnalysisProvider && !Object.hasOwn(AI_ANALYSIS_PROVIDERS, normalizeProviderName(settings.aiAnalysisProvider))))) {
    throw Object.assign(new Error('Выбранная модель не поддерживает распознавание фото'), { code: 'AI_VISION_UNSUPPORTED' })
  }
  if (!provider.apiKey) return null
  const providerMessages = localMessages ?? normalizeAiMessages(messages)
  let reservation = null
  let platformBilling = null

  if (provider.name === 'artistcrm' && !prepaidImport) {
    platformBilling = await import('./aiBilling.js')
    reservation = await platformBilling.reservePlatformAiUsage({
      tenantId: settings.tenantId,
      userId: settings.userId,
      // OCR — отдельный вызов, но billing feature совместим с существующей
      // схемой и порогами черновика; новые enum/миграции не требуются.
      feature: feature === 'event_photo_ocr' ? 'event_draft' : feature,
      model: provider.model,
      operationId,
      groupId,
    })
  }

  const isGpt54Mini = /^(?:openai\/)?gpt-5\.4-mini(?:-2026-03-17)?$/.test(provider.model)
  const body = {
    model: provider.model,
    messages: providerMessages,
    ...(isGpt54Mini
      ? { max_completion_tokens: maxTokens, reasoning_effort: 'none' }
      : { temperature, max_tokens: maxTokens }),
    ...(jsonResponse ? { response_format: { type: 'json_object' } } : {}),
  }

  if (provider.name === 'deepseek' && provider.model.startsWith('deepseek-v4')) {
    body.thinking = { type: 'disabled' }
  }

  const networkErrorCode = 'AI_PROVIDER_NETWORK_FAILED'
  let serializedBody
  try {
    serializedBody = JSON.stringify(body)
    await onDispatch?.()
    await platformBilling?.markPlatformAiDispatched(reservation)
  } catch (error) {
    // Сохраняем обработку резерва и исходную ошибку локальной отметки.
    await platformBilling?.failPlatformAiUsage(reservation, networkErrorCode)
    throw error
  }

  let response
  try {
    response = await fetch(provider.apiUrl, {
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: serializedBody,
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    })
  } catch {
    await platformBilling?.failPlatformAiUsage(reservation, networkErrorCode)
    throw aiProviderError(networkErrorCode)
  }

  if (!response.ok) {
    await response.body?.cancel().catch(() => {})
    await platformBilling?.failPlatformAiUsage(
      reservation,
      `AI_PROVIDER_HTTP_${response.status}`
    )
    // Статус провайдера не является статусом публичного ответа Ведело.
    throw Object.assign(aiProviderError('AI_PROVIDER_HTTP_FAILED'), { providerStatus: response.status })
  }

  const payload = await response.json().catch(() => null)
  const content = getCompletionContent(payload)
  if (!content) {
    const code = 'AI_PROVIDER_EMPTY_RESPONSE'
    await platformBilling?.failPlatformAiUsage(reservation, code)
    throw aiProviderError(code)
  }
  if (reservation) {
    await platformBilling.settlePlatformAiUsage(reservation, payload?.usage)
  }
  return {
    content,
    provider: provider.name,
    model: provider.model,
    usage: payload?.usage || null,
  }
}
