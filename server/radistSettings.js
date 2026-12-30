import { randomBytes } from 'node:crypto'
import mongoose from 'mongoose'
import Clients from '@models/Clients'
import Conversations from '@models/RadistConversations'
import { radistLabel } from '@helpers/radistAccess'
import Events from '@models/Events'
import SiteSettings from '@models/SiteSettings'
import { getTelegramBusinessOwner } from '@server/telegramBusiness'
import { withThread } from '@server/messengerState'
import { ensureRadistClient, radistChatClientId, radistClientId, radistDraftFilter, syncRecent, threadKey } from './radistMessages'
import { startRadist } from './radistStart'
import { confirmSwitch, directConflict, directSettings, withDirectRadistRoute } from './radistRouting'
import { disconnectCompany, requireRadistAccess, setupCompany } from './radistCompany'
import { changeWizard, wizardStatus } from './radistWizard'
import { normalizeRadistRules, sourceLabel } from './radistRules'
import {
  accountIdentity,
  api,
  configs,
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
export async function radistStatus(tenantId, includeSession = false) {
  const cfg = await configs().findOne({ _id: tenantId })
  const wizard = await wizardStatus(tenantId, cfg, includeSession)
  if (!cfg) return { configured: false, sources: [], threads: [], wizard }
  const custom = await directSettings(tenantId)
  const list = await Conversations.find({ tenantId, companyId: cfg.companyId, status: { $ne: 'private' } })
    .sort({ lastMessageAt: -1 })
    .lean()
  return {
    configured: true,
    wizard,
    companyId: cfg.companyId,
    sources: cfg.sources.map((s) => ({
      id: s.id,
      kind: s.kind,
      name: s.name,
      active: !!s.active,
      pending: !!s.hookId && !s.active,
      missing: !!s.missing,
      ...(s.rules ? { rules: s.rules } : {}),
      directConflict: directConflict(custom, s),
      switched: Boolean(s.active && s.switchedAt),
    })),
    threads: list.map((t) => ({
      id: String(t._id),
      clientId: t.clientId ? String(t.clientId) : '',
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
const telegramFields = [
  'telegramBusinessEnabled', 'telegramBusinessConnectionId', 'telegramBusinessAccountUserId',
  'telegramBusinessBotId', 'telegramBusinessBotToken',
]

async function enable(cfg, source, input, role) {
  const fresh = (await personalSources(cfg)).find(
    (s) => s.id === source.id && s.kind === source.kind
  )
  if (!fresh) throw unchanged()
  const rules = input.rules === undefined ? source.rules : normalizeRadistRules(input.rules)
  const accountId = await accountIdentity(cfg, source)
  if (source.accountId && accountId !== source.accountId) throw unchanged()
  if (['telegram', 'avito'].includes(source.kind) && !accountId) throw unchanged()
  const custom = await directSettings(cfg._id)
  const confirmedSwitch = input.switchDirect === true
  const checkTelegram = source.kind === 'telegram' && confirmedSwitch
  const recover = checkTelegram && custom?.telegramBusinessEnabled === true &&
    custom.telegramBusinessConnectionId && !custom.telegramBusinessAccountUserId
  if (recover) {
    const { telegramBusinessBotToken: token, telegramBusinessConnectionId: connection } = custom
    if (typeof token !== 'string' || !token.trim() || typeof connection !== 'string' || !connection.trim() ||
        !Number.isSafeInteger(Number(accountId)) ||
        await getTelegramBusinessOwner(token, connection) !== accountId) throw unchanged()
  }
  const verified = recover ? { ...custom, telegramBusinessAccountUserId: accountId } : custom
  const route = confirmSwitch(verified, { ...source, accountId }, confirmedSwitch)
  const currentSettings = async () => {
    const current = await directSettings(cfg._id)
    if (checkTelegram && telegramFields.some((key) => current?.[key] !== custom?.[key])) throw unchanged()
    return recover ? verified : current
  }
  if (accountId && cfg.sources.some((s) => s.id !== source.id && s.active && s.kind === source.kind && s.accountId === accountId))
    throw problem('Этот аккаунт уже включён в Ведело.', 409)
  Object.assign(source, { capabilities: fresh.capabilities, ...(accountId ? { accountId } : {}) })
  source.missing = false
  const url = hookUrl()
  const existing = await listHooks(cfg)
  if (!source.hookId) {
    if (existing.some((h) => h.connection_id === source.id && h.url === url))
      throw problem(
        'Для этого адреса уже есть подписка в Радисте. Проверьте её перед подключением.',
        409
      )
    if (checkTelegram) await currentSettings()
    await requireRadistAccess(cfg._id, role)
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
  const subscriptionOk = source.url === url && confirmed(source, await listHooks(cfg))
  const activate = async () => {
    const switched = subscriptionOk ? confirmSwitch(await currentSettings(), source, confirmedSwitch) : null
    if (Boolean(switched) !== Boolean(route) && subscriptionOk) throw unchanged()
    if (subscriptionOk) await requireRadistAccess(cfg._id, role)
    if (switched && recover) {
      const filter = { tenantId: cfg._id }
      for (const key of telegramFields)
        filter[`custom.${key}`] = custom[key] === undefined ? { $exists: false } : { $eq: custom[key] }
      const result = await SiteSettings.updateOne(filter, { $set: { 'custom.telegramBusinessAccountUserId': accountId } })
      if (!result.matchedCount) throw unchanged()
    }
    if (subscriptionOk && !source.active) source.receivingSince = new Date()
    source.active = subscriptionOk
    if (source.active) {
      if (rules) Object.assign(source, { rules, rulesSince: source.rulesSince || new Date() })
      if (switched) Object.assign(source, switched, { historySince: switched.switchedAt })
    }
    await persist(cfg)
  }
  if (['telegram', 'avito'].includes(source.kind)) await withDirectRadistRoute(cfg._id, source.kind, activate)
  else await activate()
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
    delete source.switchedAt
    delete source.directConnection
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
    if (next) {
      s.name = next.name
      s.capabilities = next.capabilities
      if (['telegram', 'avito'].includes(s.kind)) {
        const accountId = await accountIdentity(cfg, s).catch(() => null)
        if (s.active && s.accountId !== accountId) await stop(cfg, s)
        if (!s.accountId && accountId) s.accountId = accountId
      }
    }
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
  const chats = new Map(), peers = new Map()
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
      if (chat.source_chat_id) peers.set(chat.chat_id, String(chat.source_chat_id))
    }
  }
  const taken = await Conversations.distinct('chatId', { tenantId: cfg._id, companyId: cfg.companyId, connectionId: source.id, chatId: { $in: [...chats.keys()] } })
  const used = new Set(taken)
  const usedPeers = new Set(await Conversations.distinct('sourceChatId', { tenantId: cfg._id, companyId: cfg.companyId, connectionId: source.id, sourceChatId: { $in: [...peers.values()] } }))
  return {
    chats: [...chats.values()].filter((row) => !used.has(row.id) && !usedPeers.has(peers.get(row.id))),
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
    if (await Conversations.exists({ tenantId, companyId: cfg.companyId, connectionId: source.id, sourceChatId: String(chat.source_chat_id) })) throw unchanged()
    const name =
      String(chat.name || '')
        .trim()
        .slice(0, 100) || `Клиент ${radistLabel(source.kind)}`
    const create = input.createClient === true
    if (
      (create && clientId) ||
      (!create &&
        (!mongoose.isObjectIdOrHexString(clientId) ||
          !(await Clients.exists({ tenantId, _id: clientId, archive: { $ne: true } }))))
    )
      throw problem('Выберите клиента из своего кабинета или создайте нового.')
    const now = new Date()
    const linkedClientId = create
      ? await ensureRadistClient(tenantId, radistChatClientId(tenantId, key, source, chat), {
          firstName: name,
          preferredContactChannel: 'other',
          preferredContactChannelOther:
            radistLabel(source.kind) + ' · личный чат',
        })
      : clientId
    if (!linkedClientId) throw unchanged()
    const saved = await Conversations.create({
      ...scope,
      companyId: cfg.companyId,
      connectionId: source.id,
      kind: source.kind,
      sourceName: source.name,
      accountId: source.accountId,
      historySince: source.historySince || source.switchedAt,
      chatId,
      sourceChatId: String(chat.source_chat_id),
      clientName: name,
      clientId: linkedClientId,
      status: 'open',
      selectedAt: now,
      leadSince: input.autoLead === true ? now : null,
      ...flags(input),
    })
    if (input.loadHistory === true) await syncRecent(cfg, source, saved)
  })
}

async function bindThread(tenantId, scope, thread, input) {
  const create = input.createClient === true
  if (create ? input.clientId != null : !mongoose.isObjectIdOrHexString(input.clientId) ||
      !(await Clients.exists({ tenantId, _id: input.clientId, archive: { $ne: true } })))
    throw problem('Выберите клиента из своего кабинета.')
  const target = create ? radistClientId(tenantId, 'bind', String(thread._id)) : String(input.clientId).toLowerCase()
  if (thread.clientId && String(thread.clientId) !== target) throw unchanged()
  const clientId = create && !thread.clientId
    ? await ensureRadistClient(tenantId, target, { firstName: thread.clientName || 'Без имени' })
    : thread.clientId || target
  if (!clientId || (create && thread.clientId && !(await Clients.exists({ tenantId, _id: clientId, archive: { $ne: true } }))))
    throw unchanged()

  const open = { ...scope, status: 'open' }
  let { eventId, bindDraftVersion } = thread
  if (bindDraftVersion === undefined) {
    // Черновик мог сохраниться до записи eventId. Не трогаем чужого клиента или изменённый статус.
    const draft = await Events.findOne({
      ...(eventId ? { tenantId, _id: eventId } : radistDraftFilter(thread)),
      clientId: null,
      status: 'draft',
      // Для старой уже связанной ветки восстанавливаем только нетронутый черновик.
      ...(thread.clientId ? { syncVersion: { $in: [null, 0, 1] } } : {}),
    }).select('_id syncVersion').lean()
    bindDraftVersion = draft ? draft.syncVersion ?? 0 : null
    if (draft) eventId = draft._id
    const linked = await Conversations.updateOne({ ...open, clientId: thread.clientId }, {
      $set: { clientId, bindDraftVersion, ...(eventId ? { eventId, autoLead: false } : {}) },
    })
    if (!linked.matchedCount) throw unchanged()
  }
  if (eventId && bindDraftVersion != null) {
    await Events.updateOne({
      tenantId, _id: eventId, clientId: null, status: 'draft',
      syncVersion: bindDraftVersion === 0 ? { $in: [null, 0] } : bindDraftVersion,
    }, { $set: { clientId }, $inc: { syncVersion: 1 } })
    // При повторе исходная версия не совпадёт, если запись уже прошла или её изменили вручную.
    await Conversations.updateOne({ ...open, clientId, eventId, bindDraftVersion }, { $set: { bindDraftVersion: null } })
  }
  return { clientId: String(clientId), threadId: input.id }
}

async function changeThread(cfg, input) {
  const tenantId = cfg._id,
    scope = { tenantId, _id: input.id, companyId: cfg.companyId }
  if (typeof input.id !== 'string' || !mongoose.isObjectIdOrHexString(input.id))
    throw problem('Выберите чат.')
  const item = await Conversations.findOne(scope).lean()
  if (!item) throw problem('Чат не найден.', 404)
  return withThread(tenantId, 'radist', item.threadKey, async () => {
    const thread = await Conversations.findOne(scope).lean()
    if (!thread || thread.status === 'private') throw problem('Чат не найден.', 404)
    if (input.action === 'private') {
      await Conversations.updateOne(scope, { $set: { status: 'private', allowReply: false, autoLead: false, unreadCount: 0 } })
      return
    }
    if (input.action === 'pause') return pause(thread)
    const source = sourceFor(cfg, thread.connectionId)
    if (input.action === 'bind') {
      if (!source?.active || thread.status !== 'open') throw unchanged()
      await verifyChat(cfg, source, thread.chatId, thread)
      return bindThread(tenantId, scope, thread, input)
    }
    if (
      !source?.active ||
      !(await Clients.exists({ tenantId, _id: thread.clientId }))
    )
      throw problem('Проверьте подключение и привязку клиента.', 409)
    if (input.action === 'sync' || input.action === 'older') {
      if (thread.status !== 'open')
        throw problem('Сначала возобновите приём сообщений.', 409)
      return syncRecent(cfg, source, thread, { older: input.action === 'older' })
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
export function changeRadist(tenantId, input, sessionRole) {
  return withThread(tenantId, 'radist-admin', 'config', async () => {
    const role = await requireRadistAccess(tenantId, sessionRole)
    const cfg = await configs().findOne({ _id: tenantId })
    const action = input?.action
    if (['connect', 'bindServer'].includes(action) && role !== 'dev') throw problem('Нет доступа', 403)
    if (['connect', 'register', 'requestAccess', 'bindServer', 'previewExisting', 'linkExisting'].includes(action)) {
      if (cfg)
        throw problem(
          'Радист уже подключён. Сначала отключите прежнюю компанию.',
          409
        )
      const next = await setupCompany(tenantId, input, role)
      if (next) return next
    } else if (!cfg) throw problem('Сначала подключите Радист.', 409)
    else if (['qrStart', 'qrPoll', 'qrSubmit', 'qrCancel', 'qrCheck', 'qrResume'].includes(action)) {
      if (action !== 'qrResume') await changeWizard({ ...cfg, sessionRole: role }, input)
      await requireRadistAccess(tenantId, role)
      return radistStatus(tenantId, true)
    }
    else if (action === 'refresh') await refresh(cfg)
    else if (action === 'disconnect') {
      // Локальный запрет сразу для всех подписок, даже если ключ уже отозван.
      for (const s of cfg.sources) {
        s.active = false
        delete s.switchedAt
        delete s.directConnection
      }
      await persist(cfg)
      for (const s of cfg.sources) await stop(cfg, s)
      for (const s of cfg.sources) await removeSubscription(cfg, s)
      await disconnectCompany(cfg)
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
      await disconnectCompany(cfg)
    } else if (action === 'inbox') {
      const threads = await Conversations.find({ tenantId, companyId: cfg.companyId, clientId: null, status: 'open', connectionId: { $in: cfg.sources.filter((s) => s.active).map((s) => s.id) } }).sort({ lastMessageAt: -1 }).lean()
      return { threads: threads.map((t) => ({ id: String(t._id), source: t.connectionId, chatId: t.chatId,
        kind: t.kind, name: t.clientName, label: sourceLabel(radistLabel(t.kind), sourceFor(cfg, t.connectionId), cfg.sources),
        unreadCount: t.unreadCount, lastMessageText: t.lastMessageText || '', lastMessageAt: t.lastMessageAt || null })) }
    } else if (['update', 'pause', 'sync', 'older', 'bind', 'private'].includes(action)) {
      const result = await changeThread(cfg, input)
      if (['older', 'bind'].includes(action)) return result
    }
    else {
      const source = sourceFor(cfg, input.source)
      if (!source) throw problem('Выберите аккаунт.')
      if (action === 'enable') await enable(cfg, source, input, role)
      else if (action === 'disable') {
        await stop(cfg, source)
        await removeSubscription(cfg, source)
      } else if (!source.active) throw problem('Сначала включите канал.')
      else if (action === 'rules') {
        source.rules = normalizeRadistRules(input.rules)
        source.rulesSince = new Date()
        await persist(cfg)
      }
      else if (action === 'start') return startRadist(cfg, source, input)
      else if (action === 'chats') return listChats(cfg, source, input)
      else if (action === 'attach') await attach(cfg, source, input)
      else throw problem('Неизвестная команда.')
    }
    return radistStatus(tenantId)
  })
}
