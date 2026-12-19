import SiteSettings from '@models/SiteSettings'
import { getWebBillingProvider } from '@helpers/billingProviders.mjs'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import {
  getBillingConfig,
  getBillingProviderOptions,
  isBillingProviderConfigured,
  isTariffDiscount,
} from '@server/billingConfig'

const headers = { 'Cache-Control': 'no-store' }
const fail = (error, status) => Response.json({ success: false, error }, { status, headers })

async function canManageBilling() {
  const { user, tenantId, session } = await getTenantContext()
  return Boolean(tenantId && user?._id && user.role === 'dev' && !user.archive &&
    !user.impersonation?.active && !session?.user?.impersonation?.active)
}

const settingsResponse = async () => {
  const { paymentProvider, tariffDiscounts } = await getBillingConfig()
  return Response.json({
    success: true,
    data: { paymentProvider, tariffDiscounts, providers: getBillingProviderOptions() },
  }, { headers })
}

export const GET = async () => {
  if (!(await canManageBilling())) return fail('Нет доступа', 403)
  return settingsResponse()
}

export const PUT = async (request) => {
  if (!(await canManageBilling())) return fail('Нет доступа', 403)
  const body = await request.json().catch(() => null)
  const update = {}
  if (body?.paymentProvider !== undefined) {
    const provider = getWebBillingProvider(body.paymentProvider)
    if (!provider) return fail('Выберите платёжного провайдера', 400)
    if (!isBillingProviderConfigured(provider.id)) return fail('Настройте выбранного провайдера на сервере', 409)
    update.billingPaymentProvider = provider.id
  }
  const discounts = body?.tariffDiscounts
  if (discounts !== undefined) {
    if (!discounts || typeof discounts !== 'object' || Array.isArray(discounts) ||
      Object.keys(discounts).some((term) => !['3', '6', '12'].includes(term)) ||
      (Object.hasOwn(discounts, 3) && !isTariffDiscount(discounts[3])) ||
      !isTariffDiscount(discounts[6]) || !isTariffDiscount(discounts[12])) {
      return fail('Укажите для каждого срока целую скидку от 0 до 99 %', 400)
    }
    // Older clients only edit the two original discounts.
    if (Object.hasOwn(discounts, 3)) {
      update.tariffDiscounts = { 3: discounts[3], 6: discounts[6], 12: discounts[12] }
    } else {
      update['tariffDiscounts.6'] = discounts[6]
      update['tariffDiscounts.12'] = discounts[12]
    }
  }
  if (!Object.keys(update).length) return fail('Укажите настройки оплаты', 400)

  await dbConnect()
  await SiteSettings.findOneAndUpdate(
    { tenantId: null },
    { $set: update, $setOnInsert: { tenantId: null } },
    { upsert: true, runValidators: true }
  )
  return settingsResponse()
}
