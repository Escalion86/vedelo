const PAYMENT_HISTORY_CATEGORIES = new Set([
  'all',
  'tariff',
  'topup',
  'bonus',
  'refund',
  'charge',
])

const PAYMENT_STATUSES = new Set(['pending', 'succeeded', 'canceled', 'failed'])
const RECEIPT_SOURCES = new Set(['manual', 'tochka', 'yookassa', 'ozon-pay'])
const RECEIPT_PURPOSES = new Set(['balance', 'tariff'])

export const buildReceiptablePaymentFilter = () => ({
  type: 'topup',
  purpose: { $in: [...RECEIPT_PURPOSES] },
  status: 'succeeded',
  source: { $in: [...RECEIPT_SOURCES] },
})

export const buildMissingPaymentReceiptFilter = () => ({
  ...buildReceiptablePaymentFilter(),
  receiptNotRequired: { $ne: true },
  $or: [
    { receiptUrl: { $exists: false } },
    { receiptUrl: null },
    { receiptUrl: '' },
  ],
})

export const canAttachPaymentReceipt = (payment) =>
  payment?.type === 'topup' &&
  RECEIPT_PURPOSES.has(payment?.purpose) &&
  payment?.status === 'succeeded' &&
  RECEIPT_SOURCES.has(payment?.source)

export const normalizePaymentReceiptUrl = (value) => {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (!trimmed) return ''
  if (trimmed.length > 2048 || /[\u0000-\u001f\u007f]/.test(trimmed))
    return null
  try {
    const url = new URL(trimmed)
    if (
      url.protocol !== 'https:' ||
      !url.hostname ||
      url.username ||
      url.password
    )
      return null
    return url.href
  } catch {
    return null
  }
}

export const buildPaymentReceiptFilter = ({ paymentId, user }) => ({
  _id: paymentId,
  userId: user._id,
  tenantId: user.tenantId || user._id,
})

const normalizeText = (value, maxLength = 240) =>
  String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength)

const toId = (value) => (value ? String(value) : '')

export const canViewPaymentHistoryForUser = ({
  viewerUserId,
  viewerRole,
  targetUserId,
}) => {
  const viewerId = toId(viewerUserId)
  const targetId = toId(targetUserId)
  if (!viewerId || !targetId) return false
  if (viewerId === targetId) return true
  return ['dev', 'admin'].includes(viewerRole)
}

const isReferralBonus = (payment) =>
  payment?.referralReward?.rewardFor === 'balance_topup'

const getPaymentKind = (payment) => {
  if (payment?.bankRefundOf) return 'refund'
  if (isReferralBonus(payment)) return 'referral_bonus'
  if (payment?.type === 'topup' && payment?.source === 'system') return 'bonus'
  if (
    payment?.purpose === 'tariff' ||
    (payment?.type === 'charge' &&
      payment?.source === 'system' &&
      payment?.tariffId &&
      payment?.purpose !== 'ai')
  )
    return 'tariff'
  if (payment?.type === 'refund') return 'refund'
  if (payment?.type === 'charge') return 'charge'
  return 'topup'
}

const getPaymentTitle = (payment, kind) => {
  if (payment?.bankRefundOf) return 'Банковский возврат'
  if (kind === 'referral_bonus') return 'Реферальный бонус'
  if (kind === 'bonus') return 'Бонус на баланс'
  if (kind === 'tariff' && payment?.type === 'charge') {
    return 'Списание за тариф'
  }
  if (kind === 'tariff') return 'Оплата тарифа'
  if (kind === 'refund') return 'Возврат на баланс'
  if (kind === 'charge') return 'Списание с баланса'
  return 'Пополнение баланса'
}

const getPaymentDetails = (payment, kind) => {
  if (kind === 'referral_bonus') {
    const percent = Number(payment?.referralReward?.percent)
    return Number.isFinite(percent) && percent > 0
      ? `Бонус ${percent}% за пополнение приглашённого пользователя.`
      : 'Бонус за пополнение приглашённого пользователя.'
  }
  if (kind === 'bonus' && payment?.paymentMethodType === 'sbp') {
    return 'Дополнительное начисление за оплату через СБП.'
  }
  return normalizeText(payment?.comment)
}

const getSourceTitle = (source) => {
  if (source === 'tochka') return 'Точка'
  if (source === 'yookassa') return 'ЮKassa'
  if (source === 'ozon-pay') return 'Ozon Pay'
  if (source === 'manual') return 'Ручная операция'
  if (source === 'system') return 'Ведело'
  return ''
}

export const parsePaymentHistoryLimit = (value) => {
  if (value == null || String(value).trim() === '') return 30
  const parsed = Number(value)
  return Number.isFinite(parsed)
    ? Math.min(100, Math.max(1, Math.trunc(parsed)))
    : 30
}

export const parsePaymentHistoryCursor = (value) => {
  if (!value) return null
  try {
    const parsed = JSON.parse(Buffer.from(value, 'base64url').toString('utf8'))
    const createdAt = new Date(parsed?.createdAt)
    const id = normalizeText(parsed?.id, 24)
    if (Number.isNaN(createdAt.getTime()) || !/^[a-f\d]{24}$/i.test(id)) {
      return null
    }
    return { createdAt, id }
  } catch {
    return null
  }
}

export const makePaymentHistoryCursor = (payment) =>
  Buffer.from(
    JSON.stringify({
      createdAt: payment?.createdAt,
      id: toId(payment?._id),
    })
  ).toString('base64url')

export const buildPaymentHistoryFilter = ({
  userId,
  tenantId,
  category = 'all',
  cursor = null,
}) => {
  const filter = {
    userId: toId(userId),
    tenantId: toId(tenantId),
  }
  const normalizedCategory = PAYMENT_HISTORY_CATEGORIES.has(category)
    ? category
    : 'all'

  if (normalizedCategory === 'tariff')
    filter.$or = [
      { purpose: 'tariff' },
      {
        type: 'charge',
        source: 'system',
        tariffId: { $ne: null },
        purpose: { $ne: 'ai' },
      },
    ]
  if (normalizedCategory === 'topup') {
    filter.type = 'topup'
    filter.purpose = 'balance'
    filter.source = { $ne: 'system' }
  }
  if (normalizedCategory === 'bonus') {
    filter.type = 'topup'
    filter.source = 'system'
  }
  if (normalizedCategory === 'refund') filter.type = 'refund'
  if (normalizedCategory === 'charge') filter.type = 'charge'

  if (cursor) {
    filter.$and = [
      {
        $or: [
          { createdAt: { $lt: cursor.createdAt } },
          {
            createdAt: cursor.createdAt,
            _id: { $lt: cursor.id },
          },
        ],
      },
    ]
  }

  return filter
}

export const serializePaymentHistoryItem = (payment) => {
  const kind = getPaymentKind(payment)
  const type = ['topup', 'charge', 'refund'].includes(payment?.type)
    ? payment.type
    : 'topup'
  const status = PAYMENT_STATUSES.has(payment?.status)
    ? payment.status
    : 'succeeded'
  const amount = Number(payment?.amount ?? 0)

  return {
    id: toId(payment?._id),
    amount: Number.isFinite(amount) ? Math.max(amount, 0) : 0,
    direction: type === 'charge' || payment?.bankRefundOf ? 'out' : 'in',
    type,
    kind,
    status,
    title: getPaymentTitle(payment, kind),
    details: getPaymentDetails(payment, kind),
    sourceTitle: getSourceTitle(payment?.source),
    methodTitle: normalizeText(payment?.paymentMethodTitle, 80),
    receiptUrl: canAttachPaymentReceipt(payment)
      ? normalizePaymentReceiptUrl(payment?.receiptUrl) || ''
      : '',
    receiptNotRequired:
      canAttachPaymentReceipt(payment) && payment?.receiptNotRequired === true,
    occurredAt: payment?.paidAt || payment?.createdAt || null,
  }
}

export const serializePaymentHistoryAccount = (user) => ({
  balance: Number.isFinite(Number(user?.balance)) ? Number(user.balance) : 0,
  billingStatus: normalizeText(user?.billingStatus, 40) || 'active',
  tariffId: toId(user?.tariffId),
  tariffActiveUntil: user?.tariffActiveUntil || null,
  nextChargeAt: user?.nextChargeAt || null,
})

export const paymentManagementActions = (payment) => ({
  canEditReceipt: canAttachPaymentReceipt(payment),
  canDelete:
    payment?.status === 'succeeded' &&
    !payment?.referralRewardPending &&
    ((payment.source === 'manual' &&
      (payment.type === 'charge' ||
        (payment.type === 'topup' && payment.purpose === 'balance'))) ||
      (payment.type === 'topup' &&
        payment.source === 'system' &&
        isReferralBonus(payment))),
  syncProvider:
    payment?.status === 'pending' &&
    ['tochka', 'yookassa', 'ozon-pay'].includes(payment.source)
      ? payment.source
      : null,
})

export const paymentHistoryActions = (payment, { isStaff, isSelf }) => {
  if (isStaff) return paymentManagementActions(payment)
  if (isSelf && payment.status === 'pending' && payment.source === 'ozon-pay') {
    return { syncProvider: 'ozon-pay' }
  }
  return undefined
}
