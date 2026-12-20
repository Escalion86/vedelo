import Conversations from '@models/RadistConversations'
import Events from '@models/Events'
import { canUseRadist } from '@helpers/radistAccess'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { withThread } from '@server/messengerState'
import { api, configs, positive, sourceFor, verifyChat } from './radistApi'
import { clientsWithRadistPhone, phoneForRadist, radistPhoneSlots, resolveRadistPeer } from './radistContacts'
import { syncRecent, threadKey } from './radistMessages'
import { directConflict, directSettings } from './radistRouting'

async function reserveLookup(tenantId, companyId) {
  const now = new Date()
  try {
    await configs().updateOne({ _id: tenantId, companyId, $or: [{ lastPhoneLookup: { $exists: false } }, { lastPhoneLookup: { $lte: new Date(now.getTime() - 1000) } }] },
      { $set: { lastPhoneLookup: now } }).then((result) => {
      if (!result.modifiedCount) throw new Error('lookup_limited')
    })
    return true
  } catch {
    return false
  }
}

// Запускается только после сохранения карточки, не при чтении страниц и списков.
export async function discoverRadistClientHistory(context, clientId, phones) {
  const tenantId = String(context.tenantId)
  const canWrite = async () => canUseRadist(context, await getUserTariffAccess(tenantId))
  if (!(await canWrite())) return
  const cfg = await configs().findOne({ _id: tenantId })
  const kinds = [...new Set((cfg?.sources || []).filter((s) => s.active && s.rules?.history).map((s) => s.kind))]
  if (!kinds.length) return
  for (const phone of phones) {
    const uniquelyMatches = async (kind) => {
      const matching = await clientsWithRadistPhone(tenantId, phone, kind)
      return matching.length === 1 && String(matching[0]._id) === String(clientId)
    }
    const eligibleKinds = new Set((await Promise.all(kinds.map(async (kind) => (await uniquelyMatches(kind)) ? kind : null))).filter(Boolean))
    if (!eligibleKinds.size) continue
    if (!(await reserveLookup(tenantId, cfg.companyId))) {
      await new Promise((resolve) => setTimeout(resolve, 1010))
      if (!(await reserveLookup(tenantId, cfg.companyId))) continue
    }
    let rows
    try {
      rows = await api(cfg, `contacts/?${new URLSearchParams({ phone })}`)
    } catch { continue }
    if (rows?.count !== 1 || rows?.total_count !== 1 || rows.items?.length !== 1) continue
    const contact = rows.items[0]
    if (contact.is_group || !contact.phones?.some((p) => phoneForRadist(p.value) === phone)) continue
    for (const item of (contact.chats || []).slice(0, 25)) {
      const source = sourceFor(cfg, item.connection_id)
      if (!source?.active || !source.rules?.history || !eligibleKinds.has(source.kind) || !positive(item.chat_id)) continue
      const key = threadKey(cfg.companyId, source.id, item.chat_id)
      try {
        await withThread(tenantId, 'radist', key, async () => {
          const fresh = await configs().findOne({ _id: tenantId, companyId: cfg.companyId })
          const enabled = sourceFor(fresh, source.id)
          if (!enabled?.active || enabled.digest !== source.digest || !enabled.rules?.history || !(await canWrite()) ||
            (!enabled.switchedAt && directConflict(await directSettings(tenantId), enabled))) return
          const scope = { tenantId, threadKey: key }
          let thread = await Conversations.findOne(scope).lean()
          if (thread && (thread.status !== 'open' || (thread.clientId && String(thread.clientId) !== String(clientId)))) return
          const chat = await verifyChat(fresh, enabled, item.chat_id, thread)
          // Контакт найден по номеру, но соседний чат того же контакта может относиться к другому номеру.
          if (String(chat.source_chat_id) !== String(item.source_chat_id) || phoneForRadist(chat.phone || item.phone) !== phone) return
          if (!(await uniquelyMatches(enabled.kind))) return
          const peer = await resolveRadistPeer(fresh, enabled, { ...chat, phone })
          if (peer.excluded || peer.conflict || String(peer.clientId) !== String(clientId)) return
          if (!thread) thread = (await Conversations.create({ ...scope, companyId: cfg.companyId, connectionId: enabled.id, kind: enabled.kind,
            accountId: enabled.accountId, sourceName: enabled.name, chatId: item.chat_id, sourceChatId: String(chat.source_chat_id), clientId, eventId: peer.eventId,
            clientName: String(chat.name || '').slice(0, 100), status: 'open', allowReply: true, selectedAt: new Date(), historySince: enabled.historySince || enabled.switchedAt,
          })).toObject()
          else if (!thread.clientId) {
            await Conversations.updateOne({ ...scope, status: 'open', clientId: null }, { $set: { clientId } })
            if (thread.eventId) await Events.updateOne({ tenantId, _id: thread.eventId, clientId: null, status: 'draft' }, { $set: { clientId }, $inc: { syncVersion: 1 } })
          }
          await syncRecent(fresh, enabled, thread)
        })
      } catch { /* Сохранение карточки уже завершено. */ }
    }
  }
}

export const newRadistPhones = (current, previous = {}) => {
  const before = radistPhoneSlots(previous)
  return [...new Set(Object.entries(radistPhoneSlots(current))
    .filter(([slot, phone]) => phone && phone !== before[slot]).map(([, phone]) => phone))]
}
