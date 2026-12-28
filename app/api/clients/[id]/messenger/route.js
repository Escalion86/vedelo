import { canUseRadist, radistLabel } from '@helpers/radistAccess'
import { replyToThread, replyError } from '@server/messengerReply'
import { channelStore, channelsFor } from '@server/messengerChannels'
import { historyPage, parseBefore } from '@server/messengerHistory'
import { configs, sourceFor } from '@server/radistApi'
import { radistSourcesForClient } from '@server/radistContacts'
import { canUseRadistPhotos, isRadistPhoto, radistPhotoThreadSource } from '@server/radistPhotos'
import { replyAllowed, sourceLabel } from '@server/radistRules'
import { archivedDirect } from '@server/radistRouting'
import { acknowledge, validMessageIds } from '@server/messengerState'
import { acknowledgeAvito } from '@server/avitoReadReceipts'
import {
  isMessenger,
  messengerChannels,
  orderMessages,
} from '@helpers/messengerChannels'
import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import Calls from '@models/Calls'
import Clients from '@models/Clients'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import {
  getIntegrationAccessError,
  hasIntegrationAccess,
} from '@server/integrationAccess'
import { isTelegramReplyWindowOpen } from '@server/telegramBusiness'

const isObjectId = (value) =>
  Boolean(value && mongoose.Types.ObjectId.isValid(String(value)))

const isAvitoEvent = (provider, eventId) =>
  ['avito', 'radist'].includes(provider) && isObjectId(eventId)

const jsonError = (message, status = 400, code = 'messenger_error') =>
  NextResponse.json(
    { success: false, error: { code, type: 'messenger', message } },
    { status }
  )

const channelName = (provider, item, cfg) =>
  provider === 'radist'
    ? sourceLabel(radistLabel(item.kind), sourceFor(cfg, item.connectionId), cfg?.sources || [])
    : messengerChannels[provider].label

const normalizeConversation = (provider, conversation, cfg) => {
  const archived = archivedDirect(cfg?.sources, provider, conversation)
  const source = cfg?.companyId === conversation.companyId ? sourceFor(cfg, conversation.connectionId) : null
  return ({
  _id: String(conversation._id),
  provider,
  providerLabel: channelName(provider, conversation, cfg),
  ...(provider === 'radist' ? { itemTitle: conversation.clientName, kind: conversation.kind, source: conversation.connectionId,
    canLoadMore: Boolean(source?.active && source.rules?.history !== false && conversation.status === 'open' && !conversation.historyExhausted) } : {}),
  ...(archived ? { archived } : {}),
  clientId: conversation.clientId ? String(conversation.clientId) : '',
  ...(provider === 'avito'
    ? {
        itemTitle:
          conversation.avitoItemTitle ||
          (conversation.avitoItemId
            ? `Объявление №${conversation.avitoItemId}`
            : ''),
      }
    : {}),
  eventId: conversation.eventId ? String(conversation.eventId) : '',
  lastMessageText: conversation.lastMessageText || '',
  lastMessageAt: conversation.lastMessageAt || null,
  unreadCount: conversation.unreadCount || 0,
  canReply: !archived && (
    provider === 'radist'
      ? replyAllowed(source, conversation)
      : provider !== 'telegram' ||
        isTelegramReplyWindowOpen(conversation.lastIncomingAt)),
  replyWindowClosesAt:
    provider === 'telegram' && conversation.lastIncomingAt
      ? new Date(
          new Date(conversation.lastIncomingAt).getTime() + 24 * 60 * 60 * 1000
        )
      : null,
  })
}

const normalizeMessage = (provider, message, label, allowedPhotoClientId) => {
  const radist = provider === 'radist'
  const isPhoto = radist && isRadistPhoto(message)
  const photoClientId = isPhoto ? allowedPhotoClientId : null
  return {
    _id: String(message._id),
    conversationId: String(message.conversationId),
    provider,
    providerLabel: label || channelName(provider, message),
    direction: message.direction,
    unread: message.unread,
    text: (photoClientId && message.photoCaption) || message.text || '',
    ...(radist ? { isPhoto } : {}),
    attachments: radist
      ? photoClientId ? [{ photoUrl: `/api/clients/${photoClientId}/messenger/photos/${message._id}` }] : []
      : Array.isArray(message.attachments) ? message.attachments : [],
    sentAt: message.sentAt || message.createdAt || null,
    createdAt: message.createdAt || null,
    status: message.status || '',
  }
}

const formatCallMessageText = (call) => {
  const direction =
    call.direction === 'outgoing'
      ? 'Исходящий звонок'
      : call.direction === 'incoming'
        ? 'Входящий звонок'
        : 'Звонок'
  const parts = [direction]
  if (call.phone || call.normalizedPhone) {
    parts.push(`Номер: ${call.phone || call.normalizedPhone}`)
  }
  if (call.durationSec) parts.push(`Длительность: ${call.durationSec} сек.`)
  if (call.aiSummary) parts.push(`AI-резюме:\n${call.aiSummary}`)
  if (call.transcript) parts.push(`Transcript:\n${call.transcript}`)
  if (call.eventDecision === 'no_event') parts.push('Заявка из звонка не нужна')
  return parts.join('\n\n')
}

const normalizeCallConversation = ({ clientId, lastCall }) => ({
  _id: `novofon-${clientId}`,
  provider: 'novofon',
  providerLabel: 'Novofon',
  clientId: String(clientId || ''),
  eventId: '',
  lastMessageText: lastCall?.recordingUrl
    ? 'Запись звонка'
    : formatCallMessageText(lastCall),
  lastMessageAt: lastCall?.startedAt || lastCall?.createdAt || null,
  unreadCount: 0,
})

const normalizeCallMessage = (call, clientId) => ({
  _id: String(call._id),
  conversationId: `novofon-${clientId}`,
  provider: 'novofon',
  providerLabel: 'Novofon',
  direction: call.direction === 'outgoing' ? 'outgoing' : 'incoming',
  text: formatCallMessageText(call),
  attachments: call.recordingUrl
    ? [
        {
          audioUrl: call.recordingUrl,
          title: 'Запись звонка Novofon',
        },
      ]
    : [],
  sentAt: call.startedAt || call.createdAt || null,
  createdAt: call.createdAt || null,
  status: call.status || '',
})

const loadClientMessenger = async ({
  tenantId,
  clientId,
  access,
  radistAllowed,
  radistPhotos = false,
  summary = false,
  provider,
  before,
  eventId,
}) => {
  const [cfg, client] = await Promise.all([
    radistAllowed ? configs().findOne({ _id: String(tenantId) }, { projection: { sources: 1, companyId: 1 } }) : null,
    radistAllowed ? Clients.findOne({ tenantId, _id: clientId, archive: { $ne: true } }).lean() : null,
  ])
  const radistSources = radistAllowed && !eventId ? radistSourcesForClient(cfg, client) : []
  const channels = channelsFor(
    (integration) => hasIntegrationAccess(access, integration),
    radistAllowed
  ).filter((store) => !provider || store.provider === provider || (eventId && !before && provider === 'avito' && store.provider === 'radist'))
  const groups = await Promise.all(
    channels.map(async (store) => ({
      ...store,
      threads: await store.Conversations.find({
        tenantId,
        clientId,
        ...(eventId ? { eventId } : {}),
        ...(store.provider === 'radist'
          ? eventId ? { kind: 'avito', status: 'open' } : { status: { $ne: 'private' } }
          : {}),
      })
        .select(
          'clientId eventId lastMessageText lastMessageAt lastIncomingAt unreadCount avitoItemTitle avitoItemId avitoAccountId raw.payload.value.user_id raw.value.user_id businessConnectionId businessAccountUserId kind clientName status allowReply connectionId companyId historyExhausted threadKey chatId sourceChatId accountId'
        )
        .sort({ lastMessageAt: -1, _id: -1 })
        .lean(),
    }))
  )
  const calls =
    !provider && hasIntegrationAccess(access, 'telephony')
      ? await Calls.find({ tenantId, linkedClientId: clientId })
          .sort({ startedAt: -1, createdAt: -1 })
          .limit(100)
          .lean()
      : []
  const callConversation =
    calls.length > 0
      ? normalizeCallConversation({ clientId, lastCall: calls[0] })
      : null

  const conversations = [
    ...groups.flatMap((group) =>
      group.threads.map((item) => normalizeConversation(group.provider, item, cfg))
    ),
    callConversation,
  ]
    .filter(Boolean)
    .sort(
      (a, b) =>
        new Date(b.lastMessageAt || 0).getTime() -
        new Date(a.lastMessageAt || 0).getTime()
    )

  if (summary) {
    return {
      conversations,
      messages: [],
      radistSources,
      defaultConversationId: conversations[0]?._id || '',
      defaultProvider: conversations[0]?.provider || '',
    }
  }

  const pages = await Promise.all(
    groups.map(async ({ provider, Messages, threads }) => ({
      provider,
      ...(!threads.length
        ? { messages: [], before: null }
        : await historyPage(
            Messages,
            {
              tenantId,
              conversationId: { $in: threads.map((c) => c._id) },
            },
            500,
            before
          )),
    }))
  )
  const older = Object.fromEntries(
    pages.filter((p) => p.before).map((p) => [p.provider, p.before])
  )
  const labels = new Map(conversations.map((c) => [c._id, c.providerLabel]))
  const radistThreads = groups.find((group) => group.provider === 'radist')?.threads || []
  const photoThreads = new Set(radistPhotos && client
    ? radistThreads.filter((thread) => radistPhotoThreadSource(cfg, thread)).map((thread) => String(thread._id))
    : [])
  const messages = [
    ...pages.flatMap((page) =>
      page.messages.map((m) => {
        const id = String(m.conversationId)
        return normalizeMessage(page.provider, m, labels.get(id), photoThreads.has(id) ? clientId : null)
      })
    ),
    ...calls.map((item) => normalizeCallMessage(item, clientId)),
  ].sort(orderMessages)

  const lastIncoming = [...messages]
    .reverse()
    .find((item) => item.direction === 'incoming')
  const lastAny = messages[messages.length - 1]

  return {
    conversations,
    messages,
    radistSources,
    older,
    defaultConversationId:
      lastIncoming?.conversationId ||
      lastAny?.conversationId ||
      conversations[0]?._id ||
      '',
    defaultProvider:
      lastIncoming?.provider ||
      lastAny?.provider ||
      conversations[0]?.provider ||
      '',
  }
}

export const GET = async (req, { params }) => {
  const context = await getTenantContext()
  const { tenantId } = context
  if (!tenantId) return jsonError('Не авторизован', 401, 'unauthorized')

  const routeParams = await params
  const clientId = String(routeParams?.id || '').trim()
  if (!isObjectId(clientId))
    return jsonError('Некорректный ID клиента', 400, 'bad_id')

  const { searchParams } = new URL(req.url)
  const summary = searchParams.get('summary') === '1'
  const provider = searchParams.get('provider')
  const eventId = searchParams.get('eventId')
  if (eventId !== null && !isAvitoEvent(provider, eventId))
    return jsonError('Проверьте заявку Авито', 400, 'bad_event')
  let before
  try {
    before = parseBefore(searchParams.get('before'))
  } catch (error) {
    return jsonError(error.message, 400, 'bad_cursor')
  }
  if ((provider !== null && !isMessenger(provider)) || (before && !provider))
    return jsonError('Неизвестный канал', 400, 'bad_provider')

  await dbConnect()
  const access = await getUserTariffAccess(tenantId)
  const radistAllowed = canUseRadist(context, access)
  if (provider === 'radist' && !radistAllowed)
    return jsonError('Нет доступа', 403, 'forbidden')
  const data = await loadClientMessenger({
    radistAllowed,
    radistPhotos: canUseRadistPhotos(context, access),
    tenantId,
    clientId,
    access,
    summary,
    provider,
    before,
    eventId,
  })

  return NextResponse.json(
    { success: true, data },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } }
  )
}

export const PATCH = async (req, { params }) => {
  const context = await getTenantContext()
  const { tenantId } = context
  if (!tenantId) return jsonError('Не авторизован', 401, 'unauthorized')

  const routeParams = await params
  const clientId = String(routeParams?.id || '').trim()
  if (!isObjectId(clientId)) {
    return jsonError('Некорректный ID клиента', 400, 'bad_id')
  }

  await dbConnect()
  const access = await getUserTariffAccess(tenantId)
  const radistAllowed = canUseRadist(context, access)
  const body = await req.json().catch(() => null)
  // Старый клиент запрашивал всю переписку через пустой PATCH. Это только чтение.
  if (!body || !Object.keys(body).length) {
    const data = await loadClientMessenger({
      tenantId,
      clientId,
      access,
      radistAllowed,
    })
    return NextResponse.json({ success: true, data })
  }
  const { provider, conversationId, messageIds } = body
  if (
    typeof provider !== 'string' ||
    !isMessenger(provider) ||
    typeof conversationId !== 'string' ||
    !isObjectId(conversationId) ||
    !validMessageIds(messageIds)
  )
    return jsonError('Не указаны прочитанные сообщения', 400, 'bad_receipt')
  const eventId = new URL(req.url).searchParams.get('eventId')
  if (eventId !== null && !isAvitoEvent(provider, eventId))
    return jsonError('Проверьте заявку Авито', 400, 'bad_event')
  if (provider === 'radist' && !radistAllowed)
    return jsonError('Нет доступа', 403, 'forbidden')
  if (provider !== 'radist' && !hasIntegrationAccess(access, provider))
    return jsonError(
      getIntegrationAccessError(provider),
      403,
      'tariff_required'
    )
  const scope = {
    tenantId, clientId, _id: conversationId,
    ...(eventId ? { eventId } : {}),
    ...(provider === 'radist'
      ? eventId ? { kind: 'avito', status: 'open' } : { status: { $ne: 'private' } }
      : {}),
  }
  if (radistAllowed && ['telegram', 'avito'].includes(provider)) {
    const [thread, cfg] = await Promise.all([
      channelStore(provider).Conversations.findOne(scope).lean(),
      configs().findOne({ _id: String(tenantId) }, { projection: { sources: 1 } }),
    ])
    if (thread && archivedDirect(cfg?.sources, provider, thread)) return jsonError('Прямой канал в архиве.', 409, 'archived')
  }
  if (provider === 'avito') {
    const result = await acknowledgeAvito({ scope, messageIds })
    if (!result) return jsonError('Переписка не найдена', 404, 'not_found')
    const { conversation, ...receipt } = result
    return NextResponse.json({
      success: true,
      data: { provider, conversationId, unreadCount: conversation.unreadCount, ...receipt },
    })
  }
  const thread = await acknowledge({
    ...channelStore(provider),
    scope,
    messageIds,
  })
  if (!thread) return jsonError('Переписка не найдена', 404, 'not_found')
  return NextResponse.json({
    success: true,
    data: { provider, conversationId, unreadCount: thread.unreadCount },
  })
}

export const POST = async (req, { params }) => {
  const context = await getTenantContext()
  const { tenantId } = context
  if (!tenantId) return jsonError('Не авторизован', 401, 'unauthorized')

  const routeParams = await params
  const clientId = String(routeParams?.id || '').trim()
  if (!isObjectId(clientId))
    return jsonError('Некорректный ID клиента', 400, 'bad_id')

  const body = await req.json().catch(() => ({}))
  const provider = String(body?.provider || '')
    .trim()
    .toLowerCase()
  const conversationId = String(body?.conversationId || '').trim()
  const eventId = new URL(req.url).searchParams.get('eventId')
  if (eventId !== null && !isAvitoEvent(provider, eventId))
    return jsonError('Проверьте заявку Авито', 400, 'bad_event')
  const text = typeof body?.text === 'string' ? body.text.trim() : ''

  if (!isMessenger(provider)) {
    return jsonError('Выберите чат для ответа', 400, 'bad_provider')
  }
  if (!isObjectId(conversationId)) {
    return jsonError('Некорректный ID переписки', 400, 'bad_conversation_id')
  }
  if (!text) return jsonError('Введите текст сообщения', 400, 'empty_text')

  await dbConnect()
  const access = await getUserTariffAccess(tenantId)
  const radistAllowed = canUseRadist(context, access)
  if (provider === 'radist' && !radistAllowed)
    return jsonError('Нет доступа', 403, 'forbidden')
  if (provider !== 'radist' && !hasIntegrationAccess(access, provider)) {
    return jsonError(
      getIntegrationAccessError(provider),
      403,
      'tariff_required'
    )
  }

  try {
    if (eventId && provider === 'radist' && !(await channelStore('radist').Conversations.exists({
      tenantId, clientId, eventId, _id: conversationId, kind: 'avito', status: 'open',
    }))) return jsonError('Переписка не найдена', 404, 'not_found')
    const message = await replyToThread({
      radistAllowed,
      tenantId,
      clientId,
      provider,
      conversationId,
      text,
      eventId,
      requestId: req.headers?.get('Idempotency-Key'),
    })
    const data = await loadClientMessenger({
      radistAllowed,
      radistPhotos: canUseRadistPhotos(context, access),
      tenantId,
      clientId,
      access,
      eventId,
      provider: eventId ? 'avito' : null,
    })
    return NextResponse.json(
      { success: true, data: { ...data, sentMessageId: String(message._id) } },
      { status: 201, headers: { 'Cache-Control': 'private, no-store' } }
    )
  } catch (error) {
    const failure = replyError(error)
    return jsonError(failure.message, failure.status, failure.code)
  }
}
