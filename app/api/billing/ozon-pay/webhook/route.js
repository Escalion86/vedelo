import { acceptOzonBillingNotification } from '@server/ozonBilling'
import { ozonBillingRoute } from '@server/ozonBillingRoutes'
import { readOzonJson } from '@server/ozonPayRoutes'

export const POST = ozonBillingRoute(async (request) => {
  await acceptOzonBillingNotification(await readOzonJson(request))
  return new Response('OK')
})
