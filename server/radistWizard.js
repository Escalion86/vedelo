import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import sharp from 'sharp'
import {
  api,
  configs,
  hookDigest,
  partnerCompany,
  personalSources,
  positive,
  problem,
  seal,
  unchanged,
  unseal,
} from './radistApi'
import { claimCompany, companyStatus, requireRadistAccess } from './radistCompany'

const kinds = ['vk_direct', 'telegram', 'max_personal', 'whatsapp']
const attempts = () => mongoose.connection.db.collection('radistConnectionAttempts')
const qrImages = () => mongoose.connection.db.collection('radistWizardQr')
const scope = (cfg) => ({ tenantId: cfg._id, companyId: cfg.companyId })
const binding = (cfg) => ({
  _id: cfg._id,
  companyId: cfg.companyId,
  credentials: cfg.credentials,
})
const invalid = () => problem('Радист не подтвердил состояние входа.', 502)
const busy = () => problem('Подключение уже существует или ожидает проверки.', 409)
const post = (cfg, path, body) => api(cfg, path, { method: 'POST', body })
const live = (s) => s && s.until > Date.now()
const pngPrefix = 'data:image/png;base64,'
async function png(value) {
  if (typeof value !== 'string' || value.length > 350000 || !value.startsWith(pngPrefix))
    throw invalid()
  const bytes = Buffer.from(value.slice(pngPrefix.length), 'base64')
  if (
    pngPrefix + bytes.toString('base64') !== value ||
    bytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a'
  )
    throw invalid()
  // Декодируем заново: не отдаём метаданные и произвольный хвост картинки.
  const data = await sharp(bytes, { limitInputPixels: 2048 * 2048 })
    .png()
    .toBuffer()
    .catch(() => null)
  if (!data || data.length > 256 * 1024) throw invalid()
  return pngPrefix + data.toString('base64')
}
async function setQr(s, value, expires) {
  const end = typeof expires === 'string' && Date.parse(expires)
  if (!end || end <= Date.now()) throw invalid()
  const qr = await png(value)
  const digest = hookDigest(qr)
  // Повтор той же картинки при опросе не начинает новый срок.
  const until = Math.min(end, s.until, digest === s.qrDigest ? s.qrUntil : Infinity)
  if (until <= Date.now()) throw invalid()
  s.qr = qr
  s.qrDigest = digest
  s.qrUntil = until
  s.step = 'qr'
}
// Отдельный контекст шифрования: нельзя переставить сессию между привязками или вместо ключа.
const envelope = (cfg) => ({
  _id: `${cfg._id}:login:${hookDigest(cfg.credentials)}`,
  companyId: cfg.companyId,
})
const qrEnvelope = (cfg, s) => ({
  ...envelope(cfg),
  _id: `${envelope(cfg)._id}:qr:${s.id}:${s.qrDigest}:${s.qrUntil}`,
})
async function readSession(cfg) {
  if (!live(cfg.wizardSession)) return null
  const s = JSON.parse(unseal({ ...envelope(cfg), credentials: cfg.wizardSession.box }))
  if (!live(s) || !kinds.includes(s.kind)) return null
  if (s.step === 'qr' && s.qrDigest && s.qrUntil > Date.now()) {
    const row = await qrImages().findOne({ ...scope(cfg), attemptId: s.id,
      expiresAt: { $gt: new Date(), $eq: new Date(s.qrUntil) } })
    if (row) s.qr = unseal({ ...qrEnvelope(cfg, s), credentials: row.box })
  }
  return s
}
async function save(cfg, s, extra = {}) {
  await guard(cfg, s)
  let wizardSession = null
  if (s) {
    const { qr, ...state } = s
    if (qr && s.step === 'qr') {
      // Временная коллекция общая для процессов. TTL удаляет запись асинхронно.
      const images = qrImages()
      await images.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 })
      state.qrDigest = hookDigest(qr)
      await images.replaceOne({ _id: cfg._id, tenantId: cfg._id }, {
        _id: cfg._id, ...scope(cfg), attemptId: s.id, expiresAt: new Date(s.qrUntil),
        box: seal(qrEnvelope(cfg, state), qr),
      }, { upsert: true })
    } else delete state.qrDigest
    wizardSession = { until: state.until, box: seal(envelope(cfg), JSON.stringify(state)) }
  }
  if (!s?.qr) await qrImages().deleteOne(scope(cfg))
  const result = await configs().updateOne(binding(cfg), { $set: { wizardSession, ...extra } })
  if (!result.matchedCount) throw unchanged()
}
async function guard(cfg, s) {
  await requireRadistAccess(cfg._id, cfg.sessionRole)
  if (!(await configs().findOne(binding(cfg), { projection: { _id: 1 } })) || (s && !live(s)))
    throw unchanged()
}
export async function wizardStatus(tenantId, cfg, includeSession) {
  const result = await companyStatus(tenantId, cfg)
  // Общий статус попадает в кэш кабинета. Секреты входа — только в прямой ответ мастера.
  const hasSession = Boolean(result.canStart && live(cfg?.wizardSession))
  const s = hasSession && includeSession && await readSession(cfg)
  const pending = cfg
    ? await attempts()
        .find({ ...scope(cfg), state: { $ne: 'done' } })
        .toArray()
    : []
  return {
    ...result,
    hasSession,
    pending: pending.map(({ kind, state }) => ({ kind, state })),
    session: s
      ? {
          id: s.id,
          kind: s.kind,
          step: s.step,
          until: s.until,
          ...(s.step === 'qr' && s.qr && s.qrUntil > Date.now()
            ? { qr: s.qr, qrUntil: s.qrUntil }
            : {}),
        }
      : null,
  }
}

// Сверяем полный список, а не только уже доступные для переписки источники.
async function connections(cfg, kind) {
  const rows = []
  for (let offset = 0; offset < 1000; ) {
    const page = await api(cfg, offset ? `connections/?offset=${offset}` : 'connections/')
    if (
      !Array.isArray(page?.connections) ||
      !Number.isSafeInteger(page.count) ||
      page.count < 0
    )
      throw invalid()
    rows.push(...page.connections.filter((row) => row.type === kind))
    offset += page.connections.length
    if (offset >= page.count) return rows
    if (!page.connections.length) break
  }
  throw invalid()
}
async function mark(a, fields) {
  const result = await attempts().updateOne(
    { _id: a._id, tenantId: a.tenantId, companyId: a.companyId },
    { $set: fields }
  )
  if (!result.matchedCount) throw unchanged()
  Object.assign(a, fields)
}
async function recover(cfg, a) {
  if (a.state !== 'unknown') return
  const rows = (await connections(cfg, a.kind)).filter(
    (row) => row.name === a.name && positive(row.id)
  )
  if (rows.length === 1)
    await mark(a, {
      connectionId: rows[0].id,
      state: a.kind === 'whatsapp' ? 'login' : 'sources',
    })
}
async function create(cfg, s) {
  const { kind } = s
  if ((await connections(cfg, kind)).length) throw busy()
  await guard(cfg, s)
  // Одно намерение на компанию и вид. Оно переживает отмену, истечение и перепривязку.
  const a = {
    ...scope(cfg),
    kind,
    _id: JSON.stringify([cfg._id, cfg.companyId, kind]),
    name: `Ведело ${randomUUID()}`,
    state: 'unknown',
  }
  try {
    await attempts().insertOne(a)
  } catch (error) {
    if (error.code === 11000) throw busy()
    throw error
  }
  let row
  try {
    row = await post(cfg, 'connections/', {
      name: a.name,
      type: kind,
      ...(s.sid ? { params: { session_id: s.sid } } : {}),
    })
  } catch (error) {
    if ([400, 401, 403, 422, 429].includes(error.status)) {
      await attempts().deleteOne({ _id: a._id, tenantId: cfg._id, state: 'unknown' })
      await save(cfg, null)
      throw error
    }
  }
  if (row?.type === kind && positive(row.id))
    await mark(a, { connectionId: row.id, state: kind === 'whatsapp' ? 'login' : 'sources' })
  return a
}
async function finish(cfg, a) {
  await save(cfg, null)
  if (a.state !== 'sources') return
  // Не запускаем refresh с управлением подписками и не меняем правила существующих каналов.
  let fresh
  try {
    fresh = await personalSources(cfg)
  } catch {
    return
  }
  const item = fresh.find((v) => v.id === a.connectionId && v.kind === a.kind)
  if (!item) return
  await guard(cfg)
  const existing = cfg.sources.find((v) => v.id === item.id)
  if (existing && existing.kind !== item.kind) throw unchanged()
  if (!existing) await save(cfg, null, { sources: [...cfg.sources, item] })
  await mark(a, { state: 'done' })
}
async function whatsapp(cfg, s, a, start) {
  const path = `whatsapp/${a.connectionId}/`
  if (!positive(a.connectionId) || s.connectionId !== a.connectionId) throw unchanged()
  if (!start) {
    const reply = await api(cfg, path + 'status')
    if (reply?.status === 'ok') {
      await mark(a, { state: 'sources' })
      return finish(cfg, a)
    }
    if (!['loading', 'qr'].includes(reply?.status)) throw invalid()
    if (s.qr && s.qrUntil > Date.now()) return
  }
  await guard(cfg, s)
  let reply
  try {
    reply = await post(cfg, path + 'login', { auth_type: 'qr' })
  } catch (error) {
    if (error.status !== 409 || error.deleted) throw error
    if ((await api(cfg, path + 'status'))?.status !== 'ok') throw invalid()
    await mark(a, { state: 'sources' })
    return finish(cfg, a)
  }
  if (reply?.status !== 'qr') throw invalid()
  await setQr(s, reply.qr_code, reply.expires_at)
  await save(cfg, s)
}
async function accept(cfg, s, reply) {
  if (!live(s)) throw unchanged()
  if (
    typeof reply?.session_id !== 'string' ||
    !reply.session_id ||
    reply.session_id.length > 512 ||
    (s.sid && s.sid !== reply.session_id)
  )
    throw invalid()
  s.sid = reply.session_id
  const status = reply.status
  if (status === 'need_refresh_qr') {
    await save(cfg, null)
    throw Object.assign(problem('Получите новый QR-код.', 409), { wizardCode: 'refresh_qr' })
  }
  if (status === 'authenticated') return finish(cfg, await create(cfg, s))
  if (status === (s.kind === 'telegram' ? 'waiting_for_qr' : 'waiting_for_qr_scan')) {
    const previous = s.qr && s.qrDigest
    const expires = s.qrUntil
    if (reply.qr_login?.qr_code != null)
      await setQr(s, reply.qr_login.qr_code, reply.qr_login.expires)
    else if (!s.qr || s.qrUntil <= Date.now()) {
      await save(cfg, null)
      throw Object.assign(problem('Получите новый QR-код.', 409), { wizardCode: 'refresh_qr' })
    }
    if (previous && previous === s.qrDigest && expires === s.qrUntil) return
  } else {
    delete s.qr
    delete s.qrUntil
    if (status === 'need_validation_code' && s.kind === 'vk_direct') s.step = 'code'
    else if (status === 'waiting_for_password' && s.kind !== 'vk_direct') {
      if (s.step !== 'checking' || s.kind !== 'max_personal') s.step = 'password'
    } else throw invalid()
  }
  await save(cfg, s)
}
async function login(cfg, s, input) {
  const body = { session_id: s.sid }
  if (input.action === 'qrSubmit') {
    if (
      s.step === 'password' &&
      typeof input.password === 'string' &&
      input.password.length &&
      input.password.length <= 128 &&
      input.code === undefined
    )
      body.password = input.password
    else if (
      s.step === 'code' &&
      typeof input.code === 'string' &&
      /^\d{1,32}$/.test(input.code) &&
      input.password === undefined
    )
      body.validation_code = input.code
    else throw unchanged()
    // Погашаем идентификатор до отправки секрета, даже если ответ потеряется.
    s.id = randomUUID()
    s.step = 'checking'
    await save(cfg, s)
  } else if (!['qr', 'checking'].includes(s.step)) throw unchanged()
  await guard(cfg, s)
  let reply
  try {
    reply = await post(cfg, `${s.kind}/login`, body)
  } catch (error) {
    if (error.wrongPassword && s.kind === 'max_personal') {
      s.step = 'password'
      await save(cfg, s)
    } else if (error.status === 429 || error.status === 400) await save(cfg, null)
    throw error
  }
  await accept(cfg, s, reply)
}
export async function changeWizard(cfg, input) {
  if (partnerCompany(cfg.companyId)) throw problem('Для этой компании мастер недоступен.', 403)
  const current = await readSession(cfg)
  const { action } = input
  if (
    [
      'tenantId',
      'companyId',
      'connectionId',
      'session_id',
      'path',
      'auth_type',
      'apiKey',
    ].some((key) => Object.hasOwn(input, key))
  )
    throw unchanged()
  if (action !== 'qrSubmit' && (input.password !== undefined || input.code !== undefined))
    throw unchanged()
  if (action === 'qrStart' || action === 'qrCheck') {
    const { kind } = input
    if (!kinds.includes(kind) || (action === 'qrStart' && input.confirmed !== true))
      throw problem('Подтвердите выбранное подключение.')
    if (current) throw busy()
    await claimCompany(cfg._id, cfg.companyId)
    let a = await attempts().findOne({ ...scope(cfg), kind })
    if (a) await recover(cfg, a)
    if (action === 'qrCheck') {
      if (!a) throw unchanged()
      return finish(cfg, a)
    }
    if (a ? a.state !== 'login' : cfg.sources.some((v) => v.kind === kind)) throw busy()
    const s = { id: randomUUID(), kind, until: Date.now() + 300000 }
    if (kind === 'whatsapp') {
      const first = !a
      if (!a) a = await create(cfg, s)
      if (a.state === 'unknown') return
      s.connectionId = a.connectionId
      return whatsapp(cfg, s, a, first)
    }
    if ((await connections(cfg, kind)).length) throw busy()
    await guard(cfg, s)
    const reply = await post(
      cfg,
      `${kind}/init`,
      kind === 'telegram' ? { auth_type: 'qr' } : {}
    )
    return accept(cfg, s, reply)
  }
  if (
    !current ||
    current.id !== input.id ||
    (input.kind !== undefined && input.kind !== current.kind)
  )
    throw unchanged()
  if (action === 'qrCancel') return save(cfg, null)
  if (current.kind !== 'whatsapp') return login(cfg, current, input)
  if (action !== 'qrPoll') throw unchanged()
  const a = await attempts().findOne({ ...scope(cfg), kind: current.kind, state: 'login' })
  if (!a) throw unchanged()
  try {
    return await whatsapp(cfg, current, a, false)
  } catch (error) {
    if (error.deleted) await save(cfg, null)
    throw error
  }
}
