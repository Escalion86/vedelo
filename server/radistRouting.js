import { hasRadistAccess } from '@helpers/radistAccess'
import getUserTariffAccess from '@server/getUserTariffAccess'
import SiteSettings from '@models/SiteSettings'
import { withThread } from '@server/messengerState'
import { configs, problem } from './radistApi'

const direct = (custom, kind) => {
  const read = (key) => typeof custom?.get === 'function' ? custom.get(key) : custom?.[key]
  if (kind === 'telegram') return {
    enabled: Boolean(read('telegramBusinessEnabled') && read('telegramBusinessConnectionId')),
    account: String(read('telegramBusinessAccountUserId') || ''),
    connection: String(read('telegramBusinessConnectionId') || ''),
  }
  if (kind === 'avito') return {
    enabled: read('avitoEnabled') === true,
    account: String(read('avitoUserId') || ''),
  }
  return { enabled: false }
}

export const directSettings = async (tenantId) =>
  (await SiteSettings.findOne?.({ tenantId }, { custom: 1 })?.lean())?.custom

export const withDirectRadistRoute = (tenantId, kind, work) =>
  withThread(tenantId, 'radist-direct', kind, work)

export function directConflict(custom, source) {
  const current = direct(custom, source.kind)
  return current.enabled && (!current.account || !source.accountId || current.account === source.accountId)
}

export function confirmSwitch(custom, source, confirmed) {
  if (!directConflict(custom, source)) return null
  const current = direct(custom, source.kind)
  if (!current.account || !source.accountId)
    throw problem('Не удалось подтвердить, что подключения относятся к одному аккаунту.', 409)
  if (!confirmed && !(source.active && source.switchedAt))
    throw problem('Подтвердите переключение с прямой интеграции.', 409)
  return { switchedAt: (source.active && source.switchedAt) || new Date(), directConnection: current.connection || '' }
}

export const isSwitchedAccount = (sources, kind, account) => Boolean(account && sources?.some(
  (s) => s.kind === kind && s.switchedAt && s.active && s.accountId === String(account)
))

export const currentRadistAccess = async (tenantId) => {
  const access = await getUserTariffAccess(String(tenantId))
  return hasRadistAccess(access?.user, access, tenantId) ? access : null
}

// Сохранённое переключение не отключает прямой канал после отзыва допуска.
export async function switchedSources(tenantId, kind) {
  const cfg = await configs().findOne({ _id: String(tenantId) }, { projection: { sources: 1 } })
  const sources = cfg?.sources?.filter((s) => s.kind === kind && s.active && s.switchedAt)
  return sources?.length && await currentRadistAccess(tenantId) ? sources : []
}

export async function directSwitched(tenantId, kind, account) {
  if (!account || !['avito', 'telegram'].includes(kind)) return false
  return isSwitchedAccount(await switchedSources(tenantId, kind), kind, account)
}

export async function telegramDirectSwitched(tenantId, connection, account) {
  if (!tenantId || !connection) return false
  const sources = await switchedSources(tenantId, 'telegram')
  if (!sources.length) return false
  const current = direct(await directSettings(tenantId), 'telegram')
  const identity = current.connection === String(connection) ? current.account : account
  return identity ? isSwitchedAccount(sources, 'telegram', identity)
    : sources.some((s) => s.directConnection === String(connection))
}

export function archivedDirect(sources, provider, thread) {
  return Boolean(sources?.some((s) => s.active && s.switchedAt && s.kind === provider && (
    provider === 'avito' ? String(thread.avitoAccountId || thread.raw?.payload?.value?.user_id || thread.raw?.value?.user_id || '') === s.accountId
      : String(thread.businessAccountUserId || '') === s.accountId ||
        Boolean(s.directConnection && s.directConnection === thread.businessConnectionId)
  )))
}

export async function hasActiveDirectChat(tenantId, allowed, sources) {
  const custom = await directSettings(tenantId)
  const read = (key) => typeof custom?.get === 'function' ? custom.get(key) : custom?.[key]
  return ['telegram', 'avito'].some((kind) => {
    const current = direct(custom, kind)
    return allowed(kind) && current.enabled && !isSwitchedAccount(sources, kind, current.account)
  }) || (allowed('vk') && Boolean(read('vkGroupEnabled') && read('vkGroupId')))
}
