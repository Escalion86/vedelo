import { createHash, randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { sendRadist } from '@server/radistMessages'
import { directSwitched, telegramDirectSwitched, withDirectRadistRoute } from '@server/radistRouting'
import SiteSettings from '@models/SiteSettings'
import { channelStore } from '@server/messengerChannels'
import {
  normalizeAvitoSettings,
  requestAvitoAccessToken,
  sendAvitoMessage,
  avitoAccountMatches,
} from '@server/avito'
import { normalizeVkSettings, sendVkMessage } from '@server/vkGroup'
import { sendTelegramConversationReply } from '@server/telegramConversationReply'
import { isMessenger } from '@helpers/messengerChannels'

const fail = (status, code, message) =>
  Object.assign(new Error(message), { status, code, publicError: true })
const uncertain = () =>
  fail(
    409,
    'send_unconfirmed',
    'Отправка не подтверждена. Проверьте историю и исходный мессенджер перед повтором.'
  )
const changed = () =>
  fail(
    409,
    'account_changed',
    'Аккаунт изменился. Ответ из старой переписки недоступен.'
  )

// Запросы со старых клиентов без ключа остаются отдельными явными отправками.
// Для одного намерения на сайте и в мобильном маршруте общее долговечное решение.
async function once(
  { tenantId, provider, thread, text, requestId, Messages },
  deliver
) {
  const key = requestId ?? randomUUID()
  if (!/^[a-zA-Z0-9._:-]{8,128}$/.test(key))
    throw fail(400, 'bad_key', 'Неверный номер отправки')
  const operations = mongoose.connection.db.collection(
    'messengerSendOperations'
  )
  const _id = JSON.stringify([String(tenantId), key])
  const operationScope = { _id, tenantId: String(tenantId) }
  const fingerprint = createHash('sha256')
    .update(JSON.stringify([provider, String(thread._id), text]))
    .digest('hex')
  let replay = false
  try {
    await operations.insertOne({
      ...operationScope,
      fingerprint,
      state: 'pending',
      createdAt: new Date(),
    })
  } catch (error) {
    if (error.code !== 11000) throw error
    const operation = await operations.findOne(operationScope)
    if (operation?.fingerprint !== fingerprint)
      throw fail(409, 'key_conflict', 'Другая отправка с тем же номером')
    if (operation.state === 'sent') {
      const message = await Messages.findOne({
        _id: operation.messageId,
        tenantId,
        conversationId: thread._id,
        direction: 'outgoing',
      }).lean()
      if (message) return message
    }
    // У МАКСа незавершённый запрос может только применить записанное подтверждение, не отправлять снова.
    if (provider !== 'radist' || thread.kind !== 'max_personal' || operation.state !== 'pending') throw uncertain()
    replay = true
  }
  try {
    const message = await deliver({ operationId: `reply:${key}`, replay })
    if (!message?._id) throw uncertain()
    await operations.updateOne(
      operationScope,
      { $set: { state: 'sent', messageId: message._id } }
    )
    return message
  } catch (error) {
    // Не выдаём внутренние ошибки, ответы поставщика и реквизиты подключения клиенту.
    if (error.publicError) throw error
    if (
      provider === 'telegram' &&
      [
        'not_found',
        'not_connected',
        'reply_window_closed',
        'reply_not_allowed',
        'account_changed',
        'save_unconfirmed',
      ].includes(error.code)
    )
      throw fail(error.status, error.code, error.message)
    throw uncertain()
  }
}

const adapters = {
  async avito(custom, thread, text) {
    const settings = normalizeAvitoSettings(custom)
    if (await directSwitched(thread.tenantId, 'avito', settings.userId)) throw changed()
    if (!settings.enabled || !settings.clientId || !settings.clientSecret)
      throw fail(403, 'not_connected', 'Авито не подключён')
    if (!settings.userId)
      throw fail(
        400,
        'missing_user_id',
        'Укажите номер профиля Авито в настройках интеграции'
      )
    if (!avitoAccountMatches(thread, settings.userId)) throw changed()
    let token
    try {
      token = await requestAvitoAccessToken({
        clientId: settings.clientId,
        clientSecret: settings.clientSecret,
      })
    } catch {
      throw fail(400, 'auth_error', 'Не удалось получить доступ к Авито')
    }
    return async () => {
      const result = await withDirectRadistRoute(thread.tenantId, 'avito', async () => {
        if (await directSwitched(thread.tenantId, 'avito', settings.userId)) throw changed()
        return sendAvitoMessage({
          accessToken: token.access_token,
          userId: settings.userId,
          chatId: thread.avitoChatId,
          text,
        })
      })
      return {
        result,
        fields: {
          avitoChatId: thread.avitoChatId,
          avitoMessageId: String(
            result.payload?.id || result.payload?.message_id || ''
          ),
        },
      }
    }
  },
  async vk(custom, thread, text) {
    const settings = normalizeVkSettings(custom)
    if (!settings.enabled || !settings.accessToken)
      throw fail(403, 'not_connected', 'Сообщество ВК не подключено')
    if (!thread.vkGroupId || settings.groupId !== thread.vkGroupId)
      throw changed()
    return async () => {
      const result = await sendVkMessage({
        accessToken: settings.accessToken,
        peerId: thread.vkPeerId,
        text,
      })
      return {
        result,
        fields: {
          vkPeerId: thread.vkPeerId,
          vkUserId: thread.vkUserId || '',
          vkMessageId: String(result.payload || ''),
        },
      }
    }
  },
}

// Вход только после серверной проверки тарифа и сессии. Внешние ID из формы не принимаем.
export async function replyToThread({
  tenantId,
  provider,
  conversationId,
  clientId,
  text,
  eventId,
  requestId,
  radistAllowed = false,
}) {
  if (provider === 'radist' && (!radistAllowed || !clientId))
    throw fail(403, 'forbidden', 'Нет доступа')
  if (
    !tenantId ||
    !isMessenger(provider) ||
    !mongoose.isObjectIdOrHexString(conversationId)
  )
    throw fail(400, 'bad_request', 'Проверьте диалог')
  if (typeof text !== 'string' || !text.trim() || text.trim().length > 4000)
    throw fail(400, 'empty_text', 'Введите сообщение до 4000 символов')
  const { Messages, Conversations } = channelStore(provider)
  const scope = {
    _id: conversationId,
    tenantId,
    ...(provider === 'radist' ? { status: { $ne: 'private' } } : {}),
    ...(clientId ? { clientId } : {}),
    ...(eventId ? { eventId } : {}),
  }
  const thread = await Conversations.findOne(scope).lean()
  if (!thread) throw fail(404, 'not_found', 'Переписка не найдена')
  return once(
    { tenantId, provider, thread, text, requestId, Messages },
    async (options) => {
      if (provider === 'radist') return sendRadist(thread, text, options)
      if (provider === 'telegram') {
        if (await telegramDirectSwitched(tenantId, thread.businessConnectionId)) throw changed()
        return sendTelegramConversationReply({
          tenantId,
          conversationId,
          clientId,
          text,
        })
      }
      const settings = await SiteSettings.findOne({ tenantId }).lean()
      const send = await adapters[provider](settings?.custom, thread, text)
      const { result, fields } = await send()
      if (!result.ok && (result.uncertain || result.status >= 500))
        throw uncertain()
      const now = new Date()
      const message = await Messages.create({
        tenantId,
        conversationId: thread._id,
        clientId: thread.clientId ?? null,
        eventId: thread.eventId ?? null,
        ...fields,
        direction: 'outgoing',
        text,
        sentAt: now,
        status: result.ok ? 'sent' : 'failed',
        raw: result.payload ?? null,
      })
      if (!result.ok)
        throw fail(
          400,
          'send_failed',
          'Мессенджер не принял сообщение. Проверьте подключение.'
        )
      await Conversations.updateOne(
        {
          ...scope,
          $or: [{ lastMessageAt: null }, { lastMessageAt: { $lte: now } }],
        },
        { $set: { lastMessageAt: now, lastMessageText: text } }
      )
      return message
    }
  )
}

export const replyError = (error) => (error?.publicError ? error : uncertain())
