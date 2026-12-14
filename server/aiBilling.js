import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import AiUsage from '@models/AiUsage'
import Payments from '@models/Payments'
import SiteSettings from '@models/SiteSettings'
import Tariffs from '@models/Tariffs'
import Users from '@models/Users'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import dbConnect from '@server/dbConnect'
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

const updateAiWallet = async (tenantId, calculate) => {
  const scope = ownerScope(tenantId)
  for (let attempt = 0; attempt < 8; attempt++) {
    const before = await Users.findOne(scope)
      .select('balance bonusBalance billingRevision walletSources')
      .lean()
    if (!before) throw new Error('Владелец баланса не найден')
    const after = calculate(before)
    if (!after) return null
    const result = await Users.updateOne(
      { ...scope, ...walletSnapshot(before) },
      { $set: walletFields(after), $inc: { billingRevision: 1 } }
    )
    if (result.matchedCount) return { before, after }
  }
  throw new Error('Не удалось изменить баланс из-за параллельных операций')
}

const toObjectId = (value) =>
  mongoose.Types.ObjectId.isValid(String(value || ''))
    ? new mongoose.Types.ObjectId(String(value))
    : null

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
        createdAt: { $gte: getAiLimitMonthStart(now) },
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

export const reservePlatformAiUsage = async ({
  tenantId,
  userId,
  feature,
  model = '',
  groupId = '',
  operationId = randomUUID(),
}) => {
  await dbConnect()
  const { markupCoefficient } = await getAiBillingSettings()
  const reserveKopecks = await getAverageAiChargeKopecks(
    feature,
    markupCoefficient
  )
  const reserveRub = kopecksToRubles(reserveKopecks)
  const includedState = await getTenantAiIncludedState({ tenantId })
  const coveredByTariff = includedState.coveredByTariff

  const usage = await AiUsage.create({
    tenantId,
    userId: userId || tenantId,
    operationId,
    groupId: String(groupId || ''),
    feature,
    provider: 'aitunnel',
    model,
    source: 'platform',
    status: 'reserving',
    coveredByTariff,
    reservedKopecks: coveredByTariff ? 0 : reserveKopecks,
    markupCoefficient,
  })
  const usageScope = { _id: usage._id, tenantId }

  // Тариф платит за запрос: баланс не трогаем, лимит месяца спишется по факту.
  if (coveredByTariff) {
    const currentUser = await Users.findOne(ownerScope(tenantId))
      .select('balance')
      .lean()
    const balance = toNonNegativeNumber(currentUser?.balance)
    await AiUsage.findOneAndUpdate(usageScope, {
      status: 'reserved',
      balanceBefore: balance,
      balanceAfter: balance,
    })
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
    }
  }

  const hold = await updateAiWallet(tenantId, (user) =>
    rublesToKopecks(user.balance) > reserveKopecks ? debitWallet(user, reserveKopecks) : null
  )

  if (!hold) {
    const currentUser = await Users.findOne(ownerScope(tenantId)).select('balance').lean()
    await AiUsage.findOneAndUpdate(usageScope, {
      status: 'failed',
      errorCode: 'AI_BALANCE_INSUFFICIENT',
      balanceBefore: toNonNegativeNumber(currentUser?.balance),
      balanceAfter: toNonNegativeNumber(currentUser?.balance),
    })
    throw new AiBalanceError({
      requiredBalanceRub: reserveRub,
      balanceRub: toNonNegativeNumber(currentUser?.balance),
      tariffLimitExhausted: includedState.enabled && !includedState.coveredByTariff,
    })
  }

  const balanceBefore = toNonNegativeNumber(hold.before.balance)
  await AiUsage.findOneAndUpdate(usageScope, {
    status: 'reserved',
    balanceBefore,
    balanceAfter: hold.after.balance,
  })

  return {
    usageId: usage._id,
    tenantId,
    userId: userId || tenantId,
    operationId,
    feature,
    model,
    reserveKopecks,
    walletFunding: walletFunding(hold.after),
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

export const settlePlatformAiUsage = async (reservation, providerUsage = {}) => {
  if (!reservation?.usageId) return null
  const scope = { _id: reservation.usageId, tenantId: reservation.tenantId }
  const claimedUsage = await AiUsage.findOneAndUpdate(
    { ...scope, status: 'reserved' },
    { $set: { status: 'settling' } },
    { returnDocument: 'after' }
  ).lean()
  if (!claimedUsage) {
    return AiUsage.findOne(scope).lean()
  }
  const rawCostRub = Number(providerUsage?.cost_rub)
  const costKnown = Number.isFinite(rawCostRub) && rawCostRub >= 0
  const providerCostMicrorubles = costKnown
    ? Math.max(0, Math.round(rawCostRub * 1_000_000))
    : 0
  const numbers = getUsageNumbers(providerUsage)

  // Запрос оплачивает тариф: баланс не трогаем, себестоимость уходит в лимит месяца.
  if (claimedUsage.coveredByTariff) {
    const currentUser = await Users.findOne(ownerScope(reservation.tenantId))
      .select('balance')
      .lean()
    return AiUsage.findOneAndUpdate(
      scope,
      {
        status: 'succeeded',
        coveredByTariff: true,
        providerCostMicrorubles,
        chargedKopecks: 0,
        uncoveredKopecks: 0,
        balanceAfter: toNonNegativeNumber(currentUser?.balance),
        errorCode: costKnown ? '' : 'AI_COST_UNAVAILABLE',
        ...numbers,
      },
      { returnDocument: 'after' }
    ).lean()
  }

  const targetChargeKopecks = costKnown
    ? Math.max(
        rawCostRub > 0 ? 1 : 0,
        Math.ceil(rawCostRub * claimedUsage.markupCoefficient * 100)
      )
    : claimedUsage.reservedKopecks
  const differenceKopecks = targetChargeKopecks - claimedUsage.reservedKopecks
  let chargedKopecks = claimedUsage.reservedKopecks
  let uncoveredKopecks = 0

  if (differenceKopecks < 0) {
    await updateAiWallet(reservation.tenantId, (user) =>
      releaseWalletHold(
        user, reservation.walletFunding, claimedUsage.reservedKopecks, targetChargeKopecks
      )
    )
    chargedKopecks = targetChargeKopecks
  } else if (differenceKopecks > 0) {
    const extra = await updateAiWallet(reservation.tenantId, (user) =>
      debitWallet(user, Math.min(differenceKopecks, rublesToKopecks(user.balance)))
    )
    const collected = Math.min(differenceKopecks, rublesToKopecks(extra.before.balance))
    chargedKopecks += collected
    uncoveredKopecks = differenceKopecks - collected
  }

  const currentUser = await Users.findOne(ownerScope(reservation.tenantId))
    .select('balance')
    .lean()
  const usage = await AiUsage.findOneAndUpdate(
    scope,
    {
      status: 'succeeded',
      providerCostMicrorubles,
      chargedKopecks,
      uncoveredKopecks,
      balanceAfter: toNonNegativeNumber(currentUser?.balance),
      errorCode: costKnown ? '' : 'AI_COST_UNAVAILABLE',
      ...numbers,
    },
    { returnDocument: 'after' }
  ).lean()

  if (chargedKopecks > 0) {
    await Payments.create({
      tenantId: reservation.tenantId,
      userId: reservation.userId,
      amount: kopecksToRubles(chargedKopecks),
      type: 'charge',
      source: 'system',
      status: 'succeeded',
      purpose: 'ai',
      provider: 'aitunnel',
      idempotenceKey: `ai:${reservation.operationId}`,
      paidAt: new Date(),
      comment: `ИИ Ведело: ${reservation.feature}`,
    }).catch((error) => {
      console.error('[ai-billing] payment ledger failed', {
        usageId: String(reservation.usageId),
        message: error?.message,
      })
    })
  }

  return usage
}

export const failPlatformAiUsage = async (
  reservation,
  errorCode = 'AI_PROVIDER_FAILED'
) => {
  if (!reservation?.usageId) return
  const usage = await AiUsage.findOneAndUpdate(
    { _id: reservation.usageId, tenantId: reservation.tenantId, status: 'reserved' },
    {
      $set: {
        status: 'failed',
        chargedKopecks: 0,
        errorCode: String(errorCode || 'AI_PROVIDER_FAILED').slice(0, 120),
      },
    },
    { returnDocument: 'before' }
  ).lean()
  if (!usage) return
  // У запроса, оплаченного тарифом, баланс не трогали, поэтому возвращать нечего.
  if (usage.coveredByTariff) return
  await updateAiWallet(reservation.tenantId, (user) =>
    releaseWalletHold(user, reservation.walletFunding, usage.reservedKopecks)
  )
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
