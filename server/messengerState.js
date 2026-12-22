import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import { messengerChannels } from '@helpers/messengerChannels'

// Сериализация только одного внешнего диалога между процессами. Не требует replica set.
// Разные аккаунты с одним peer не должны соревноваться за старый уникальный индекс.
export async function withThread(tenantId, provider, peer, work) {
  const locks = mongoose.connection.db.collection('messengerThreadLocks')
  const _id = JSON.stringify([String(tenantId), provider, String(peer)])
  const owner = randomUUID(),
    lease = 90000
  const deadline = Date.now() + 10000
  for (;;) {
    try {
      await locks.updateOne(
        { _id, until: { $lte: new Date() } },
        { $set: { owner, until: new Date(Date.now() + lease) } },
        { upsert: true }
      )
      break
    } catch (error) {
      if (error.code !== 11000) throw error
      if (Date.now() > deadline)
        throw Object.assign(new Error('Диалог занят, обновите историю'), {
          status: 503,
          code: 'thread_busy',
        })
      await new Promise((resolve) =>
        setTimeout(resolve, 40 + Math.random() * 65)
      )
    }
  }
  const renewal = setInterval(() => {
    locks
      .updateOne(
        { _id, owner },
        { $set: { until: new Date(Date.now() + lease) } }
      )
      .catch(() => {})
  }, lease / 3)
  try {
    return await work()
  } finally {
    clearInterval(renewal)
    await locks.deleteOne({ _id, owner })
  }
}

// Старые данные содержат только счётчик. До первой записи считаем непрочитанными
// последние N входящих. Инициализация повторяема; новые сообщения имеют явный флаг.
export async function prepareUnread(Conversations, Messages, conversation) {
  if (!conversation || conversation.readStateReady) return
  const { tenantId, _id, unreadCount } = conversation
  const filter = { tenantId, conversationId: _id, direction: 'incoming' }
  if (unreadCount > 0) {
    const pending = Messages.find(filter)
      .sort({ sentAt: -1, _id: -1 })
      .limit(unreadCount)
      .select('_id')
      .lean()
      .cursor()
    let ids = []
    const flush = () =>
      Messages.updateMany(
        { ...filter, _id: { $in: ids } },
        { $set: { unread: true } },
        { timestamps: false }
      )
    for await (const row of pending) {
      ids.push(row._id)
      if (ids.length === 500) {
        await flush()
        ids = []
      }
    }
    if (ids.length) await flush()
  }
  await Conversations.updateOne(
    { tenantId, _id },
    { $set: { readStateReady: true } },
    { timestamps: false }
  )
}

// Источник истины — сами входящие сообщения. Повтор после прерывания восстанавливает проекцию.
export async function refreshUnread(Conversations, Messages, conversation) {
  const { tenantId, _id } = conversation
  const count = await Messages.countDocuments({
    tenantId,
    conversationId: _id,
    direction: 'incoming',
    unread: true,
  })
  return Conversations.findOneAndUpdate(
    { tenantId, _id },
    {
      $set: {
        unreadCount: count,
        readStateReady: true,
        ...(count ? {} : { lastPushAt: null }),
      },
    },
    { returnDocument: 'after' }
  )
}
export const validMessageIds = (ids) =>
  Array.isArray(ids) &&
  ids.length > 0 &&
  ids.length <= 500 &&
  ids.every((id) => typeof id === 'string' && /^[a-f0-9]{24}$/i.test(id))

export const unreadIncoming = ({ tenantId, _id }) => ({
  tenantId, conversationId: _id, direction: 'incoming', unread: true,
})

// Вызывается под блокировкой диалога после prepareUnread.
export async function acknowledgePrepared(Conversations, Messages, thread, { messageIds, all = false }) {
  const filter = unreadIncoming(thread)
  if (!all) filter._id = { $in: messageIds }
  await Messages.updateMany(
    filter,
    { $set: { unread: false } },
    { timestamps: false }
  )
  return refreshUnread(Conversations, Messages, thread)
}

export async function acknowledge({
  provider,
  Conversations,
  Messages,
  scope,
  messageIds,
  all = false,
}) {
  const chatKey = messengerChannels[provider].chatKey
  const current = await Conversations.findOne(scope).lean()
  if (!current) return null
  return withThread(scope.tenantId, provider, current[chatKey], async () => {
    const thread = await Conversations.findOne(scope).lean()
    if (!thread) return null
    await prepareUnread(Conversations, Messages, thread)
    return acknowledgePrepared(Conversations, Messages, thread, { messageIds, all })
  })
}
