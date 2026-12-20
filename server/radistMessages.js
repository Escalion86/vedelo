import Conversations from '@models/RadistConversations'
import Messages from '@models/RadistMessages'
import Clients from '@models/Clients'
import Events from '@models/Events'
import { radistLabel, radistOwner } from '@helpers/radistAccess'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { createPublicLeadDraftEvent } from '@server/publicLeadService'
import { refreshUnread, withThread } from '@server/messengerState'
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

export const threadKey = (company, source, chat) =>
  JSON.stringify([company, source, chat])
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
const textOf = (m) => {
  const type = {
    image: 'Фото',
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
  if (!validId(id)) return
  await Messages.updateOne(
    {
      ...scopeFor(thread, id),
      direction: 'outgoing',
      status: { $in: levels.slice(0, levels.indexOf(status)) },
    },
    { $set: { status } }
  )
}
// Не копируем переписку, контакты, внешние ID и вложения в заявки или журнал действий.
async function ensureDraft(thread) {
  const { tenantId, clientId, _id } = thread
  const reference = String(_id)
  const name = radistLabel(thread.kind) + ' · личный аккаунт'
  const draft =
    (await Events.findOne({
      tenantId,
      clientId,
      'clientData.lead.radistThread': reference,
    })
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
async function save(thread, m, live = false) {
  if (!validId(m?.message_id) || !['inbound', 'outbound'].includes(m.direction))
    return null
  const sentAt = new Date(m.created_at)
  if (!Number.isFinite(sentAt.getTime())) return null
  const incoming = m.direction === 'inbound'
  const scope = scopeFor(thread, m.message_id),
    text = textOf(m)
  const status = incoming ? 'received' : statusOf(m)
  const row = await Messages.findOneAndUpdate(
    scope,
    {
      $setOnInsert: {
        ...scope,
        kind: thread.kind,
        direction: incoming ? 'incoming' : 'outgoing',
        text,
        sentAt,
        status,
        unread: incoming && live,
      },
    },
    { upsert: true, returnDocument: 'after', timestamps: false }
  ).lean()
  if (!incoming) await advance(thread, m.message_id, status)
  const filter = { tenantId: thread.tenantId, _id: thread._id }
  if (incoming)
    await Conversations.updateOne(filter, { $max: { lastIncomingAt: sentAt } })
  await Conversations.updateOne(
    {
      ...filter,
      $or: [{ lastMessageAt: null }, { lastMessageAt: { $lte: sentAt } }],
    },
    { $set: { lastMessageAt: sentAt, lastMessageText: text } }
  )
  return row
}

const activeThread = async (tenantId, key, source) => {
  const thread = await Conversations.findOne({
    tenantId,
    threadKey: key,
    kind: source.kind,
    status: 'open',
  }).lean()
  if (!thread || !(await Clients.exists({ tenantId, _id: thread.clientId })))
    return null
  return thread
}
export async function receiveRadist(secret, body) {
  const digest = hookDigest(secret)
  const cfg = await configs().findOne(
    { 'sources.digest': digest },
    { projection: { credentials: 0 } }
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
    !(await Conversations.exists({ tenantId, threadKey: key, status: 'open' }))
  )
    return
  const access = await getUserTariffAccess(tenantId)
  if (!radistOwner(access?.user, tenantId)) return
  await withThread(tenantId, 'radist', key, async () => {
    const thread = await activeThread(tenantId, key, source)
    if (
      !thread ||
      !(await configs().findOne(
        { _id: tenantId, sources: { $elemMatch: { digest, active: true } } },
        { projection: { _id: 1 } }
      ))
    )
      return
    if (type !== 'messages.create')
      return advance(thread, event.message_id, delivery[type])
    const m = event.message
    if (
      !validId(m?.message_id) ||
      !['inbound', 'outbound'].includes(m.direction)
    )
      return
    const time = Date.parse(m.created_at)
    if (!Number.isFinite(time) || time < thread.selectedAt.getTime() - 1000)
      return
    if (
      m.chat_id != null &&
      ![String(chatId), thread.sourceChatId].includes(String(m.chat_id))
    )
      return
    if (
      thread.autoLead &&
      !thread.eventId &&
      m.direction === 'inbound' &&
      time >= thread.leadSince?.getTime() - 1000 &&
      !(await Messages.exists(scopeFor(thread, m.message_id)))
    )
      await ensureDraft(thread)
    await save(thread, m, true)
    await refreshUnread(Conversations, Messages, thread)
  })
}

export async function syncRecent(cfg, source, thread) {
  await verifyChat(cfg, source, thread.chatId, thread)
  const rows = await api(
    cfg,
    `messaging/messages/?chat_id=${thread.chatId}&limit=20`
  )
  if (!Array.isArray(rows))
    throw problem('Не удалось получить историю чата.', 502)
  for (const row of rows.slice(0, 20).reverse()) {
    if (
      row?.chat_id != null &&
      ![String(thread.chatId), thread.sourceChatId].includes(
        String(row.chat_id)
      )
    )
      continue
    await save(thread, row)
  }
  await refreshUnread(Conversations, Messages, thread)
}

export async function sendRadist(thread, text) {
  const tenantId = String(thread.tenantId)
  return withThread(tenantId, 'radist', thread.threadKey, async () => {
    const cfg = await configs().findOne({ _id: tenantId })
    const source = sourceFor(cfg, thread.connectionId)
    const current =
      source?.active && (await activeThread(tenantId, thread.threadKey, source))
    if (
      !current?.allowReply ||
      String(thread.clientId) !== String(current.clientId) ||
      String(current._id) !== String(thread._id)
    )
      throw problem(
        'Ответы отключены. Проверьте разрешения чата в Радисте.',
        403
      )
    await verifyChat(cfg, source, current.chatId, current)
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
      !validId(m?.message_id)
    )
      throw new Error('send_unconfirmed')
    const saved = await save(current, m)
    if (saved?.status === 'failed')
      throw problem('Радист сообщил об ошибке отправки. Проверьте чат.', 409)
    return saved
  })
}
