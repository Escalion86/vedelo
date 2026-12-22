import Clients from '@models/Clients'
import { recordActivityHistory } from '@server/activityHistory'
import { receiveLead } from '@server/messengerIntake'
import { directSwitched, withDirectRadistRoute } from '@server/radistRouting'
import { withThread } from '@server/messengerState'
import crypto from 'crypto'
import SiteSettings from '@models/SiteSettings'
import { siteSettingsCustomPaths } from '@helpers/siteSettingsCustom.mjs'
import Events from '@models/Events'
import AvitoConversations from '@models/AvitoConversations'
import AvitoMessages from '@models/AvitoMessages'
import {
  normalizePhone,
  sanitizeRawPayload,
  normalizeText,
  readCustomValue,
  findPublicLeadClientByPhone,
} from '@server/publicLeadService'
import { notifyIncomingClientMessage } from '@server/messengerPush'

const AVITO_API_BASE_URL =
  process.env.AVITO_API_BASE_URL || 'https://api.avito.ru'

const getFirstString = (...values) => {
  const value = values.find(
    (item) => item !== undefined && item !== null && String(item).trim()
  )
  return value === undefined || value === null ? '' : String(value).trim()
}

const toObject = (value) =>
  value && typeof value === 'object' && !Array.isArray(value) ? value : {}

const createWebhookToken = () =>
  `avito_${crypto.randomUUID().replace(/-/g, '')}`

const normalizeAvitoSettings = (custom) => ({
  enabled: readCustomValue(custom, 'avitoEnabled') === true,
  clientId: normalizeText(readCustomValue(custom, 'avitoClientId'), 256),
  clientSecret: normalizeText(
    readCustomValue(custom, 'avitoClientSecret'),
    512
  ),
  userId: normalizeText(readCustomValue(custom, 'avitoUserId'), 120),
  webhookToken: normalizeText(
    readCustomValue(custom, 'avitoWebhookToken'),
    160
  ),
  webhookUrl: normalizeText(readCustomValue(custom, 'avitoWebhookUrl'), 1000),
  webhookId: normalizeText(readCustomValue(custom, 'avitoWebhookId'), 160),
  status: normalizeText(readCustomValue(custom, 'avitoStatus'), 80),
  lastError: normalizeText(readCustomValue(custom, 'avitoLastError'), 1000),
  connectedAt: normalizeText(readCustomValue(custom, 'avitoConnectedAt'), 80),
  lastCheckedAt: normalizeText(
    readCustomValue(custom, 'avitoLastCheckedAt'),
    80
  ),
  lastWebhookAt: normalizeText(
    readCustomValue(custom, 'avitoLastWebhookAt'),
    80
  ),
  lastChatId: normalizeText(readCustomValue(custom, 'avitoLastChatId'), 160),
})

const buildPublicBaseUrl = (req) => {
  const envDomain = normalizeText(process.env.DOMAIN, 300)
  if (envDomain) {
    return envDomain.startsWith('http') ? envDomain : `https://${envDomain}`
  }

  const origin = normalizeText(req?.headers?.get?.('origin'), 300)
  if (origin) return origin

  const host = normalizeText(req?.headers?.get?.('host'), 300)
  if (!host) return ''
  const proto = normalizeText(req?.headers?.get?.('x-forwarded-proto'), 20)
  return `${proto || 'https'}://${host}`
}

const buildAvitoWebhookUrl = ({ req, token }) => {
  const baseUrl = buildPublicBaseUrl(req).replace(/\/+$/, '')
  if (!baseUrl || !token) return ''
  return `${baseUrl}/api/integrations/avito/webhook/${token}`
}

const requestAvitoAccessToken = async ({ clientId, clientSecret, signal }) => {
  const body = new URLSearchParams()
  body.set('grant_type', 'client_credentials')
  body.set('client_id', clientId)
  body.set('client_secret', clientSecret)

  const response = await fetch(`${AVITO_API_BASE_URL}/token/`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body,
    signal,
  })
  const payload = await response.json().catch(() => ({}))

  if (!response.ok || !payload?.access_token) {
    const message =
      payload?.error_description ||
      payload?.error ||
      `Avito token request failed: ${response.status}`
    throw new Error(message)
  }

  return payload
}

// Контракт Авито chatRead: без тела, подтверждение всего чата — { ok: true }.
export async function markAvitoChatRead({ accessToken, userId, chatId }) {
  const response = await fetch(
    `${AVITO_API_BASE_URL}/messenger/v1/accounts/${encodeURIComponent(userId)}/chats/${encodeURIComponent(chatId)}/read`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    }
  )
  return response.ok && (await response.json())?.ok === true
}

const registerAvitoWebhook = async ({ accessToken, webhookUrl }) => {
  if (!accessToken || !webhookUrl) return { ok: false, error: 'empty_webhook' }

  const response = await fetch(`${AVITO_API_BASE_URL}/messenger/v3/webhook`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ url: webhookUrl }),
  })
  const payload = await response.json().catch(() => ({}))

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error:
        payload?.error_description ||
        payload?.error ||
        payload?.message ||
        `webhook_register_failed_${response.status}`,
      payload,
    }
  }

  return {
    ok: true,
    webhookId: normalizeText(payload?.id || payload?.webhook_id, 160),
    payload,
  }
}

const sendAvitoMessage = async ({ accessToken, userId, chatId, text }) => {
  if (!accessToken || !userId || !chatId || !text) {
    return { ok: false, error: 'missing_send_params' }
  }

  const response = await fetch(
    `${AVITO_API_BASE_URL}/messenger/v1/accounts/${encodeURIComponent(
      userId
    )}/chats/${encodeURIComponent(chatId)}/messages`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({
        message: {
          text,
        },
        type: 'text',
      }),
    }
  )
  const payload = await response.json().catch(() => ({}))

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      error:
        payload?.error_description ||
        payload?.error ||
        payload?.message ||
        `message_send_failed_${response.status}`,
      payload,
    }
  }

  if (!payload?.id && !payload?.message_id)
    return { ok: false, uncertain: true }
  return { ok: true, payload }
}

const findDeepValue = (source, keys) => {
  const stack = [source]
  const lowerKeys = keys.map((key) => String(key).toLowerCase())
  while (stack.length > 0) {
    const item = stack.shift()
    if (!item || typeof item !== 'object') continue
    for (const [key, value] of Object.entries(item)) {
      if (
        lowerKeys.includes(String(key).toLowerCase()) &&
        value !== undefined &&
        value !== null &&
        String(value).trim()
      ) {
        return value
      }
      if (value && typeof value === 'object') stack.push(value)
    }
  }
  return ''
}

const normalizeAvitoWebhookPayload = (body = {}) => {
  const payload = toObject(body?.payload) || {}
  const value = toObject(payload?.value || body?.value)
  const message = toObject(value?.message || payload?.message || body?.message)
  const chat = toObject(value?.chat || payload?.chat || body?.chat)
  const author = toObject(
    value?.author || message?.author || payload?.author || body?.author
  )
  const item = toObject(value?.item || payload?.item || body?.item)

  const text = normalizeText(
    getFirstString(
      message?.text,
      value?.content?.text,
      value?.text,
      payload?.text,
      body?.text,
      findDeepValue(body, ['message_text', 'messageText'])
    ),
    5000
  )
  const chatId = normalizeText(
    getFirstString(
      chat?.id,
      value?.chat_id,
      payload?.chat_id,
      body?.chat_id,
      findDeepValue(body, ['chatId', 'chat_id'])
    ),
    160
  )
  const messageId = normalizeText(
    getFirstString(
      message?.id,
      value?.id,
      value?.message_id,
      payload?.message_id,
      body?.message_id,
      findDeepValue(body, ['messageId', 'message_id']),
      body?.id
    ),
    160
  )
  const userId = normalizeText(
    getFirstString(
      value?.author_id,
      message?.author_id,
      message?.author?.id,
      value?.author?.id,
      body?.author_id,
      body?.author?.id,
      payload?.author_id
    ),
    160
  )
  const itemId = normalizeText(
    getFirstString(
      item?.id,
      value?.item_id,
      payload?.item_id,
      body?.item_id,
      findDeepValue(body, ['itemId', 'item_id'])
    ),
    160
  )
  const itemTitle = normalizeText(
    getFirstString(
      item?.title,
      value?.item_title,
      payload?.item_title,
      body?.item_title,
      findDeepValue(body, ['itemTitle', 'item_title', 'title'])
    ),
    500
  )
  const authorName = normalizeText(
    getFirstString(
      author?.name,
      author?.username,
      value?.author_name,
      payload?.author_name,
      body?.author_name
    ),
    120
  )
  const phone = normalizePhone(
    getFirstString(
      value?.phone,
      payload?.phone,
      body?.phone,
      author?.phone,
      value?.client_phone
    )
  )

  return {
    source: 'avito',
    sourceLabel: 'Avito',
    name: authorName || 'Клиент Авито',
    phone,
    comment: text || 'Новое сообщение из Avito',
    avitoChatId: chatId,
    avitoMessageId: messageId,
    avitoUserId: userId === '0' ? '' : userId,
    avitoAccountId: normalizeText(
      getFirstString(value?.user_id, payload?.user_id, body?.user_id),
      120
    ),
    avitoItemId: itemId,
    avitoItemTitle: itemTitle,
  }
}

// Не затираем выбранный пользователем приоритет, в том числе при параллельной правке.
const preferAvito = (tenantId, clientId) =>
  Clients.updateOne(
    { tenantId, _id: clientId, preferredContactChannel: { $in: [null, ''] } },
    { $set: { preferredContactChannel: 'avito' }, $inc: { syncVersion: 1 } }
  )

const findClientForAvitoConversation = async ({ tenantId, normalized }) => {
  const { avitoUserId, avitoChatId, avitoAccountId, name, phone } = normalized
  if (avitoUserId && avitoAccountId) {
    const known = await AvitoConversations.findOne({
      tenantId,
      avitoAccountId,
      avitoUserId,
      clientId: { $ne: null },
    })
      .sort({ lastMessageAt: -1 })
      .select('clientId')
      .lean()
    if (known && (await Clients.exists({ _id: known.clientId, tenantId })))
      return known.clientId
  }
  // Один ключ даже у параллельных обращений по двум объявлениям, когда
  // лишь одно из них содержит номер. Имя и номер продавца не ключи клиента.
  const identity = JSON.stringify(
    avitoAccountId && avitoUserId
      ? ['author', avitoAccountId, avitoUserId]
      : ['chat', avitoAccountId, avitoChatId]
  )
  const filter = { tenantId, avitoIdentity: identity }
  const hasPhone = phone?.length >= 10 && phone.length <= 15
  const resolve = async () => {
    if (hasPhone) {
      const registered = await Clients.findOne(filter).select('_id').lean()
      if (registered) return registered._id
      const byPhone = await findPublicLeadClientByPhone(tenantId, phone)
      if (byPhone) return byPhone._id
    }
    let result
    try {
      result = await Clients.findOneAndUpdate(
        filter,
        {
          $setOnInsert: {
            firstName: (name || 'Клиент Авито').slice(0, 100),
            ...(hasPhone ? { phone: Number(phone) } : {}),
            preferredContactChannel: 'avito',
            clientType: 'none',
          },
        },
        { upsert: true, returnDocument: 'after', includeResultMetadata: true }
      )
    } catch (error) {
      if (error.code !== 11000) throw error
      const client = await Clients.findOne(filter).select('_id').lean()
      if (!client) throw error
      return client._id
    }
    const client = result.value
    if (result.lastErrorObject?.upserted) {
      const after = client.toJSON()
      delete after.avitoIdentity
      await recordActivityHistory({
        tenantId,
        entityType: 'client',
        entityId: client._id,
        operation: 'create',
        source: 'avito',
        after,
      })
    }
    return client._id
  }
  return hasPhone
    ? withThread(tenantId, 'avito-phone', phone, resolve)
    : resolve()
}

const appendMessageToExistingEvent = async ({
  event,
  normalized,
  rawPayload,
}) => {
  const clientData = toObject(event.clientData)
  const lead = toObject(clientData.lead)
  const messages = Array.isArray(lead.messages) ? lead.messages.slice(-49) : []
  const nextMessage = {
    id: normalized.avitoMessageId,
    text: normalized.comment,
    receivedAt: new Date().toISOString(),
    raw: rawPayload,
  }

  const duplicateMessage =
    nextMessage.id && messages.some((item) => item?.id === nextMessage.id)
  const nextLead = {
    ...lead,
    ...normalized,
    raw: rawPayload,
    lastMessageAt: new Date().toISOString(),
    messages: duplicateMessage ? messages : [...messages, nextMessage],
  }

  event.clientData = {
    ...clientData,
    source: 'Avito',
    sourceLabel: 'Avito',
    createdViaApi: true,
    lead: nextLead,
  }

  if (
    normalized.comment &&
    !String(event.description || '').includes(normalized.comment)
  ) {
    event.description =
      `${event.description || ''}\n\nAvito: ${normalized.comment}`.trim()
  }

  await event.save()
  return event
}

const notifyAvitoMessage = async ({
  tenantId,
  event,
  conversation,
  normalized,
}) =>
  notifyIncomingClientMessage({
    tenantId,
    provider: 'avito',
    messageId: normalized.avitoMessageId,
    messageText: normalized.comment,
    clientId: conversation?.clientId || event?.clientId,
    clientName: conversation?.clientName || normalized.name,
    conversationId: conversation?._id,
    unreadCount: conversation?.unreadCount || 0,
    associatedEvent: event,
  }).catch((error) => {
    console.error('Не удалось отправить push о сообщении Avito', error)
    return null
  })

const createOrUpdateAvitoLead = ({ tenantId, siteSettings, body }) => withDirectRadistRoute(tenantId, 'avito', async () => {
  const normalized = normalizeAvitoWebhookPayload(body)
  const settings = normalizeAvitoSettings(siteSettings?.custom)
  const account = normalized.avitoAccountId || settings.userId
  if (settings.userId && account !== settings.userId)
    return { ok: false, status: 409, error: 'account_changed' }
  if (await directSwitched(tenantId, 'avito', account))
    return { ok: true, created: false, normalized: {} }
  normalized.avitoAccountId = account
  if (
    (body?.payload?.type && body.payload.type !== 'message') ||
    body?.payload?.value?.type === 'system'
  )
    return { ok: true, created: false, normalized }
  if (
    (account && normalized.avitoUserId === account) ||
    body?.payload?.value?.direction === 'out'
  )
    return { ok: true, created: false, normalized }
  return receiveLead({
    tenantId,
    provider: 'avito',
    normalized,
    rawPayload: sanitizeRawPayload(body),
    checkAccount: (thread) =>
      avitoAccountMatches(thread, account, normalized.avitoUserId),
    resolveClient: () =>
      findClientForAvitoConversation({ tenantId, normalized }),
    ensureClient: (clientId) => preferAvito(tenantId, clientId),
    append: appendMessageToExistingEvent,
    notify: notifyAvitoMessage,
  })
})

// user_id — владелец, author_id — собеседник. Старое avitoUserId неоднозначно.
export function avitoAccountMatches(thread, account, authorId) {
  const value = thread.raw?.payload?.value || thread.raw?.value
  if (value?.chat_id != null && String(value.chat_id) !== thread.avitoChatId)
    return false
  const sourceAccount = value?.user_id != null ? String(value.user_id) : ''
  if (sourceAccount && sourceAccount !== account) return false
  const original = thread.avitoAccountId || sourceAccount
  const author =
    (thread.avitoAccountId && thread.avitoUserId) ||
    String(value?.author_id || '')
  if (authorId && author && author !== '0' && authorId !== author) return false
  return Boolean(original && original === account) || (!original && !account)
}

export async function linkAvitoDraft({ tenantId, eventId, account }) {
  if (await directSwitched(tenantId, 'avito', account))
    throw Object.assign(new Error('Прямой канал в архиве.'), { status: 409, code: 'account_changed' })
  const query = {
    _id: eventId,
    tenantId,
    status: 'draft',
    'clientData.lead.source': 'avito',
  }
  const draft = await Events.findOne(query).lean()
  const chatId = draft?.clientData?.lead?.avitoChatId
  if (!chatId) return null
  return withThread(tenantId, 'avito', chatId, async () => {
    const event = await Events.findOne({
      ...query,
      'clientData.lead.avitoChatId': chatId,
    }).lean()
    const scope = { tenantId, eventId, avitoChatId: chatId }
    const thread = await AvitoConversations.findOne(scope).lean()
    if (!event || !thread) return null
    if (!account || !avitoAccountMatches(thread, account)) throw conflict()
    const previous = event.clientId || thread.clientId
    if (previous && !(await Clients.exists({ tenantId, _id: previous })))
      throw conflict()
    if (
      event.clientId &&
      thread.clientId &&
      String(event.clientId) !== String(thread.clientId)
    )
      throw conflict()
    const normalized = normalizeAvitoWebhookPayload(
      thread.raw || event.clientData.lead.raw || {}
    )
    if (
      normalized.avitoUserId === account ||
      (normalized.avitoChatId && normalized.avitoChatId !== chatId) ||
      !avitoAccountMatches(thread, account, normalized.avitoUserId)
    )
      throw conflict()
    if (!normalized.avitoUserId && thread.avitoAccountId && thread.avitoUserId)
      normalized.avitoUserId = thread.avitoUserId
    const clientId =
      previous ||
      (await findClientForAvitoConversation({
        tenantId,
        normalized: {
          ...normalized,
          avitoAccountId: account,
          avitoChatId: chatId,
          name: thread.clientName || normalized.name,
        },
      }))
    await preferAvito(tenantId, clientId)
    const updated = await Events.updateOne(
      { ...query, 'clientData.lead.avitoChatId': chatId, clientId: null },
      { $set: { clientId }, $inc: { syncVersion: 1 } }
    )
    if (!updated.matchedCount && !(await Events.exists({ ...query, clientId })))
      throw conflict()
    if (updated.matchedCount)
      await recordActivityHistory({
        tenantId,
        entityType: 'event',
        entityId: event._id,
        operation: 'update',
        source: 'avito',
        before: event,
        after: { ...event, clientId },
      })
    const linked = await AvitoConversations.updateOne(
      { ...scope, _id: thread._id, clientId: { $in: [null, clientId] } },
      {
        $set: {
          clientId,
          avitoAccountId: account,
          avitoUserId: normalized.avitoUserId || '',
        },
      }
    )
    if (!linked.matchedCount) throw conflict()
    await AvitoMessages.updateMany(
      { tenantId, conversationId: thread._id, clientId: null },
      { $set: { clientId } }
    )
    return { clientId: String(clientId), conversationId: String(thread._id) }
  })
}
const conflict = () =>
  Object.assign(
    new Error('Не удалось однозначно определить аккаунт или клиента Авито'),
    { status: 409 }
  )

const updateAvitoCustom = async ({ tenantId, patch }) => {
  return SiteSettings.findOneAndUpdate(
    { tenantId },
    { $set: { tenantId, ...siteSettingsCustomPaths(patch) } },
    { upsert: true, returnDocument: 'after' }
  ).lean()
}

export {
  buildAvitoWebhookUrl,
  createOrUpdateAvitoLead,
  createWebhookToken,
  normalizeAvitoSettings,
  registerAvitoWebhook,
  requestAvitoAccessToken,
  sendAvitoMessage,
  updateAvitoCustom,
}
