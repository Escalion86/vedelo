import AvitoConversations from '@models/AvitoConversations'
import AvitoMessages from '@models/AvitoMessages'
import SiteSettings from '@models/SiteSettings'
import { avitoAccountMatches, markAvitoChatRead, normalizeAvitoSettings, requestAvitoAccessToken } from '@server/avito'
import { isTenantIntegrationAllowed } from '@server/integrationAccess'
import { acknowledgePrepared, prepareUnread, unreadIncoming, withThread } from '@server/messengerState'
import { directSwitched, withDirectRadistRoute } from '@server/radistRouting'

const retryDelay = 20000
const pending = (retryAt) => ({
  externalRead: 'pending', retryAfterMs: Math.max(0, retryAt.getTime() - Date.now()),
})
const notSent = { externalRead: 'not_sent' }
const threadIdentity = (thread) => JSON.stringify([
  thread.avitoChatId, thread.avitoItemId || '', thread.clientId, thread.eventId,
  thread.avitoAccountId || thread.raw?.payload?.value?.user_id || thread.raw?.value?.user_id || '',
])

async function eligibleSettings(tenantId, thread) {
  if (thread.status !== 'open' || !thread.avitoChatId) return null
  const settings = normalizeAvitoSettings((await SiteSettings.findOne({ tenantId }).lean())?.custom)
  if (!settings.enabled || !settings.clientId || !settings.clientSecret || !settings.userId ||
    !avitoAccountMatches(thread, settings.userId) ||
    !(await isTenantIntegrationAllowed(tenantId, 'avito')) ||
    await directSwitched(tenantId, 'avito', settings.userId)) return null
  return settings
}

// Внешняя отметка только после просмотра, не из загрузки истории или массового PATCH.
export async function acknowledgeAvito({ scope, messageIds, localOnly = false }) {
  const { tenantId } = scope
  const original = await AvitoConversations.findOne(scope).select('avitoChatId').lean()
  if (!original) return null
  const { avitoChatId } = original
  const filter = { ...scope, avitoChatId }
  const loadThread = () => AvitoConversations.findOne(filter).select('+avitoReadReceipt').lean()
  const updateReceipt = (receipt) => AvitoConversations.updateOne(filter,
    receipt ? { $set: { avitoReadReceipt: receipt } } : { $unset: { avitoReadReceipt: '' } },
    { timestamps: false })
  const lockChat = (work) => withThread(tenantId, 'avito', avitoChatId, work)
  const ids = new Set(messageIds?.map((id) => id.toLowerCase()))
  const viewedMessageExists = (thread, receipt) => AvitoMessages.exists({
    ...unreadIncoming(thread), _id: receipt.messageId, avitoChatId, unread: false,
  })
  const phase = await lockChat(async () => {
    const thread = await loadThread()
    if (!thread) return null
    await prepareUnread(AvitoConversations, AvitoMessages, thread)
    const unread = unreadIncoming(thread)
    let receipt = thread.avitoReadReceipt
    const identity = threadIdentity(thread)
    const canReceipt = !localOnly && messageIds && thread.status === 'open'
    if (receipt && (!canReceipt || receipt.identity !== identity)) {
      await updateReceipt(null)
      receipt = null
    }
    const selected = messageIds && await AvitoMessages.findOne({ ...unread, _id: { $in: messageIds } })
      .select('_id avitoChatId').lean()
    if (canReceipt && selected?.avitoChatId === avitoChatId &&
      !(await AvitoMessages.exists({ ...unread, _id: { $nin: messageIds } }))) {
      // Сначала запоминаем просмотр; если процесс прервётся, локальные флаги
      // не потеряют возможность внешнего повтора. Авито читает сразу весь чат.
      receipt = { identity, messageId: String(selected._id), retryAt: new Date(0) }
      await updateReceipt(receipt)
    }
    const conversation = selected || !messageIds || !thread.readStateReady || thread.unreadCount
      ? await acknowledgePrepared(AvitoConversations, AvitoMessages, thread, { messageIds, all: !messageIds })
      : thread
    if (!conversation) return null
    if (!receipt || !ids.has(receipt.messageId) || conversation.unreadCount ||
      !(await viewedMessageExists(thread, receipt)))
      return { conversation, ...notSent }
    const settings = await eligibleSettings(tenantId, thread)
    if (!settings) return { conversation, ...notSent }
    if (receipt.retryAt.getTime() > Date.now()) return { conversation, ...pending(receipt.retryAt) }
    receipt.retryAt = new Date(Date.now() + retryDelay)
    await updateReceipt(receipt)
    return { conversation, receipt, settings }
  })
  if (!phase?.settings) return phase
  const { conversation, receipt, settings } = phase
  let token
  try {
    token = await requestAvitoAccessToken({ ...settings, signal: AbortSignal.timeout(5000) })
  } catch {
    return { conversation, ...pending(receipt.retryAt) }
  }
  // Пока запрашивали токен, могли прийти сообщения или поменяться клиент,
  // заявка, подключение, права. Порядок блокировок совпадает с приёмом вебхука.
  const result = await withDirectRadistRoute(tenantId, 'avito', () => lockChat(async () => {
    const thread = await loadThread()
    if (!thread || threadIdentity(thread) !== receipt.identity ||
      thread.avitoReadReceipt?.messageId !== receipt.messageId ||
      thread.avitoReadReceipt.retryAt.getTime() !== receipt.retryAt.getTime()) return notSent
    const [remaining, viewed] = await Promise.all([
      AvitoMessages.exists(unreadIncoming(thread)), viewedMessageExists(thread, receipt),
    ])
    if (remaining || !viewed) return notSent
    const current = await eligibleSettings(tenantId, thread)
    if (!current || current.userId !== settings.userId || current.clientId !== settings.clientId ||
      current.clientSecret !== settings.clientSecret) return notSent
    try {
      const ok = await markAvitoChatRead({ accessToken: token.access_token, userId: current.userId, chatId: avitoChatId })
      if (!ok) return pending(receipt.retryAt)
    } catch {
      return pending(receipt.retryAt)
    }
    await updateReceipt(null)
    return { externalRead: 'confirmed' }
  }))
  return { conversation, ...result }
}
