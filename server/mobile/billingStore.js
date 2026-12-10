import { canSelectTariff } from '../../helpers/personalTariffs.mjs'
import Tariffs from '@models/Tariffs'
import Users from '@models/Users'
import { getBillingConfig } from '@server/billingConfig'
import { serializeMobileBilling } from './billing.js'

export const getMobileBillingUserFilter = ({ userId, tenantId }) => ({
  _id: userId,
  $or: [
    { tenantId },
    { tenantId: null, _id: tenantId },
  ],
})

export const loadMobileBilling = async ({ userId, tenantId }) => {
  const user = await Users.findOne(
    getMobileBillingUserFilter({ userId, tenantId })
  )
  if (!user) return null
  const [currentTariff, tariffs, billingConfig] = await Promise.all([
    user.tariffId ? Tariffs.findById(user.tariffId).lean() : null,
    Tariffs.find({}).sort({ price: 1, title: 1 }).lean(),
    getBillingConfig().catch(() => null),
  ])
  return {
    ...serializeMobileBilling({ user, currentTariff, tariffs: tariffs.filter((tariff) => canSelectTariff(user, tariff)) }),
    ...(billingConfig ? {
      paymentProvider: billingConfig.paymentProvider,
      paymentProviderConfigured: billingConfig.paymentProviderConfigured,
    } : {}),
  }
}
