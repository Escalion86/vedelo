import Clients from '@models/Clients'
import Conversations from '@models/RadistConversations'
import Messages from '@models/RadistMessages'
import { canUseRadist } from '@helpers/radistAccess'
import { withThread } from '@server/messengerState'
import { api, configs, positive, sourceFor, verifyChat } from './radistApi'
import { resolveRadistPeer } from './radistContacts'
import { downloadRadistPhoto, maxRadistPhotoBytes, radistPhotoSource } from './radistPhotoTransport'
import { directConflict, directSettings } from './radistRouting'

export const canUseRadistPhotos = (context, access) => context?.user?.role === 'dev' && canUseRadist(context, access)
export const radistPhotoPlaceholder = '[Фото]'
export const isRadistPhoto = (row) => row?.isPhoto === true || (row?.isPhoto == null && row?.text === radistPhotoPlaceholder)
const legacyPhoto = { isPhoto: { $exists: false }, text: radistPhotoPlaceholder }
const photoFilter = { $or: [{ isPhoto: true }, legacyPhoto] }

const matchesChat = (m, thread) =>
  ['string', 'number'].includes(typeof m.chat_id) && [String(thread.chatId), thread.sourceChatId].includes(String(m.chat_id))

export function radistPhotoFields(m, thread) {
  if (m?.message_type !== 'image' || !matchesChat(m, thread)) return {}
  const caption = [m.image?.caption, m.text?.text].find((text) => typeof text === 'string' && text.trim())
  const url = !(m.image?.size > maxRadistPhotoBytes) && radistPhotoSource(m.image?.url)
  return {
    ...(caption ? { photoCaption: caption.trim().slice(0, 16000) } : {}),
    ...(url ? { photoSource: url.href } : {}),
  }
}

export async function enrichRadistPhoto(scope, row, fields) {
  if (!isRadistPhoto(row) || !Object.keys(fields).length) return false
  const result = await Messages.updateOne({
    ...scope, ...photoFilter, _id: row._id, direction: row.direction, sentAt: row.sentAt,
  }, { $set: { isPhoto: true, ...fields } }, { timestamps: false })
  return result.modifiedCount > 0
}

export function radistPhotoThreadSource(cfg, thread) {
  if (thread?.status !== 'open' || !positive(thread.chatId) || !positive(thread.companyId) || !positive(thread.connectionId) ||
    !thread.sourceChatId || cfg?.companyId !== thread.companyId ||
    thread.threadKey !== JSON.stringify([thread.companyId, thread.connectionId, thread.chatId])) return null
  const source = sourceFor(cfg, thread.connectionId)
  return source?.active === true && thread.kind === source.kind &&
    (!thread.accountId || thread.accountId === source.accountId) ? source : null
}

const historyBoundary = (source, thread) =>
  Math.max(0, ...[source.historySince, source.switchedAt, thread.historySince].filter(Boolean).map(Number))

const photoStateIdentity = ({ cfg, source, thread, row }) => JSON.stringify([
  cfg.companyId, cfg.credentials, source.digest, source.accountId, source.rules?.history, source.rulesSince,
  source.historySince, source.switchedAt, thread._id, thread.threadKey, thread.sourceChatId,
  thread.historySince, thread.selectedAt, row.messageId, row.direction, row.sentAt,
])

const mayRecover = ({ source, thread, row }) => source.rules?.history === true &&
  +row.sentAt >= historyBoundary(source, thread) && typeof row.messageId === 'string' && row.messageId.length > 0 && row.messageId.length <= 128

async function recoverPhoto(state, checked) {
  const { cfg, thread, row, source, messageScope } = state
  const time = +row.sentAt
  const limit = 20
  const scope = { ...messageScope, conversationId: thread._id }
  const now = new Date()
  const reserved = await Messages.updateOne({
    ...scope, $or: [{ photoLookupAt: { $exists: false } }, { photoLookupAt: { $lte: new Date(+now - 30000) } }],
  }, { $set: { photoLookupAt: now } }, { timestamps: false })
  if (!reserved.modifiedCount) return null
  const search = new URLSearchParams({
    chat_id: String(thread.chatId), limit: String(limit),
    since: new Date(Math.max(historyBoundary(source, thread), time - 1000)).toISOString(),
    until: new Date(time + 1000).toISOString(),
  })
  const rows = await api(cfg, `messaging/messages/?${search}`).catch(() => null)
  if (!Array.isArray(rows)) return null
  const matches = rows.slice(0, limit).filter((m) => m?.message_id === row.messageId &&
    m.message_type === 'image' && matchesChat(m, thread) && Date.parse(m.created_at) === time &&
    m.direction === (row.direction === 'incoming' ? 'inbound' : 'outbound'))
  if (matches.length !== 1) return null
  const fields = radistPhotoFields(matches[0], thread)
  if (!fields.photoSource) return null
  // Как у загрузки истории: никаких внешних запросов под блокировками настроек и ветки.
  return withThread(cfg._id, 'radist-admin', 'config', () => withThread(cfg._id, 'radist', thread.threadKey, async () => {
    const current = await checked()
    if (!current || !mayRecover(current)) return null
    if (current.row.photoSource !== row.photoSource) return current.row.photoSource
    await enrichRadistPhoto(scope, current.row, fields)
    return fields.photoSource
  }))
}

// Даже при массовом открытии старых записей число одновременных загрузок и объём памяти ограничены.
let activePhotos = 0
export async function getRadistPhoto({ tenantId, clientId, messageId, canRead }) {
  if (activePhotos >= 8) return null
  activePhotos += 1
  try {
    const messageScope = { tenantId, _id: messageId }
    const readState = async () => {
      if (!(await canRead())) return null
      const row = await Messages.findOne(messageScope).select('+photoSource').lean()
      if (!isRadistPhoto(row) || !Number.isFinite(+row.sentAt)) return null
      const [thread, cfg, client] = await Promise.all([
        Conversations.findOne({ tenantId, _id: row.conversationId, clientId, status: 'open' }).lean(),
        configs().findOne({ _id: String(tenantId) }),
        Clients.exists({ tenantId, _id: clientId, archive: { $ne: true } }),
      ])
      const source = radistPhotoThreadSource(cfg, thread)
      if (!client || !source || !cfg.credentials || row.kind !== thread.kind || +row.sentAt < historyBoundary(source, thread) ||
        (!source.switchedAt && directConflict(await directSettings(tenantId), source))) return null
      return { cfg, source, thread, row }
    }
    const initial = await readState()
    if (!initial || (!initial.row.photoSource && !mayRecover(initial))) return null
    const { cfg, source, thread } = initial
    const identity = photoStateIdentity(initial)
    const chat = await verifyChat(cfg, source, thread.chatId, thread).catch(() => null)
    if (!chat || chat.blacklist_item_id) return null
    const checked = async () => {
      const current = await readState()
      if (!current || photoStateIdentity(current) !== identity) return null
      const peer = await resolveRadistPeer(current.cfg, current.source, chat)
      return !peer.excluded && !peer.conflict && String(peer.clientId) === String(thread.clientId) ? current : null
    }
    const current = await checked()
    if (!current) return null
    let result = await downloadRadistPhoto(current.row.photoSource)
    if (!result && mayRecover(current)) {
      const after = await checked()
      if (!after || !mayRecover(after)) return null
      const url = await recoverPhoto({ ...after, messageScope }, checked)
      if (url && url !== current.row.photoSource && (await checked())?.row.photoSource === url)
        result = await downloadRadistPhoto(url)
    }
    return result && await checked() ? result : null
  } finally {
    activePhotos -= 1
  }
}
