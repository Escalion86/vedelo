import { createHash } from 'node:crypto'
import { billingIdentity, sameTariffId } from '../helpers/personalTariffs.mjs'
import {
  acceptsRemainingPeriods, allowedTariffMonths, hasMonthlyTariff, tariffMonthsMessage,
} from '../helpers/tariffMonths.mjs'
import { isRegistrationOfferTariff } from '../helpers/tariffAccess.js'
import { addMonths, calculateTariffChangeQuote, TARIFF_MONTHS } from './billingCalculations.js'
import { walletSummary, unusedWallet } from './subscriptionFunding.mjs'

const digest = (values) => createHash('sha256').update(JSON.stringify(values)).digest('base64url')
const quoteLifetime = 15 * 60 * 1000
export const stale = () => ({
  ok: false, status: 409, code: 'TARIFF_QUOTE_CHANGED',
  error: 'Условия оплаты изменились. Обновите расчёт и подтвердите ещё раз',
})

// A balance top-up does not invalidate an issued bank order. A tariff change,
// another extension, or a new scheduled switch does.
const sourceKey = (user) => digest([
  user._id, user.tenantId ?? user._id, user.tariffId, user.tariffActiveUntil,
  user.nextChargeAt, user.pendingTariffChange?.tariffId, user.pendingTariffChange?.startsAt,
  ...(user.tariffAutoRenew === false ? [false] : []),
])

const publicCancellation = (item) => item ? {
  status: item.status, refundAmount: item.refundAmount, manualAmount: item.manualAmount,
  bonusAmount: item.bonusAmount, requestedAt: item.requestedAt,
} : null

const cancellationDetails = (user, account, periods, now, currentTariff) => {
  const unused = unusedWallet(periods, now)
  const last = account?.subscriptionCancellations?.at(-1)
  const totals = walletSummary(unused)
  const values = {
    refundAmount: totals.ownBalance,
    bonusAmount: totals.bonusBalance,
    manualAmount: totals.untrackedBalance,
  }
  const activeUntil = !isRegistrationOfferTariff(user) && new Date(user.tariffActiveUntil) > now
    ? user.tariffActiveUntil : null
  const key = digest(['terminate', +now, sourceKey(user), user.billingRevision ?? 0, unused])
  const allowed = activeUntil && unused.balance > 0 && (!last || last.status === 'succeeded')
  const autoRenewAvailable = hasMonthlyTariff(currentTariff)
  return {
    unused,
    subscription: {
      ...walletSummary(account || user), prepaidAmount: unused.balance,
      activeUntil, autoRenewAvailable, autoRenew: autoRenewAvailable && user.tariffAutoRenew !== false,
      cancellation: allowed ? { ...values, quoteKey: `${+now}.${key}` } : null,
      lastCancellation: publicCancellation(last),
    },
  }
}

export const createTariffPricing = ({ Users, Tariffs, Payments, getBillingConfig }) => {
  const readAccount = (user) => Users.findOne({
    ...billingIdentity(user), tariffId: user.tariffId ?? null, tariffActiveUntil: user.tariffActiveUntil ?? null,
  }).select('_id balance bonusBalance +walletSources +tariffPeriods +subscriptionCancellations').lean()

  const readPeriods = async (user, now, stored) => {
    const end = new Date(user.tariffActiveUntil)
    if (!user.tariffId || !(end > now) || isRegistrationOfferTariff(user)) return []
    if (!stored) return []
    if (stored.tariffPeriods?.length) {
      return stored.tariffPeriods.filter((period) =>
        sameTariffId(period.tariffId, user.tariffId) &&
        new Date(period.endsAt) > now && new Date(period.endsAt) <= end)
    }
    // Before period snapshots both manual selection and cron charged one
    // calendar month. Match by user, tenant, tariff and the actual coverage date.
    const charge = await Payments.findOne({
      tenantId: user.tenantId ?? user._id, userId: user._id, tariffId: user.tariffId,
      type: 'charge', source: 'system', status: 'succeeded', amount: { $gt: 0 },
      $or: [{ purpose: 'tariff' }, { comment: /^Продление тарифа / }],
    }).sort({ createdAt: -1 }).lean()
    if (!charge) return []
    const start = new Date(charge.paidAt || charge.createdAt)
    // Legacy cron recorded createdAt just after the user update.
    if (!(Math.abs(+addMonths(start, 1) - +end) <= 5 * 60 * 1000)) return []
    return [{
      tariffId: user.tariffId, startsAt: start, endsAt: end, months: 1,
      monthlyPrice: charge.amount, discountPercent: 0, amount: charge.amount,
    }]
  }

  const context = async ({ user, tariffs, now, config, account }) => {
    const [periods, current, settings] = await Promise.all([
      readPeriods(user, now, account),
      !user.tariffId ? null : tariffs
        ? tariffs.find((item) => sameTariffId(item._id, user.tariffId))
        : Tariffs.findById(user.tariffId).lean(),
      config ?? getBillingConfig(),
    ])
    const tariffDiscounts = settings?.tariffDiscounts ?? { 3: 0, 6: 10, 12: 20 }
    const currentTariff = current ?? (user.tariffId ? {
      _id: user.tariffId, price: periods[0]?.monthlyPrice ?? 0,
    } : null)
    return {
      balance: user.balance ?? 0, tariffActiveUntil: user.tariffActiveUntil,
      currentTariff, periods, tariffDiscounts, trial: isRegistrationOfferTariff(user), now,
    }
  }

  const quoteFor = (user, params) => {
    const quote = calculateTariffChangeQuote(params)
    const allowed = allowedTariffMonths(params.targetTariff)
    const key = digest([
      +params.now, sourceKey(user), user.billingRevision ?? 0, params.balance,
      params.currentTariff?.price, params.targetTariff._id, quote,
      ...(params.targetTariff.price > 0 && allowed.length !== TARIFF_MONTHS.length ? [allowed] : []),
    ])
    return { ...quote, quoteKey: `${+params.now}.${key}` }
  }

  const offers = async ({ user, tariffs, now = new Date(), config }) => {
    const account = await readAccount(user)
    const base = await context({ user, tariffs, now, config, account })
    return {
      tariffDiscounts: base.tariffDiscounts,
      subscription: cancellationDetails(user, account, base.periods, now, base.currentTariff).subscription,
      tariffs: tariffs.map((targetTariff) => {
        const allowedMonths = allowedTariffMonths(targetTariff)
        const quotes = {}
        for (const months of allowedMonths) {
          quotes[months] = quoteFor(user, { ...base, months, targetTariff })
          if (quotes[months].upgrade) break
        }
        return { ...targetTariff, allowedMonths, quotes, ...(quotes[1]?.upgrade ? { upgrade: quotes[1] } : {}) }
      }),
    }
  }

  const prepare = async ({
    user, tariff, months = 1, quoteKey, upgrade, now = new Date(), config,
    admin = false, skipCompensation = false, paidOrder,
  }) => {
    const allowed = allowedTariffMonths(tariff)
    if (paidOrder) {
      if (!allowed.includes(paidOrder.months ?? 1) || paidOrder.sourceKey !== sourceKey(user) ||
          !sameTariffId(paidOrder.tariffId, tariff._id) ||
          (paidOrder.creditAmount > 0 && !(new Date(user.tariffActiveUntil) > now)))
        return stale()
      const quotedAt = new Date(paidOrder.quotedAt ?? (Number(paidOrder.quoteKey?.split('.')[0]) || +now))
      const periods = await readPeriods(user, quotedAt, await readAccount(user))
      if (paidOrder.upgrade && (!periods.length || new Date(periods[0].endsAt) <= now ||
        !acceptsRemainingPeriods(tariff, periods))) return stale()
      return { ok: true, order: { ...paidOrder, quotedAt }, periods }
    }
    if (!TARIFF_MONTHS.includes(months) || (upgrade !== undefined && (upgrade !== true || months !== 1)))
      return { ok: false, error: 'Выберите 1, 3, 6 или 12 месяцев', status: 400 }
    if (!allowed.includes(months)) {
      if (quoteKey) return stale()
      return { ok: false, error: tariffMonthsMessage(tariff), code: 'TARIFF_BLOCKED', status: 409 }
    }
    // A quote is a short-lived consistency check. Recompute its full contents
    // from DB data, including the credit at the displayed time, on every POST.
    const quotedAt = typeof quoteKey === 'string' ? Number(quoteKey.split('.')[0]) : +now
    if (!Number.isSafeInteger(quotedAt) || quotedAt > +now || +now - quotedAt > quoteLifetime ||
        ((months !== 1 || upgrade) && !quoteKey)) return stale()
    const base = await context({ user, now: new Date(quotedAt), config, account: await readAccount(user) })
    const quote = quoteFor(user, { ...base, months, targetTariff: tariff, admin, skipCompensation })
    if ((quote.current && months === 1 && !quote.blockedReason && !quoteKey) ||
        (quoteKey !== undefined && quoteKey !== quote.quoteKey) ||
        (upgrade && !quote.upgrade) ||
        (quote.creditAmount > 0 && !(new Date(user.tariffActiveUntil) > now)) ||
        (quote.upgrade && new Date(base.periods[0].endsAt) <= now)) return stale()
    if (quote.blockedReason)
      return { ok: false, error: quote.blockedReason, code: 'TARIFF_BLOCKED', status: 409 }
    const { monthlyPrice, discountPercent, chargeAmount, creditAmount, paymentAmount } = quote
    return {
      ok: true, periods: base.periods,
      order: {
        tariffId: tariff._id, months, monthlyPrice, discountPercent, chargeAmount, creditAmount,
        upgrade: quote.upgrade === true, quotedAt: new Date(quotedAt),
        autoRenewAvailable: allowed.includes(1),
        // Older clients paid the full tariff price. New clients pay the quoted shortfall.
        paymentAmount: quoteKey || quote.upgrade ? paymentAmount : chargeAmount,
        sourceKey: sourceKey(user), quoteKey: quoteKey ?? null,
      },
    }
  }
  const prepareCancellation = async ({ user, quoteKey, now }) => {
    const at = typeof quoteKey === 'string' ? Number(quoteKey.split('.')[0]) : NaN
    if (!Number.isSafeInteger(at) || at > +now || +now - at > quoteLifetime ||
        !(new Date(user.tariffActiveUntil) > now)) return stale()
    const account = await readAccount(user)
    const periods = await readPeriods(user, new Date(at), account)
    const { unused, subscription } = cancellationDetails(user, account, periods, new Date(at))
    if (subscription.cancellation?.quoteKey !== quoteKey || !account ||
        new Date(periods[0]?.endsAt) <= now) return stale()
    return { ok: true, account, unused, cancellation: subscription.cancellation }
  }
  const currentPeriods = async (user, now) => readPeriods(user, now, await readAccount(user))
  return { offers, prepare, prepareCancellation, currentPeriods }
}
