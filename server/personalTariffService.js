import { randomUUID } from 'node:crypto'
import {
  billingIdentity,
  billingSnapshot,
  canSelectTariff,
  hasRemainingTariffPeriod,
  sameTariffId,
} from '../helpers/personalTariffs.mjs'
import { createTariffPricing, stale } from './tariffPricing.js'
import { fundSubscription } from './subscriptionFunding.mjs'
import { isRegistrationOfferTariff } from '../helpers/tariffAccess.js'
import { hasMonthlyTariff, tariffMonthsMessage } from '../helpers/tariffMonths.mjs'
import { tariffGiftUntil } from '../helpers/tariffGift.mjs'
import { getTariffFeatureKeys, getTariffFeatureLabels } from '../helpers/tariffFeatures.js'
import { extendTariffTrialUntil, TARIFF_TRIAL_MAX_DAYS } from '../helpers/tariffTrial.mjs'

const failure = (error, status = 409) => ({ ok: false, error, status })
const objectId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)

const registrationTrial = (user, now = new Date()) => {
  if (user.archive || user.billingStatus !== 'active' || user.trialUsed !== true || user.pendingTariffChange ||
      user.pendingBillingReceipt || user.tariffPeriods?.length || !isRegistrationOfferTariff(user) ||
      user.tariffGifts?.some((gift) => new Date(gift.endsAt) > now)) return null
  const offer = user.registrationOffer
  const startedAt = offer.startedAt && new Date(offer.startedAt)
  const endsAt = new Date(offer.endsAt)
  if (!startedAt || !(startedAt <= now && endsAt > now) ||
      +startedAt !== +new Date(user.trialActivatedAt) ||
      +endsAt !== +new Date(user.trialEndsAt) || +endsAt !== +new Date(user.tariffActiveUntil)) return null
  return { tariffId: user.tariffId, endsAt, revision: user.billingRevision ?? 0 }
}

export const createPersonalTariffService = ({ Users, Tariffs, Payments, getBillingConfig = async () => ({}) }) => {
  const pricing = createTariffPricing({ Users, Tariffs, Payments, getBillingConfig })
  const flushReceipt = async (user) => {
    const receipt = user.pendingBillingReceipt
    if (!receipt) return
    for (const entry of receipt.entries) {
      const filter = { ...entry.identity }
      await Payments.updateOne(
        filter,
        { $setOnInsert: entry.values },
        { upsert: true }
      )
    }
    await Users.updateOne(
      { ...billingIdentity(user), 'pendingBillingReceipt.key': receipt.key },
      {
        $set: { pendingBillingReceipt: null },
      }
    )
  }

  const change = async ({
    user,
    tariff,
    now = new Date(),
    scheduled = false,
    renewal = false,
    admin = false,
    skipCompensation = false,
    paidOzonOrderId,
    bankPaymentId,
    paidOrder,
    months = 1,
    upgrade,
    quoteKey,
  }) => {
    if (!tariff || (!admin && !canSelectTariff(user, tariff)))
      return failure('Тариф недоступен', 403)
    if ((renewal || scheduled) && !hasMonthlyTariff(tariff))
      return failure(tariffMonthsMessage(tariff))
    if (
      scheduled &&
      (!user.pendingTariffChange ||
        new Date(user.pendingTariffChange.startsAt) > now)
    )
      return failure('Срок перехода ещё не наступил')
    await flushReceipt(user)
    const same = sameTariffId(user.tariffId, tariff._id)
    if (renewal && (!same || user.pendingTariffChange || user.tariffAutoRenew === false || new Date(user.tariffActiveUntil) > now))
      return failure('Срок продления ещё не наступил')
    const prepared = renewal || scheduled
      ? {
          ok: true, periods: [],
          order: {
            months: 1, monthlyPrice: Number(tariff.price ?? 0), discountPercent: 0,
            chargeAmount: Number(tariff.price ?? 0), creditAmount: 0,
          },
        }
      : await pricing.prepare({ user, tariff, months, quoteKey, upgrade, now, admin, skipCompensation, paidOrder })
    if (!prepared.ok) return prepared
    const { order, periods } = prepared
    const { chargeAmount: price, creditAmount: credit } = order
    if (!Number.isFinite(price) || price < 0)
      return failure('Некорректная стоимость тарифа', 400)
    const account = await Users.findOne(billingSnapshot(user)).select('+walletSources').lean()
    if (!account) return failure('Данные тарифа изменились. Повторите расчёт')
    const funding = fundSubscription({ user: account, periods, tariff, same, order, now, bankPaymentId })
    if (!funding) return failure('Недостаточно средств для подключения тарифа', 402)
    if (funding.conflict) return stale()
    const { until, covered } = funding
    // Reserve the payment against concurrent full-refund requests before
    // converting a wallet credit into prepaid service time.
    const paymentIds = funding.sources.map((row) => row.paymentId)
    if (paymentIds.length) {
      const reserved = await Payments.updateMany({
        tenantId: user.tenantId ?? user._id, userId: user._id, type: 'topup',
        _id: { $in: paymentIds }, $or: [{ bankRefund: null }, { subscriptionFunding: true }],
      }, { $set: { subscriptionFunding: true } })
      if (reserved.matchedCount !== paymentIds.length)
        return failure('Один из платежей уже возвращается. Проверьте баланс')
    }
    const key = randomUUID()
    const entries = []
    const entry = (suffix, amount, type, selected, comment) => ({
      identity: {
        tenantId: user.tenantId ?? user._id,
        userId: user._id,
        idempotenceKey: `tariff:${key}:${suffix}`,
      },
      values: {
        tariffId: selected._id,
        amount,
        type,
        source: 'system',
        purpose: 'tariff',
        status: 'succeeded',
        comment,
        paidAt: now,
        ...(type === 'charge' ? { tariffOrder: order.upgrade
          ? { upgrade: true, endsAt: until, amount: price, periods: covered }
          : covered[0] } : {}),
      },
    })
    if (credit > 0) {
      const currentTariff = await Tariffs.findById(user.tariffId).lean() ??
        { _id: user.tariffId, title: 'архивный' }
      entries.push(
        entry(
          'refund',
          credit,
          'refund',
          currentTariff,
          `Компенсация за неиспользованный период тарифа "${currentTariff.title}"`
        )
      )
    }
    if (price > 0)
      entries.push(
        entry(
          'charge',
          price,
          'charge',
          tariff,
          order.upgrade
            ? `Повышение до тарифа «${tariff.title}» до ${new Date(until).toLocaleDateString('ru-RU')}`
            : `${same ? 'Продление' : 'Оплата'} тарифа "${tariff.title}" на ${order.months} мес.` +
              (order.discountPercent ? ` со скидкой ${order.discountPercent}%` : '')
        )
      )
    const creditMarker = paidOzonOrderId ? `ozonBillingCredits.${paidOzonOrderId}` : null
    const bankMarker = bankPaymentId ? `tariffPaymentCredits.${bankPaymentId}` : null
    const updated = await Users.findOneAndUpdate(
      {
        ...billingSnapshot(user),
        pendingBillingReceipt: null,
        ...(creditMarker ? { [creditMarker]: 'credited' } : {}),
        ...(bankMarker ? { [bankMarker]: { $exists: false } } : {}),
      },
      {
        $set: {
          tariffId: tariff._id,
          ...funding.wallet,
          tariffPeriods: funding.periods,
          tariffActiveUntil: until,
          nextChargeAt: until,
          billingStatus: 'active',
          // A registration trial (including a gift) only covers its own tariff.
          ...(isRegistrationOfferTariff(user) ? { trialEndsAt: null } : {}),
          ...(!order.upgrade ? {
            pendingTariffChange: null,
            // A bank order sold for manual renewal cannot opt the buyer
            // into monthly charges if the catalogue changes before payment.
            tariffAutoRenew: order.autoRenewAvailable !== false && hasMonthlyTariff(tariff),
          } : {}),
          pendingBillingReceipt: entries.length ? { key, entries } : null,
          ...(creditMarker ? { [creditMarker]: 'tariff' } : {}),
          ...(bankMarker ? { [bankMarker]: 'tariff' } : {}),
        },
        $inc: { billingRevision: 1 },
      },
      { returnDocument: 'after' }
    )
      .select('+pendingBillingReceipt')
      .lean()
    if (!updated)
      return failure('Данные тарифа изменились. Обновите страницу и повторите')
    // A failed ledger write is retried by renewal; never charge again.
    await flushReceipt(updated)
    delete updated.pendingBillingReceipt
    return { ok: true, user: updated, tariff }
  }

  const gift = async ({ user, developerId, tariffId, expectedUntil, unit, count, now = new Date() }) => {
    if (!developerId || user.archive) return failure('Нет доступа', 403)
    const changed = () => failure('Срок или тариф изменился. Откройте окно заново и проверьте дату')
    const previous = user.tariffActiveUntil ? new Date(user.tariffActiveUntil) : null
    if (typeof tariffId !== 'string' || !sameTariffId(user.tariffId, tariffId) ||
        expectedUntil !== (previous?.toISOString() ?? null)) return changed()
    const until = tariffGiftUntil(previous, unit, count, now)
    if (!until) return failure('Укажите целое число от 1 до 3650 дней или от 1 до 120 месяцев', 400)
    const tariff = await Tariffs.findById(user.tariffId).lean()
    if (!(tariff?.price > 0)) return failure('Для продления нужен платный тариф')

    const startsAt = previous > now ? previous : now
    const fields = { tariffActiveUntil: until, billingStatus: 'active' }
    if (user.pendingTariffChange) fields['pendingTariffChange.startsAt'] = until
    if (isRegistrationOfferTariff(user)) {
      // Registration offers expire without a debit, even after an extension.
      fields['registrationOffer.endsAt'] = until
      fields.trialEndsAt = until
    } else {
      // Recover legacy paid months against their original end before moving it.
      const periods = await pricing.currentPeriods(user, now)
      fields.tariffPeriods = [
        ...periods,
        { tariffId: user.tariffId, startsAt, endsAt: until, amount: 0, gift: true },
      ]
      fields.nextChargeAt = until
      if (!user.nextChargeAt && !user.pendingTariffChange) fields.tariffAutoRenew = false
    }

    const updated = await Users.findOneAndUpdate(
      { ...billingSnapshot(user), archive: { $ne: true }, pendingBillingReceipt: null },
      {
        $set: fields,
        $inc: { billingRevision: 1 },
        $push: { tariffGifts: {
          developerId, tariffId: user.tariffId, grantedAt: now, startsAt, endsAt: until, unit, count,
        } },
      },
      { returnDocument: 'after', runValidators: true }
    ).lean()
    return updated ? { ok: true, user: updated } : changed()
  }

  const adjustRegistrationTrial = async ({ user, developerId, command }) => {
    if (!developerId || user.archive) return failure('Нет доступа', 403)
    const { action, tariffId, days, expectedTariffId, expectedUntil, expectedRevision } = command
    const switching = action === 'switchTrial'
    const keys = ['action', 'expectedTariffId', 'expectedUntil', 'expectedRevision', switching ? 'tariffId' : 'days']
    const expectedDate = typeof expectedUntil === 'string' && new Date(expectedUntil)
    if (!(switching || action === 'extendTrial') || Object.keys(command).some((key) => !keys.includes(key)) ||
        !objectId(expectedTariffId) || !expectedDate || !Number.isFinite(+expectedDate) ||
        expectedDate.toISOString() !== expectedUntil || !Number.isSafeInteger(expectedRevision) || expectedRevision < 0 ||
        (switching && !objectId(tariffId))) return failure('Некорректные данные пробного периода', 400)
    const now = new Date()
    const until = switching ? expectedDate : extendTariffTrialUntil(expectedDate, days)
    if (!until) return failure(`Укажите целое число от 1 до ${TARIFF_TRIAL_MAX_DAYS} дней`, 400)
    const changed = () => failure('Данные пробного периода изменились. Откройте окно заново и проверьте условия')
    const trial = registrationTrial(user, now)
    if (!trial || !sameTariffId(trial.tariffId, expectedTariffId) ||
        +trial.endsAt !== +expectedDate || trial.revision !== expectedRevision) return changed()

    // The original greeting can name a different tariff, deadline or duration.
    const fields = { 'registrationOffer.welcomeMessage': '' }
    if (switching) {
      const tariff = await Tariffs.findById(tariffId).lean()
      if (!tariff) return failure('Тариф не найден', 404)
      if (!canSelectTariff(user, tariff)) return failure('Тариф недоступен пользователю', 403)
      if (sameTariffId(trial.tariffId, tariff._id)) return failure('Этот пробный тариф уже подключён')
      fields.tariffId = tariff._id
      fields['registrationOffer.tariffId'] = tariff._id
      fields['registrationOffer.tariffTitle'] = tariff.title
      fields['registrationOffer.featureKeys'] = getTariffFeatureKeys(tariff)
      fields['registrationOffer.featureLabels'] = getTariffFeatureLabels(tariff)
    } else {
      fields.tariffActiveUntil = until
      fields.trialEndsAt = until
      fields['registrationOffer.endsAt'] = until
    }

    const updated = await Users.findOneAndUpdate({
      ...billingSnapshot(user),
      archive: { $ne: true },
      billingStatus: 'active',
      trialUsed: true,
      trialActivatedAt: user.trialActivatedAt,
      trialEndsAt: trial.endsAt,
      'registrationOffer.startedAt': user.registrationOffer.startedAt,
      'registrationOffer.endsAt': trial.endsAt,
      'registrationOffer.tariffId': trial.tariffId,
      'tariffPeriods.0': { $exists: false },
      tariffGifts: { $not: { $elemMatch: { endsAt: { $gt: now } } } },
      pendingBillingReceipt: null,
      // Check the deadline when Mongo applies the write, not just at the earlier read.
      $expr: { $gt: ['$trialEndsAt', '$$NOW'] },
    }, {
      $set: fields,
      $inc: { billingRevision: 1 },
      $push: { tariffTrialAdjustments: {
        action, developerId, changedAt: now, previousTariffId: trial.tariffId,
        tariffId: fields.tariffId ?? trial.tariffId, previousUntil: trial.endsAt, endsAt: until,
        ...(switching ? {} : { days }),
      } },
    }, { returnDocument: 'after', runValidators: true }).lean()
    return updated ? { ok: true, user: updated } : changed()
  }

  const schedule = async ({
    user,
    tariff,
    admin = false,
    now = new Date(),
  }) => {
    if (!tariff || (!admin && !canSelectTariff(user, tariff)))
      return failure('Тариф недоступен', 403)
    if (!hasRemainingTariffPeriod(user, now))
      return failure('Текущий период уже завершён. Подключите тариф сейчас')
    if (!hasMonthlyTariff(tariff))
      return failure(tariffMonthsMessage(tariff) + '. После окончания подписки выберите срок и подтвердите оплату')
    if (sameTariffId(user.tariffId, tariff._id))
      return failure('Этот тариф уже подключён')
    const update = {
      $set: {
        tariffAutoRenew: true,
        pendingTariffChange: {
          tariffId: tariff._id,
          startsAt: user.tariffActiveUntil,
        },
      },
      $inc: { billingRevision: 1 },
    }
    // Explicit admin assignment grants only this particular hidden tariff.
    if (admin && tariff.hidden)
      update.$addToSet = { allowedTariffIds: tariff._id }
    const updated = await Users.findOneAndUpdate(
      billingSnapshot(user),
      update,
      { returnDocument: 'after' }
    ).lean()
    return updated
      ? { ok: true, user: updated }
      : failure('Данные изменились. Обновите страницу и повторите')
  }

  const cancel = async (user) => {
    const updated = await Users.findOneAndUpdate(
      billingSnapshot(user),
      {
        $set: { pendingTariffChange: null },
        $inc: { billingRevision: 1 },
      },
      { returnDocument: 'after' }
    ).lean()
    return updated
      ? { ok: true, user: updated }
      : failure('Данные изменились. Обновите страницу и повторите')
  }

  const setAutoRenew = async ({ user, enabled, now = new Date() }) => {
    if (typeof enabled !== 'boolean') return failure('Укажите режим продления', 400)
    if (!hasRemainingTariffPeriod(user, now) || isRegistrationOfferTariff(user) || !user.nextChargeAt)
      return failure('Нет оплаченной подписки')
    if (user.pendingTariffChange) return failure('Сначала отмените запланированный переход')
    if (enabled) {
      const current = await Tariffs.findById(user.tariffId).lean()
      if (!current || !hasMonthlyTariff(current))
        return failure('Помесячное продление этого тарифа недоступно')
    }
    const updated = await Users.findOneAndUpdate(
      billingSnapshot(user),
      { $set: { tariffAutoRenew: enabled }, $inc: { billingRevision: 1 } },
      { returnDocument: 'after' },
    ).lean()
    return updated ? { ok: true, user: updated } : stale()
  }

  const terminate = async ({ user, quoteKey, now = new Date() }) => {
    const prepared = await pricing.prepareCancellation({ user, quoteKey, now })
    if (!prepared.ok) return prepared
    const { unused, cancellation } = prepared
    const { refundAmount, bonusAmount, manualAmount } = cancellation
    const [free, old] = await Promise.all([
      Tariffs.findOne({ hidden: { $ne: true }, price: 0 }).lean(),
      Tariffs.findById(user.tariffId).lean(),
    ])
    const id = randomUUID()
    const request = {
      id, requestedAt: now, tariffId: user.tariffId, tariffTitle: old?.title || 'Тариф',
      refundAmount, bonusAmount, manualAmount, activeUntil: user.tariffActiveUntil,
      status: refundAmount ? 'requested' : manualAmount ? 'review' : 'succeeded',
      parts: unused.walletSources.map((row) => ({ ...row, status: 'requested' })),
    }
    const entries = bonusAmount ? [{
      identity: {
        tenantId: user.tenantId ?? user._id, userId: user._id,
        idempotenceKey: `tariff:${id}:bonus`,
      },
      values: {
        tariffId: user.tariffId, amount: bonusAmount, type: 'refund',
        source: 'system', purpose: 'tariff', status: 'succeeded', paidAt: now,
        comment: 'Возврат бонусов за неиспользованный срок подписки',
      },
    }] : []
    // End access and save the exact breakdown before the developer can send
    // money. A retry of the original request fails the subscription snapshot.
    const updated = await Users.findOneAndUpdate(
      { ...billingSnapshot(user), pendingBillingReceipt: null },
      {
        $set: {
          tariffId: free?._id ?? null, tariffActiveUntil: null, nextChargeAt: null,
          pendingTariffChange: null, tariffAutoRenew: false, tariffPeriods: [],
          billingStatus: 'active', pendingBillingReceipt: entries.length ? { key: id, entries } : null,
          balance: Math.round((Number(user.balance ?? 0) + bonusAmount) * 100) / 100,
          bonusBalance: Math.round((Number(user.bonusBalance ?? 0) + bonusAmount) * 100) / 100,
        },
        $push: { subscriptionCancellations: request },
        $inc: { billingRevision: 1 },
      },
      { returnDocument: 'after' },
    ).select('+pendingBillingReceipt').lean()
    if (!updated) return stale()
    await flushReceipt(updated)
    delete updated.pendingBillingReceipt
    return { ok: true, user: updated }
  }

  const grant = async ({ user, tariff, enabled }) => {
    if (!tariff?.hidden) return failure('Выберите скрытый тариф', 400)
    const update = {
      $inc: { billingRevision: 1 },
      [enabled ? '$addToSet' : '$pull']: { allowedTariffIds: tariff._id },
    }
    if (
      !enabled &&
      sameTariffId(user.pendingTariffChange?.tariffId, tariff._id)
    )
      update.$set = { pendingTariffChange: null }
    const updated = await Users.findOneAndUpdate(
      billingSnapshot(user),
      update,
      { returnDocument: 'after' }
    ).lean()
    return updated
      ? { ok: true, user: updated }
      : failure('Данные изменились. Обновите страницу и повторите')
  }

  const renewScheduled = async (now = new Date()) => {
    const receipts = await Users.find({ pendingBillingReceipt: { $ne: null } })
      .select('+pendingBillingReceipt')
      .lean()
    for (const user of receipts) await flushReceipt(user)
    const users = await Users.find({
      'pendingTariffChange.startsAt': { $lte: now },
    }).lean()
    let changed = 0
    for (const user of users) {
      const tariff = await Tariffs.findById(
        user.pendingTariffChange.tariffId
      ).lean()
      if (!canSelectTariff(user, tariff)) {
        await cancel(user)
        continue
      }
      if (!hasMonthlyTariff(tariff)) {
        // A scheduled switch authorized one month only. If that offer is
        // withdrawn, charge neither the old plan nor an unconfirmed term.
        const free = await Tariffs.findOne({ hidden: { $ne: true }, price: 0 }).lean()
        await Users.updateOne(billingSnapshot(user), {
          $set: {
            tariffId: free?._id ?? null, tariffActiveUntil: null, nextChargeAt: null,
            pendingTariffChange: null, tariffAutoRenew: false, tariffPeriods: [], billingStatus: 'active',
          },
          $inc: { billingRevision: 1 },
        })
        continue
      }
      const result = await change({ user, tariff, now, scheduled: true })
      if (result.ok) {
        changed++
        continue
      }
      if (result.status !== 402) continue
      const free = await Tariffs.findOne({
        hidden: { $ne: true },
        price: { $lte: 0 },
      }).lean()
      // Preserve the proposal and retry after top-up, without renewing the old plan.
      await Users.updateOne(billingSnapshot(user), {
        $set: {
          tariffId: free?._id ?? null,
          tariffPeriods: [],
          tariffActiveUntil: null,
          nextChargeAt: null,
          billingStatus: 'debt',
        },
        $inc: { billingRevision: 1 },
      })
    }
    return changed
  }
  return { ...pricing, change, schedule, cancel, grant, gift, renewScheduled, flushReceipt, setAutoRenew, terminate,
    registrationTrial, adjustRegistrationTrial }
}
