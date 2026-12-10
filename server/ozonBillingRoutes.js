import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import { OzonBillingError } from './ozonBilling'
import { OzonPayError } from './ozonPayDomain.mjs'

export const ozonBillingJson = (data, status = 200) => Response.json(data, {
  status,
  headers: { 'Cache-Control': 'no-store' },
})

export const ozonBillingRoute = (handler) => async (request) => {
  try {
    return await handler(request)
  } catch (error) {
    if (error instanceof OzonBillingError || error instanceof OzonPayError) {
      return ozonBillingJson({ success: false, error: error.message, code: error.code }, error.status)
    }
    console.error('Ozon billing: processing error')
    return ozonBillingJson({ success: false, error: 'Не удалось обработать платёж. Повторите попытку' }, 503)
  }
}

export async function requireOzonBillingContext(request) {
  const context = await getRequestContext(request)
  if (!context?.user?._id || !context.tenantId)
    throw new OzonBillingError('UNAUTHORIZED', 'Не авторизован', 401)
  await dbConnect()
  return context
}
