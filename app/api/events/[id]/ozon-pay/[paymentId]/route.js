import { toOzonPaymentDto } from '@server/ozonPayDomain.mjs'
import { resumeOzonPayment, syncOzonPayment } from '@server/ozonPayOrders'
import { ozonEventContext, ozonJson, ozonRoute, readOzonJson, requireOzonPayTariff } from '@server/ozonPayRoutes'

export const POST = ozonRoute(async (request, { params }) => {
  const { tenantId, isOwner, event, paymentId } = await ozonEventContext(request, params)
  const filter = { tenantId, eventId: event._id, _id: paymentId }
  const action = request.body ? (await readOzonJson(request)).action : undefined
  if (action === 'resume') await requireOzonPayTariff(tenantId)
  const payment = action === 'resume'
    ? await resumeOzonPayment({ ...filter, event })
    : await syncOzonPayment(filter)
  return ozonJson({ payment: toOzonPaymentDto(payment, { canManageRefund: isOwner }) })
})
