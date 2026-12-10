import SiteSettings from '@models/SiteSettings'
import { getWebBillingProvider } from '@helpers/billingProviders.mjs'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import { getBillingConfig, getBillingProviderOptions, isBillingProviderConfigured } from '@server/billingConfig'

const headers = { 'Cache-Control': 'no-store' }
const fail = (error, status) => Response.json({ success: false, error }, { status, headers })

async function canManageBilling() {
  const { user, tenantId, session } = await getTenantContext()
  return Boolean(tenantId && user?._id && user.role === 'dev' && !user.archive &&
    !user.impersonation?.active && !session?.user?.impersonation?.active)
}

const toResponse = (paymentProvider) => Response.json({
  success: true,
  data: { paymentProvider, providers: getBillingProviderOptions() },
}, { headers })

export const GET = async () => {
  if (!(await canManageBilling())) return fail('Нет доступа', 403)
  const { paymentProvider } = await getBillingConfig()
  return toResponse(paymentProvider)
}

export const PUT = async (request) => {
  if (!(await canManageBilling())) return fail('Нет доступа', 403)
  const body = await request.json().catch(() => null)
  const provider = getWebBillingProvider(body?.paymentProvider)
  if (!provider) return fail('Выберите платёжного провайдера', 400)
  if (!isBillingProviderConfigured(provider.id)) return fail('Настройте выбранного провайдера на сервере', 409)

  await dbConnect()
  await SiteSettings.findOneAndUpdate(
    { tenantId: null },
    { $set: { billingPaymentProvider: provider.id }, $setOnInsert: { tenantId: null } },
    { upsert: true, runValidators: true }
  )
  return toResponse(provider.id)
}
