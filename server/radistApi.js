import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  hkdfSync,
} from 'node:crypto'
import mongoose from 'mongoose'
import { radistLabel } from '@helpers/radistAccess'

export const configs = () =>
  mongoose.connection.db.collection('radistIntegrations')
export const problem = (message, status = 400) =>
  Object.assign(new Error(message), {
    status,
    code: 'radist_error',
    publicError: true,
  })
export const positive = (n) =>
  Number.isSafeInteger(n) && n > 0 && n <= 2147483647
export const hookDigest = (token) =>
  createHash('sha256').update(token).digest('hex')
export const hookEvents = [
  'messages.create',
  'messages.delivery.read',
  'messages.delivery.error',
  'messages.delivery.delivered',
]
// Публичный адрес кабинета за прокси задаёт сервер, а не заголовки запроса.
export function radistOrigin(req) {
  const value = process.env.DOMAIN || process.env.NEXTAUTH_URL || process.env.RADIST_PUBLIC_ORIGIN
  if (value) {
    try {
      const url = new URL(value.includes('://') ? value : `https://${value}`)
      if (url.protocol === 'https:' && !url.username && !url.password) return url.origin
    } catch {
      // Без доверенного HTTPS-адреса оставляем локальную проверку.
    }
  }
  return new URL(req.url).origin
}
export function hookUrl() {
  const value =
    process.env.RADIST_PUBLIC_ORIGIN ||
    process.env.DOMAIN ||
    process.env.NEXTAUTH_URL
  let url
  try {
    url = new URL(value?.includes('://') ? value : `https://${value || ''}`)
  } catch {
    /* проверка ниже */
  }
  if (
    !url ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
    throw problem(
      'Для приёма сообщений настройте публичный адрес Ведело по HTTPS.',
      503
    )
  return url.origin + '/api/integrations/radist/webhook'
}

// Ключ хранится не в общих настройках сайта. Шифротекст привязан к кабинету и компании.
const binding = (cfg) => `vedelo:radist:v1:${cfg._id}:${cfg.companyId}`
function keyFor(cfg) {
  const master =
    process.env.RADIST_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || ''
  if (master.length < 32)
    throw problem('На сервере не настроен ключ шифрования Радиста.', 503)
  return hkdfSync('sha256', master, 'vedelo:radist', binding(cfg), 32)
}
export function seal(cfg, key) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', keyFor(cfg), iv)
  cipher.setAAD(Buffer.from(binding(cfg)))
  const data = Buffer.concat([cipher.update(key, 'utf8'), cipher.final()])
  return [iv, cipher.getAuthTag(), data]
    .map((b) => b.toString('base64url'))
    .join('.')
}
export function unseal(cfg) {
  try {
    const [iv, tag, data] = cfg.credentials
      .split('.')
      .map((v) => Buffer.from(v, 'base64url'))
    const cipher = createDecipheriv('aes-256-gcm', keyFor(cfg), iv)
    cipher.setAAD(Buffer.from(binding(cfg)))
    cipher.setAuthTag(tag)
    return Buffer.concat([cipher.update(data), cipher.final()]).toString('utf8')
  } catch {
    throw problem(
      'Не удалось прочитать ключ. Проверьте настройки шифрования на сервере.',
      503
    )
  }
}
export const partnerCompany = id => id === 208055 || id === Number(process.env.RADIST_PARTNER_COMPANY_ID)
export const partnerKey = key => !!key && key.trim() === process.env.RADIST_PARTNER_API_KEY?.trim()
export const validKey = key => typeof key === 'string' && /^[!-~]{8,4096}$/.test(key)
export const partnerReady = () => validKey(process.env.RADIST_PARTNER_API_KEY?.trim()) &&
  /^[1-9]\d*$/.test(process.env.RADIST_PARTNER_COMPANY_ID) && positive(Number(process.env.RADIST_PARTNER_COMPANY_ID))
export function registerPartnerClient(body) {
  if (!partnerReady()) throw problem('Регистрация недоступна.', 503)
  return request(process.env.RADIST_PARTNER_API_KEY.trim(),
    `companies/${process.env.RADIST_PARTNER_COMPANY_ID}/partners/clients/`, { method: 'POST', body }, true)
}
async function request(key, path, { method = 'GET', body } = {}, registration = false) {
  if (!registration && partnerKey(key)) throw problem('Недопустимый ключ.', 403)
  let response
  try {
    response = await fetch('https://api.radist.online/v2/' + path, {
      method,
      headers: {
        'X-Api-Key': key,
        Accept: 'application/json',
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(10000),
    })
  } catch {
    throw problem('Радист не подтвердил запрос. Проверьте подключение.', 502)
  }
  if (!response.ok) {
    if (registration || /\/(login|init|status)$/.test(path) || (method === 'POST' && path.endsWith('/connections/'))) {
      const status = response.status
      const detail = status < 500 ? JSON.stringify(await response.json().catch(() => null)).slice(0, 4096) : ''
      const exists = registration && [400,409,422].includes(status) &&
        /(?:email|e-mail|почт).{0,90}(?:exists|already|taken|used|занят|существ|зарегистрир)|(?:already|существ|зарегистрир).{0,90}(?:email|e-mail|почт)/i.test(detail)
      throw Object.assign(problem(exists ? 'Адрес уже зарегистрирован.' : 'Радист не подтвердил операцию.',
        exists ? 409 : [400,401,403,409,422,429].includes(status) ? status : 502), {
        wizardCode: exists ? 'email_exists' : 'provider_error',
        deleted: status === 409 && /\b10018\b/.test(detail),
        wrongPassword: status === 400 && /\b30004\b/.test(detail),
      })
    }
    if (response.status === 429)
      throw problem('Радист ограничил частоту запросов. Повторите позже.', 429)
    if ([401, 403].includes(response.status))
      throw Object.assign(problem(
        'Проверьте ключ Радиста и права на сообщения и вебхуки.',
        403
      ), { wizardCode: 'provider_error' })
    if (response.status === 409)
      throw problem(
        'Подписка уже существует. Проверьте настройки вебхуков в Радисте.',
        409
      )
    throw problem(
      'Радист отклонил запрос. Проверьте подключение и доступ к чату.',
      502
    )
  }
  if (method === 'DELETE') return null
  return response.json().catch(() => {
    throw problem('Радист вернул неполный ответ.', 502)
  })
}
export const api = (cfg, path, options) =>
  request(unseal(cfg), `companies/${cfg.companyId}/${path}`, options)
export async function connectAccount(tenantId, { apiKey, companyId }, exclusive = false) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : ''
  if (!validKey(key)) throw problem('Введите ключ API Радиста.')
  if (partnerCompany(companyId) || partnerKey(key)) throw problem('Недопустимая привязка.', 403)
  const user = await request(key, 'users/me')
  // До фильтрации партнёрских компаний: даже второй недоступный номер неоднозначен.
  if (exclusive && (user?.is_partner || !Array.isArray(user?.companies) ||
    user.companies.length !== 1 || user.companies[0] !== companyId))
    throw problem('Нужен ключ только для компании из заявки.', 403)
  let ids = Array.isArray(user?.companies)
    ? user.companies.filter(positive)
    : []
  if (!ids.length) {
    const result = await request(key, 'companies/')
    ids = (result.companies || []).map((c) => c.id).filter(positive)
  }
  ids = ids.filter(id => !partnerCompany(id))
  if (!ids.length) throw problem('У ключа нет доступных компаний.', 403)
  if (companyId == null && ids.length > 1) return { companies: ids }
  const id = companyId ?? ids[0]
  if (!ids.includes(id))
    throw problem('Эта компания недоступна с указанным ключом.', 403)
  const company = await request(key, `companies/${id}`)
  if (company?.id !== id || company.is_partner !== false)
    throw problem('Не подтверждена клиентская компания Радиста.', 403)
  const cfg = { _id: String(tenantId), companyId: id }
  cfg.credentials = seal(cfg, key)
  cfg.sources = await personalSources(cfg)
  if (exclusive) {
    const page = await api(cfg, 'connections/')
    if (!Array.isArray(page?.connections) || !Number.isSafeInteger(page.count) ||
      page.count < page.connections.length || (page.count && !page.connections.length) ||
      !Array.isArray(await api(cfg, 'webhooks/')))
      throw problem('Не подтверждён доступ к подключениям и подпискам.', 502)
  }
  for (const source of cfg.sources) {
    const accountId = await accountIdentity(cfg, source).catch((error) => {
      if (exclusive && [401, 403].includes(error.status)) throw error
      return null
    })
    if (accountId) source.accountId = accountId
  }
  return cfg
}
export async function personalSources(cfg) {
  const rows = await api(cfg, 'messaging/chats/sources/')
  if (!Array.isArray(rows))
    throw problem('Радист не вернул список подключений.', 502)
  return rows
    .filter((s) => positive(s.connection_id) && radistLabel(s.type))
    .map((s) => ({
      id: s.connection_id,
      kind: s.type,
      name: String(s.name || '')
        .trim()
        .slice(0, 90),
      capabilities: {
        phone: s.create_chat?.with_phone === true,
        user_name: s.create_chat?.with_username === true,
        chat_id: s.create_chat?.with_chat_id === true,
      },
    }))
}
export const sourceFor = (cfg, id) =>
  cfg?.sources?.find((s) => s.id === id && radistLabel(s.kind))

export async function accountIdentity(cfg, source) {
  if (!['telegram', 'avito'].includes(source.kind)) return null
  const row = await api(cfg, `connections/${source.id}`)
  const value = row?.params?.user_id
  if (row?.id !== source.id || row.type !== source.kind ||
      !['number', 'string'].includes(typeof value) || !/^[1-9]\d{0,19}$/.test(String(value))) return null
  return String(value)
}
export const unchanged = () =>
  problem('Изменился аккаунт или диалог. Проверьте подключение Радиста.', 409)
export async function verifyChat(cfg, source, chatId, thread) {
  if (!positive(chatId) || !source?.active)
    throw problem('Выберите подключённый личный аккаунт.')
  if (['telegram', 'avito'].includes(source.kind) &&
      (!source.accountId || source.accountId !== await accountIdentity(cfg, source))) throw unchanged()
  const ch = await api(cfg, `messaging/chats/${chatId}`)
  if (
    ch?.chat_id !== chatId ||
    ch.connection_id !== source.id ||
    ch.is_group !== false ||
    !ch.source_chat_id ||
    (thread &&
      (thread.kind !== source.kind ||
        cfg.companyId !== thread.companyId ||
        thread.sourceChatId !== String(ch.source_chat_id) ||
        (thread.accountId && thread.accountId !== source.accountId)))
  )
    throw unchanged()
  return ch
}
