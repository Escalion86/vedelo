import Payments from '@models/Payments'
import SiteSettings from '@models/SiteSettings'
import Users from '@models/Users'
import { applyTariffPurchase, settleTariffPayment } from '@server/billing'
import { settleBankWalletCredit } from './billingWallet.mjs'
import { SBP_BONUS_RATE, getSbpBonusAmount } from '@server/billingConfig'
import { createReferralRewardForBalanceTopup } from '@server/referralRewards'
import { getYookassaPayment, normalizeAmount } from '@server/yookassa'
import { recordPaymentSucceeded } from '@server/acquisitionFunnel'

const getPaymentMethodInfo = (providerPayment) => {
  const method = providerPayment?.payment_method || {}
  const type = String(method?.type || '').trim()
  if (type === 'bank_card') {
    const card = method?.card || {}
    const cardType = String(card?.card_type || '').trim()
    const last4 = String(card?.last4 || '').trim()
    return {
      type,
      title: [cardType || 'Банковская карта', last4 ? `**** ${last4}` : '']
        .filter(Boolean)
        .join(' '),
      details: {
        first6: card?.first6 || '',
        last4,
        cardType,
        issuerCountry: card?.issuer_country || '',
      },
    }
  }
  if (type === 'sbp') {
    return {
      type,
      title: 'СБП',
      details: {},
    }
  }
  return {
    type,
    title: type || '',
    details: {},
  }
}

const logReferralRewardError = (paymentId, error) => {
  console.error('[referralRewards] failed to create reward', {
    paymentId: paymentId ? String(paymentId) : null,
    error: {
      name: error?.name,
      message: error?.message,
    },
  })
}

const completeReferralReward = async (payment) => {
  if (!payment.referralRewardPending) return
  try {
    await createReferralRewardForBalanceTopup({
      payment,
      UsersModel: Users,
      PaymentsModel: Payments,
      SiteSettingsModel: SiteSettings,
    })
  } catch (error) {
    logReferralRewardError(payment?._id, error)
  }
}

const processSucceededYookassaPayment = async ({
  payment,
  providerPayment,
}) => {
  if (payment.status === 'succeeded') {
    await completeReferralReward(payment)
    return { ok: true, status: 'succeeded', alreadyProcessed: true, warning: payment.billingWarning }
  }

  const expected = normalizeAmount(payment.amount)
  const received = String(providerPayment?.amount?.value || '')
  if (expected !== received || providerPayment?.amount?.currency !== 'RUB') {
    payment.status = 'failed'
    payment.rawProviderStatus = providerPayment?.status || ''
    payment.comment = `${payment.comment || 'Платеж'}: сумма платежа не совпала`
    await payment.save()
    return { ok: false, error: 'amount_mismatch' }
  }

  if (payment.purpose === 'tariff' && payment.tariffOrder) {
    const paidAt = new Date(providerPayment?.captured_at || Date.now())
    const result = await settleTariffPayment({
      payment, method: getPaymentMethodInfo(providerPayment), status: providerPayment.status, paidAt,
    })
    if (result.ok && !result.alreadyProcessed)
      await recordPaymentSucceeded(payment.userId, paidAt).catch(() => console.error('Не удалось учесть оплату тарифа'))
    return result
  }

  const tenantId = payment.tenantId ?? payment.userId
  const method = getPaymentMethodInfo(providerPayment)
  const credit = await settleBankWalletCredit({
    Users, Payments, payment, method,
    rawProviderStatus: providerPayment?.status || '',
    paidAt: new Date(providerPayment?.captured_at || Date.now()),
    bonusAmount: payment.purpose === 'balance' && method.type === 'sbp'
      ? getSbpBonusAmount(payment.amount)
      : 0,
  })
  if (credit.error) return { ok: false, error: credit.error, status: credit.status }
  payment = credit.payment
  if (credit.alreadyProcessed) {
    await completeReferralReward(payment)
    return { ok: true, status: 'succeeded', alreadyProcessed: true, warning: payment.billingWarning }
  }
  const { bonusAmount } = credit
  recordPaymentSucceeded(payment.userId, payment.paidAt).catch((error) =>
    console.error('[acquisition] yookassa payment funnel update failed', {
      paymentId: String(payment._id),
      message: error?.message,
    })
  )

  await completeReferralReward(payment)

  if (payment.purpose === 'tariff' && payment.tariffId) {
    const result = await applyTariffPurchase({
      userId: payment.userId,
      tariffId: payment.tariffId,
      tenantId,
      legacyAmount: payment.amount,
    })
    if (!result.ok) {
      payment.comment = `${payment.comment || 'Платеж'}: баланс пополнен, но тариф не активирован (${result.error})`
      payment.billingWarning = 'Платёж зачислен на баланс. Проверьте текущий тариф и остаток средств.'
      await payment.save()
      return { ok: true, status: 'succeeded', warning: payment.billingWarning }
    }
  }

  return { ok: true, status: 'succeeded', bonusAmount }
}

const syncYookassaPayment = async ({ providerPaymentId, paymentId }) => {
  const query = {
    provider: 'yookassa',
  }
  if (providerPaymentId) query.providerPaymentId = providerPaymentId
  else if (paymentId) query._id = paymentId
  else return { ok: false, error: 'payment_id_required' }

  const payment = await Payments.findOne(query)
  if (!payment) return { ok: false, error: 'payment_not_found' }
  if (!payment.providerPaymentId) {
    return { ok: false, error: 'provider_payment_id_missing' }
  }

  const providerPayment = await getYookassaPayment(payment.providerPaymentId)
  payment.rawProviderStatus = providerPayment?.status || ''

  if (
    providerPayment?.status === 'succeeded' &&
    providerPayment?.paid === true
  ) {
    return processSucceededYookassaPayment({ payment, providerPayment })
  }

  if (providerPayment?.status === 'canceled') {
    if (payment.status === 'pending') {
      payment.status = 'canceled'
      await payment.save()
    }
    return { ok: true, status: 'canceled' }
  }

  await payment.save()
  return { ok: true, status: providerPayment?.status || payment.status }
}

export {
  SBP_BONUS_RATE,
  getSbpBonusAmount,
  processSucceededYookassaPayment,
  syncYookassaPayment,
}
