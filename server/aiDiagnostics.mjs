import mongoose from 'mongoose'
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto'

// Только отдельные приватные коллекции. Нет подключения, чтения env-файлов и логов.
export const DIAGNOSTIC_COLLECTIONS = {
  consents: 'ai_diagnostic_consents', dialogs: 'ai_diagnostic_dialogs', audio: 'ai_diagnostic_audio',
}
export const DIAGNOSTIC_LIMITS = { text: 12000, entries: 64, audioBytes: 1024 * 1024, audioCount: 3, totalAudioBytes: 3 * 1024 * 1024 }
const OPTIONS = { timeoutMS: 100, maxTimeMS: 80 }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const OBJECT_ID = /^[0-9a-f]{24}$/
const indexes = new WeakMap()
const allowedFields = new Set(('eventType eventDate dateEnd description contractSum waitDeposit depositExpectedAmount depositDueAt isByContract financeComment clientId servicesIds additionalEvents address firstName secondName thirdName phone whatsapp viber email telegram instagram vk comment amount type category date paymentMethod title kind timeZone status preferredContactChannel startAt endAt remindAt clientType').split(' '))
const intents = new Set(['create', 'edit', 'clarify', 'question', 'record', 'summary'])
const entities = new Set(['event', 'client', 'transaction', 'personalItem'])
const operations = new Set(['create', 'update', 'edit', 'apply'])

export function diagnosticPair(tenantId, userId) {
  const values = [tenantId, userId].map(value => typeof value === 'string' || value instanceof mongoose.Types.ObjectId ? String(value) : '')
  if (!values.every(value => OBJECT_ID.test(value))) throw new Error('Некорректная пара идентификаторов')
  return { tenantId: new mongoose.Types.ObjectId(values[0]), userId: new mongoose.Types.ObjectId(values[1]) }
}
function encryptionKey() {
  const value = process.env.AI_DIAGNOSTICS_KEY || ''
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error('Нет ключа диагностики')
  const key = Buffer.from(value, 'base64')
  if (key.length !== 32 || key.toString('base64') !== value) throw new Error('Нет ключа диагностики')
  return key
}
function collections(db) {
  if (!db) throw new Error('Нет подключения диагностики')
  return Object.fromEntries(Object.entries(DIAGNOSTIC_COLLECTIONS).map(([key, name]) => [key, db.collection(name)]))
}
export async function ensureDiagnosticIndexes(db) {
  if (!indexes.has(db)) {
    const task = (async () => {
      const c = collections(db)
      for (const collection of Object.values(c)) {
        await collection.createIndex({ expiresAt: 1 }, { name: 'diagnostic_expiry', expireAfterSeconds: 0, timeoutMS: 1000 })
        await collection.createIndex({ tenantId: 1, userId: 1 }, { name: 'diagnostic_pair', unique: true, timeoutMS: 1000 })
      }
    })()
    indexes.set(db, task)
    task.catch(() => indexes.delete(db))
  }
  await indexes.get(db)
}
function aad(pair, generation, dialogId, entryId, kind) {
  return Buffer.from(JSON.stringify(['vedelo-ai-diagnostics-v1', String(pair.tenantId), String(pair.userId), generation, dialogId, entryId, kind]))
}
function encrypt(bytes, key, additional) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(additional)
  const data = Buffer.concat([cipher.update(bytes), cipher.final()]).toString('base64')
  return { iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data }
}
function decrypt(box, key, additional) {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'))
  decipher.setAAD(additional)
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(box.data, 'base64')), decipher.final()])
}
export function potentiallySecret(text) {
  if (typeof text !== 'string') return false
  const normalized = text.normalize('NFKC').replace(/\p{Cf}/gu, '').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f]/gu, ' ')
  return /парол|пассворд|password|passphrase|секрет|secret|токен|token|api[\s_-]*key|ключ|bearer|authorization|cookie|clipboard|буфер|private[\s_-]*key|одноразов|код[\s\S]{0,30}(?:вход|подтверж|доступ)|\botp\b|\bcvc\b|\bcvv\b|\bpin\b|пин[ -]?код|sk-[\w-]+|-----BEGIN|(?:^|\n)[a-z][a-z\d_-]{1,39}\s*:|[A-Za-z\d_+/=-]{24,}|https?:\/\/[^\s/]+:[^\s/]+@/iu.test(normalized)
}
function safeText(value) {
  if (typeof value !== 'string') return ''
  // Проверка секрета всегда ДО усечения.
  return potentiallySecret(value) ? '[Текст скрыт: возможный секрет]' : value.slice(0, DIAGNOSTIC_LIMITS.text)
}
function inputTurn(text) {
  if (typeof text !== 'string') return { text: '', reply: false }
  const marker = '\nУточнение:'
  const last = text.lastIndexOf(marker)
  if (last >= 0) return { text: text.slice(last + marker.length).trim(), reply: true }
  // История вопросов из клиента никогда не становится серверной репликой.
  return { text: text.split('\nВопрос помощника:')[0].trim(), reply: false }
}
function names(value) {
  return value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).filter(key => allowedFields.has(key)) : []
}
function responseMetadata(body, status) {
  const fields = new Set([...names(body?.fields), ...names(body?.manualDraft?.fields), ...names(body?.recordDraft?.fields)])
  const actions = []
  for (const step of [...(Array.isArray(body?.steps) ? body.steps : []), ...(Array.isArray(body?.actions) ? body.actions : [])].slice(0, 20)) {
    names(step?.patch || step?.fields).forEach(key => fields.add(key))
    for (const change of (Array.isArray(step?.changes) ? step.changes : []).slice(0, 60)) {
      if (allowedFields.has(change?.field)) fields.add(change.field)
    }
    if (entities.has(step?.entity) && operations.has(step?.operation)) actions.push({ entity: step.entity, operation: step.operation })
  }
  return {
    intent: intents.has(body?.intent) ? body.intent : null,
    actions, fields: [...fields].sort(), status,
    outcome: body?.conflict === true ? 'conflict' : status >= 400 || body?.error ? 'error' :
      Array.isArray(body?.completed) && body.completed.length && body.done === false ? 'partial' : body?.question ? 'clarification' : 'success',
    category: status < 400 ? null : status === 402 ? 'balance' : status === 429 ? 'rate_limit' : status === 403 ? 'access' : status >= 500 ? 'provider_or_server' : 'request',
    ...(body?.code === 'VOICE_PROVIDER_REJECTED' ? { category: 'provider_rejected' } : {}),
    ...(Number.isInteger(body?.providerStatus) && body.providerStatus >= 400 && body.providerStatus <= 599 ? { providerStatus: body.providerStatus } : {}),
  }
}

const CONTROL_OPTIONS = { timeoutMS: 1000, maxTimeMS: 800 }
const WEEK = 7 * 86400000
export const DIAGNOSTIC_CONSENT_VERSION = '1'
function failure(status, message) { return Object.assign(new Error(message), { status, safe: true }) }
export function diagnosticsAvailable() {
  try { encryptionKey(); return process.env.AI_DIAGNOSTICS_ENABLED === '1' } catch { return false }
}
function audioEligible(pair) { return process.env.AI_DIAGNOSTICS_AUDIO_PAIR === `${pair.tenantId}:${pair.userId}` }
export async function diagnosticIdentity(db, context) {
  if (!context?.tenantId || !context?.user?._id) throw failure(401, 'Не авторизован')
  if (context.user.impersonation?.active || context.session?.user?.impersonation?.active)
    throw failure(403, 'Подмена пользователя запрещена')
  let pair
  try { pair = diagnosticPair(context.tenantId, context.user._id) } catch { throw failure(403, 'Нет доступа к кабинету') }
  const user = await db.collection('users').findOne({ _id: pair.userId, archive: { $ne: true },
    $or: [{ tenantId: pair.tenantId }, { tenantId: null, _id: pair.tenantId }],
  }, { ...OPTIONS, projection: { _id: 1 } })
  if (!user) throw failure(403, 'Нет доступа к кабинету')
  return pair
}
function consentData(pair, doc) {
  return { available: diagnosticsAvailable() && !!doc.ready, status: doc.version === '1' ? doc.status : 'unknown', version: '1',
    revision: doc.revision, decidedAt: doc.decidedAt?.toISOString() || null, audioEligible: audioEligible(pair),
    audioUntil: audioEligible(pair) && doc.status === 'allowed' && doc.ready && doc.audioExpiresAt > new Date()
      ? doc.audioExpiresAt.toISOString() : null }
}
async function consentDocument(db, pair) {
  await ensureDiagnosticIndexes(db)
  const c = collections(db)
  let doc = await c.consents.findOne(pair, CONTROL_OPTIONS)
  if (!doc?.revision) {
    const initial = { ...pair, version: '1', status: 'unknown', revision: randomUUID(), generation: doc?.generation || randomUUID(), ready: true, decidedAt: null, audioExpiresAt: null }
    try {
      if (doc) {
        // Операторское разрешение не является личным решением в приложении.
        await c.consents.replaceOne({ ...pair, _id: doc._id, revision: { $exists: false } }, initial, CONTROL_OPTIONS)
      } else await c.consents.insertOne(initial, CONTROL_OPTIONS)
    } catch (error) { if (error.code !== 11000) throw error }
    doc = await c.consents.findOne(pair, CONTROL_OPTIONS)
  }
  if (doc && !doc.ready && doc.transitionUntil <= new Date()) {
    // Истёкший незавершённый переход остаётся без содержимого и аудио.
    // Поздний работник ограничен сроком и прежней ревизией, не новой настройкой.
    await c.consents.updateOne({ ...pair, revision: doc.revision, ready: false, transitionUntil: { $lte: new Date() } },
      { $set: { ready: true, revision: randomUUID(), generation: randomUUID(), audioExpiresAt: null }, $unset: { proof: '', transitionUntil: '' } }, CONTROL_OPTIONS)
    doc = await c.consents.findOne(pair, CONTROL_OPTIONS)
  }
  return doc
}
export async function getDiagnosticConsent(db, pair) {
  pair = diagnosticPair(pair.tenantId, pair.userId)
  return consentData(pair, await consentDocument(db, pair))
}

// CAS ограждает смену аккаунта, старую форму и параллельные вкладки.
// Пустые контейнеры создаются при закрытом допуске. Запись содержимого —
// только update без upsert: удалённое поколение не может воскреснуть.
async function transitionConsent(db, pair, old, action, alive = () => true) {
  const c = collections(db), now = new Date()
  const transitionUntil = new Date(now.getTime() + 15000)
  const check = () => {
    if (!alive() || Date.now() >= transitionUntil.getTime() - CONTROL_OPTIONS.timeoutMS)
      throw failure(503, 'Не удалось сохранить настройки')
  }
  const rotate = ['allow', 'deny', 'clear', 'window'].includes(action)
  const status = action === 'allow' ? 'allowed' : action === 'deny' ? 'denied' : old.status
  const generation = rotate ? randomUUID() : old.generation
  const revision = randomUUID()
  const audioExpiresAt = action === 'audio-on' ? new Date(now.getTime() + 86400000)
    : ['allow', 'deny', 'audio-off'].includes(action) ? null : old.audioExpiresAt
  const next = { version: '1', status, revision, generation, ready: false, transitionUntil,
    startedAt: rotate && action !== 'window' ? now : old.startedAt,
    decidedAt: ['allow', 'deny'].includes(action) ? now : old.decidedAt,
    audioExpiresAt, audioGeneration: randomUUID() }
  if (action === 'allow') next.audioBlocked = false
  if (['audio-on', 'audio-off'].includes(action)) next.audioDecidedAt = now
  if (status === 'allowed') {
    if (!rotate && old.proof) next.proof = old.proof
    else if (rotate) {
      try { next.proof = encrypt(Buffer.from('Личное согласие: версия 1'), encryptionKey(), aad(pair, generation, '', '', 'consent')) }
      catch { /* Очистка без ключа допустима; позднее создастся только пустое окно. */ }
    }
  }
  check()
  const acquired = await c.consents.updateOne({ ...pair, revision: old.revision, ready: true },
    { $set: next, $unset: { expiresAt: '', ...(next.proof ? {} : { proof: '' }) } }, CONTROL_OPTIONS)
  if (!acquired.modifiedCount) throw failure(409, 'Настройки изменились. Обновите их и повторите выбор')
  try {
    // Адресуем конкретный старый контейнер, а не все поколения: даже команда,
    // запоздавшая после восстановления перехода, не удалит будущие данные.
    for (const collection of rotate ? [c.dialogs, c.audio] : [c.audio]) {
      check()
      const previous = await collection.findOne(pair, { ...CONTROL_OPTIONS, projection: { _id: 1 } })
      check()
      if (previous) await collection.deleteMany({ ...pair, _id: previous._id }, CONTROL_OPTIONS)
    }
    check()
    if (rotate && status === 'allowed' && diagnosticsAvailable()) {
      await c.dialogs.insertOne({ ...pair, generation, startedAt: now, expiresAt: new Date(now.getTime() + WEEK), entryCount: 0, entries: [] }, CONTROL_OPTIONS)
    }
    check()
    if (status === 'allowed' && audioExpiresAt > now && diagnosticsAvailable() && audioEligible(pair)) {
      await c.audio.insertOne({ ...pair, generation, audioGeneration: next.audioGeneration, startedAt: now,
        expiresAt: audioExpiresAt, audioCount: 0, audioBytes: 0, audioBlocked: action === 'allow' ? false : !!old.audioBlocked, entries: [] }, CONTROL_OPTIONS)
      // Маркер секрета мог появиться параллельно с отдельным решением об аудио.
      check()
      const current = await c.consents.findOne({ ...pair, revision }, CONTROL_OPTIONS)
      check()
      if (current?.audioBlocked) await c.audio.updateOne({ ...pair, audioGeneration: next.audioGeneration }, { $set: { audioBlocked: true, entries: [] } }, CONTROL_OPTIONS)
    }
    check()
    const done = await c.consents.updateOne({ ...pair, revision, ready: false }, { $set: { ready: true }, $unset: { transitionUntil: '' } }, CONTROL_OPTIONS)
    if (!done.modifiedCount) throw failure(409, 'Настройки изменились. Обновите их')
  } catch (error) {
    // Выбор не подменяем автоматическим отказом. Поколение уже ограждено;
    // неполное удаление не выдаём за успех, аудио остаётся выключенным.
    await c.consents.updateOne({ ...pair, revision }, { $set: { ready: true, audioExpiresAt: null }, $unset: { transitionUntil: '' } }, CONTROL_OPTIONS)
    throw error
  }
  return { ...old, ...next, ready: true }
}
export async function changeDiagnosticConsent(db, pair, body, alive = () => true) {
  pair = diagnosticPair(pair.tenantId, pair.userId)
  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).sort().join(',') !== 'action,revision,version' ||
    body.version !== '1' || typeof body.revision !== 'string' || !UUID.test(body.revision) ||
    !['allow', 'deny', 'clear', 'audio-on', 'audio-off'].includes(body.action)) throw failure(400, 'Некорректный запрос')
  const old = await consentDocument(db, pair)
  if (old.revision !== body.revision || !old.ready) throw failure(409, 'Настройки изменились. Обновите их и повторите выбор')
  if (['allow', 'audio-on'].includes(body.action) && !diagnosticsAvailable()) throw failure(503, 'Сохранение диалогов недоступно')
  if (body.action === 'audio-on' && (!audioEligible(pair) || old.status !== 'allowed')) throw failure(403, 'Аудио недоступно')
  return consentData(pair, await transitionConsent(db, pair, old, body.action, alive))
}
export async function revokeDiagnostics(db, { tenantId, userId }) {
  const pair = diagnosticPair(tenantId, userId)
  const old = await consentDocument(db, pair)
  await transitionConsent(db, pair, old, 'deny')
}
export async function readLatestDiagnostics(db, { tenantId, userId, back = 0 }) {
  if (!Number.isInteger(back) || back < 0 || back >= DIAGNOSTIC_LIMITS.entries) return null
  const pair = diagnosticPair(tenantId, userId), key = encryptionKey(), c = collections(db)
  const consent = await c.consents.findOne({ ...pair, version: '1', status: 'allowed', ready: true }, OPTIONS)
  if (!consent?.proof) return null
  decrypt(consent.proof, key, aad(pair, consent.generation, '', '', 'consent'))
  const doc = await c.dialogs.findOne({ ...pair, generation: consent.generation, expiresAt: { $gt: new Date() } }, OPTIONS)
  if (!doc?.entries?.length) return null
  const dialogs = [...new Set(doc.entries.map(entry => entry.dialogId).reverse())]
  const dialogId = dialogs[back]
  if (!dialogId) return null
  const entries = doc.entries.filter(entry => entry.dialogId === dialogId).map(entry => ({
    entryId: entry.entryId,
    ...JSON.parse(decrypt(entry.content, key, aad(pair, consent.generation, dialogId, entry.entryId, 'text')).toString('utf8')),
  }))
  const audio = !consent.audioBlocked && consent.audioExpiresAt > new Date()
    ? await c.audio.findOne({ ...pair, generation: consent.generation, expiresAt: { $gt: new Date() }, audioBlocked: { $ne: true } }, OPTIONS) : null
  // Повторная проверка не даёт чтению старого поколения пережить отзыв/повторное согласие.
  const current = await c.consents.findOne({ ...pair, revision: consent.revision, status: 'allowed', ready: true }, OPTIONS)
  if (!current || !encryptionKey().equals(key)) return null
  if (doc.expiresAt <= new Date()) return null
  return { dialogId, expiresAt: doc.expiresAt, entries, audioEntryIds: !current.audioBlocked && audioEligible(pair) && audio?.expiresAt > new Date() ? (audio.entries || []).filter(entry => entry.dialogId === dialogId).map(entry => entry.entryId) : [] }
}
export async function readDiagnosticAudio(db, { tenantId, userId, entryId }) {
  if (!UUID.test(entryId || '')) throw new Error('Некорректная запись')
  const pair = diagnosticPair(tenantId, userId), key = encryptionKey(), c = collections(db)
  const live = { ...pair, version: '1', status: 'allowed', ready: true, audioBlocked: { $ne: true }, audioExpiresAt: { $gt: new Date() } }
  const consent = await c.consents.findOne(live, OPTIONS)
  if (!consent?.proof || consent.audioBlocked || process.env.AI_DIAGNOSTICS_AUDIO_PAIR !== `${tenantId}:${userId}`) return null
  decrypt(consent.proof, key, aad(pair, consent.generation, '', '', 'consent'))
  const audio = await c.audio.findOne({ ...pair, generation: consent.generation, expiresAt: { $gt: new Date() } }, OPTIONS)
  const entry = !audio?.audioBlocked && audio?.entries.find(entry => entry.entryId === entryId)
  if (!entry) return null
  const bytes = decrypt(entry.content, key, aad(pair, consent.generation, entry.dialogId, entryId, 'audio'))
  if (!await c.consents.findOne({ ...live, revision: consent.revision, audioExpiresAt: { $gt: new Date() } }, OPTIONS)) return null
  if (consent.audioExpiresAt <= new Date() || audio.expiresAt <= new Date() || !audioEligible(pair) || !encryptionKey().equals(key)) return null
  return bytes
}

// Верхняя граница ожидания маршрута; ошибки диагностики не попадают в ответ или логи.
async function bounded(work, fallback = null) {
  let timer, active = true
  const deadline = Date.now() + 150
  try { return await Promise.race([Promise.resolve().then(() => work(() => active && Date.now() < deadline)), new Promise(resolve => { timer = setTimeout(() => resolve(fallback), 150) })]) }
  catch { return fallback }
  finally { active = false; clearTimeout(timer) }
}
export async function withAiDiagnostics(request, stage, handler) {
  let grant = null, pair, db, key, input = '', audio = null, inputSource = 'text', mode = null
  const startedAt = new Date()
  const header = request?.headers?.get?.('X-Vedelo-Dialog')
  const dialogId = UUID.test(header || '') ? header.toLowerCase() : randomUUID()
  const recorder = {
    async authorize(context) {
      if (process.env.AI_DIAGNOSTICS_ENABLED !== '1' || context?.user?.impersonation?.active || context?.session?.user?.impersonation?.active) return
      await bounded(async alive => {
        key = encryptionKey()
        db = mongoose.connection.db
        if (!db) return
        pair = await diagnosticIdentity(db, context)
        if (!alive()) return
        await ensureDiagnosticIndexes(db)
        if (!alive()) return
        let candidate = await collections(db).consents.findOne({ ...pair, version: '1', status: 'allowed', ready: true, startedAt: { $lt: startedAt } }, OPTIONS)
        if (!alive()) return
        if (candidate?.proof) decrypt(candidate.proof, key, aad(pair, candidate.generation, '', '', 'consent'))
        if (candidate) {
          const doc = await collections(db).dialogs.findOne({ ...pair, generation: candidate.generation, expiresAt: { $gt: new Date() } }, { ...OPTIONS, projection: { _id: 1 } })
          if ((!doc || !candidate.proof) && alive()) {
            // Согласие бессрочно, но старое содержимое не продлевается.
            candidate = await transitionConsent(db, pair, candidate, 'window', alive)
          }
        }
        // Не принимать поздний результат операции, уже вышедшей за бюджет ожидания.
        if (alive() && candidate) grant = candidate
      })
    },
    input(text, source) { if (grant) { input = typeof text === 'string' ? text : ''; inputSource = source === 'voice' ? 'voice' : 'text' } },
    mode(value) { if (['auto', 'create', 'apply'].includes(value)) mode = value },
    async voice(file) {
      if (!grant || grant.audioBlocked || grant.audioExpiresAt <= new Date() || !grant.audioExpiresAt ||
        process.env.AI_DIAGNOSTICS_AUDIO_PAIR !== `${pair.tenantId}:${pair.userId}` || file.size > DIAGNOSTIC_LIMITS.audioBytes) return
      audio = await bounded(async () => Buffer.from(await file.arrayBuffer()))
    },
  }
  const response = await handler(recorder)
  if (!grant || process.env.AI_DIAGNOSTICS_ENABLED !== '1') return response
  await bounded(async alive => {
    const recordingAlive = () => alive() && process.env.AI_DIAGNOSTICS_ENABLED === '1' && encryptionKey().equals(key)
    if (!recordingAlive()) return
    const body = await response.clone().json()
    const turn = inputTurn(input)
    const transcript = stage === 'voice-transcript' && typeof body?.transcript === 'string' ? body.transcript : ''
    // Заголовки планов и финансовые ответы могут содержать значения карточек.
    // Сохраняем вопрос уточнения, но не read-only ответ и не title.
    const question = body?.intent !== 'question' && typeof body?.question === 'string' ? body.question : ''
    const secret = potentiallySecret(input) || potentiallySecret(transcript) || potentiallySecret(question)
    const entryId = randomUUID()
    const payload = {
      time: startedAt.toISOString(), stage, inputSource: stage === 'voice-transcript' ? 'voice' : inputSource,
      ...(transcript ? { transcript: secret ? '[Текст скрыт: возможный секрет]' : safeText(transcript) } : {}),
      ...(input ? { [turn.reply ? 'reply' : 'text']: secret ? '[Текст скрыт: возможный секрет]' : safeText(turn.text) } : {}),
      ...(question ? { question: secret ? '[Текст скрыт: возможный секрет]' : safeText(question) } : {}),
      ...responseMetadata(body, response.status), redacted: secret,
      ...(stage === 'ai-draft' && response.status < 400 ? { intent: 'create' } : {}),
      ...(mode ? { mode } : {}),
    }
    const c = collections(db)
    if (!recordingAlive()) return
    await diagnosticIdentity(db, { tenantId: pair.tenantId, user: { _id: pair.userId } })
    if (!recordingAlive()) return
    if (!await c.consents.findOne({ ...pair, generation: grant.generation, status: 'allowed', ready: true }, OPTIONS)) return
    const filter = { ...pair, generation: grant.generation, expiresAt: { $gt: new Date() }, $expr: { $gt: ['$expiresAt', '$$NOW'] } }
    if (!recordingAlive()) return
    // Консервативная блокировка всего аудиосогласия: не хранить неограниченный
    // список запрещённых UUID и не возвращать аудио при смене клиентского UUID.
    if (secret) {
      await c.consents.updateOne({ ...pair, generation: grant.generation }, { $set: { audioBlocked: true } }, OPTIONS)
      if (!recordingAlive()) return
      await c.audio.updateOne(filter, { $set: { audioBlocked: true, entries: [] } }, OPTIONS)
    }
    if (!recordingAlive()) return
    const saved = await c.dialogs.updateOne(filter, {
      $push: { entries: { $each: [{ dialogId, entryId, content: encrypt(Buffer.from(JSON.stringify(payload)), key, aad(pair, grant.generation, dialogId, entryId, 'text')) }], $slice: -DIAGNOSTIC_LIMITS.entries } },
      $inc: { entryCount: 1 },
    }, OPTIONS)
    if (!recordingAlive() || !saved.modifiedCount || secret || !transcript || !audio?.length || grant.audioExpiresAt <= new Date() ||
      process.env.AI_DIAGNOSTICS_AUDIO_PAIR !== `${pair.tenantId}:${pair.userId}`) return
    await c.audio.updateOne({ ...filter, audioGeneration: grant.audioGeneration, audioBlocked: { $ne: true }, audioCount: { $lt: DIAGNOSTIC_LIMITS.audioCount },
      audioBytes: { $lte: DIAGNOSTIC_LIMITS.totalAudioBytes - audio.length } }, {
      $push: { entries: { dialogId, entryId, content: encrypt(audio, key, aad(pair, grant.generation, dialogId, entryId, 'audio')) } },
      $inc: { audioCount: 1, audioBytes: audio.length },
    }, OPTIONS)
  })
  audio = null
  return response
}
