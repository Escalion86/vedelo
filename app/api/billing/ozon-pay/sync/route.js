import Users from '@models/Users'
import { OzonBillingError, syncOzonBillingPayment } from '@server/ozonBilling'
import { ozonBillingJson, ozonBillingRoute, requireOzonBillingContext } from '@server/ozonBillingRoutes'
import { readOzonJson } from '@server/ozonPayRoutes'
import { isOzonPayId } from '@server/ozonPayDomain.mjs'
import { canViewPaymentHistoryForUser } from '@server/paymentHistory'

export const POST = ozonBillingRoute(async (request) => {
  const context = await requireOzonBillingContext(request)
  const { paymentId, targetUserId } = await readOzonJson(request)
  let userId = context.user._id
  let tenantId = context.tenantId
  if (targetUserId && String(userId) !== targetUserId) {
    if (!isOzonPayId(targetUserId) || !canViewPaymentHistoryForUser({
      viewerUserId: userId, viewerRole: context.user.role, targetUserId,
    })) throw new OzonBillingError('PAYMENT_NOT_FOUND', 'Платёж не найден', 404)
    const target = await Users.findById(targetUserId).select('_id tenantId').lean()
    if (!target) throw new OzonBillingError('PAYMENT_NOT_FOUND', 'Платёж не найден', 404)
    userId = target._id
    tenantId = target.tenantId || target._id
  }
  const result = await syncOzonBillingPayment({ paymentId, userId, tenantId })
  return ozonBillingJson({ success: result.ok, data: result })
})
