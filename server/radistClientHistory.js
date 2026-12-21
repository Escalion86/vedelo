import mongoose from 'mongoose'
import Clients from '@models/Clients'
import Conversations from '@models/RadistConversations'
import Messages from '@models/RadistMessages'
import Events from '@models/Events'
import { canUseRadist, radistLabel } from '@helpers/radistAccess'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { withThread } from '@server/messengerState'
import { api, configs, positive, problem, sourceFor, verifyChat } from './radistApi'
import { clientPhoneOptions, clientsWithRadistPhone, phoneForRadist, radistPhoneSlots, resolveRadistPeer, stableRadistId } from './radistContacts'
import { syncRecent, threadKey } from './radistMessages'
import { directConflict, directSettings } from './radistRouting'

async function reserveLookup(tenantId, companyId) {
  const now = new Date()
  try {
    await configs().updateOne({ _id: tenantId, companyId, $or: [{ lastPhoneLookup: { $exists: false } }, { lastPhoneLookup: { $lte: new Date(now.getTime() - 1000) } }] },
      { $set: { lastPhoneLookup: now } }).then((result) => {
      if (!result.modifiedCount) throw new Error('lookup_limited')
    })
    return true
  } catch {
    return false
  }
}

async function uniquelyMatches(tenantId, clientId, phone, kind) {
  const matching = await clientsWithRadistPhone(tenantId, phone, kind)
  return matching.length === 1 && String(matching[0]._id) === String(clientId)
}

const checkedChat = (cfg, source, chatId, checks) => {
  const key = threadKey(cfg.companyId, source.id, chatId)
  if (!checks.has(key)) checks.set(key, verifyChat(cfg, source, chatId))
  return checks.get(key)
}

async function lookupPhone(cfg, clientId, phone, kinds, checks, sources) {
  const eligibleKinds = new Set((await Promise.all(kinds.map(async (kind) =>
    (await uniquelyMatches(cfg._id, clientId, phone, kind)) ? kind : null))).filter(Boolean))
  if (!eligibleKinds.size) return []
  if (!(await reserveLookup(cfg._id, cfg.companyId))) {
    await new Promise((resolve) => setTimeout(resolve, 1010))
    if (!(await reserveLookup(cfg._id, cfg.companyId))) return []
  }
  try {
    const rows = await api(cfg, `contacts/?${new URLSearchParams({ phone })}`)
    if (rows?.count !== 1 || rows?.total_count !== 1 || rows.items?.length !== 1) return []
    const contact = rows.items[0]
    if (contact?.is_group || contact?.blacklist_item_id || !Array.isArray(contact?.phones) || !Array.isArray(contact.chats) ||
      !contact.phones.some((p) => phoneForRadist(p?.value) === phone)) return []
    // Усечённый список не доказывает однозначность номера.
    if (contact.chats.length > 25) return []
    const groups = new Map()
    for (const item of contact.chats) {
      const source = sourceFor(cfg, item?.connection_id)
      if (!sources.some((s) => s.id === source?.id) || !eligibleKinds.has(source.kind) || item.is_group || item.blacklist_item_id) continue
      if (!groups.has(source.id)) groups.set(source.id, [])
      groups.get(source.id).push(item)
    }
    const found = []
    await forEachCandidate([...groups], async ([connectionId, items]) => {
      if (items.some((item) => !positive(item.chat_id) || !['string', 'number'].includes(typeof item.source_chat_id) ||
        !String(item.source_chat_id) || String(item.source_chat_id).length > 128)) return
      if (items.length === 1) { found.push(items[0]); return }
      const source = sourceFor(cfg, connectionId), matching = [], peers = new Set()
      for (const item of items) {
        // Сосед с другим подтверждённым номером не мешает правильному чату.
        const chat = await checkedChat(cfg, source, item.chat_id, checks)
        if (String(chat.source_chat_id) !== String(item.source_chat_id)) return
        if (chat.blacklist_item_id) continue
        if (!chat.phone && !item.phone) {
          // Неизвестный номер другого профиля не доказывает отсутствие коллизии.
          if (items.some((other) => String(other.source_chat_id) !== String(item.source_chat_id))) return
          continue
        }
        const number = phoneForRadist(chat.phone || item.phone)
        if (!number) return
        if (number !== phone) continue
        peers.add(String(chat.source_chat_id))
        matching.push(item)
      }
      if (peers.size === 1) found.push(...matching)
    })
    return found
  } catch { return [] }
}

const matchesPhoneChat = (chat, item, phone) =>
  String(chat.source_chat_id) === String(item.source_chat_id) && phoneForRadist(chat.phone || item.phone) === phone

const receivingBoundary = (source) =>
  Math.max(0, ...[source.receivingSince, source.historySince, source.switchedAt, source.rulesSince].filter(Boolean).map(Number))

async function createHistoryThread(scope, cfg, source, chat, clientId, eventId) {
  // Автоветка принимает и задержанные вебхуки с начала разрешённого приёма аккаунта.
  return (await Conversations.create({ ...scope, companyId: cfg.companyId, connectionId: source.id, kind: source.kind,
    accountId: source.accountId, sourceName: source.name, chatId: chat.chat_id, sourceChatId: String(chat.source_chat_id), clientId, eventId,
    clientName: String(chat.name || '').slice(0, 100), status: 'open', allowReply: true, selectedAt: new Date(receivingBoundary(source)), historySince: source.historySince || source.switchedAt,
  })).toObject()
}

// Запускается только после сохранения карточки, не при чтении страниц и списков.
export async function discoverRadistClientHistory(context, clientId, phones) {
  const tenantId = String(context.tenantId)
  const canWrite = async () => canUseRadist(context, await getUserTariffAccess(tenantId))
  if (!(await canWrite())) return
  const cfg = await configs().findOne({ _id: tenantId })
  const custom = await directSettings(tenantId)
  const sources = (cfg?.sources || []).filter((s) => historyEnabled(s) && canReadSource(custom, s))
  const kinds = [...new Set(sources.map((s) => s.kind))]
  if (!kinds.length) return
  const bound = await boundThreads(cfg, clientId, sources), checks = new Map()
  for (const phone of phones) {
    for (const item of await lookupPhone(cfg, clientId, phone, kinds, checks, sources)) {
      const source = sourceFor(cfg, item.connection_id)
      const key = threadKey(cfg.companyId, source.id, item.chat_id)
      try {
        await discoverCandidate(context, cfg, String(clientId), {
          key, connectionId: source.id, chatId: item.chat_id, phones: [{ item, phone }], checks,
          initialThread: bound.find((t) => t.threadKey === key),
        }, true)
      } catch { /* Сохранение карточки уже завершено. */ }
    }
  }
}

const discoveries = new Map()
const maxThreads = 20
const maxIdLookups = 12
const historyEnabled = (source) => source?.active && source.rules?.history === true && radistLabel(source.kind)
const canReadSource = (custom, source) => source.switchedAt || !directConflict(custom, source)

async function forEachCandidate(items, work) {
  let index = 0
  await Promise.all(items.slice(0, 4).map(async () => {
    while (index < items.length) {
      try { await work(items[index++]) } catch { /* Сбой одного внешнего диалога не останавливает остальные. */ }
    }
  }))
}

async function boundThreads(cfg, clientId, sources) {
  const bound = await Conversations.find({ tenantId: cfg._id, companyId: cfg.companyId, clientId,
    status: 'open', connectionId: { $in: sources.map((s) => s.id) },
  }).select('threadKey connectionId chatId sourceChatId selectedAt clientId eventId clientName sourceName lastMessageAt lastMessageText lastIncomingAt unreadCount allowReply autoLead leadSince historySince historyExhausted readStateReady')
    .sort({ lastMessageAt: -1, _id: -1 }).limit(maxThreads).lean()
  await forEachCandidate(bound, async (thread) => { thread.messagesView = await messagesView(cfg._id, thread) })
  return bound
}

// Окно читает последние 500 сообщений. Ещё одна запись отражает границу страницы.
// Только идентификатор и изменяемые поля, индексный порядок и жёсткий предел; обе сверки вне блокировок.
async function messagesView(tenantId, thread) {
  if (!thread) return '[]'
  return JSON.stringify(await Messages.find({ tenantId, conversationId: thread._id })
    .select('_id status unread')
    .sort({ sentAt: -1, _id: -1 }).limit(501).lean())
}

async function findCandidates(cfg, client, sources) {
  const candidates = new Map()
  const bound = await boundThreads(cfg, client._id, sources), checks = new Map()
  const remember = (connectionId, chatId) => {
    const key = threadKey(cfg.companyId, connectionId, chatId)
    if (!candidates.has(key)) candidates.set(key, { key, connectionId, chatId, phones: [], checks,
      initialThread: bound.find((t) => t.threadKey === key),
    })
    return candidates.get(key)
  }
  for (const row of bound) remember(row.connectionId, row.chatId)
  const boundKeys = new Set(candidates.keys())

  const byId = sources.flatMap((source) => {
    const peer = stableRadistId(client, source.kind)
    return peer && !bound.some((t) => t.connectionId === source.id && t.sourceChatId === peer) ? [{ source, peer }] : []
  }).slice(0, maxIdLookups)
  const kinds = [...new Set(sources.map((s) => s.kind))]
  const byPhone = new Map()
  for (const kind of kinds) for (const phone of clientPhoneOptions(client, kind)) {
    if (!byPhone.has(phone)) byPhone.set(phone, [])
    byPhone.get(phone).push(kind)
  }
  const sourceIds = new Set(sources.map((s) => s.id))
  await Promise.all([
    forEachCandidate(byId, async ({ source, peer }) => {
      const item = await api(cfg, `messaging/chats/by_source/?${new URLSearchParams({ connection_id: source.id, source_chat_id: peer })}`)
      if (item?.connection_id === source.id && String(item.source_chat_id) === peer && item.is_group === false &&
        !item.blacklist_item_id && positive(item.chat_id))
        remember(source.id, item.chat_id).peer = peer
    }),
    (async () => {
      for (const [phone, eligibleKinds] of byPhone) {
        for (const item of await lookupPhone(cfg, client._id, phone, eligibleKinds, checks, sources)) {
          if (sourceIds.has(item.connection_id) && item.is_group !== true)
            remember(item.connection_id, item.chat_id).phones.push({ item, phone })
        }
      }
    })(),
  ])
  // У уже связанных и новых диалогов отдельные ограниченные места.
  return [...boundKeys].map((key) => candidates.get(key)).concat(
    [...candidates.values()].filter((item) => !boundKeys.has(item.key)).slice(0, maxThreads))
}

// Не сравниваем updatedAt: повторная сверка счётчиков меняет его даже без изменений ленты.
const threadView = (thread) => JSON.stringify(thread && [thread._id, thread.clientId, thread.eventId,
  thread.clientName, thread.sourceName, thread.lastMessageAt, thread.lastMessageText, thread.lastIncomingAt,
  thread.unreadCount, thread.allowReply, thread.autoLead, thread.leadSince, thread.historySince])

const sameSelection = (before, current, source) => before
  ? current && String(current._id) === String(before._id) &&
    String(current.clientId || '') === String(before.clientId || '') &&
    Number(current.selectedAt || 0) === Number(before.selectedAt || 0)
  : !current || (Number(current.selectedAt || 0) === receivingBoundary(source) &&
    (!current.clientId || current.bindDraftVersion === undefined))

async function discoverCandidate(context, cfg, clientId, candidate, linkEvent = false) {
  const tenantId = String(context.tenantId)
  const clientScope = { tenantId, _id: clientId, archive: { $ne: true } }
  const canWrite = async () => canUseRadist(context, await getUserTariffAccess(tenantId))
  let changed = false
  const { connectionId, chatId, key } = candidate
  const scope = { tenantId, threadKey: key }
  const original = sourceFor(cfg, connectionId)
  const state = async () => {
    const fresh = await configs().findOne({ _id: tenantId, companyId: cfg.companyId })
    const source = sourceFor(fresh, connectionId)
    if (!historyEnabled(source) || source.kind !== original.kind || source.digest !== original.digest ||
      source.accountId !== original.accountId || fresh.credentials !== cfg.credentials ||
      ['receivingSince', 'rulesSince', 'historySince', 'switchedAt'].some((field) => Number(source[field] || 0) !== Number(original[field] || 0)) ||
      !canReadSource(await directSettings(tenantId), source)) return null
    const thread = await Conversations.findOne(scope).lean()
    if (thread && (thread.status !== 'open' || (thread.clientId ? String(thread.clientId) !== clientId : thread.needsManualClient))) return null
    if (!sameSelection(candidate.initialThread, thread, source)) return null
    const currentClient = await Clients.findOne(clientScope).lean()
    return currentClient && { fresh, source, thread, currentClient }
  }
  const peerFor = async ({ fresh, source, thread, currentClient }, chat) => {
    if (chat.blacklist_item_id) return null
    if (thread && (thread.companyId !== cfg.companyId || thread.kind !== source.kind || thread.connectionId !== source.id ||
      thread.chatId !== chatId || thread.sourceChatId !== String(chat.source_chat_id) || (thread.accountId && thread.accountId !== source.accountId))) return null
    const stable = candidate.peer && candidate.peer === String(chat.source_chat_id) && candidate.peer === stableRadistId(currentClient, source.kind)
    let phone = ''
    if (!thread?.clientId || linkEvent) {
      const options = clientPhoneOptions(currentClient, source.kind)
      for (const match of candidate.phones) if (options.includes(match.phone) && matchesPhoneChat(chat, match.item, match.phone) &&
        await uniquelyMatches(tenantId, clientId, match.phone, source.kind)) {
        phone = match.phone
        break
      }
      if (!phone && !stable) return null
    }
    const peer = await resolveRadistPeer(fresh, source, phone ? { ...chat, phone } : chat)
    return !peer.excluded && !peer.conflict && String(peer.clientId) === clientId ? peer : null
  }
  const before = await state()
  if (!before || !(await canWrite())) return
  let chat
  try {
    chat = await checkedChat(before.fresh, before.source, chatId, candidate.checks)
  } catch (error) {
    // Отказ внешнего чтения запрещает импорт, но не скрывает местный вебхук.
    // Явно отвергнутый чат и новые/перевыбранные ветки сюда не допускаются.
    if (error.status === 409 || !candidate.initialThread || !before.thread?.clientId) return false
    const after = await state()
    if (!after?.thread || !(await canWrite()) || !sameSelection(before.thread, after.thread, after.source) ||
      after.thread.sourceChatId !== before.thread.sourceChatId ||
      !(await peerFor(after, { chat_id: chatId, source_chat_id: before.thread.sourceChatId }))) return false
    return candidate.initialThread.messagesView !== await messagesView(tenantId, after.thread)
  }
  if (!(await peerFor(before, chat))) return
  try {
    await syncRecent(before.fresh, before.source, { chatId, status: 'open' }, { commitVerified: (write) =>
    withThread(tenantId, 'radist-admin', 'config', () => withThread(tenantId, 'radist', key, async () => {
      const current = await state()
      if (!current) return
      // Новая ветка вебхука использует границу аккаунта; явный ручной выбор не подменяем.
      if (!sameSelection(before.thread, current.thread, current.source)) return
      const peer = await peerFor(current, chat)
      if (!peer || !(await canWrite())) return
      let { thread } = current
      if (!thread) {
        thread = await createHistoryThread(scope, current.fresh, current.source, chat, clientId, peer.eventId)
        changed = true
      } else if (!thread.clientId) {
        const linked = await Conversations.updateOne({ ...scope, _id: thread._id, status: 'open', clientId: null,
          needsManualClient: { $ne: true },
        }, { $set: { clientId } })
        if (!linked.modifiedCount) return
        thread.clientId = clientId
        changed = true
        if (linkEvent && thread.eventId)
          await Events.updateOne({ tenantId, _id: thread.eventId, clientId: null, status: 'draft' }, { $set: { clientId }, $inc: { syncVersion: 1 } })
      }
      const result = await write(current.source, thread)
      if (result.added || result.changed) changed = true
    })),
    })
  } catch { /* Успешный вебхук мог изменить ленту даже при отказе чтения истории. */ }
  const after = await state()
  if (!after || !(await canWrite()) || !(await peerFor(after, chat))) return changed
  return changed || threadView(candidate.initialThread) !== threadView(after.thread) ||
    (candidate.initialThread?.messagesView || '[]') !== await messagesView(tenantId, after.thread)
}

async function discoverMessenger(context, clientId) {
  const tenantId = String(context.tenantId)
  const canWrite = async () => canUseRadist(context, await getUserTariffAccess(tenantId))
  if (!(await canWrite())) throw problem('Нет доступа', 403)
  const client = await Clients.findOne({ tenantId, _id: clientId, archive: { $ne: true } }).lean()
  if (!client) throw problem('Клиент не найден.', 404)
  const cfg = await configs().findOne({ _id: tenantId })
  const custom = await directSettings(tenantId)
  const sources = (cfg?.sources || []).filter((s) => historyEnabled(s) && canReadSource(custom, s))
  if (!sources.length) return { changed: false }
  let changed = false
  await forEachCandidate(await findCandidates(cfg, client, sources), async (candidate) => {
    if (await discoverCandidate(context, cfg, clientId, candidate)) changed = true
  })
  if (!(await canWrite())) throw problem('Нет доступа', 403)
  return { changed }
}

export function discoverRadistMessenger(context, id) {
  if (typeof id !== 'string' || !mongoose.isObjectIdOrHexString(id)) throw problem('Выберите клиента.')
  const clientId = id.toLowerCase(), key = JSON.stringify([String(context.tenantId), clientId])
  if (!discoveries.has(key)) discoveries.set(key, discoverMessenger(context, clientId).finally(() => discoveries.delete(key)))
  return discoveries.get(key)
}

export const newRadistPhones = (current, previous = {}) => {
  const before = radistPhoneSlots(previous)
  return [...new Set(Object.entries(radistPhoneSlots(current))
    .filter(([slot, phone]) => phone && phone !== before[slot]).map(([, phone]) => phone))]
}
