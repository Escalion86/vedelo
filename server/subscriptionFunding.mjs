import { addMonths, kopecks, prorate, upgradePeriods } from './billingCalculations.js'
import { creditWallet, debitWallet, walletFields, walletFunding } from './billingWallet.mjs'

const asFunding = (wallet) => walletFunding(debitWallet(wallet, kopecks(wallet.balance ?? 0)))

// Split an exact credit in integer kopecks. Round the bank share down, then
// assign any fractional remainder to manual/bonus funding, never to cash.
export function remainingFunding(period, now) {
  const full = kopecks(period.amount)
  const unused = prorate(full, period.startsAt, period.endsAt, now)
  if (!unused) return {}
  const funding = period.funding
  if (!funding) return { untrackedKopecks: unused }
  const wallet = creditWallet({}, funding)
  if (kopecks(wallet.balance) !== full) throw new Error('Не сходятся источники предоплаты')
  let cumulative = 0
  let allocated = 0
  const share = (amount) => {
    cumulative += amount
    const through = Number(BigInt(cumulative) * BigInt(unused) / BigInt(full))
    const result = through - allocated
    allocated = through
    return result
  }
  const sources = wallet.walletSources.map((row) => ({
    paymentId: row.paymentId, amountKopecks: share(row.amountKopecks),
  })).filter((row) => row.amountKopecks > 0)
  return {
    sources,
    untrackedKopecks: share(funding.untrackedKopecks ?? 0),
    bonusKopecks: share(funding.bonusKopecks ?? 0),
  }
}

export const unusedWallet = (periods, now) =>
  periods.reduce((wallet, period) => creditWallet(wallet, remainingFunding(period, now)), creditWallet({}, {}))

export const walletSummary = (user) => {
  const { sources, bonusKopecks, untrackedKopecks } = asFunding(user)
  return {
    ownBalance: sources.reduce((sum, row) => sum + row.amountKopecks, 0) / 100,
    bonusBalance: bonusKopecks / 100,
    untrackedBalance: untrackedKopecks / 100,
  }
}

export function fundSubscription({ user, periods, tariff, same, order, now, bankPaymentId }) {
  const quotedAt = order.quotedAt ? new Date(order.quotedAt) : now
  let wallet = creditWallet(user, bankPaymentId ? {
    sources: [{ paymentId: bankPaymentId, amountKopecks: kopecks(order.paymentAmount) }],
  } : {})
  const charge = kopecks(order.chargeAmount)
  const credit = kopecks(order.creditAmount)
  const unused = credit ? unusedWallet(periods, quotedAt) : creditWallet({}, {})
  if (kopecks(unused.balance) !== credit) return { conflict: true }
  // Old prepaid time is applied first. Only the difference uses the wallet.
  const paid = debitWallet(wallet, Math.max(0, charge - credit))
  if (!paid) return null
  wallet = walletFields(paid)
  const retained = debitWallet(unused, Math.min(credit, charge))
  if (retained.balance > 0) wallet = creditWallet(wallet, asFunding(retained))
  let funds = creditWallet({}, walletFunding(paid))
  const sources = creditWallet(funds, walletFunding(retained)).walletSources
  const start = same && new Date(user.tariffActiveUntil) > now ? new Date(user.tariffActiveUntil) : now
  const intervals = order.upgrade
    ? upgradePeriods(periods, order.monthlyPrice, quotedAt)
    : charge ? [{
        startsAt: start, endsAt: addMonths(start, order.months), amount: order.chargeAmount,
        months: order.months, monthlyPrice: order.monthlyPrice, discountPercent: order.discountPercent,
      }] : []
  // Keep the paid sources of each extension attached to its own dates.
  const keep = order.upgrade && intervals.every((interval, i) =>
    interval.amount >= creditWallet({}, remainingFunding(periods[i], quotedAt)).balance)
  if (!keep) funds = creditWallet(funds, walletFunding(retained))
  const covered = intervals.map((period, i) => {
    const carried = creditWallet({}, keep ? remainingFunding(periods[i], quotedAt) : {})
    const debit = debitWallet(funds, kopecks(period.amount) - kopecks(carried.balance))
    if (!debit) throw new Error('Недостаточно предоплаты для периода')
    funds = walletFields(debit)
    return { ...period, tariffId: tariff._id, funding: asFunding(creditWallet(carried, walletFunding(debit))) }
  })
  if (funds.balance !== 0) throw new Error('Стоимость периодов не совпала с расчётом')
  return {
    wallet, sources, covered,
    until: covered.at(-1)?.endsAt ?? null,
    periods: same ? [...periods, ...covered] : covered,
  }
}
