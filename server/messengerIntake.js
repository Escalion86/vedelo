import Events from '@models/Events'
import { createPublicLeadDraftEvent } from '@server/publicLeadService'
import {
  withThread,
  prepareUnread,
  refreshUnread,
} from '@server/messengerState'
import { channelStore } from '@server/messengerChannels'

// ВК и Авито создают заявку из диалога. Телеграм использует свой сценарий опроса.
// Сначала связываем черновик, затем сохраняем сообщение и восстанавливаем сводку.
// При сбое до записи сообщения повтор найдёт тот же черновик по исходному чату.
export async function receiveLead({
  provider,
  tenantId,
  normalized,
  rawPayload,
  resolveClient,
  ensureClient,
  notify,
  append,
  checkAccount,
}) {
  const { Messages, Conversations, chatKey, accountKey, label } =
    channelStore(provider)
  const peer = normalized[chatKey],
    messageKey = `${provider}MessageId`
  if (!peer || !normalized[messageKey])
    return { ok: false, status: 400, error: 'missing_message_identity' }
  const scope = { tenantId, [chatKey]: peer }
  return withThread(tenantId, provider, peer, async () => {
    const existing = await Conversations.findOne(scope).lean()
    if (existing && !checkAccount(existing))
      return { ok: false, status: 409, error: 'account_changed' }
    const previous = await Messages.findOne({
      ...scope,
      [messageKey]: normalized[messageKey],
    }).lean()
    if (previous) {
      if (existing?.readStateReady)
        await refreshUnread(Conversations, Messages, existing)
      return {
        ok: true,
        created: false,
        normalized,
        conversation: existing,
        event: existing?.eventId ? { _id: existing.eventId } : null,
      }
    }
    let event = await Events.findOne({
      tenantId,
      'clientData.lead.source': normalized.source,
      [`clientData.lead.${chatKey}`]: peer,
    })
    if (
      event?.clientData?.lead?.[accountKey] &&
      normalized[accountKey] !== event.clientData.lead[accountKey]
    )
      return { ok: false, status: 409, error: 'account_changed' }
    if (
      event?.clientId &&
      existing?.clientId &&
      String(event.clientId) !== String(existing.clientId)
    )
      return { ok: false, status: 409, error: 'link_conflict' }
    const clientId =
      event?.clientId ?? existing?.clientId ?? (await resolveClient())
    if (clientId && ensureClient) await ensureClient(clientId)
    if (
      existing?.clientName &&
      (provider === 'vk' || normalized.name === 'Клиент Авито')
    )
      normalized.name = existing.clientName
    const created = !event
    if (!event) {
      event = await createPublicLeadDraftEvent({
        tenantId,
        clientId,
        normalizedData: { ...normalized, raw: undefined },
        rawPayload,
        historyUserId: provider === 'vk' ? 'vk-group-webhook' : 'avito-webhook',
        apiKeyData: { id: normalized.source, name: label },
      })
    } else {
      if (!event.clientId && clientId) event.clientId = clientId
      await append({
        event,
        normalized: { ...normalized, clientId },
        rawPayload,
      })
    }
    await prepareUnread(Conversations, Messages, existing)
    const sentAt = normalized.sentAt || new Date()
    const fields =
      provider === 'vk'
        ? { vkUserId: normalized.vkUserId || existing?.vkUserId || '' }
        : {
            avitoUserId:
              normalized.avitoUserId ||
              (existing?.avitoAccountId
                ? existing.avitoUserId
                : String(existing?.raw?.payload?.value?.author_id || '')),
            avitoItemId: normalized.avitoItemId || existing?.avitoItemId || '',
            avitoItemTitle:
              normalized.avitoItemTitle || existing?.avitoItemTitle || '',
          }
    const thread = await Conversations.findOneAndUpdate(
      scope,
      {
        $set: {
          ...fields,
          clientId,
          eventId: event._id,
          [accountKey]: normalized[accountKey],
          clientName: normalized.name,
          readStateReady: true,
          ...(!existing?.lastMessageAt || sentAt >= existing.lastMessageAt
            ? {
                lastMessageText: normalized.comment,
                lastMessageAt: sentAt,
                raw: rawPayload,
              }
            : {}),
        },
        $setOnInsert: { status: 'open', unreadCount: 0 },
      },
      { upsert: true, returnDocument: 'after' }
    )
    if (clientId && !existing?.clientId)
      await Messages.updateMany(
        { tenantId, conversationId: thread._id, clientId: null },
        { $set: { clientId } }
      )
    await Messages.create({
      ...scope,
      conversationId: thread._id,
      clientId,
      eventId: event._id,
      [messageKey]: normalized[messageKey],
      ...(provider === 'vk' ? { vkUserId: normalized.vkUserId } : {}),
      direction: 'incoming',
      unread: true,
      text: normalized.comment,
      attachments: normalized.attachments || [],
      sentAt,
      status: 'received',
      raw: rawPayload,
    })
    const conversation = await refreshUnread(Conversations, Messages, thread)
    await notify({ tenantId, event, conversation, normalized })
    return { ok: true, created, event, clientId, conversation, normalized }
  })
}
