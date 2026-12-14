const providers = ['ozon-pay', 'tochka', 'yookassa']

export function bankRefundProvider(payment) {
  const provider = payment?.provider || payment?.source
  return providers.includes(provider) && provider === payment.source ? provider : null
}

export function refundAmountKopecks(value) {
  const raw = typeof value === 'string' || typeof value === 'number' ? String(value) : ''
  const amount = /^(\d+)(?:\.(\d{1,2}))?$/.exec(raw)
  if (!amount) return null
  const kopecks = Number(amount[1]) * 100 + Number((amount[2] || '').padEnd(2, '0'))
  return Number.isSafeInteger(kopecks) && kopecks >= 0 ? kopecks : null
}

export function isBankRefundPayment(payment) {
  return Boolean(bankRefundProvider(payment) && payment.type === 'topup' &&
    payment.status === 'succeeded' && ['balance', 'tariff'].includes(payment.purpose) &&
    payment.ozonTestMode !== true && payment.providerPaymentId && refundAmountKopecks(payment.amount) > 0)
}

// A stale tariff order can be credited entirely to the wallet. In that case
// the server checks the original deposit is still available before returning it.
export function isSubscriptionFunding(payment) {
  if (payment?.subscriptionFunding || payment?.bankRefund?.cancellationId ||
      payment?.subscriptionRefunds?.length) return true
  return payment?.purpose === 'tariff' && Boolean(payment?.tariffOrder) &&
    !(payment.walletTracked && payment.billingWarning)
}

export const serializeBankRefund = (payment) => ({
  bankRefundStatus: payment.bankRefund?.status || null,
  bankRefundAmount: payment.bankRefund ? payment.bankRefund.amountKopecks / 100 : null,
  bankRefundAdjustmentRequired: payment.bankRefund?.adjustmentRequired === true,
})

export const bankRefundManagement = (payment) => ({
  ...serializeBankRefund(payment),
  canRefund: isBankRefundPayment(payment) && !isSubscriptionFunding(payment) &&
    (!payment.bankRefund || payment.bankRefund.status === 'failed'),
  refundTenantId: payment.tenantId ? String(payment.tenantId) : null,
})
