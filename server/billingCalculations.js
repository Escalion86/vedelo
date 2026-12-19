import {
  acceptsRemainingPeriods, addMonths, allowedTariffMonths, tariffMonthsMessage, TARIFF_MONTHS,
} from '../helpers/tariffMonths.mjs'

export { TARIFF_MONTHS }
export const kopecks = (amount) => Math.round(Number(amount) * 100)

export const prorate = (amount, start, end, now) => {
  const first = +new Date(start)
  const last = +new Date(end)
  if (!(last > first && last > +now) || !Number.isSafeInteger(amount) || amount <= 0) return 0
  const unused = last - Math.max(first, +now)
  return Number(BigInt(amount) * BigInt(unused) / BigInt(last - first))
}

// Keep the original denominator even on a second or third upgrade.
export const upgradePeriods = (periods, monthlyPrice, now) =>
  periods.map((period) => {
    // Gift time follows a paid upgrade without creating a charge or a refund.
    if (period.gift) return {
      gift: true, startsAt: period.startsAt, endsAt: period.endsAt, amount: 0,
    }
    const originalStartsAt = period.originalStartsAt ?? period.startsAt
    const discountPercent = period.discountPercent ?? 0
    const raw = kopecks(monthlyPrice) * (period.months ?? 1) * (100 - discountPercent)
    if (!Number.isSafeInteger(raw) || raw <= 0) throw new RangeError('Некорректная стоимость периода')
    return {
      originalStartsAt,
      startsAt: new Date(Math.max(+new Date(period.startsAt), +now)),
      endsAt: period.endsAt,
      months: period.months ?? 1,
      monthlyPrice,
      discountPercent,
      amount: prorate(Math.round(raw / 100), originalStartsAt, period.endsAt, now) / 100,
    }
  })

// Each prepaid interval has its own cost. Do not extrapolate a month backwards
// from its end (e.g. Jan 31 → Feb 28) or substitute a current catalogue price.
const calculateTariffCredit = ({ periods = [], now = new Date() }) => {
  return periods.reduce((total, period) =>
    total + prorate(kopecks(period.amount), period.startsAt, period.endsAt, now), 0) / 100
}

const calculateBalanceRunway = ({
  balance,
  tariffPrice,
  tariffActiveUntil,
  now = new Date(),
}) => {
  const normalizedBalance = Math.max(Number(balance ?? 0), 0)
  const price = Number(tariffPrice ?? 0)
  if (!Number.isFinite(price) || price <= 0) {
    return { fundedMonths: null, fundedUntil: null, unlimited: true }
  }
  const activeUntil = tariffActiveUntil ? new Date(tariffActiveUntil) : null
  const paidThrough =
    activeUntil && !Number.isNaN(activeUntil.getTime()) && activeUntil > now
      ? activeUntil
      : now
  const fundedMonths = Math.max(Math.floor(kopecks(normalizedBalance) / Math.max(1, kopecks(price))), 0)
  const fundedUntil = addMonths(paidThrough, Math.min(fundedMonths, 1200))
  return {
    fundedMonths,
    fundedUntil: fundedUntil.toISOString(),
    unlimited: fundedMonths > 1200,
  }
}

const calculateTariffChangeQuote = ({
  balance,
  currentTariff,
  tariffActiveUntil,
  targetTariff,
  periods = [],
  months = 1,
  tariffDiscounts = {},
  trial = false,
  admin = false,
  skipCompensation = false,
  now = new Date(),
}) => {
  const currentId = currentTariff?._id ? String(currentTariff._id) : ''
  const targetId = targetTariff?._id ? String(targetTariff._id) : ''
  const current = Boolean(currentId && targetId && currentId === targetId)
  const creditAmount = current || trial || skipCompensation
    ? 0
    : calculateTariffCredit({ periods, now })
  const monthlyPrice = Number(targetTariff?.price ?? 0)
  const discountPercent = months === 1 ? 0 : tariffDiscounts[months] ?? 0
  const raw = kopecks(monthlyPrice) * months * (100 - discountPercent)
  const giftOnly = periods.length > 0 && periods.every((period) => period.gift)
  const active = !trial && new Date(tariffActiveUntil) > now &&
    (periods.length > 0 || Number(currentTariff?.price) > 0)
  const allowed = allowedTariffMonths(targetTariff)
  const higher = active && !current && !skipCompensation && !giftOnly && periods.length > 0 &&
    monthlyPrice > Number(currentTariff?.price ?? 0)
  const upgrade = higher && acceptsRemainingPeriods(targetTariff, periods)
  let charge = Math.round(raw / 100)
  if (upgrade && Number.isSafeInteger(raw * 12)) {
    charge = upgradePeriods(periods, monthlyPrice, now)
      .reduce((sum, period) => sum + kopecks(period.amount), 0)
  }
  const available = kopecks(balance ?? 0) + kopecks(creditAmount)
  const missing = Math.max(charge - available, 0)
  const payment = missing > 0 ? Math.max(10000, missing) : 0
  let blockedReason = ''
  if (!TARIFF_MONTHS.includes(months) || (months !== 1 && monthlyPrice === 0))
    blockedReason = 'Недоступный срок подписки'
  else if (!allowed.includes(months))
    blockedReason = tariffMonthsMessage(targetTariff)
  else if (!Number.isSafeInteger(upgrade ? raw * 12 : raw) || monthlyPrice < 0 ||
    !Number.isInteger(discountPercent) || discountPercent < 0 || discountPercent > 99 ||
    (monthlyPrice > 0 && charge < 1))
    blockedReason = 'Некорректная стоимость тарифа'
  else if (current && months === 1 && (allowed.length === TARIFF_MONTHS.length || monthlyPrice === 0))
    blockedReason = 'Этот тариф уже подключён'
  else if (active && giftOnly && !current && !admin)
    blockedReason = 'Другой тариф можно подключить после окончания подаренного срока'
  else if (active && !current && monthlyPrice > 0 && !allowed.includes(1))
    blockedReason = 'Этот тариф доступен только на полный срок после окончания оплаченной подписки'
  else if (higher && !upgrade)
    blockedReason = 'Срок действующей подписки недоступен на этом тарифе. Запланируйте переход после окончания подписки'
  else if (active && !current && !admin && monthlyPrice <= Number(currentTariff?.price ?? 0))
    blockedReason = 'До конца оплаченного периода можно перейти только на более дорогой тариф'
  else if (active && !skipCompensation && !periods.length)
    blockedReason = 'Не удалось подтвердить стоимость текущего периода. Запланируйте переход после его окончания'
  else if (upgrade && months !== 1)
    blockedReason = 'Повышение сохраняет дату окончания подписки. Продлить срок можно отдельно'
  return {
    current,
    ...(upgrade ? { upgrade: true, activeUntil: tariffActiveUntil } : { months, discountPercent }),
    monthlyPrice,
    creditAmount,
    chargeAmount: charge / 100,
    missingAmount: missing / 100,
    paymentAmount: payment / 100,
    balanceAfter: (available + payment - charge) / 100,
    blockedReason,
  }
}

export {
  addMonths,
  calculateBalanceRunway,
  calculateTariffChangeQuote,
  calculateTariffCredit,
}
