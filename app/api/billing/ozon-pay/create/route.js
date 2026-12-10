import { createOzonBillingPayment } from '@server/ozonBilling'
import { ozonBillingJson, ozonBillingRoute, requireOzonBillingContext } from '@server/ozonBillingRoutes'
import { readOzonJson } from '@server/ozonPayRoutes'
import { resolveTrustedRequestOrigin } from '@server/trustedOrigin'

export const POST = ozonBillingRoute(async (request) => {
  const { user, tenantId } = await requireOzonBillingContext(request)
  const body = await readOzonJson(request)
  const returnUrl = `${resolveTrustedRequestOrigin(request)}/cabinet/tariff-select?payment=ozon-pay`
  const result = await createOzonBillingPayment({ body, returnUrl, userId: user._id, tenantId })
  return ozonBillingJson({ success: true, data: result.data }, result.status)
})
