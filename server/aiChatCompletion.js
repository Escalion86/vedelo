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
  const localResult = await tryLocalAiProvider(local, async ({ apiUrl, apiKey, model, timeoutMs: localTimeout }) => {
    const response = await fetch(apiUrl, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(Math.min(localTimeout, timeoutMs || localTimeout)),
      headers: { 'Content-Type': 'application/json', ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}) },
      body: JSON.stringify({ model, messages, temperature, max_tokens: maxTokens,
        ...(jsonResponse ? { response_format: { type: 'json_object' } } : {}) }),
    })
    if (!response.ok) throw new Error('LOCAL_AI_HTTP')
    const payload = await response.json()
    const content = typeof payload?.choices?.[0]?.message?.content === 'string' ? payload.choices[0].message.content.trim() : ''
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
    messages,
    ...(isGpt54Mini
      ? { max_completion_tokens: maxTokens, reasoning_effort: 'none' }
      : { temperature, max_tokens: maxTokens }),
    ...(jsonResponse ? { response_format: { type: 'json_object' } } : {}),
  }

  if (provider.name === 'deepseek' && provider.model.startsWith('deepseek-v4')) {
    body.thinking = { type: 'disabled' }
  }

  let response
  let payload
  try {
    const serializedBody = JSON.stringify(body)
    await onDispatch?.()
    await platformBilling?.markPlatformAiDispatched(reservation)
    response = await fetch(provider.apiUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${provider.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: serializedBody,
      ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
    })
    payload = await response.json().catch(() => null)
  } catch (error) {
    await platformBilling?.failPlatformAiUsage(
      reservation,
      'AI_PROVIDER_NETWORK_FAILED'
    )
    throw error
  }

  if (!response.ok) {
    await platformBilling?.failPlatformAiUsage(
      reservation,
      `AI_PROVIDER_HTTP_${response.status}`
    )
    const message =
      payload?.error?.message ||
      `${provider.name} request failed: ${response.status}`
    throw new Error(message)
  }

  const content = String(payload?.choices?.[0]?.message?.content || '').trim()
  if (!content) {
    await platformBilling?.failPlatformAiUsage(reservation, 'AI_PROVIDER_EMPTY_RESPONSE')
    throw new Error('AI вернул пустой ответ')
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
