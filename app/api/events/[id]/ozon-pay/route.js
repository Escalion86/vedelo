import OzonPayOrders from '@models/OzonPayOrders'
import OzonPaySettings from '@models/OzonPaySettings'
import { readOzonPaymentInput, toOzonPaymentDto } from '@server/ozonPayDomain.mjs'
import { makeOzonPayment } from '@server/ozonPayOrders'
import { hasOzonPayTariff, ozonEventContext, ozonJson, ozonRoute, readOzonJson, requireOzonPayTariff } from '@server/ozonPayRoutes'

export const GET = ozonRoute(async (request, { params }) => {
  const { tenantId, isOwner, event } = await ozonEventContext(request, params)
  const [settings, orders] = await Promise.all([
    hasOzonPayTariff(tenantId).then((allowed) =>
      allowed && OzonPaySettings.exists({ _id: tenantId, tenantId, enabled: true })),
    OzonPayOrders.find({ eventId: event._id, tenantId }).sort({ createdAt: -1 }).lean(),
  ])
  return ozonJson({ enabled: Boolean(settings), payments: orders.map((order) =>
    toOzonPaymentDto(order, { canManageRefund: isOwner })) })
})

export const POST = ozonRoute(async (request, { params }) => {
  const { tenantId, isOwner, event } = await ozonEventContext(request, params)
  await requireOzonPayTariff(tenantId)
  const input = readOzonPaymentInput(await readOzonJson(request))
  const payment = await makeOzonPayment({ tenantId, event, input })
  return ozonJson({ payment: toOzonPaymentDto(payment, { canManageRefund: isOwner }) })
})
