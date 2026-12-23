import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import AiUsage from '@models/AiUsage'
import Payments from '@models/Payments'
import SiteSettings from '@models/SiteSettings'
import Tariffs from '@models/Tariffs'
import Users from '@models/Users'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import dbConnect from '@server/dbConnect'
import { acquireIncludedReservation, releaseIncludedReservation } from './aiIncludedArbitration.mjs'
import { AITUNNEL_TRANSCRIPTION_URL, hasCompleteVoiceJournal, isAitunnelRequestId, isNumericAitunnelCost, isVoiceRefusalPair, readAitunnelVoiceCost, readAitunnelVoiceRefusal } from './aitunnelVoiceJournal.mjs'
import {
  debitWallet,
  releaseWalletHold,
  walletFields,
  walletFunding,
  walletSnapshot,
} from './billingWallet.mjs'

export const DEFAULT_AI_MARKUP_COEFFICIENT = 1.5
export const DEFAULT_AI_RESERVE_KOPECKS = 100
const AVERAGE_WINDOW = 100

const toNonNegativeNumber = (value) => {
  const number = Number(value)
  return Number.isFinite(number) && number >= 0 ? number : 0
}

export const normalizeAiMarkupCoefficient = (value) => {
  const number = Number(value)
  if (!Number.isFinite(number)) return DEFAULT_AI_MARKUP_COEFFICIENT
  return Math.min(10, Math.max(1, Math.round(number * 100) / 100))
}

const normalizeKopecks = (value) =>
  Math.max(0, Math.round(toNonNegativeNumber(value)))

const rublesToKopecks = (value) =>
  Math.max(0, Math.round(toNonNegativeNumber(value) * 100))

const kopecksToRubles = (value) => normalizeKopecks(value) / 100

const ownerScope = (tenantId) => ({
  _id: tenantId,
  $or: [{ tenantId }, { tenantId: null }],
})

const toObjectId = (value) =>
  mongoose.Types.ObjectId.isValid(String(value || ''))
    ? new mongoose.Types.ObjectId(String(value))
    : null

// Контрольная запись и движение кошелька — один документ, без транзакций.
// Повтор после падения возвращает сохранённый результат, не двигая деньги.
const updateUsageWallet = async (tenantId, usageId, stage, calculate, allowMissing = false) => {
  const scope = ownerScope(toObjectId(tenantId))
  const key = String(usageId)
  if (!/^[a-f0-9]{24}$/.test(key)) throw new Error('Некорректная операция кошелька')
  const checkpoint = `aiUsageWallet.${key}`
  for (let attempt = 0; attempt < 8; attempt++) {
    const user = await Users.collection.findOne(scope, { projection: {
      balance: 1, bonusBalance: 1, walletSources: 1, billingRevision: 1, [checkpoint]: 1,
    } })
    if (!user) throw new Error('Владелец баланса не найден')
    const previous = user.aiUsageWallet?.[key]
    if (previous?.stage === stage || ['settled', 'failed'].includes(previous?.stage)) return previous
    if (stage !== 'reserved' && previous?.stage !== 'reserved' && !(allowMissing && stage === 'failed' && !previous))
      throw new Error('Нет устойчивого резерва кошелька')
    const result = calculate(user, previous)
    if (!result) return null
    const value = { ...result.checkpoint, stage }
    const changed = await Users.collection.updateOne(
      { ...scope, ...walletSnapshot(user), [checkpoint]: previous ? previous : { $exists: false } },
      { $set: { ...walletFields(result.wallet), [checkpoint]: value }, $inc: { billingRevision: 1 } }
    )
    if (changed.matchedCount) return value
  }
  throw new Error('Параллельное изменение кошелька')
}

const roundRubles = (value) =>
  Math.round(toNonNegativeNumber(value) * 100) / 100

const microrublesToRubles = (value) => toNonNegativeNumber(value) / 1_000_000

// Лимит включённого в тариф ИИ считается за календарный месяц сервера.
export const getAiLimitMonthStart = (now = new Date()) =>
  new Date(now.getFullYear(), now.getMonth(), 1)

export const getTariffAiIncludedLimitRub = (tariff) => {
  const value = Number(tariff?.aiIncludedRubPerMonth ?? 0)
  if (!Number.isFinite(value) || value <= 0) return 0
  return roundRubles(value)
}

export const buildAiIncludedState = ({
  includedRub = 0,
  usedMicrorubles = 0,
} = {}) => {
  const included = roundRubles(includedRub)
  const usedRub = roundRubles(microrublesToRubles(usedMicrorubles))
  const remainingRub = Math.max(0, roundRubles(included - usedRub))
  return {
    enabled: included > 0,
    includedRub: included,
    usedRub,
    remainingRub,
    coveredByTariff: included > 0 && remainingRub > 0,
  }
}

export const getAiIncludedProviderCostMicrorubles = async ({
  tenantId,
  now = new Date(),
}) => {
  await dbConnect()
  const tenantObjectId = toObjectId(tenantId)
  if (!tenantObjectId) return { providerCostMicrorubles: 0, operations: 0 }
  const rows = await AiUsage.aggregate([
    {
      $match: {
        tenantId: tenantObjectId,
        status: 'succeeded',
        coveredByTariff: true,
        $or: [
          { includedMonth: getAiLimitMonthStart(now) },
          { includedMonth: null, createdAt: {
            $gte: getAiLimitMonthStart(now),
            $lt: new Date(now.getFullYear(), now.getMonth() + 1, 1),
          } },
        ],
      },
    },
    {
      $group: {
        _id: null,
        providerCostMicrorubles: { $sum: '$providerCostMicrorubles' },
        operations: { $sum: 1 },
      },
    },
  ])
  return {
    providerCostMicrorubles: normalizeKopecks(rows[0]?.providerCostMicrorubles),
    operations: Number(rows[0]?.operations || 0),
  }
}

// Тариф с включённым ИИ: сколько себестоимости платформа уже взяла на себя за месяц.
export const getTenantAiIncludedState = async ({
  tenantId,
  now = new Date(),
}) => {
  await dbConnect()
  const monthStart = getAiLimitMonthStart(now)
  const tenantObjectId = toObjectId(tenantId)
  if (!tenantObjectId)
    return { ...buildAiIncludedState(), operations: 0, monthStart, tariffTitle: '' }
  const user = await Users.findOne(ownerScope(tenantObjectId))
    .select('tariffId trialEndsAt registrationOffer nextChargeAt balance')
    .lean()
  const tariff = user?.tariffId
    ? await Tariffs.findById(user.tariffId).lean()
    : null
  const access = getUserTariffAccess(user || {}, tariff ? [tariff] : [])
  const includedRub = access.allowAi
    ? getTariffAiIncludedLimitRub(access.tariff)
    : 0
  const used = includedRub
    ? await getAiIncludedProviderCostMicrorubles({
        tenantId: tenantObjectId,
        now,
      })
    : { providerCostMicrorubles: 0, operations: 0 }
  return {
    ...buildAiIncludedState({
      includedRub,
      usedMicrorubles: used.providerCostMicrorubles,
    }),
    operations: used.operations,
    monthStart,
    tariffTitle: access.tariff?.title || '',
  }
}

export class AiBalanceError extends Error {
  constructor({ requiredBalanceRub, balanceRub, tariffLimitExhausted = false }) {
    super('AI_BALANCE_INSUFFICIENT')
    this.name = 'AiBalanceError'
    this.code = 'AI_BALANCE_INSUFFICIENT'
    this.requiredBalanceRub = requiredBalanceRub
    this.balanceRub = balanceRub
    this.tariffLimitExhausted = Boolean(tariffLimitExhausted)
  }
}

export const getAiBillingSettings = async () => {
  await dbConnect()
  const settings = await SiteSettings.findOne({ tenantId: null })
    .select('aiBilling')
    .lean()
  return {
    markupCoefficient: normalizeAiMarkupCoefficient(
      settings?.aiBilling?.markupCoefficient
    ),
  }
}

export const getAverageAiChargeKopecks = async (
  feature = '',
  markupCoefficientValue
) => {
  await dbConnect()
  const markupCoefficient =
    markupCoefficientValue === undefined
      ? (await getAiBillingSettings()).markupCoefficient
      : normalizeAiMarkupCoefficient(markupCoefficientValue)
  const baseQuery = {
    source: 'platform',
    status: 'succeeded',
    $or: [
      { providerCostMicrorubles: { $gt: 0 } },
      { chargedKopecks: { $gt: 0 } },
    ],
  }
  const featureItems = await AiUsage.find(
    feature ? { ...baseQuery, feature } : baseQuery
  )
    .sort({ createdAt: -1 })
    .limit(AVERAGE_WINDOW)
    .select('providerCostMicrorubles chargedKopecks markupCoefficient')
    .lean()
  const items = featureItems.length
    ? featureItems
    : feature
      ? await AiUsage.find(baseQuery)
          .sort({ createdAt: -1 })
          .limit(AVERAGE_WINDOW)
          .select('providerCostMicrorubles chargedKopecks markupCoefficient')
          .lean()
      : []
  if (!items.length) return DEFAULT_AI_RESERVE_KOPECKS
  return Math.max(
    1,
    Math.ceil(
      items.reduce((sum, item) => {
        const providerCostMicrorubles = normalizeKopecks(
          item.providerCostMicrorubles
        )
        if (providerCostMicrorubles > 0) {
          return (
            sum +
            Math.max(
              1,
              Math.ceil(
                (providerCostMicrorubles / 1_000_000) *
                  markupCoefficient *
                  100
              )
            )
          )
        }
        return sum + normalizeKopecks(item.chargedKopecks)
      }, 0) / items.length
    )
  )
}

export const getPlatformAiAccessQuote = async ({
  tenantId,
  feature = '',
  tariffIncluded = null,
  now = new Date(),
}) => {
  await dbConnect()
  const [{ markupCoefficient }, user] = await Promise.all([
    getAiBillingSettings(),
    Users.findOne(ownerScope(tenantId)).select('balance').lean(),
  ])
  const averageChargeKopecks = await getAverageAiChargeKopecks(
    feature,
    markupCoefficient
  )
  const balanceRub = toNonNegativeNumber(user?.balance)
  const requiredBalanceRub = kopecksToRubles(averageChargeKopecks)
  const platformConfigured = Boolean(
    String(process.env.AITUNNEL_KEY || '').trim()
  )
  const includedState =
    tariffIncluded || (await getTenantAiIncludedState({ tenantId, now }))
  return {
    balanceRub,
    averageChargeKopecks,
    requiredBalanceRub,
    // Тариф с неизрасходованным лимитом ИИ открывает доступ без баланса.
    available: Boolean(
      user &&
        platformConfigured &&
        (includedState.coveredByTariff || balanceRub > requiredBalanceRub)
    ),
    platformConfigured,
    tariffIncluded: includedState,
  }
}

const includedCollection = () => mongoose.connection.db.collection('aiIncludedReservations')
const VOICE_LOOKUP_INTERVAL_MS = 30_000
// Считаем от получения заголовков, с запасом к таймауту POST (до 45 секунд).
const VOICE_DISPATCH_RECOVERY_DELAY_MS = 5 * 60_000
const includedVoice = { feature: 'voice_transcription', provider: 'aitunnel', source: 'platform', coveredByTariff: true }

const noVoiceAccrual = {
  providerCostMicrorubles: 0, reservedKopecks: 0, chargedKopecks: 0, uncoveredKopecks: 0,
  promptTokens: 0, completionTokens: 0, totalTokens: 0, audioSeconds: 0, settlement: null,
}
const voiceRefusalCode = (category, status) => `AI_VOICE_REJECTED_${status}_${category.toUpperCase()}`
const refusalJournal = (journal) => journal?.refusalProtocol === 1 &&
  journal.method === 'POST' && journal.url === AITUNNEL_TRANSCRIPTION_URL && hasCompleteVoiceJournal(journal)
const recordedVoiceRefusal = (usage) => usage?.status === 'failed' &&
  refusalJournal(usage.voiceJournal) &&
  isVoiceRefusalPair(usage.voiceJournal.refusal?.category, usage.voiceJournal.refusal?.status) &&
  usage.errorCode === voiceRefusalCode(usage.voiceJournal.refusal.category, usage.voiceJournal.refusal.status) &&
  Object.entries(noVoiceAccrual).every(([key, value]) => usage[key] === value)

// Только текущий POST может записать доказанный отказ. Старые reconciliation
// не переосмысливаются по HTTP/404. Сначала журнал, затем снятие того же токена.
export const rejectPlatformVoiceUsage = async (reservation, sessionId, response, payload) => {
  const refusal = readAitunnelVoiceRefusal(response, payload)
  if (!refusal || !reservation?.coveredByTariff || !sessionId) return false
  const lock = reservation.includedLock
  const lockIdentity = lock && {
    _id: lock._id, tenantId: String(reservation.tenantId), month: lock.month,
    operationId: reservation.operationId, token: lock.token,
  }
  if (!lockIdentity || !await includedCollection().findOne(lockIdentity)) return false
  const scope = { ...usageIdentity(reservation), ...includedVoice, status: 'dispatching',
    includedLock: lock, userId: reservation.userId, model: reservation.model, ...noVoiceAccrual }
  const usage = await AiUsage.findOne(scope).select('+voiceJournal').lean()
  const journal = usage?.voiceJournal
  if (!usage?.model || !refusalJournal(journal) ||
      journal.sessionId !== sessionId || journal.requestId !== refusal.requestId) return false
  if (!await includedCollection().findOne(lockIdentity)) return false
  const updated = await AiUsage.findOneAndUpdate({ ...scope, voiceJournal: journal }, { $set: {
    status: 'failed', errorCode: voiceRefusalCode(refusal.category, refusal.status),
    'voiceJournal.refusal': { category: refusal.category, status: refusal.status },
  } }, { returnDocument: 'after' }).lean()
  if (!updated) return false
  try { await releaseTenantAiIncluded(lock) }
  catch { throw Object.assign(new Error('AI_VOICE_RELEASE_PENDING'), { code: 'AI_RECONCILIATION_REQUIRED' }) }
  return true
}

const tryReconcileBusyVoice = async ({ tenantId, month, monthStart }) => {
  const tenant = String(tenantId)
  const collection = includedCollection()
  const owner = await collection.findOne({ _id: JSON.stringify([tenant, month]), tenantId: tenant, month })
  if (!owner || owner.operationId.startsWith('file:')) return false
  const scope = {
    ...includedVoice, tenantId, operationId: owner.operationId, includedMonth: monthStart,
    'includedLock._id': owner._id, 'includedLock.tenantId': tenant, 'includedLock.month': month,
    'includedLock.operationId': owner.operationId, 'includedLock.token': owner.token,
  }
  const staleBefore = new Date(Date.now() - VOICE_DISPATCH_RECOVERY_DELAY_MS)
  const usage = await AiUsage.findOne({ ...scope, $or: [
    { status: 'reconciliation' }, { status: 'succeeded' }, { status: 'failed', 'voiceJournal.refusalProtocol': 1 },
    { status: 'dispatching', 'voiceJournal.receivedAt': { $lte: staleBefore } },
  ] }).select('+voiceJournal').lean()
  if (usage?.status === 'failed') {
    if (!recordedVoiceRefusal(usage)) return false
    return releaseIncludedReservation(collection, owner)
  }
  // Восстановление после сбоя между записью стоимости и снятием захвата.
  // Цена могла прийти сразу в ответе, без последующей сверки по журналу.
  if (usage?.status === 'succeeded') {
    const cost = usage.providerCostMicrorubles
    if (usage.errorCode !== '' || !Number.isSafeInteger(cost) || cost < 0) return false
    return releaseIncludedReservation(collection, owner)
  }
  const journal = usage?.voiceJournal
  const key = process.env.AITUNNEL_KEY
  if (!key || !journal || !usage.model) return false
  const { requestId, sessionId, sentAt, receivedAt } = journal
  if (!isAitunnelRequestId(requestId) || typeof sessionId !== 'string' || !sessionId.trim() ||
      !(sentAt instanceof Date) || !(receivedAt instanceof Date) ||
      !Number.isFinite(+sentAt) || !Number.isFinite(+receivedAt) || receivedAt < sentAt) return false

  // Один межпроцессный запрос на проверку за интервал. Истечение окна
  // разрешает новый GET, но не закрывает операцию и не снимает резерв.
  const now = new Date()
  const nextCheckAt = new Date(+now + VOICE_LOOKUP_INTERVAL_MS)
  const claim = {
    ...scope, _id: usage._id, status: usage.status, model: usage.model,
    'voiceJournal.requestId': requestId, 'voiceJournal.sessionId': sessionId,
    'voiceJournal.sentAt': sentAt, 'voiceJournal.receivedAt': receivedAt,
  }
  const claimed = await AiUsage.updateOne({ ...claim, $or: [
    { 'voiceJournal.nextCheckAt': { $exists: false } }, { 'voiceJournal.nextCheckAt': { $lte: now } },
  ] }, { $set: { 'voiceJournal.nextCheckAt': nextCheckAt } })
  const lockIdentity = { _id: owner._id, tenantId: tenant, month, operationId: owner.operationId, token: owner.token }
  if (!claimed.matchedCount || !await collection.findOne(lockIdentity) || +nextCheckAt <= Date.now()) return false

  const providerUsage = await readAitunnelVoiceCost({ requestId, sessionId, sentAt, receivedAt, model: usage.model, key })
  if (!providerUsage || !await collection.findOne(lockIdentity)) return false
  const settled = await reconcileIncludedAiUsage({
    tenantId, operationId: owner.operationId, token: owner.token, providerUsage, evidence: 'Журнал AITunnel',
  }, { ...claim, 'voiceJournal.nextCheckAt': { $eq: nextCheckAt, $gt: new Date() } })
  return settled?.status === 'succeeded'
}

export const acquireTenantAiIncluded = async ({ tenantId, operationId, now = new Date(), recoverVoice = false }) => {
  await dbConnect()
  const monthStart = getAiLimitMonthStart(now)
  const month = `${monthStart.getFullYear()}-${String(monthStart.getMonth() + 1).padStart(2, '0')}`
  const acquire = () => acquireIncludedReservation(includedCollection(), { tenantId, month, operationId })
  let lock = await acquire()
  if (!lock && recoverVoice) {
    // Сбой сверки не влияет на состояние нового запроса: резерв всё ещё занят.
    const reconciled = await tryReconcileBusyVoice({ tenantId, month, monthStart }).catch(() => false)
    if (reconciled) lock = await acquire()
  }
  if (!lock) throw Object.assign(new Error('Лимит ИИ занят незавершённой операцией. Повторите после её завершения.'), { code: 'AI_INCLUDED_BUSY', status: 409 })
  // Повторное чтение только после атомарного межпроцессного захвата.
  // При сбое чтения захват сохраняется для явной сверки, не истекает.
  return { lock, state: await getTenantAiIncludedState({ tenantId, now: monthStart }), monthStart }
}

export const releaseTenantAiIncluded = async (lock) => {
  if (lock) await releaseIncludedReservation(includedCollection(), lock)
}

// Смета этапа неизменна. Под общим захватом пересчитывается только доля
// тарифа; при недостаточном остатке не повышать согласованный hold с баланса.
export const reserveFileImportAiBudget = async ({ tenantId, budgetId, store, options, now = new Date() }) => {
  const existing = await store.read(budgetId)
  if (existing) return existing
  let state = options.platform ? await getTenantAiIncludedState({ tenantId, now }) : null
  let lock = null
  let monthStart = null
  if (state?.enabled) {
    const acquired = await acquireTenantAiIncluded({ tenantId, operationId: `file:${budgetId}`, now })
    lock = acquired.lock
    monthStart = acquired.monthStart
    state = acquired.state
  }
  const coveredProviderKopecks = state?.coveredByTariff
    ? Math.max(0, Math.min(Math.round(state.remainingRub * 100),
      Math.ceil(options.amountKopecks / Math.max(1, Number(options.markup) || 1)))) : 0
  if (!coveredProviderKopecks && lock) {
    await releaseTenantAiIncluded(lock)
    lock = null
  }
  try {
    return await store.reserve(budgetId, { ...options, coveredProviderKopecks, includedLock: lock, includedMonth: monthStart })
  } catch (error) {
    if (error?.code === 'AI_BALANCE_INSUFFICIENT') await releaseTenantAiIncluded(lock)
    throw error
  }
}

const usageIdentity = (reservation) => ({
  _id: reservation.usageId, tenantId: reservation.tenantId,
  operationId: reservation.operationId,
  $or: [{ coveredByTariff: false }, { 'includedLock.token': reservation.includedLock?.token || '' }],
})

export const markPlatformAiDispatched = async (reservation, { trackVoiceJournal = false } = {}) => {
  if (!reservation?.usageId) return
  const voiceJournal = trackVoiceJournal && reservation.coveredByTariff && reservation.feature === 'voice_transcription'
    ? { sessionId: randomUUID(), sentAt: new Date(), refusalProtocol: 1,
      method: 'POST', url: AITUNNEL_TRANSCRIPTION_URL } : null
  const claimed = await AiUsage.updateOne(
    { ...usageIdentity(reservation), ...(voiceJournal ? includedVoice : {}), status: 'reserved' },
    { $set: { status: 'dispatching', ...(voiceJournal ? { voiceJournal } : {}) } }
  )
  if (!claimed.matchedCount) throw Object.assign(new Error('Операция уже отправлена или закрыта'), { code: 'AI_OPERATION_INTERRUPTED' })
  return voiceJournal?.sessionId
}

export const rememberPlatformVoiceRequest = async (reservation, sessionId, requestId) => {
  if (!reservation?.usageId || !sessionId || !isAitunnelRequestId(requestId)) return
  try {
    await AiUsage.updateOne({
      ...usageIdentity(reservation), ...includedVoice, status: 'dispatching',
      'voiceJournal.sessionId': sessionId, 'voiceJournal.requestId': { $exists: false },
    }, { $set: { 'voiceJournal.requestId': requestId, 'voiceJournal.receivedAt': new Date() } })
  } catch (error) {
    // Уникальный индекс действует и после завершения первой операции.
    if (error?.code === 11000) return
    // Исключение MongoDB может содержать приватный идентификатор.
    throw new Error('AI_VOICE_JOURNAL_WRITE_FAILED')
  }
}

export const reservePlatformAiUsage = async ({
  tenantId,
  userId,
  feature,
  model = '',
  groupId = '',
  operationId = randomUUID(),
  now = new Date(),
}) => {
  await dbConnect()
  const { markupCoefficient } = await getAiBillingSettings()
  const reserveKopecks = await getAverageAiChargeKopecks(
    feature,
    markupCoefficient
  )
  const reserveRub = kopecksToRubles(reserveKopecks)
  let includedState = await getTenantAiIncludedState({ tenantId, now })
  let includedLock = null
  if (includedState.enabled) {
    const acquired = await acquireTenantAiIncluded({ tenantId, operationId, now, recoverVoice: true })
    includedLock = acquired.lock
    includedState = acquired.state
    if (!includedState.coveredByTariff) {
      await releaseTenantAiIncluded(includedLock)
      includedLock = null
    }
  }
  const coveredByTariff = includedState.coveredByTariff

  let usage
  try {
    await AiUsage.init()
    usage = await AiUsage.create({
    tenantId,
    userId: userId || tenantId,
    operationId,
    groupId: String(groupId || ''),
    feature,
    provider: 'aitunnel',
    model,
    source: 'platform',
    status: 'reserving',
    // Явный признак новой версии; исторические записи не размечаются задним числом.
    walletProtocol: 1,
    coveredByTariff,
    includedLock,
    includedMonth: coveredByTariff ? getAiLimitMonthStart(now) : null,
    reservedKopecks: coveredByTariff ? 0 : reserveKopecks,
    markupCoefficient,
    })
  } catch (error) {
    if (error?.code === 11000) await releaseTenantAiIncluded(includedLock)
    throw error
  }
  const usageScope = { _id: usage._id, tenantId }

  // Тариф платит за запрос: баланс не трогаем, лимит месяца спишется по факту.
  if (coveredByTariff) {
    const currentUser = await Users.findOne(ownerScope(tenantId))
      .select('balance')
      .lean()
    const balance = toNonNegativeNumber(currentUser?.balance)
    const activated = await AiUsage.findOneAndUpdate({ ...usageScope, status: 'reserving', 'includedLock.token': includedLock.token }, {
      status: 'reserved',
      balanceBefore: balance,
      balanceAfter: balance,
    })
    if (!activated) throw Object.assign(new Error('Резерв уже закрыт сверкой'), { code: 'AI_OPERATION_INTERRUPTED' })
    return {
      usageId: usage._id,
      tenantId,
      userId: userId || tenantId,
      operationId,
      feature,
      model,
      reserveKopecks: 0,
      markupCoefficient,
      coveredByTariff: true,
      includedLock,
    }
  }

  const hold = await updateUsageWallet(tenantId, usage._id, 'reserved', (user) => {
    if (rublesToKopecks(user.balance) <= reserveKopecks) return null
    const wallet = debitWallet(user, reserveKopecks)
    return { wallet, checkpoint: { balanceBefore: user.balance, balanceAfter: wallet.balance,
      reserveKopecks, walletFunding: walletFunding(wallet) } }
  })

  if (!hold) {
    const currentUser = await Users.findOne(ownerScope(tenantId)).select('balance').lean()
    const declined = await AiUsage.findOneAndUpdate({ ...usageScope, status: 'reserving' }, {
      status: 'failed',
      errorCode: 'AI_BALANCE_INSUFFICIENT',
      balanceBefore: toNonNegativeNumber(currentUser?.balance),
      balanceAfter: toNonNegativeNumber(currentUser?.balance),
    })
    if (!declined) throw Object.assign(new Error('Резерв уже закрыт сверкой'), { code: 'AI_OPERATION_INTERRUPTED' })
    await refundUsageWallet({ tenantId, usageId: usage._id }, true)
    throw new AiBalanceError({
      requiredBalanceRub: reserveRub,
      balanceRub: toNonNegativeNumber(currentUser?.balance),
      tariffLimitExhausted: includedState.enabled && !includedState.coveredByTariff,
    })
  }

  if (hold.stage !== 'reserved') throw Object.assign(new Error('Резерв кошелька уже закрыт'), { code: 'AI_OPERATION_INTERRUPTED' })
  const balanceBefore = toNonNegativeNumber(hold.balanceBefore)
  const activated = await AiUsage.findOneAndUpdate({ ...usageScope, status: 'reserving' }, {
    status: 'reserved',
    balanceBefore,
    balanceAfter: hold.balanceAfter,
  })
  if (!activated) throw Object.assign(new Error('Резерв уже закрыт сверкой'), { code: 'AI_OPERATION_INTERRUPTED' })

  return {
    usageId: usage._id,
    tenantId,
    userId: userId || tenantId,
    operationId,
    feature,
    model,
    reserveKopecks,
    walletFunding: hold.walletFunding,
    markupCoefficient,
    coveredByTariff: false,
  }
}

const getUsageNumbers = (providerUsage = {}) => ({
  promptTokens: normalizeKopecks(
    providerUsage.prompt_tokens ?? providerUsage.input_tokens
  ),
  completionTokens: normalizeKopecks(
    providerUsage.completion_tokens ?? providerUsage.output_tokens
  ),
  totalTokens: normalizeKopecks(providerUsage.total_tokens),
  audioSeconds: toNonNegativeNumber(providerUsage.seconds),
})

const completeIncludedAiUsage = async (scope, providerUsage, cost, voiceClaim) => {
  const updated = await AiUsage.findOneAndUpdate(
    { status: { $in: ['reserved', 'dispatching', 'reconciliation'] }, ...voiceClaim, ...scope },
    { $set: { status: 'succeeded', providerCostMicrorubles: Math.round(cost * 1_000_000),
      chargedKopecks: 0, uncoveredKopecks: 0, errorCode: '', ...getUsageNumbers(providerUsage),
      ...(voiceClaim ? { 'voiceJournal.reconciled': true } : {}) } },
    { returnDocument: 'after' }
  ).lean()
  const saved = updated || (!voiceClaim ? await AiUsage.findOne(scope).lean() : null)
  // Журнал предшествует освобождению; удаляется только прежний владелец.
  if (saved?.status === 'succeeded') await releaseTenantAiIncluded(saved.includedLock)
  return saved
}

export const settlePlatformAiUsage = async (reservation, providerUsage = {}) => {
  if (!reservation?.usageId) return null
  const scope = usageIdentity(reservation)
  const existing = await AiUsage.findOne(scope).lean()
  if (!existing) return null
  if (existing.coveredByTariff) {
    if (existing.includedLock?.token !== reservation.includedLock?.token) return null
    if (['succeeded', 'failed'].includes(existing.status)) {
      await releaseTenantAiIncluded(existing.includedLock)
      return existing
    }
    const cost = Number(providerUsage?.cost_rub)
    if (providerUsage?.cost_rub == null || providerUsage.cost_rub === '' || !Number.isFinite(cost) || cost < 0) {
      await AiUsage.updateOne({ ...scope, status: { $in: ['reserved', 'dispatching'] } },
        { $set: { status: 'reconciliation', errorCode: 'AI_COST_UNAVAILABLE' } })
      throw Object.assign(new Error('Требуется сверка стоимости операции'), { code: 'AI_RECONCILIATION_REQUIRED' })
    }
    return completeIncludedAiUsage(scope, providerUsage, cost)
  }
  const rawCostRub = Number(providerUsage?.cost_rub)
  const costKnown = providerUsage?.cost_rub != null && providerUsage.cost_rub !== '' && Number.isFinite(rawCostRub) && rawCostRub >= 0
  if (!costKnown && ['dispatching', 'reconciliation'].includes(existing.status)) {
    await failPlatformAiUsage(reservation, 'AI_COST_UNAVAILABLE')
    throw Object.assign(new Error('Требуется сверка стоимости операции'), { code: 'AI_RECONCILIATION_REQUIRED' })
  }
  const settlement = {
    providerCostMicrorubles: costKnown ? Math.round(rawCostRub * 1_000_000) : 0,
    targetChargeKopecks: costKnown
      ? Math.max(rawCostRub > 0 ? 1 : 0, Math.ceil(rawCostRub * existing.markupCoefficient * 100))
      : existing.reservedKopecks,
    errorCode: costKnown ? '' : 'AI_COST_UNAVAILABLE', ...getUsageNumbers(providerUsage),
  }
  await AiUsage.updateOne(
    { ...scope, status: { $in: ['reserved', 'dispatching', 'reconciliation'] } },
    { $set: { status: 'settling', settlement } }
  )
  const claimedUsage = await AiUsage.findOne(scope).lean()
  if (!['settling', 'succeeded'].includes(claimedUsage?.status)) return claimedUsage
  const outcome = await updateUsageWallet(reservation.tenantId, reservation.usageId, 'settled', (user, hold) => {
    const target = claimedUsage.settlement.targetChargeKopecks
    const difference = target - hold.reserveKopecks
    const collected = difference > 0 ? Math.min(difference, rublesToKopecks(user.balance)) : 0
    const wallet = difference < 0
      ? releaseWalletHold(user, hold.walletFunding, hold.reserveKopecks, target)
      : debitWallet(user, collected)
    return { wallet, checkpoint: { chargedKopecks: difference < 0 ? target : hold.reserveKopecks + collected,
      uncoveredKopecks: Math.max(0, difference - collected), balanceAfter: wallet.balance } }
  })
  if (outcome.stage !== 'settled') return AiUsage.findOne(scope).lean()
  const { targetChargeKopecks: _target, ...usageNumbers } = claimedUsage.settlement
  await AiUsage.updateOne({ ...scope, status: 'settling' }, { $set: {
    status: 'succeeded', ...usageNumbers, chargedKopecks: outcome.chargedKopecks,
    uncoveredKopecks: outcome.uncoveredKopecks, balanceAfter: outcome.balanceAfter,
  } })
  if (outcome.chargedKopecks > 0) {
    const paymentScope = { _id: reservation.usageId, tenantId: reservation.tenantId, userId: claimedUsage.userId }
    await Payments.updateOne(paymentScope, { $setOnInsert: {
      amount: kopecksToRubles(outcome.chargedKopecks), type: 'charge', source: 'system', status: 'succeeded',
      purpose: 'ai', provider: 'aitunnel', idempotenceKey: `ai:${reservation.operationId}`,
      paidAt: new Date(), comment: `ИИ Ведело: ${claimedUsage.feature}`,
    } }, { upsert: true }).catch((error) => { if (error?.code !== 11000) throw error })
  }
  return AiUsage.findOne(scope).lean()
}

export const failPlatformAiUsage = async (
  reservation,
  errorCode = 'AI_PROVIDER_FAILED'
) => {
  if (!reservation?.usageId) return
  // После границы отправки ни HTTP-ошибка, ни пустой ответ, ни тайм-аут
  // не доказывают нулевой расход. Не возвращать резерв автоматически.
  await AiUsage.updateOne(
    { ...usageIdentity(reservation), status: 'dispatching' },
    { $set: { status: 'reconciliation', errorCode: String(errorCode).slice(0, 120) } }
  )
  const usage = await AiUsage.findOneAndUpdate(
    { ...usageIdentity(reservation), status: 'reserved' },
    {
      $set: {
        status: 'failed',
        chargedKopecks: 0,
        errorCode: String(errorCode || 'AI_PROVIDER_FAILED').slice(0, 120),
      },
    },
    { returnDocument: 'before' }
  ).lean()
  if (!usage) {
    const saved = await AiUsage.findOne(usageIdentity(reservation)).lean()
    if (saved?.status === 'failed' && saved.coveredByTariff)
      await releaseTenantAiIncluded(saved.includedLock)
    if (saved?.status === 'failed' && !saved.coveredByTariff && saved.errorCode !== 'AI_BALANCE_INSUFFICIENT')
      await refundUsageWallet(reservation)
    return
  }
  // У запроса, оплаченного тарифом, баланс не трогали, поэтому возвращать нечего.
  if (usage.coveredByTariff) {
    await releaseTenantAiIncluded(usage.includedLock)
    return
  }
  await refundUsageWallet(reservation)
}

const refundUsageWallet = (reservation, allowMissing = false) => updateUsageWallet(
  reservation.tenantId, reservation.usageId, 'failed', (user, hold) => {
    // Отказ до удержания: только необратимая отметка в документе кошелька.
    // Поздний CAS удержания проиграет проверке отсутствия этой записи.
    if (!hold) return { wallet: user, checkpoint: { balanceAfter: user.balance } }
    const wallet = releaseWalletHold(user, hold.walletFunding, hold.reserveKopecks)
    return { wallet, checkpoint: { balanceAfter: wallet.balance } }
  }, allowMissing
)

// Внутренний сервис сверки. Автоматический вход применяет только подтверждённую
// цену и только к тому состоянию, по которому был начат GET.
export const reconcileIncludedAiUsage = async ({ tenantId, operationId, token, providerUsage, confirmedNoCharge = false, evidence }, voiceClaim) => {
  if (!String(evidence || '').trim() || !token) throw new Error('Требуется основание сверки и владелец резерва')
  await dbConnect()
  const scope = { tenantId, operationId, coveredByTariff: true, 'includedLock.token': token }
  if (voiceClaim) {
    if (confirmedNoCharge || !isNumericAitunnelCost(providerUsage?.cost_rub)) return null
    return completeIncludedAiUsage(scope, providerUsage, providerUsage.cost_rub, voiceClaim)
  }
  const usage = await AiUsage.findOne(scope).lean()
  if (!usage) throw new Error('Операция сверки не найдена')
  return reconcileIncludedSnapshot(usage, { tenantId, operationId, token, providerUsage, confirmedNoCharge })
}

// Оба входа сверки опираются на первое чтение: повторное чтение может
// незаметно перенести основание отмены на уже отправленную операцию.
const reconcileIncludedSnapshot = async (usage, { tenantId, operationId, token, providerUsage, confirmedNoCharge }) => {
  if (!token || usage.includedLock?.token !== token) throw new Error('Операция сверки не найдена')
  const reservation = { tenantId, usageId: usage._id, operationId, includedLock: usage.includedLock }
  if (!confirmedNoCharge) return settlePlatformAiUsage(reservation, providerUsage)
  await AiUsage.updateOne(
    { ...usageIdentity(reservation), coveredByTariff: true,
      status: { $eq: usage.status, $in: ['reserving', 'reserved', 'dispatching', 'reconciliation'] } },
    { $set: { status: 'failed', errorCode: 'AI_RECONCILED_NO_CHARGE' } }
  )
  const saved = await AiUsage.findOne(usageIdentity(reservation)).lean()
  if (['failed', 'succeeded'].includes(saved?.status)) await releaseTenantAiIncluded(saved.includedLock)
  return saved
}

export const reconcilePlatformAiUsage = async ({ tenantId, operationId, usageId, token, providerUsage, confirmedNoCharge = false, evidence }) => {
  if (!String(evidence || '').trim() || !usageId) throw new Error('Требуется точная операция и основание сверки')
  await dbConnect()
  const usage = await AiUsage.findOne({ _id: usageId, tenantId, operationId }).lean()
  if (!usage) throw new Error('Операция не найдена')
  if (usage.coveredByTariff) return reconcileIncludedSnapshot(usage, { tenantId, operationId, token, providerUsage, confirmedNoCharge })
  const reservation = { tenantId, operationId, usageId }
  if (!confirmedNoCharge) return settlePlatformAiUsage(reservation, providerUsage)
  if (usage.walletProtocol !== 1) throw new Error('Восстановление платной операции старой версии требует отдельного доказательства')
  // Выиграть переход точно прочитанного состояния ПЕРЕД возвратом.
  // Устаревшее reserving не отменяет уже активированную/отправленную операцию.
  await AiUsage.updateOne(
    { ...usageIdentity(reservation), walletProtocol: 1,
      status: { $eq: usage.status, $in: ['reserving', 'reserved', 'dispatching', 'reconciliation'] } },
    { $set: { status: 'failed', errorCode: 'AI_RECONCILED_NO_CHARGE' } }
  )
  const saved = await AiUsage.findOne(usageIdentity(reservation)).lean()
  if (saved?.status === 'failed') await refundUsageWallet(reservation, true)
  return saved
}

export const isAiBalanceError = (error) =>
  error?.code === 'AI_BALANCE_INSUFFICIENT'

export const getAiBalanceErrorMessage = (error) => {
  const required = toNonNegativeNumber(error?.requiredBalanceRub).toFixed(2)
  const exhausted = error?.tariffLimitExhausted
    ? ' Лимит ИИ, включённый в тариф, на этот месяц исчерпан.'
    : ''
  return `Недостаточно средств для ИИ Ведело. Баланс должен быть больше средней стоимости запроса — ${required} ₽.${exhausted} Пополните баланс или подключите собственный AITunnel.`
}
