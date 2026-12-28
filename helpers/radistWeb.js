import { radistLabel } from '@helpers/radistAccess'
import { queryKeys } from '@helpers/queryKeys'

export const radistKinds = {
  max_personal: 'МАКС', vk_direct: 'ВК', telegram: 'Телеграм', whatsapp: 'WhatsApp', avito: 'Авито',
}
export const supportedRadist = (source) => Object.hasOwn(radistKinds, source?.kind)
export const radistKindLabel = (kind) => radistLabel(kind) || radistKinds[kind] || 'Чат'
export const accountLabel = (source) => source.label || [radistKindLabel(source.kind), source.name].filter(Boolean).join(' · ')
export const radistSettingsKey = (userId) => ['radist-settings', userId ? String(userId) : null]

export const radistAccessDenied = (error) =>
  [401, 403].includes(error?.status) && error.code !== 'provider_error'

export async function radistRequest(payload, signal) {
  const response = await fetch('/api/integrations/radist', {
    cache: 'no-store', redirect: 'error', signal,
    ...(payload ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
  })
  const result = await response.json().catch(() => null)
  if (!response.ok || !result?.success || !result.data) {
    const error = new Error(result?.error?.message || 'Ведело не получило подтверждение. Проверьте подключение.')
    error.status = response.status
    error.code = result?.error?.code
    throw error
  }
  return result.data
}

export function invalidateRadist(cache, clientId, refreshClients = false) {
  const keys = [queryKeys.messengerSummary, ['radist-settings']]
  if (refreshClients) keys.push(['clients'], ['events'])
  if (clientId) keys.push(queryKeys.client(clientId), queryKeys.clientRelations(clientId))
  for (const queryKey of keys) void cache.invalidateQueries({ queryKey })
}
