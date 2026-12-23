import { createHash } from 'node:crypto'
import Conversations from '@models/RadistConversations'
import Messages from '@models/RadistMessages'
import MaxReplyMarks from '@models/RadistMaxReplyMarks'
import Clients from '@models/Clients'
import Events from '@models/Events'
import { radistLabel, hasRadistAccess } from '@helpers/radistAccess'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { createPublicLeadDraftEvent } from '@server/publicLeadService'
import { refreshUnread, unreadIncoming, withThread } from '@server/messengerState'
import { sendPushToTenant } from '@server/pushNotifications'
import { phoneForRadist, resolveRadistPeer, verifyRadistPhonePeer } from './radistContacts'
import { enrichRadistPhoto, radistPhotoFields, radistPhotoPlaceholder } from './radistPhotos'
import { replyAllowed } from './radistRules'
import { directConflict, directSettings } from './radistRouting'
import {
  api,
  configs,
  hookDigest,
  hookEvents,
  positive,
  problem,
  sourceFor,
  verifyChat,
} from './radistApi'

const currentRadistAccess = async (tenantId) => {
  const access = await getUserTariffAccess(tenantId)
  return hasRadistAccess(access?.user, access, tenantId) ? access : null
}

export const threadKey = (company, source, chat) =>
  JSON.stringify([company, source, chat])

export const radistClientId = (tenantId, ...operation) =>
  createHash('sha256').update(JSON.stringify(['radist-client', String(tenantId), ...operation])).digest('hex').slice(0, 24)

export const radistChatClientId = (tenantId, key, source, chat) =>
  radistClientId(tenantId, 'chat', key, source.kind, source.accountId || '', String(chat.source_chat_id))

// Повтор после ошибки сохранения ветки использует ту же карточку, не меняя её поля.
export async function ensureRadistClient(tenantId, _id, fields) {
  const scope = { tenantId, _id }
  const existing = await Clients.findOne(scope).select('_id archive').lean()
  if (existing) return existing.archive ? null : existing._id
  try {
    return (await Clients.create({ ...fields, ...scope }))._id
  } catch (error) {
    if (error.code !== 11000) throw error
    const saved = await Clients.findOne(scope).select('_id archive').lean()
    if (!saved) throw error
    return saved.archive ? null : saved._id
  }
}

export const radistDraftFilter = (thread) => ({
  tenantId: thread.tenantId,
  'clientData.lead.radistThread': String(thread._id),
})

const delivery = {
  'messages.delivery.read': 'read',
  'messages.delivery.delivered': 'delivered',
  'messages.delivery.error': 'failed',
}
const levels = ['sent', 'failed', 'delivered', 'read']
const statusOf = (m) =>
  m.read_at
    ? 'read'
    : m.delivered_at
      ? 'delivered'
      : m.error_at || m.error_type
        ? 'failed'
        : 'sent'
const chatMessageTypes = ['text', 'image', 'voice', 'audio', 'file', 'video']
const hasSentTime = (m) => typeof m.created_at === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?(?:Z|[+-]\d\d:\d\d)$/.test(m.created_at)
const isMaxReply = (source, m) => source.kind === 'max_personal' && m.direction === 'outbound' &&
  !m.error_at && !m.error_type && hasSentTime(m) && chatMessageTypes.includes(m.message_type)
const latestTime = (...dates) => Math.max(0, ...dates.filter(Boolean).map(Number))
const sourceReceiveSince = (source) => latestTime(source.receivingSince, source.historySince, source.switchedAt, source.rulesSince)
const keepsUnknownHistory = (rules) => rules?.history === true && (rules.keepUnknown || rules.autoClient || rules.autoLead)
const hash = (fields) => createHash('sha256').update(JSON.stringify(fields)).digest('hex')
const markExpiry = () => new Date(Date.now() + 24 * 60 * 60 * 1000)
const maxScope = (cfg, source, chat, thread) => hash([
  String(cfg._id), cfg.companyId, cfg.credentials, source.kind, source.id, source.accountId, source.digest, source.hookId,
  source.receivingSince, source.historySince, source.switchedAt, source.rulesSince, chat.chat_id, String(chat.source_chat_id),
  thread && [String(thread._id), String(thread.clientId || ''), thread.selectedAt, thread.historySince],
])
const liveMark = (tenantId) => ({ tenantId, expiresAt: { $gt: new Date() } })

async function rememberUnknownMaxReply(cfg, source, chat, sentAt) {
  const filter = { tenantId: cfg._id, _id: maxScope(cfg, source, chat) }
  const current = await MaxReplyMarks.findOne(filter).select('sentAt').lean()
  if (!current || sentAt > current.sentAt)
    await MaxReplyMarks.updateOne(filter, { $set: { sentAt, expiresAt: markExpiry() } }, { upsert: true })
}

// Время последнего подтверждённого ответа, не время вебхука/запроса и не квитанция клиента.
// Вызывается под блокировкой ветки после сохранения и проверки исходящего.
async function acknowledgeMaxReply(thread, scope, saved) {
  if (saved?.direction !== 'outgoing' || saved.status === 'failed') return false
  const { tenantId, _id } = thread
  const sentAt = thread.maxAnsweredScope === scope && thread.maxAnsweredAt > saved.sentAt ? thread.maxAnsweredAt : saved.sentAt
  const current = await Conversations.updateOne(
    { tenantId, _id, kind: 'max_personal', status: 'open' },
    { $set: { maxAnsweredAt: sentAt, maxAnsweredScope: scope } },
    { timestamps: false }
  )
  if (!current.matchedCount) return false
  await Messages.updateMany(
    { ...unreadIncoming(thread), sentAt: { $lt: sentAt } },
    { $set: { unread: false } },
    { timestamps: false }
  )
  return true
}

const textOf = (m) => {
  if (m.message_type === 'image') return radistPhotoPlaceholder
  const type = {
    voice: 'Голосовое сообщение',
    audio: 'Аудио',
    file: 'Файл',
    video: 'Видео',
  }[m.message_type]
  return (
    (typeof m.text?.text === 'string' && m.text.text.trim().slice(0, 16000)) ||
    `[${type || 'Вложение'}]`
  )
}
const validId = (value) =>
  typeof value === 'string' && value.length > 0 && value.length <= 128
const scopeFor = (thread, messageId) => ({
  tenantId: thread.tenantId,
  conversationId: thread._id,
  messageId,
})
async function advance(thread, id, status) {
  if (!validId(id)) return false
  const result = await Messages.updateOne(
    {
      ...scopeFor(thread, id),
      direction: 'outgoing',
      status: { $in: levels.slice(0, levels.indexOf(status)) },
    },
    { $set: { status } }
  )
  return result.modifiedCount > 0
}
// Не копируем переписку, контакты, внешние ID и вложения в заявки или журнал действий.
async function ensureDraft(thread) {
  const { tenantId, clientId, _id } = thread
  const reference = String(_id)
  const name = radistLabel(thread.kind) + ' · личный аккаунт'
  const draft =
    (await Events.findOne(radistDraftFilter(thread))
      .select('_id')
      .lean()) ||
    (await createPublicLeadDraftEvent({
      tenantId,
      clientId,
      normalizedData: {
        source: 'radist',
        radistThread: reference,
        comment: 'Новое обращение. Переписка в чате клиента.',
      },
      rawPayload: {},
      historyUserId: 'radist-webhook',
      apiKeyData: { id: 'radist', name },
    }))
  await Conversations.updateOne(
    { _id, tenantId },
    { $set: { eventId: draft._id, autoLead: false } }
  )
  thread.eventId = draft._id
}

// Только внутри блокировки диалога. Внешний ключ — message_id, не source_message_id.
async function save(thread, m, { live = false, beforeArrival, photos = false, answeredAt } = {}) {
  if (!validId(m?.message_id) || !['inbound', 'outbound'].includes(m.direction))
    return null
  const sentAt = new Date(m.created_at)
  if (!Number.isFinite(sentAt.getTime()) ||
      (thread.historySince && sentAt < thread.historySince)) return null
  const incoming = m.direction === 'inbound'
  const scope = scopeFor(thread, m.message_id),
    text = textOf(m)
  const status = incoming ? 'received' : statusOf(m)
  const photo = photos ? radistPhotoFields(m, thread) : {}
  const { value: row, lastErrorObject } = await Messages.findOneAndUpdate(
    scope,
    {
      $setOnInsert: {
        ...scope,
        kind: thread.kind,
        direction: incoming ? 'incoming' : 'outgoing',
        text,
        isPhoto: m.message_type === 'image',
        ...photo,
        sentAt,
        status,
        unread: false,
        liveReceived: false,
      },
    },
    { upsert: true, returnDocument: 'after', timestamps: false, includeResultMetadata: true }
  ).lean()
  // Один внешний ID не позволяет изменить направление или дату уже записанного сообщения.
  if (!row || row.direction !== (incoming ? 'incoming' : 'outgoing') ||
      row.sentAt.getTime() !== sentAt.getTime()) return null
  const inserted = !lastErrorObject.updatedExisting
  const enriched = !inserted && await enrichRadistPhoto(scope, row, photo)
  let arrived = false
  if (incoming && live && row.liveReceived === false) {
    // Черновик повторяем до отметки приёма: сбой сохранения ссылки не теряет автозаявку.
    await beforeArrival?.()
    const unread = !answeredAt || sentAt.getTime() >= answeredAt
    const claimed = await Messages.updateOne(
      { ...scope, direction: 'incoming', sentAt, liveReceived: false },
      { $set: { liveReceived: true, unread } },
      { timestamps: false }
    )
    arrived = claimed.modifiedCount > 0
    if (arrived) Object.assign(row, { liveReceived: true, unread })
  }
  const advanced = !incoming && await advance(thread, m.message_id, status)
  if (advanced) row.status = status
  const filter = { tenantId: thread.tenantId, _id: thread._id }
  if (incoming)
    await Conversations.updateOne(filter, { $max: { lastIncomingAt: sentAt } })
  await Conversations.updateOne(
    {
      ...filter,
      $or: [{ lastMessageAt: null }, { lastMessageAt: { $lte: sentAt } }],
    },
    { $set: { lastMessageAt: sentAt, lastMessageText: row.text } }
  )
  return { ...row, inserted, arrived, changed: inserted || advanced || enriched }
}

const activeThread = async (tenantId, key, source) => {
  const thread = await Conversations.findOne({
    tenantId,
    threadKey: key,
    kind: source.kind,
    status: 'open',
  }).lean()
  if (!thread || !(await Clients.exists({ tenantId, _id: thread.clientId, archive: { $ne: true } })))
    return null
  return thread
}
async function openIncoming(cfg, source, chat, key, receiveSince, peer) {
  const tenantId = cfg._id
  const rules = source.rules
  if (!rules || (!peer.clientId && !rules.autoClient && !rules.autoLead && !rules.keepUnknown)) return null
  const name = String(chat.name || 'Без имени').trim().slice(0, 100)
  const clientId = peer.clientId || (!peer.needsManualClient && rules.autoClient
    ? await ensureRadistClient(tenantId, radistChatClientId(tenantId, key, source, chat), {
      firstName: name,
      ...(peer.phone ? { phone: Number(peer.phone.slice(1)) } : {}),
    }) : null)
  if (!clientId && rules.autoClient && !rules.autoLead && !rules.keepUnknown) return null
  return (await Conversations.create({
    tenantId, threadKey: key, companyId: cfg.companyId, connectionId: source.id,
    kind: source.kind, accountId: source.accountId, sourceName: source.name, chatId: chat.chat_id,
    sourceChatId: String(chat.source_chat_id), clientName: name, clientId, eventId: peer.eventId,
    needsManualClient: peer.needsManualClient,
    status: 'open', allowReply: true, selectedAt: receiveSince, historySince: source.historySince || source.switchedAt,
  })).toObject()
}

export async function receiveRadist(secret, body) {
  const digest = hookDigest(secret)
  const cfg = await configs().findOne(
    { 'sources.digest': digest }
  )
  if (!cfg) throw problem('Нет доступа', 401)
  const event = body?.event,
    type = body?.event_type
  const source = sourceFor(cfg, event?.connection_id)
  if (
    !source?.active ||
    source.digest !== digest ||
    cfg.companyId !== body?.company_id ||
    !hookEvents.includes(type)
  )
    return
  // Внешний event.chat_id — номер диалога Радиста. Вложенный message.chat_id — ID мессенджера.
  if (!['string', 'number'].includes(typeof event.chat_id)) return
  const chatId = Number(event.chat_id)
  if (
    !positive(chatId) ||
    String(chatId) !== String(event.chat_id) ||
    event.chat?.is_group ||
    (event.chat?.id != null && Number(event.chat.id) !== chatId)
  )
    return
  const tenantId = cfg._id,
    key = threadKey(cfg.companyId, source.id, chatId)
  if (
    !source.rules && !(await Conversations.exists({ tenantId, threadKey: key, status: 'open' }))
  )
    return
  const access = await getUserTariffAccess(tenantId)
  if (!hasRadistAccess(access?.user, access, tenantId)) return
  let phoneProof
  // Новое исходящее связываем по номеру только после внешней проверки до блокировки.
  // Прежний приём входящих остальных каналов и события доставки не расширяем.
  const firstPhoneOutbound = type === 'messages.create' && source.rules?.history === true &&
    ['telegram', 'vk_direct', 'whatsapp', 'avito'].includes(source.kind) &&
    event.message?.direction === 'outbound' && validId(event.message.message_id) &&
    (event.message_id == null || event.message_id === event.message.message_id) &&
    typeof event.message.created_at === 'string' &&
    Number.isFinite(Date.parse(event.message.created_at)) &&
    Date.parse(event.message.created_at) >= Math.max(0, ...[
      source.receivingSince, source.historySince, source.switchedAt, source.rulesSince,
    ].filter(Boolean).map(Number)) && event.message.author?.actor?.type !== 'integration' &&
    !(await Conversations.exists({ tenantId, threadKey: key }))
  if (type === 'messages.create' && source.rules && (source.kind === 'max_personal' || firstPhoneOutbound)) {
    const chat = await verifyChat(cfg, source, chatId).catch((error) => {
      if (error.status === 409) return null
      throw error
    })
    if (!chat || chat.blacklist_item_id) return
    const peer = await resolveRadistPeer(cfg, source, chat, { requirePhoneCheck: true })
    if (peer.phoneCheckRequired) {
      if (!(await verifyRadistPhonePeer(cfg, source, chat))) return
      phoneProof = { peer: String(chat.source_chat_id), phone: phoneForRadist(chat.phone) }
    }
  }
  await withThread(tenantId, 'radist-admin', 'config', () => withThread(tenantId, 'radist', key, async () => {
    const fresh = await configs().findOne({ _id: tenantId, companyId: cfg.companyId })
    const source = sourceFor(fresh, event.connection_id)
    if (!source?.active || source.digest !== digest) return
    const currentAccess = await currentRadistAccess(tenantId)
    if (!currentAccess) return
    let thread = await Conversations.findOne({ tenantId, threadKey: key }).lean()
    if (thread && (thread.status !== 'open' || thread.kind !== source.kind)) return
    if (!source.rules && (!thread || !(await Clients.exists({ tenantId, _id: thread.clientId })))) return
    if (type !== 'messages.create')
      return thread && advance(thread, event.message_id, delivery[type])
    const m = event.message
    if (
      !validId(m?.message_id) ||
      (event.message_id != null && event.message_id !== m.message_id) ||
      !['inbound', 'outbound'].includes(m.direction)
    )
      return
    const time = Date.parse(m.created_at)
    // Сравниваем с началом разрешённого приёма, а не с первым доставленным сообщением.
    const receiveSince = latestTime(
      source.receivingSince, source.historySince, source.switchedAt, thread?.historySince,
      thread ? thread.selectedAt : source.rulesSince,
    )
    if (!Number.isFinite(time) || time < receiveSince) return
    const firstOutbound = !thread && m.direction === 'outbound'
    if (firstOutbound && (source.rules?.history !== true || typeof m.created_at !== 'string' ||
        m.author?.actor?.type === 'integration')) return
    const matchingConnection = event.chat?.connection_id == null || event.chat.connection_id === source.id
    const maxReply = matchingConnection && isMaxReply(source, m)
    const nativeMaxReply = maxReply && m.author == null
    let needsManualClient = false, answeredAt, replyScope, confirmation
    if (source.rules || source.accountId || source.kind === 'max_personal') {
      if (!source.switchedAt && directConflict(await directSettings(tenantId), source)) return
      const chat = await verifyChat(fresh, source, chatId, thread).catch((error) => {
        if (error.status === 409) return null
        throw error
      })
      if (!chat || (m.chat_id != null && ![String(chatId), String(chat.source_chat_id)].includes(String(m.chat_id)))) return
      if (chat.blacklist_item_id) return
      if (source.rules) {
        const checked = await resolveRadistPeer(fresh, source, chat, {
          requirePhoneCheck: source.kind === 'max_personal' || firstOutbound,
        })
        if (checked.phoneCheckRequired && (!phoneProof || phoneProof.peer !== String(chat.source_chat_id) ||
            phoneProof.phone !== phoneForRadist(chat.phone) || fresh.credentials !== cfg.credentials ||
            source.digest !== sourceFor(cfg, source.id)?.digest)) return
        const peer = checked.phoneCheckRequired ? await resolveRadistPeer(fresh, source, chat) : checked
        needsManualClient = peer.needsManualClient === true
        if (peer.excluded || (peer.conflict && (!needsManualClient || m.direction !== 'inbound' ||
          source.rules.preset !== 'work' || source.rules.keepUnknown !== true))) return
        // Исходящее открывает только ветку уже известного клиента, без правил автосоздания.
        if (firstOutbound && (needsManualClient || !peer.clientId ||
            !(await Clients.exists({ tenantId, _id: peer.clientId, archive: { $ne: true } })))) {
          if (nativeMaxReply && !peer.clientId && keepsUnknownHistory(source.rules))
            await rememberUnknownMaxReply(fresh, source, chat, new Date(time))
          return
        }
        if (!thread)
          thread = await openIncoming(fresh, source, chat, key, receiveSince ? new Date(receiveSince) : undefined, peer)
        else if (needsManualClient && !thread.needsManualClient)
          await Conversations.updateOne({ tenantId, _id: thread._id, clientId: null, status: 'open' }, { $set: { needsManualClient: true } })
      }
      if (thread && source.kind === 'max_personal') {
        replyScope = maxScope(fresh, source, chat, thread)
        if (m.direction === 'inbound') {
          let earlyAnswerAt
          if (keepsUnknownHistory(source.rules) && Number(thread.selectedAt || 0) === sourceReceiveSince(source)) {
            const mark = await MaxReplyMarks.findOne({ ...liveMark(tenantId), _id: maxScope(fresh, source, chat) }).select('sentAt').lean()
            earlyAnswerAt = mark?.sentAt
          }
          answeredAt = latestTime(earlyAnswerAt, thread.maxAnsweredScope === replyScope && thread.maxAnsweredAt)
        }
        // Эхо может повторить локальное применение только уже записанного подтверждения API.
        if (maxReply && m.author?.actor?.type === 'integration' && replyAllowed(source, thread)) {
          confirmation = await MaxReplyMarks.findOne({ ...liveMark(tenantId), _id: hash([replyScope, m.message_id]) }).lean()
          if (confirmation && (confirmation.sentAt.getTime() !== time || m.message_type !== 'text')) return
          if (confirmation && !(await Clients.exists({ tenantId, _id: thread.clientId, archive: { $ne: true } }))) confirmation = null
        }
      }
    }
    if (!thread) return
    if (
      m.chat_id != null &&
      ![String(chatId), thread.sourceChatId].includes(String(m.chat_id))
    )
      return
    const accountLead = source.rules?.autoLead && (!source.rulesSince || time >= source.rulesSince.getTime())
    const chatLead = thread.autoLead && (!thread.leadSince || time >= thread.leadSince.getTime())
    const row = await save(thread, m, {
      live: true,
      photos: currentAccess.user.role === 'dev',
      answeredAt,
      beforeArrival: async () => {
        if ((accountLead || chatLead) && !needsManualClient && !thread.eventId)
          await ensureDraft(thread)
      },
    })
    if (nativeMaxReply || confirmation) await acknowledgeMaxReply(thread, replyScope, row)
    await refreshUnread(Conversations, Messages, thread)
    const audience = source.rules?.notify
    if (row?.arrived && row.unread &&
        (audience === 'all' || (audience === 'clients' && thread.clientId) || (audience === 'unknown' && !thread.clientId)) &&
        !(thread.clientId && await Clients.exists({ tenantId, _id: thread.clientId, messengerPushMuted: true })) &&
        (await currentRadistAccess(tenantId)) &&
        (await configs().findOne({ _id: tenantId, companyId: cfg.companyId, sources: { $elemMatch: { digest, active: true } } }, { projection: { _id: 1 } }))) {
      await sendPushToTenant({ tenantId, userId: tenantId, source: 'messenger_radist', payload: {
        title: 'Новое сообщение', body: 'Откройте переписку в Ведело',
        data: {
          url: thread.clientId ? `/cabinet/clients?openMessenger=${thread.clientId}` : '/cabinet/clients',
          ...(source.kind === 'max_personal' ? { type: 'vedelo_radist_max_message', radistMessageId: String(row._id) } : {}),
        },
      } }).catch(() => {})
    }
  }))
}

export async function syncRecent(cfg, source, thread, { older = false, commitVerified } = {}) {
  if (source.rules?.history === false || thread.status !== 'open' || (older && thread.historyExhausted)) return { hasMore: false, added: 0 }
  // При автопоиске чат уже сверили; commitVerified проверяет актуальность и берёт блокировку только на запись.
  if (!commitVerified) await verifyChat(cfg, source, thread.chatId, thread)
  const earliest = older && await Messages.findOne({ tenantId: thread.tenantId, conversationId: thread._id }).sort({ sentAt: 1, _id: 1 }).select('sentAt').lean()
  const until = earliest?.sentAt
  const rows = await api(
    cfg,
    `messaging/messages/?chat_id=${thread.chatId}&limit=20${until ? `&until=${encodeURIComponent(until.toISOString())}` : ''}`
  )
  if (!Array.isArray(rows))
    throw problem('Не удалось получить историю чата.', 502)
  const write = async (currentSource, currentThread) => {
    let added = 0, progressed = false, changed = false
    const page = rows.slice(0, 20)
    const photos = page.some((row) => row?.message_type === 'image') &&
      (await currentRadistAccess(currentThread.tenantId))?.user.role === 'dev'
    const boundary = currentSource.historySince || currentSource.switchedAt
    const since = boundary && (!currentThread.historySince || boundary > currentThread.historySince) ? boundary : currentThread.historySince
    for (const row of page.reverse()) {
      const time = Date.parse(row?.created_at)
      if (!Number.isFinite(time) || (until && time > until.getTime()) || (since && time < since.getTime())) continue
      if (
        row?.chat_id != null &&
        ![String(currentThread.chatId), currentThread.sourceChatId].includes(
          String(row.chat_id)
        )
      )
        continue
      const saved = await save(currentThread, row, { photos })
      if (saved?.inserted) added += 1
      if (saved?.changed) changed = true
      if (saved && (!until || time < until.getTime())) progressed = true
    }
    await refreshUnread(Conversations, Messages, currentThread)
    const hasMore = rows.length >= 20 && progressed
    if (older || currentThread.historyExhausted !== true)
      await Conversations.updateOne({ tenantId: currentThread.tenantId, _id: currentThread._id, status: 'open' }, { $set: { historyExhausted: !hasMore } })
    return { hasMore, added, ...(commitVerified ? { changed } : {}) }
  }
  return commitVerified ? commitVerified(write) : write(source, thread)
}

export async function sendRadist(thread, text, options) {
  const tenantId = String(thread.tenantId)
  const send = () => withThread(tenantId, 'radist', thread.threadKey, async () => {
    const cfg = await configs().findOne({ _id: tenantId })
    const source = sourceFor(cfg, thread.connectionId)
    const current =
      source?.active && (await activeThread(tenantId, thread.threadKey, source))
    if (
      !replyAllowed(source, current) ||
      String(thread.clientId) !== String(current.clientId) ||
      String(current._id) !== String(thread._id)
    )
      throw problem(
        'Ответы отключены. Проверьте разрешения чата в Радисте.',
        403
      )
    return deliverRadist(cfg, source, current, text, options)
  })
  return thread.kind === 'max_personal' ? withThread(tenantId, 'radist-admin', 'config', send) : send()
}

async function saveConfirmedMaxReply(thread, scope, m) {
  const saved = await save(thread, m)
  if (await acknowledgeMaxReply(thread, scope, saved)) await refreshUnread(Conversations, Messages, thread)
  return saved
}

export async function deliverRadist(cfg, source, current, text, { operationId, replay = false } = {}) {
    const chat = await verifyChat(cfg, source, current.chatId, current)
    const tenantId = String(current.tenantId)
    if (!(await currentRadistAccess(tenantId)) ||
        (!source.switchedAt && directConflict(await directSettings(tenantId), source))) throw problem('Ответы отключены.', 403)
    const fresh = await configs().findOne({ _id: tenantId, companyId: cfg.companyId })
    const enabled = sourceFor(fresh, source.id)
    const thread = await activeThread(tenantId, current.threadKey, source)
    if (!replyAllowed(enabled, thread) || enabled.digest !== source.digest || fresh.credentials !== cfg.credentials ||
        String(thread._id) !== String(current._id) || String(thread.clientId) !== String(current.clientId))
      throw problem('Ответы отключены.', 403)
    const scope = enabled.kind === 'max_personal' && !chat.blacklist_item_id && maxScope(fresh, enabled, chat, thread)
    const operation = operationId && hash([operationId])
    if (replay) {
      const mark = scope && operation && await MaxReplyMarks.findOne({ ...liveMark(tenantId), scope, operationId: operation }).lean()
      if (!mark) throw new Error('send_unconfirmed')
      const created_at = mark.sentAt.toISOString()
      const saved = await saveConfirmedMaxReply(thread, scope, {
        message_id: mark.messageId, created_at, direction: 'outbound', message_type: 'text', text: { text },
        read_at: mark.status === 'read' ? created_at : undefined,
        delivered_at: mark.status === 'delivered' ? created_at : undefined,
      })
      if (saved?.status === 'failed') throw problem('Радист сообщил об ошибке отправки. Проверьте чат.', 409)
      return saved
    }
    let response
    try {
      response = await api(cfg, 'messaging/messages/', {
        method: 'POST',
        body: { chat_id: current.chatId, message_type: 'text', text: { text } },
      })
    } catch (error) {
      if ([403, 429].includes(error.status)) throw error
      throw new Error('send_unconfirmed')
    }
    const m = response?.message
    if (
      response?.chat?.id !== current.chatId ||
      response.chat.is_group ||
      m?.direction !== 'outbound' ||
      (m.chat_id != null && ![String(current.chatId), current.sourceChatId].includes(String(m.chat_id))) ||
      !validId(m?.message_id)
    )
      throw new Error('send_unconfirmed')
    // Успех провайдера сохраняем до записи исходящего и проекции непрочитанного.
    const sentAt = new Date(m.created_at)
    const confirmed = scope && (response.chat.connection_id == null || response.chat.connection_id === enabled.id) &&
      m.message_type === 'text' && isMaxReply(enabled, m) && Number.isFinite(sentAt.getTime()) &&
      (!thread.historySince || sentAt >= thread.historySince)
    if (confirmed) {
      await MaxReplyMarks.updateOne({ tenantId, _id: hash([scope, m.message_id]), ...(operation && { operationId: operation }) }, {
        $setOnInsert: { scope, messageId: m.message_id, sentAt, status: statusOf(m), expiresAt: markExpiry() },
      }, { upsert: true })
    }
    const saved = confirmed ? await saveConfirmedMaxReply(thread, scope, { ...m, text: { text } }) : await save(thread, m)
    if (saved?.status === 'failed')
      throw problem('Радист сообщил об ошибке отправки. Проверьте чат.', 409)
    return saved
}
