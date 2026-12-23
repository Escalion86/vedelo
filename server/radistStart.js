import { createHash } from 'node:crypto'
import mongoose from 'mongoose'
import Clients from '@models/Clients'
import Conversations from '@models/RadistConversations'
import { hasRadistAccess } from '@helpers/radistAccess'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { withThread } from '@server/messengerState'
import { accountIdentity, api, positive, problem, unchanged, verifyChat, personalSources } from './radistApi'
import { deliverRadist, threadKey } from './radistMessages'
import { directConflict, directSettings } from './radistRouting'
import { chatMatchesTarget, resolveRadistPeer, targetsFor } from './radistContacts'

const uncertain = () => problem('Отправка не подтверждена. Проверьте переписку и исходный мессенджер перед повтором.', 409)
export async function startRadist(cfg, source, input) {
  const tenantId = cfg._id
  const { clientId, requestId, target } = input
  const text = typeof input.text === 'string' ? input.text.trim() : ''
  if (typeof clientId !== 'string' || !mongoose.isObjectIdOrHexString(clientId) ||
      typeof requestId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId) ||
      typeof target !== 'string' || !text || text.length > 4000) throw problem('Проверьте получателя, текст и номер отправки.')
  const clients = { tenantId, _id: clientId, archive: { $ne: true } }
  const current = await Clients.findOne(clients).lean()
  const chosen = targetsFor(source, current).find((row) => row.key === target)
  if (!chosen) throw problem('Выберите доступный контакт из карточки клиента.', 409)
  const store = mongoose.connection.db.collection('radistStartOperations')
  const op = { _id: JSON.stringify([tenantId, requestId]), tenantId }
  const fingerprint = createHash('sha256').update(JSON.stringify([cfg.companyId, source.id, source.kind, source.accountId, clientId, target, text])).digest('hex')
  const finish = async (thread, replay = false) => {
    const message = await deliverRadist(cfg, source, thread, text, { operationId: `start:${requestId}`, replay }).catch((error) => {
      if (error.publicError) throw error
      throw uncertain()
    })
    if (!message?._id) throw uncertain()
    await store.updateOne(op, { $set: { threadId: thread._id }, $unset: { preparedThreadId: '' } })
    return { threadId: String(thread._id) }
  }
  const replay = async () => {
    const existing = await store.findOne(op)
    if (!existing) return null
    if (existing.fingerprint !== fingerprint) throw problem('Этот номер уже использован для другой отправки.', 409)
    if (existing.threadId) {
      if (!(await Conversations.exists({ tenantId, _id: existing.threadId, clientId, status: 'open' }))) throw unchanged()
      return { threadId: String(existing.threadId) }
    }
    if (!existing.preparedThreadId || source.kind !== 'max_personal') throw uncertain()
    const scope = { tenantId, _id: existing.preparedThreadId, companyId: cfg.companyId, connectionId: source.id,
      kind: source.kind, clientId, status: 'open' }
    const thread = await Conversations.findOne(scope).lean()
    if (!thread) throw unchanged()
    return withThread(tenantId, 'radist', thread.threadKey, async () => {
      const current = await Conversations.findOne(scope).lean()
      if (!current) throw unchanged()
      return finish(current, true)
    })
  }
  const previous = await replay()
  if (previous) return previous
  const fresh = (await personalSources(cfg)).find((s) => s.id === source.id && s.kind === source.kind)
  if (!fresh || !targetsFor({ ...source, capabilities: fresh.capabilities }, current).some((row) => row.key === target) ||
      (source.accountId && source.accountId !== await accountIdentity(cfg, source)) ||
      (!source.switchedAt && directConflict(await directSettings(tenantId), source))) throw unchanged()
  const access = await getUserTariffAccess(tenantId)
  if (!hasRadistAccess(access?.user, access, tenantId)) throw unchanged()
  try {
    await store.insertOne({ ...op, fingerprint, createdAt: new Date() })
  } catch (error) {
    if (error.code !== 11000) throw error
    return replay()
  }
  const created = await api(cfg, 'messaging/chats/', { method: 'POST', body: { connection_id: source.id, ...chosen.payload } }).catch((error) => {
    if ([403, 429].includes(error.status)) throw error
    throw uncertain()
  })
  if (!positive(created?.chat_id)) throw uncertain()
  const chatId = created.chat_id
  const key = threadKey(cfg.companyId, source.id, chatId)
  return withThread(tenantId, 'radist', key, async () => {
    const access = await getUserTariffAccess(tenantId)
    if (!hasRadistAccess(access?.user, access, tenantId)) throw unchanged()
    const scope = { tenantId, threadKey: key }
    let thread = await Conversations.findOne(scope).lean()
    if (thread && (thread.status !== 'open' || String(thread.clientId) !== clientId || !thread.allowReply)) throw unchanged()
    const chat = await verifyChat(cfg, source, chatId, thread)
    if (!chatMatchesTarget(chat, chosen.payload)) throw unchanged()
    const peer = await resolveRadistPeer(cfg, source, chat)
    if (peer.excluded || peer.conflict || (peer.clientId && String(peer.clientId) !== clientId) ||
        !targetsFor(source, await Clients.findOne(clients).lean()).some((row) => row.key === target)) throw unchanged()
    if (!thread) thread = (await Conversations.create({ ...scope, companyId: cfg.companyId,
      connectionId: source.id, kind: source.kind, accountId: source.accountId, sourceName: source.name, chatId,
      sourceChatId: String(chat.source_chat_id), clientId, status: 'open', allowReply: true,
      clientName: String(chat.name || '').slice(0, 100), selectedAt: new Date(), historySince: source.historySince || source.switchedAt,
    })).toObject()
    if (source.kind === 'max_personal') await store.updateOne(op, { $set: { preparedThreadId: thread._id } })
    return finish(thread)
  })
}
