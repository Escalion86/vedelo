import { createHash } from 'node:crypto'
import Clients from '@models/Clients'
import Conversations from '@models/RadistConversations'
import AvitoConversations from '@models/AvitoConversations'
import { radistLabel } from '@helpers/radistAccess'
import { sourceLabel } from './radistRules'

export const phoneForRadist = (value) => {
  const raw = String(value ?? '').trim()
  if (!/^\+?[\d\s().‐‑‒–—-]+$/u.test(raw)) return ''
  let digits = raw.replace(/\D/g, '')
  if (!raw.startsWith('+') && digits.length === 10) digits = '7' + digits
  if (!raw.startsWith('+') && /^8\d{10}$/.test(digits)) digits = '7' + digits.slice(1)
  return /^[1-9]\d{9,14}$/.test(digits) ? `+${digits}` : ''
}
const username = (value) => {
  const normalized = String(value || '').trim().replace(/^(?:https?:\/\/(?:t\.me|vk\.com|vk\.ru)\/|@)/i, '')
  return /^[a-z0-9_][a-z0-9_.]{4,31}$/i.test(normalized) ? normalized.toLowerCase() : ''
}
const accountFields = {
  telegram: ['phone', 'user_name', 'chat_id'], max_personal: ['phone', 'chat_id'],
  vk_direct: ['phone', 'user_name'], whatsapp: ['phone'],
}
const phoneFields = {
  telegram: ['telegramPhone', 'telegramPhoneUnavailable'],
  whatsapp: ['whatsapp', 'whatsappPhoneUnavailable'],
  max_personal: ['max', 'maxPhoneUnavailable'],
}
const phoneUnavailable = (client, kind) => client[phoneFields[kind]?.[1]] === true
const channelPhone = (client, kind) => phoneForRadist(client[phoneFields[kind]?.[0]])
const clientPhoneOptions = (client, kind) => phoneUnavailable(client, kind) ? [] :
  [channelPhone(client, kind), phoneForRadist(client.phone)].filter(Boolean)

export function clientPhone(client, kind) {
  return clientPhoneOptions(client, kind)[0] || ''
}
export const clientPhones = (client) => [...new Set([client.phone, client.telegramPhone, client.whatsapp, client.max].map(phoneForRadist).filter(Boolean))]

export const radistPhoneSlots = (client) => Object.fromEntries(Object.keys(phoneFields).flatMap((kind) => [
  [`${kind}:explicit`, phoneUnavailable(client, kind) ? '' : channelPhone(client, kind)],
  [`${kind}:common`, phoneUnavailable(client, kind) ? '' : phoneForRadist(client.phone)],
]).concat([['phone', phoneForRadist(client.phone)]]))

const telegramId = (value) => /^\d{1,20}$/.test(String(value ?? '')) ? String(value) : ''
const maxId = (value) => /^https:\/\/(?:www\.)?max\.ru\/(?:id)?(\d{5,20})\/?$/i.exec(value || '')?.[1] || ''
const clientUsername = (client, kind) => username(kind === 'telegram' ? client.telegram : kind === 'vk_direct' ? client.vk : '')

export function targetsFor(source, client) {
  if (!source.active || source.rules?.allowReply === false || !client || client.archive) return []
  const candidate = {
    phone: clientPhone(client, source.kind),
    user_name: clientUsername(client, source.kind),
    chat_id: source.kind === 'telegram' && /^\d{5,20}$/.test(String(client.telegramUserId || ''))
      ? String(client.telegramUserId) : source.kind === 'max_personal' ? maxId(client.max) : '',
  }
  return (accountFields[source.kind] || []).flatMap((field) => {
    const value = candidate[field]
    return source.capabilities?.[field] && value ? [{
      key: createHash('sha256').update(JSON.stringify([String(client._id), source.id, field, value])).digest('hex'),
      label: field === 'user_name' ? `@${value}` : value,
      payload: { [field]: value },
    }] : []
  })
}
export function chatMatchesTarget(chat, target) {
  if (target.chat_id) return String(chat.source_chat_id) === target.chat_id
  if (target.phone && chat.phone) return phoneForRadist(chat.phone) === target.phone
  if (target.user_name && chat.username) return username(chat.username) === target.user_name
  return true
}

export const radistSourcesForClient = (cfg, client) => client ? (cfg?.sources || []).filter((s) => s.active).map((s) => ({
  id: s.id, kind: s.kind, name: s.name, label: sourceLabel(radistLabel(s.kind), s, cfg.sources),
  allowReply: s.rules?.allowReply !== false,
  targets: targetsFor(s, client).map(({ key, label }) => ({ key, label })),
})) : []

// В отличие от остальных полей, МАКС хранит строку (номер или ссылку).
// Шаблон покрывает только полное представление номера, без поиска по суффиксу.
function exactMaxPhone(digits) {
  const sep = '[\\s().‐‑‒–—-]*'
  const allDigits = [...digits].join(sep)
  const pattern = /^7\d{10}$/.test(digits)
    ? `(?:\\+${sep}7${sep}|[78]${sep})?${[...digits.slice(1)].join(sep)}`
    : `(?:\\+${sep})?${allDigits}`
  return new RegExp(`^${sep}${pattern}${sep}$`, 'u')
}

const identityFields = 'phone telegramPhone telegramPhoneUnavailable telegramUserId telegram whatsapp whatsappPhoneUnavailable max maxPhoneUnavailable vk'

async function phoneCandidates(tenantId, phone, kind, select) {
  const digits = phoneForRadist(phone).slice(1)
  if (!digits) return []
  const values = [Number(digits)]
  if (/^7\d{10}$/.test(digits)) values.push(Number(digits.slice(1)), Number('8' + digits.slice(1)))
  const common = { phone: { $in: values } }
  const fields = kind ? [phoneFields[kind]].filter(Boolean) : Object.values(phoneFields)
  const byChannel = fields.map(([field, unavailable]) => ({
    [unavailable]: { $ne: true },
    $or: [common, { [field]: field === 'max' ? exactMaxPhone(digits) : { $in: values } }],
  }))
  if (!kind || !byChannel.length) byChannel.push(common)
  return Clients.find({ tenantId, archive: { $ne: true }, $or: byChannel }).select(select).limit(2).lean()
}

export function clientsWithRadistPhone(tenantId, phone, kind) {
  return phoneCandidates(tenantId, phone, kind, '_id')
}

function stablePeer(kind, peer) {
  if (kind === 'telegram' && telegramId(peer)) return { telegramUserId: peer }
  if (kind === 'max_personal' && /^\d{5,20}$/.test(peer)) {
    const links = ['max.ru', 'www.max.ru'].flatMap((host) => ['', 'id'].flatMap((prefix) => ['', '/'].map((suffix) => `https://${host}/${prefix}${peer}${suffix}`)))
    return { max: { $in: links } }
  }
  return null
}

export async function resolveRadistPeer(cfg, source, chat) {
  const tenantId = cfg._id
  const peer = String(chat.source_chat_id)
  const phone = phoneForRadist(chat.phone)
  const matches = await Conversations.find({ tenantId, companyId: cfg.companyId, connectionId: source.id, sourceChatId: peer })
    .select('clientId needsManualClient status chatId').limit(3).lean()
  if (matches.some((t) => t.status !== 'open')) return { excluded: true }
  if (matches.length > 1 || matches.some((t) => t.chatId !== chat.chat_id)) return { conflict: true }
  const direct = source.kind === 'avito' && source.accountId ? await AvitoConversations.find({ tenantId, avitoAccountId: source.accountId, avitoChatId: peer }).select('clientId eventId').limit(2).lean() : []
  const ids = [...new Set([...matches, ...direct].map((t) => t.clientId && String(t.clientId)).filter(Boolean))]
  if (ids.length > 1 || direct.length > 1) return { conflict: true }
  const manualClient = { conflict: true, needsManualClient: true }
  const needsManualClient = matches.some((t) => !t.clientId && t.needsManualClient)
  if (ids.length === 1) return needsManualClient ? manualClient : { clientId: ids[0], eventId: direct[0]?.eventId, phone }

  const stable = stablePeer(source.kind, peer)
  const [byId, byPhone] = await Promise.all([
    stable ? Clients.find({ tenantId, archive: { $ne: true }, ...stable }).select(identityFields).limit(2).lean() : [],
    phoneCandidates(tenantId, phone, source.kind, identityFields),
  ])
  const candidates = new Map([...byId, ...byPhone].map((row) => [String(row._id), row]))
  // Только два однозначных, но разных совпадения допускают ручной разбор.
  if (byId.length === 1 && byPhone.length === 1 && candidates.size === 2)
    return phoneUnavailable(byId[0], source.kind) ? { excluded: true } : manualClient
  if (candidates.size > 1) return { conflict: true }
  const client = candidates.values().next().value
  if (!client) return needsManualClient ? manualClient : { clientId: undefined, phone }
  if (phoneUnavailable(client, source.kind)) return { excluded: true }

  const storedId = source.kind === 'telegram' ? telegramId(client.telegramUserId) :
    source.kind === 'max_personal' ? maxId(client.max) : ''
  const knownPhones = clientPhoneOptions(client, source.kind)
  const knownUsername = clientUsername(client, source.kind)
  const peerUsername = username(chat.username)
  if ((stable && storedId && storedId !== peer) ||
    (phone && knownPhones.length && !knownPhones.includes(phone)) ||
    (peerUsername && knownUsername && peerUsername !== knownUsername)) return { conflict: true }
  return needsManualClient ? manualClient : { clientId: byId.length ? String(client._id) : client._id, phone }
}
