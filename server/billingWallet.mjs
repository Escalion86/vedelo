// Users.balance is still the total in rubles. Only the amounts explicitly linked
// to bank payments are candidates for an automatic refund. Historical balances
// (including legacy rewards) and manual credits have no such link.
const checked = (value) => {
  if (!Number.isSafeInteger(value) || value < 0)
    throw new RangeError('Некорректная сумма в копейках')
  return value
}
const kopecks = (rubles) => checked(Math.round(Number(rubles ?? 0) * 100))

const normalizeSources = (sources = []) => {
  const sums = new Map()
  for (const { paymentId, amountKopecks } of sources) {
    const id = String(paymentId ?? '')
    if (!id) throw new Error('Не указан исходный платёж')
    if (checked(amountKopecks))
      sums.set(id, checked((sums.get(id) ?? 0) + amountKopecks))
  }
  return Array.from(sums, ([paymentId, amountKopecks]) => ({ paymentId, amountKopecks }))
}

const sum = (sources) => sources.reduce((total, row) => total + row.amountKopecks, 0)

const readWallet = (user) => {
  const total = kopecks(user.balance)
  const bonus = kopecks(user.bonusBalance)
  const sources = normalizeSources(user.walletSources ?? [])
  // Never invent a funding source or let a stale source cover another payment.
  const untracked = checked(total - bonus - sum(sources))
  return { total, bonus, sources, untracked }
}

export const debitWallet = (user, amountKopecks) => {
  const { total, bonus, untracked, sources } = readWallet(user)
  if (checked(amountKopecks) > total) return null
  const spentBonusKopecks = Math.min(amountKopecks, bonus)
  const spentUntrackedKopecks = Math.min(amountKopecks - spentBonusKopecks, untracked)
  let remaining = amountKopecks - spentBonusKopecks - spentUntrackedKopecks
  const spentSources = []
  const walletSources = []
  for (const { paymentId, amountKopecks: available } of sources) {
    const spent = Math.min(available, remaining)
    if (spent) spentSources.push({ paymentId, amountKopecks: spent })
    if (spent < available) walletSources.push({ paymentId, amountKopecks: available - spent })
    remaining -= spent
  }
  return {
    balance: (total - amountKopecks) / 100,
    bonusBalance: (bonus - spentBonusKopecks) / 100,
    walletSources, spentBonusKopecks, spentUntrackedKopecks, spentSources,
  }
}

export const creditWallet = (user, { bonusKopecks = 0, untrackedKopecks = 0, sources = [] }) => {
  const original = readWallet(user)
  const bonus = original.bonus + checked(bonusKopecks)
  const untracked = original.untracked + checked(untrackedKopecks)
  const walletSources = normalizeSources([...original.sources, ...sources])
  return {
    balance: checked(bonus + untracked + sum(walletSources)) / 100,
    bonusBalance: bonus / 100,
    walletSources,
  }
}

export const walletFields = ({ balance, bonusBalance, walletSources }) => ({
  balance, bonusBalance, walletSources,
})

export const walletFunding = ({ spentBonusKopecks, spentUntrackedKopecks, spentSources }) => ({
  bonusKopecks: spentBonusKopecks,
  untrackedKopecks: spentUntrackedKopecks,
  sources: spentSources,
})

// Return only the unspent part of a hold. Its costs consume the same funding
// classes in the same order as the initial debit, even after other top-ups.
export const releaseWalletHold = (user, funding, heldKopecks, spentKopecks = 0) => {
  const hold = funding ?? { untrackedKopecks: heldKopecks }
  const wallet = creditWallet({}, hold)
  if (kopecks(wallet.balance) !== checked(heldKopecks) || spentKopecks > heldKopecks)
    throw new Error('Сумма резерва не совпадает с источниками оплаты')
  const rest = debitWallet(wallet, spentKopecks)
  const current = readWallet(user)
  // The held money originally preceded the available sources.
  return creditWallet(rest, {
    bonusKopecks: current.bonus,
    untrackedKopecks: current.untracked,
    sources: current.sources,
  })
}

// Undo a particular top-up, never another bank's funds or a different class
// of balance. Legacy rewards are untracked like all other historical deposits.
export const reverseWalletCredit = (user, amountKopecks, isBonus) => {
  const { total, bonus, untracked, sources } = readWallet(user)
  if (checked(amountKopecks) > (isBonus ? bonus : untracked)) return null
  return {
    balance: (total - amountKopecks) / 100,
    bonusBalance: (bonus - (isBonus ? amountKopecks : 0)) / 100,
    walletSources: sources,
  }
}

export const walletSnapshot = (user) => ({
  balance: user.balance ?? { $in: [null, 0] },
  billingRevision: user.billingRevision || { $in: [null, 0] },
})

// Keep the payment pending until the wallet and the SBP bonus receipt are durable.
// The receipt survives spending the entire deposit, so retries after an unknown
// write result can never re-credit an already spent payment.
export const settleBankWalletCredit = async ({
  Users, Payments, payment, method, rawProviderStatus, paidAt, bonusAmount,
}) => {
  const paymentId = String(payment._id)
  const amountKopecks = kopecks(payment.amount)
  if (!/^[a-f0-9]{24}$/.test(paymentId) || !amountKopecks)
    throw new Error('Некорректный банковский платёж')
  const { userId } = payment
  const tenantId = payment.tenantId ?? userId
  const scope = {
    _id: payment._id, userId, tenantId: payment.tenantId ?? null,
    amount: payment.amount, source: payment.source,
  }
  const pending = { ...scope, status: 'pending' }
  const readResult = async () => {
    const current = await Payments.findOne(scope)
    if (current?.status === 'succeeded')
      return { payment: current, alreadyProcessed: true }
    return { error: 'payment_not_pending', status: current?.status || '' }
  }
  if (!(await Payments.exists(pending))) return readResult()

  const owner = { _id: userId, $or: [{ tenantId }, { tenantId: null, _id: tenantId }] }
  const marker = `walletCredits.${paymentId}`
  let bonusKopecks = kopecks(bonusAmount)
  const credited = await Users.updateOne(
    { ...owner, [marker]: { $exists: false } },
    [{ $set: {
      balance: { $round: [{ $add: [{ $ifNull: ['$balance', 0] }, (amountKopecks + bonusKopecks) / 100] }, 2] },
      bonusBalance: { $round: [{ $add: [{ $ifNull: ['$bonusBalance', 0] }, bonusKopecks / 100] }, 2] },
      billingRevision: { $add: [{ $ifNull: ['$billingRevision', 0] }, 1] },
      walletSources: { $concatArrays: [
        { $ifNull: ['$walletSources', []] },
        [{ paymentId, amountKopecks }],
      ] },
      [marker]: bonusKopecks,
    } }],
    { updatePipeline: true }
  )
  if (!credited.matchedCount) {
    const user = await Users.findOne(owner).select('+walletCredits').lean()
    if (!user) return { error: 'user_not_found' }
    bonusKopecks = checked(user.walletCredits?.[paymentId])
  }
  if (bonusKopecks) {
    const receipt = {
      userId, tenantId, idempotenceKey: `sbp-bonus:${paymentId}`,
    }
    await Payments.updateOne(
      receipt,
      { $setOnInsert: {
        ...receipt, amount: bonusKopecks / 100, type: 'topup', source: 'system',
        status: 'succeeded', purpose: 'balance', paymentMethodType: method.type,
        paymentMethodTitle: method.title,
        comment: `Бонус за оплату через СБП по платежу ${payment.providerPaymentId || paymentId}`,
      } },
      { upsert: true }
    )
  }
  const completed = await Payments.findOneAndUpdate(
    pending,
    { $set: {
      status: 'succeeded', walletTracked: true, rawProviderStatus, paidAt,
      paymentMethodType: method.type, paymentMethodTitle: method.title,
      paymentMethodDetails: method.details, referralRewardPending: payment.purpose === 'balance',
    } },
    { returnDocument: 'after' }
  )
  if (!completed) return readResult()
  return { payment: completed, bonusAmount: bonusKopecks / 100 }
}
