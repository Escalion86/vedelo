import mongoose from 'mongoose'
import Clients from '@models/Clients'
import RadistConversations from '@models/RadistConversations'
import RadistMessages from '@models/RadistMessages'
import Tariffs from '@models/Tariffs'
import Users from '@models/Users'
import { canUseRadist } from '@helpers/radistAccess'
import { parseRadistMaxPushIds } from '@helpers/radistMaxPush'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import { configs, positive } from './radistApi'

const kind = 'max_personal'

export async function readRadistMaxPushIds(context, header) {
  const ids = parseRadistMaxPushIds(header)
  if (!ids.length) return []

  const tenantId = mongoose.Types.ObjectId.createFromHexString(context.tenantId)
  // Читаем конфигурацию, права, сообщения и привязки одним запросом в конце
  // сводки. Не используем ранее загруженные настройки и не требуем репликации.
  const [snapshot] = await Users.aggregate([
    { $match: { _id: tenantId } },
    { $project: {
      tenantId: 1, role: 1, archive: 1, impersonation: 1,
      tariffId: 1, trialEndsAt: 1, registrationOffer: 1, nextChargeAt: 1,
    } },
    { $lookup: {
      from: Tariffs.collection.name, localField: 'tariffId', foreignField: '_id', as: 'tariffs',
      pipeline: [{ $project: { allowAvitoIntegration: 1, allowVkIntegration: 1, allowTelegramIntegration: 1 } }],
    } },
    { $lookup: {
      from: configs().collectionName, as: 'cfg', pipeline: [
        { $match: { _id: context.tenantId } },
        { $project: { companyId: 1, 'sources.id': 1, 'sources.kind': 1, 'sources.active': 1, 'sources.missing': 1,
          'sources.accountId': 1, 'sources.receivingSince': 1, 'sources.historySince': 1, 'sources.switchedAt': 1 } },
      ],
    } },
    { $unwind: '$cfg' },
    { $lookup: {
      from: RadistMessages.collection.name, as: 'messages', pipeline: [
        // Тихий импорт истории не подтверждает прочтение живого входящего.
        { $match: { tenantId, _id: { $in: ids.map((id) => mongoose.Types.ObjectId.createFromHexString(id)) },
          kind, direction: 'incoming', liveReceived: true, unread: false } },
        { $project: { conversationId: 1, sentAt: 1 } },
        { $lookup: {
          from: RadistConversations.collection.name, localField: 'conversationId', foreignField: '_id', as: 'thread',
          pipeline: [
            { $match: { tenantId, kind, status: 'open' } },
            { $project: { clientId: 1, companyId: 1, connectionId: 1, accountId: 1, threadKey: 1,
              chatId: 1, sourceChatId: 1, selectedAt: 1, historySince: 1 } },
          ],
        } },
        { $unwind: '$thread' },
        { $lookup: {
          from: Clients.collection.name, localField: 'thread.clientId', foreignField: '_id', as: 'client',
          pipeline: [{ $match: { tenantId, archive: { $ne: true } } }, { $project: { _id: 1 } }],
        } },
        // Открытые чаты без клиента доступны владельцу в «Неразобранных».
        { $match: { $or: [{ 'thread.clientId': null }, { 'client.0': { $exists: true } }] } },
        { $project: { client: 0 } },
      ],
    } },
  ]).read('primary').readConcern('local').option({ maxTimeMS: 1000 })
  if (!snapshot) return []
  const { cfg, messages, tariffs, ...user } = snapshot
  if (!positive(cfg.companyId) || !canUseRadist(context, { user, ...getUserTariffAccess(user, tariffs) })) return []

  const sources = new Map((cfg.sources || [])
    .filter((source) => source.kind === kind && source.active === true && !source.missing && positive(source.id))
    .map((source) => [source.id, source]))
  if (!sources.size) return []

  const confirmed = new Set()
  for (const { _id, thread, sentAt } of messages) {
    const source = sources.get(thread.connectionId)
    if (!source || thread.companyId !== cfg.companyId || (thread.accountId || '') !== (source.accountId || '') ||
      !positive(thread.chatId) || !thread.sourceChatId ||
      thread.threadKey !== JSON.stringify([cfg.companyId, thread.connectionId, thread.chatId])) continue
    // Не подтверждаем уведомления из прежнего периода приёма этого же подключения.
    const since = Math.max(0, ...[
      source.receivingSince, source.historySince, source.switchedAt, thread.historySince, thread.selectedAt,
    ].filter(Boolean).map(Number))
    if (sentAt instanceof Date && +sentAt >= since) confirmed.add(String(_id))
  }
  return ids.filter((id) => confirmed.has(id))
}
