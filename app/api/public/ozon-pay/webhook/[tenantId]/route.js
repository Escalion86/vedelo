import dbConnect from '@server/dbConnect'
import { isOzonPayId, OzonPayError } from '@server/ozonPayDomain.mjs'
import { handleOzonNotification } from '@server/ozonPayOrders'
import { ozonRoute, readOzonJson } from '@server/ozonPayRoutes'

export const POST = ozonRoute(async (request, { params }) => {
  const { tenantId } = await params
  if (!isOzonPayId(tenantId)) throw new OzonPayError('Некорректный идентификатор', 400)
  const notification = await readOzonJson(request)
  await dbConnect()
  await handleOzonNotification(tenantId, notification)
  return new Response('OK')
})
