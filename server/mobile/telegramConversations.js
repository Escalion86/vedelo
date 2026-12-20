import TelegramConversations from '@models/TelegramConversations'
import TelegramMessages from '@models/TelegramMessages'
import dbConnect from '@server/dbConnect'
import { requireTenantIntegrationAccess } from '@server/integrationAccess'
import { isTelegramReplyWindowOpen } from '@server/telegramBusiness'
import { replyToThread, replyError } from '@server/messengerReply'
import { historyPage, parseBefore } from '@server/messengerHistory'
import { acknowledge, validMessageIds } from '@server/messengerState'
import { mobileError, mobileSuccess } from './routeHelpers'
import {
  serializeMobileConversation,
  serializeMobileConversationMessage,
} from './conversations'

const validId = (value) =>
  typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)
const dto = (conversation) => ({
  ...serializeMobileConversation(conversation),
  provider: 'telegram',
  canReply: isTelegramReplyWindowOpen(conversation.lastIncomingAt),
})

export const telegramConversations = async (
  req,
  { id, action = 'list' } = {}
) => {
  const access = await requireTenantIntegrationAccess('telegram', req)
  if (!access.ok)
    return mobileError('TELEGRAM_ACCESS', access.error, access.status)
  const { tenantId } = access
  if (action !== 'list' && !validId(id))
    return mobileError('BAD_ID', 'Некорректный ID переписки', 400)
  await dbConnect()
  if (action === 'list') {
    const filter = { tenantId }
    const params = new URL(req.url).searchParams
    for (const key of ['clientId', 'eventId'])
      if (params.has(key)) {
        if (!validId(params.get(key)))
          return mobileError('BAD_ID', 'Некорректная связанная запись', 400)
        filter[key] = params.get(key)
      }
    const rows = await TelegramConversations.find(filter)
      .sort({ lastMessageAt: -1, _id: -1 })
      .limit(100)
      .lean()
    return mobileSuccess(rows.map(dto))
  }
  const scope = { _id: id, tenantId }
  const conversation = await TelegramConversations.findOne(scope).lean()
  if (!conversation)
    return mobileError('NOT_FOUND', 'Переписка не найдена', 404)
  if (action === 'history') {
    let cursor
    try {
      cursor = parseBefore(new URL(req.url).searchParams.get('before'))
    } catch {
      return mobileError('BAD_CURSOR', 'Некорректная позиция истории', 400)
    }
    const { messages, before } = await historyPage(
      TelegramMessages,
      { conversationId: id, tenantId },
      300,
      cursor
    )
    return mobileSuccess({
      conversation: dto(conversation),
      messages: messages.map(serializeMobileConversationMessage),
      before,
    })
  }
  const body = await req.json().catch(() => null)
  if (!body || Array.isArray(body))
    return mobileError('BAD_BODY', 'Некорректный запрос', 400)
  if (action === 'send') {
    if (
      Object.keys(body).some((key) => key !== 'text') ||
      typeof body.text !== 'string' ||
      !body.text.trim() ||
      body.text.trim().length > 4000
    )
      return mobileError('BAD_TEXT', 'Введите сообщение до 4000 символов', 400)
    try {
      const message = await replyToThread({
        tenantId,
        provider: 'telegram',
        conversationId: id,
        text: body.text.trim(),
        requestId: req.headers?.get('Idempotency-Key'),
      })
      return mobileSuccess(
        { message: serializeMobileConversationMessage(message) },
        201
      )
    } catch (error) {
      const failure = replyError(error)
      return mobileError(failure.code, failure.message, failure.status)
    }
  }
  if (
    Object.keys(body).some(
      (key) => !['status', 'markRead', 'messageIds'].includes(key)
    ) ||
    (body.status !== undefined &&
      !['open', 'closed', 'ignored'].includes(body.status)) ||
    (body.messageIds !== undefined &&
      (!body.markRead || !validMessageIds(body.messageIds))) ||
    (body.markRead !== undefined && body.markRead !== true) ||
    !Object.keys(body).length
  )
    return mobileError('BAD_PATCH', 'Некорректное действие с перепиской', 400)
  let saved = body.status
    ? await TelegramConversations.findOneAndUpdate(
        scope,
        { $set: { status: body.status } },
        { returnDocument: 'after' }
      ).lean()
    : conversation
  if (saved && body.markRead)
    saved = await acknowledge({
      provider: 'telegram',
      Conversations: TelegramConversations,
      Messages: TelegramMessages,
      scope,
      messageIds: body.messageIds,
      all: body.messageIds === undefined,
    })
  return saved
    ? mobileSuccess(dto(saved))
    : mobileError('NOT_FOUND', 'Переписка не найдена', 404)
}
