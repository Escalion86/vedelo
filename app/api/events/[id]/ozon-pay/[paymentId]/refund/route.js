import { toOzonPaymentDto } from '@server/ozonPayDomain.mjs'
import { startOzonRefund } from '@server/ozonPayOrders'
import { ozonEventContext, ozonJson, ozonRoute } from '@server/ozonPayRoutes'

export const POST = ozonRoute(async (request, { params }) => {
  const { tenantId, event, paymentId } = await ozonEventContext(request, params, {
    owner: true,
    ownerRequiredMessage: 'Возврат может оформить владелец пространства',
  })
  const payment = await startOzonRefund({ tenantId, eventId: event._id, _id: paymentId })
  return ozonJson({ payment: toOzonPaymentDto(payment, { canManageRefund: true }) })
})
