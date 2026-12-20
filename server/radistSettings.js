import { randomBytes } from 'node:crypto'
import mongoose from 'mongoose'
import Clients from '@models/Clients'
import Conversations from '@models/RadistConversations'
import { radistLabel } from '@helpers/radistAccess'
import { withThread } from '@server/messengerState'
import { syncRecent, threadKey } from './radistMessages'
import {
  api,
  configs,
  connectAccount,
  hookDigest,
  hookEvents,
  hookUrl,
  personalSources,
  positive,
  problem,
  sourceFor,
  unchanged,
  verifyChat,
} from './radistApi'

// Только явно перечисленные поля можно вернуть в браузер.
export async function radistStatus(tenantId) {
  const cfg = await configs().findOne(
    { _id: tenantId },
    { projection: { credentials: 0 } }
  )
  if (!cfg) return { configured: false, sources: [], threads: [] }
  const list = await Conversations.find({ tenantId, companyId: cfg.companyId })
    .sort({ lastMessageAt: -1 })
    .lean()
  return {
    configured: true,
    companyId: cfg.companyId,
    sources: cfg.sources.map((s) => ({
      id: s.id,
      kind: s.kind,
      name: s.name,
      active: !!s.active,
      pending: !!s.hookId && !s.active,
      missing: !!s.missing,
    })),
    threads: list.map((t) => ({
      id: String(t._id),
      clientId: String(t.clientId),
      source: t.connectionId,
      chatId: t.chatId,
      name: t.clientName,
      active: t.status === 'open',
      allowReply: t.allowReply,
      autoLead: t.autoLead,
      hasLead: !!t.eventId,
      unreadCount: t.unreadCount,
    })),
  }
}
const persist = async (cfg) => {
  const result = await configs().updateOne(
    { _id: cfg._id, companyId: cfg.companyId },
    { $set: { sources: cfg.sources } }
  )
  if (!result.matchedCount) throw unchanged()
}
async function listHooks(cfg) {
  const rows = await api(cfg, 'webhooks/')
  if (!Array.isArray(rows))
    throw problem('Не удалось проверить подписки Радиста.', 502)
  return rows
}
const own = (source, hook) =>
  hook?.id === source.hookId &&
  hook?.connection_id === source.id &&
  hook?.url === source.url
const confirmed = (source, rows) =>
  rows.some(
    (h) =>
      own(source, h) &&
      h.has_secret === true &&
      hookEvents.every((e) => h.events?.includes(e))
  )
async function enable(cfg, source) {
  const fresh = (await personalSources(cfg)).find(
    (s) => s.id === source.id && s.kind === source.kind
  )
  if (!fresh) throw unchanged()
  source.missing = false
  const url = hookUrl()
  const existing = await listHooks(cfg)
  if (!source.hookId) {
    if (existing.some((h) => h.connection_id === source.id && h.url === url))
      throw problem(
        'Для этого адреса уже есть подписка в Радисте. Проверьте её перед подключением.',
        409
      )
    const secret = randomBytes(32).toString('base64url')
    const hook = await api(cfg, 'webhooks/', {
      method: 'POST',
      body: { connection_id: source.id, url, events: hookEvents, secret },
    })
    if (
      !/^[a-f0-9-]{36}$/i.test(hook?.id) ||
      hook.connection_id !== source.id ||
      hook.url !== url
    )
      throw problem('Радист не подтвердил создание подписки.', 502)
    Object.assign(source, {
      hookId: hook.id,
      url,
      digest: hookDigest(secret),
      active: false,
    })
    // При сбое чтения можно проверить или удалить именно нашу подписку, не создавая вторую.
    await persist(cfg)
  }
  source.active = source.url === url && confirmed(source, await listHooks(cfg))
  await persist(cfg)
  if (!source.active)
    throw problem(
      'Радист не подтвердил защищённую подписку. Отключите канал и включите его снова.',
      409
    )
}
async function pause(thread) {
  const { tenantId, _id } = thread
  await Conversations.updateOne(
    { tenantId, _id },
    { $set: { status: 'paused', allowReply: false, autoLead: false } }
  )
}
async function stop(cfg, source) {
  if (source.active) {
    source.active = false
    await persist(cfg)
  }
  const open = await Conversations.find({
    tenantId: cfg._id,
    companyId: cfg.companyId,
    connectionId: source.id,
    status: 'open',
  }).lean()
  for (const row of open)
    await withThread(cfg._id, 'radist', row.threadKey, () => pause(row))
}
async function removeSubscription(cfg, source) {
  if (!source.hookId) return
  const hook = (await listHooks(cfg)).find((h) => h.id === source.hookId)
  if (hook) {
    if (!own(source, hook)) throw changedHook()
    await api(cfg, `webhooks/${source.hookId}`, { method: 'DELETE' })
    if ((await listHooks(cfg)).some((h) => h.id === source.hookId))
      throw changedHook()
  }
  delete source.hookId
  delete source.url
  delete source.digest
  await persist(cfg)
}
const changedHook = () =>
  problem(
    'Приём остановлен, но удаление подписки не подтверждено. Проверьте вебхуки в Радисте.',
    409
  )
async function refresh(cfg) {
  const fresh = await personalSources(cfg)
  const rows = await listHooks(cfg)
  for (const s of cfg.sources) {
    const next = fresh.find((v) => v.id === s.id && v.kind === s.kind)
    s.missing = !next
    if (next) s.name = next.name
    if (s.active && (!next || s.url !== hookUrl() || !confirmed(s, rows)))
      await stop(cfg, s)
    if (s.hookId && !rows.some((h) => h.id === s.hookId)) {
      delete s.hookId
      delete s.url
      delete s.digest
    }
  }
  cfg.sources = cfg.sources.filter((s) => !s.missing || s.hookId)
  for (const item of fresh) if (!sourceFor(cfg, item.id)) cfg.sources.push(item)
  await persist(cfg)
}
async function listChats(cfg, source, input) {
  const params = new URLSearchParams({
    connection_ids: String(source.id),
    limit: '25',
  })
  const query =
    typeof input.query === 'string' ? input.query.trim().slice(0, 128) : ''
  if (query) params.set('query', query)
  if (
    typeof input.cursor === 'string' &&
    input.cursor.length <= 8192 &&
    input.cursor
  )
    params.set('cursor', input.cursor)
  const response = await api(cfg, 'messaging/chats/with_contacts/?' + params)
  const chats = new Map()
  for (const contact of response.data || []) {
    if (contact.is_group) continue
    for (const chat of contact.chats || []) {
      if (
        chat.connection_id !== source.id ||
        chat.is_group !== false ||
        !positive(chat.chat_id)
      )
        continue
      chats.set(chat.chat_id, {
        id: chat.chat_id,
        name: String(contact.contact_name || chat.name || 'Без имени').slice(
          0,
          100
        ),
      })
    }
  }
  return {
    chats: [...chats.values()],
    cursor: response.response_metadata?.next_cursor || '',
  }
}
const flags = (input) => ({
  allowReply: input.allowReply === true,
  autoLead: input.autoLead === true,
})
async function attach(cfg, source, input) {
  const tenantId = cfg._id,
    { clientId, chatId } = input
  const key = threadKey(cfg.companyId, source.id, chatId)
  if (!positive(chatId)) throw problem('Выберите диалог.')
  await withThread(tenantId, 'radist', key, async () => {
    const scope = { tenantId, threadKey: key }
    const thread = await Conversations.findOne(scope).lean()
    if (thread)
      throw problem(
        'Чат уже связан с клиентом. Откройте настройки этого чата.',
        409
      )
    const chat = await verifyChat(cfg, source, chatId)
    const name =
      String(chat.name || '')
        .trim()
        .slice(0, 100) || `Клиент ${radistLabel(source.kind)}`
    const create = input.createClient === true
    if (
      (create && clientId) ||
      (!create &&
        (!mongoose.isObjectIdOrHexString(clientId) ||
          !(await Clients.exists({ tenantId, _id: clientId }))))
    )
      throw problem('Выберите клиента из своего кабинета или создайте нового.')
    const now = new Date()
    const client = create
      ? await Clients.create({
          tenantId,
          firstName: name,
          preferredContactChannel: 'other',
          preferredContactChannelOther:
            radistLabel(source.kind) + ' · личный чат',
        })
      : null
    await Conversations.create({
      ...scope,
      companyId: cfg.companyId,
      connectionId: source.id,
      kind: source.kind,
      chatId,
      sourceChatId: String(chat.source_chat_id),
      clientName: name,
      clientId: client?._id || clientId,
      status: 'open',
      selectedAt: now,
      leadSince: input.autoLead === true ? now : null,
      ...flags(input),
    })
  })
}
async function changeThread(cfg, input) {
  const tenantId = cfg._id,
    scope = { tenantId, _id: input.id, companyId: cfg.companyId }
  if (typeof input.id !== 'string' || !mongoose.isObjectIdOrHexString(input.id))
    throw problem('Выберите чат.')
  const item = await Conversations.findOne(scope).lean()
  if (!item) throw problem('Чат не найден.', 404)
  await withThread(tenantId, 'radist', item.threadKey, async () => {
    const thread = await Conversations.findOne(scope).lean()
    if (input.action === 'pause') return pause(thread)
    const source = sourceFor(cfg, thread.connectionId)
    if (
      !source?.active ||
      !(await Clients.exists({ tenantId, _id: thread.clientId }))
    )
      throw problem('Проверьте подключение и привязку клиента.', 409)
    if (input.action === 'sync') {
      if (thread.status !== 'open')
        throw problem('Сначала возобновите приём сообщений.', 409)
      return syncRecent(cfg, source, thread)
    }
    await verifyChat(cfg, source, thread.chatId, thread)
    const options = flags(input)
    if (thread.eventId) options.autoLead = false
    if (options.autoLead && !thread.autoLead) options.leadSince = new Date()
    if (thread.status !== 'open') options.selectedAt = new Date()
    await Conversations.updateOne(scope, {
      $set: { ...options, status: 'open' },
    })
  })
}
export function changeRadist(tenantId, input) {
  return withThread(tenantId, 'radist-admin', 'config', async () => {
    const cfg = await configs().findOne({ _id: tenantId })
    const action = input?.action
    if (action === 'connect') {
      if (cfg)
        throw problem(
          'Радист уже подключён. Сначала отключите прежнюю компанию.',
          409
        )
      const next = await connectAccount(tenantId, input)
      if (next.companies) return next
      await configs().insertOne(next)
    } else if (!cfg) throw problem('Сначала подключите Радист.', 409)
    else if (action === 'refresh') await refresh(cfg)
    else if (action === 'disconnect') {
      // Локальный запрет сразу для всех подписок, даже если ключ уже отозван.
      for (const s of cfg.sources) s.active = false
      await persist(cfg)
      for (const s of cfg.sources) await stop(cfg, s)
      for (const s of cfg.sources) await removeSubscription(cfg, s)
      await configs().deleteOne({ _id: tenantId, companyId: cfg.companyId })
    } else if (action === 'forget') {
      if (
        input.confirmed !== true ||
        cfg.sources.some((s) => s.active) ||
        (await Conversations.exists({
          tenantId,
          companyId: cfg.companyId,
          status: 'open',
        }))
      )
        throw problem('Сначала отключите все каналы.', 409)
      await configs().deleteOne({ _id: tenantId, companyId: cfg.companyId })
    } else if (['update', 'pause', 'sync'].includes(action))
      await changeThread(cfg, input)
    else {
      const source = sourceFor(cfg, input.source)
      if (!source) throw problem('Выберите личный ВК или МАКС.')
      if (action === 'enable') await enable(cfg, source)
      else if (action === 'disable') {
        await stop(cfg, source)
        await removeSubscription(cfg, source)
      } else if (!source.active) throw problem('Сначала включите канал.')
      else if (action === 'chats') return listChats(cfg, source, input)
      else if (action === 'attach') await attach(cfg, source, input)
      else throw problem('Неизвестная команда.')
    }
    return radistStatus(tenantId)
  })
}
