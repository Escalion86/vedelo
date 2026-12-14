import Tariffs from '@models/Tariffs'
import Users from '@models/Users'
import Payments from '@models/Payments'
import { billingSnapshot } from '../helpers/personalTariffs.mjs'
import { addMonths, kopecks } from './billingCalculations.js'
import { creditWallet } from './billingWallet.mjs'
import personalTariffs from './personalTariffs.js'

const applyTariffPurchase = async ({ userId, tariffId, tenantId, months, upgrade, quoteKey, legacyAmount }) => {
  if (!tenantId) return { ok: false, error: 'Нет доступа', status: 403 }
  const user = await Users.findOne({
    _id: userId, $or: [{ tenantId }, { tenantId: null, _id: tenantId }],
  }).select('+pendingBillingReceipt').lean()
  if (!user) return { ok: false, error: 'Пользователь не найден' }
  const tariff = await Tariffs.findById(tariffId).lean()
  if (legacyAmount !== undefined && Number(tariff?.price) !== Number(legacyAmount))
    return { ok: false, error: 'Стоимость тарифа изменилась', status: 409 }
  return personalTariffs.change({ user, tariff, months, upgrade, quoteKey })
}

// For new Tochka and YooKassa orders, credit the bank transfer and spend it
// in one user update. A retried webhook can finish the ledger and bank record
// without repeating the balance change, even after a process restart.
export const settleTariffPayment = async ({ payment, method, status, paidAt }) => {
  const { _id, userId, tenantId, provider, amount, tariffId, tariffOrder } = payment
  const filter = { _id, tenantId, userId, provider, purpose: 'tariff' }
  if (!tenantId || payment.status !== 'pending' || kopecks(amount) !== kopecks(tariffOrder.paymentAmount))
    return { ok: false, error: 'invalid_tariff_order' }
  const scope = { _id: userId, $or: [{ tenantId }, { tenantId: null, _id: tenantId }] }
  const read = () => Users.findOne(scope).select('+tariffPaymentCredits +pendingBillingReceipt +walletSources').lean()
  const key = String(_id)
  let user = await read()
  if (!user) return { ok: false, error: 'user_not_found' }
  if (!user.tariffPaymentCredits?.[key]) {
    const tariff = await Tariffs.findById(tariffId).lean()
    const result = await personalTariffs.change({
      user, tariff, paidOrder: tariffOrder, bankPaymentId: key,
    })
    if (!result.ok && (result.status === 402 || result.status === 403 || result.code === 'TARIFF_QUOTE_CHANGED')) {
      // The order no longer fits the account. Preserve the money for a new selection.
      const marker = `tariffPaymentCredits.${key}`
      await Users.updateOne(
        { ...billingSnapshot(user), [marker]: { $exists: false } },
        { $set: { [marker]: 'balance', ...creditWallet(user, {
          sources: [{ paymentId: key, amountKopecks: kopecks(amount) }],
        }) },
          $inc: { billingRevision: 1 } },
      )
    }
    user = await read()
  }
  const applied = user?.tariffPaymentCredits?.[key]
  if (!applied) throw new Error('Не удалось завершить зачисление. Повторите сверку платежа')
  await personalTariffs.flushReceipt(user)
  const warning = applied === 'balance'
    ? 'Платёж зачислен на баланс. Проверьте текущий тариф и остаток средств.' : undefined
  const updated = await Payments.updateOne(
    { ...filter, status: 'pending' },
    { $set: {
      status: 'succeeded', paidAt, rawProviderStatus: status, walletTracked: true,
      ...(applied === 'tariff' ? { subscriptionFunding: true } : {}),
      paymentMethodType: method.type, paymentMethodTitle: method.title, paymentMethodDetails: method.details,
      ...(warning ? { billingWarning: warning, comment: `${payment.comment}. ${warning}` } : {}),
    } },
  )
  if (!updated.matchedCount && !(await Payments.exists({ ...filter, status: 'succeeded' })))
    throw new Error('Платёж зачислен. Не удалось подтвердить запись в истории')
  return { ok: true, status: 'succeeded', alreadyProcessed: !updated.modifiedCount, warning }
}

export { addMonths, applyTariffPurchase }
