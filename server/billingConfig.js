import SiteSettings from '@models/SiteSettings'
import { BILLING_PROVIDER_OPTIONS, getWebBillingProvider, PRIMARY_WEB_BILLING_PROVIDER } from '@helpers/billingProviders.mjs'
import dbConnect from '@server/dbConnect'
import { isOzonBillingConfigured } from './ozonBillingConfig.js'
import { isTochkaConfigured } from './tochka'
import { isYookassaConfigured } from './yookassa'

const SBP_BONUS_RATE = 0.02

const isSbpBonusEnabled = () => process.env.BILLING_SBP_BONUS_ENABLED === 'true'

const getSbpBonusAmount = (amount) => {
  if (!isSbpBonusEnabled()) return 0
  const value = Number(amount)
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.round(value * SBP_BONUS_RATE * 100) / 100
}

export { SBP_BONUS_RATE, getSbpBonusAmount, isSbpBonusEnabled }

const providerChecks = {
  tochka: isTochkaConfigured,
  'ozon-pay': isOzonBillingConfigured,
  yookassa: isYookassaConfigured,
}

export const isBillingProviderConfigured = (provider) =>
  Boolean(getWebBillingProvider(provider) && providerChecks[provider]())

export const getBillingProviderOptions = () => BILLING_PROVIDER_OPTIONS.map(({ id, title }) => ({
  id,
  title,
  configured: isBillingProviderConfigured(id),
}))

export const isTariffDiscount = (percent) =>
  Number.isInteger(percent) && percent >= 0 && percent <= 99

export const getBillingConfig = async () => {
  await dbConnect()
  const settings = await SiteSettings.findOne({ tenantId: null }).select('billingPaymentProvider tariffDiscounts').lean()
  const paymentProvider = (getWebBillingProvider(settings?.billingPaymentProvider) || PRIMARY_WEB_BILLING_PROVIDER).id
  const discounts = settings?.tariffDiscounts
  return {
    paymentProvider,
    tariffDiscounts: {
      3: isTariffDiscount(discounts?.[3]) ? discounts[3] : 0,
      6: isTariffDiscount(discounts?.[6]) ? discounts[6] : discounts ? 0 : 10,
      12: isTariffDiscount(discounts?.[12]) ? discounts[12] : discounts ? 0 : 20,
    },
    paymentProviderConfigured: isBillingProviderConfigured(paymentProvider),
    sbpBonusEnabled: paymentProvider !== 'ozon-pay' && isSbpBonusEnabled(),
    sbpBonusRate: SBP_BONUS_RATE,
  }
}

export const canCreateBillingPayment = async (provider, user) => {
  const { paymentProvider } = await getBillingConfig()
  return provider === paymentProvider ||
    (provider === 'yookassa' && user?.role === 'dev' && !user.impersonation?.active)
}
