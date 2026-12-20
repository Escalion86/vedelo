import { canUseRadist, radistLabel } from '@helpers/radistAccess'
import { replyToThread, replyError } from '@server/messengerReply'
import { channelStore, channelsFor } from '@server/messengerChannels'
import { historyPage, parseBefore } from '@server/messengerHistory'
import { acknowledge, validMessageIds } from '@server/messengerState'
import {
  isMessenger,
  messengerChannels,
  orderMessages,
} from '@helpers/messengerChannels'
import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import Calls from '@models/Calls'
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

const jsonError = (message, status = 400, code = 'messenger_error') =>
  NextResponse.json(
    { success: false, error: { code, type: 'messenger', message } },
    { status }
  )

const channelName = (provider, item) =>
  provider === 'radist'
    ? `${radistLabel(item.kind)} · Радист`
    : messengerChannels[provider].label

const normalizeConversation = (provider, conversation) => ({
  _id: String(conversation._id),
  provider,
  providerLabel: channelName(provider, conversation),
  ...(provider === 'radist' ? { itemTitle: conversation.clientName } : {}),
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
  canReply:
    provider === 'radist'
      ? conversation.status === 'open' && conversation.allowReply === true
      : provider !== 'telegram' ||
        isTelegramReplyWindowOpen(conversation.lastIncomingAt),
  replyWindowClosesAt:
    provider === 'telegram' && conversation.lastIncomingAt
      ? new Date(
          new Date(conversation.lastIncomingAt).getTime() + 24 * 60 * 60 * 1000
        )
      : null,
})

const normalizeMessage = (provider, message) => ({
  _id: String(message._id),
  conversationId: String(message.conversationId),
  provider,
  providerLabel: channelName(provider, message),
  direction: message.direction,
  unread: message.unread,
  text: message.text || '',
  attachments: Array.isArray(message.attachments) ? message.attachments : [],
  sentAt: message.sentAt || message.createdAt || null,
  createdAt: message.createdAt || null,
  status: message.status || '',
})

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
  summary = false,
  provider,
  before,
  eventId,
}) => {
  const channels = channelsFor(
    (integration) => hasIntegrationAccess(access, integration),
    radistAllowed
  ).filter((store) => !provider || store.provider === provider)
  const groups = await Promise.all(
    channels.map(async (store) => ({
      ...store,
      threads: await store.Conversations.find({
        tenantId,
        clientId,
        ...(eventId ? { eventId } : {}),
      })
        .select(
          'clientId eventId lastMessageText lastMessageAt lastIncomingAt unreadCount avitoItemTitle avitoItemId kind clientName status allowReply'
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
      group.threads.map((item) => normalizeConversation(group.provider, item))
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
  const messages = [
    ...pages.flatMap((page) =>
      page.messages.map((m) => normalizeMessage(page.provider, m))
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
  if (eventId !== null && (provider !== 'avito' || !isObjectId(eventId)))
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
  if (provider === 'radist' && !radistAllowed)
    return jsonError('Нет доступа', 403, 'forbidden')
  if (provider !== 'radist' && !hasIntegrationAccess(access, provider))
    return jsonError(
      getIntegrationAccessError(provider),
      403,
      'tariff_required'
    )
  const thread = await acknowledge({
    ...channelStore(provider),
    scope: { tenantId, clientId, _id: conversationId },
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
  if (eventId !== null && (provider !== 'avito' || !isObjectId(eventId)))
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
      tenantId,
      clientId,
      access,
      eventId,
      provider: eventId ? provider : null,
    })
    return NextResponse.json(
      { success: true, data: { ...data, sentMessageId: String(message._id) } },
      { status: 201 }
    )
  } catch (error) {
    const failure = replyError(error)
    return jsonError(failure.message, failure.status, failure.code)
  }
}
