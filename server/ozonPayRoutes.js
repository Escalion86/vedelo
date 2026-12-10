import Events from '@models/Events'
import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import { getIntegrationAccessError, isTenantIntegrationAllowed } from '@server/integrationAccess'
import { OzonPayApiError } from './ozonPayClient.mjs'
import { isOzonPayId, OzonPayError } from './ozonPayDomain.mjs'

const apiMessages = {
  auth: ['Ozon Pay отклонил ключи. Проверьте подключение в «Интеграциях»', 422],
  rejected: ['Ozon Pay отклонил запрос. Проверьте данные оплаты и настройки магазина', 422],
  not_found: ['Ozon Pay пока не нашёл платёж. Повторите создание с теми же данными', 409],
}

export const ozonJson = (data, status = 200) => Response.json(data, {
  status,
  headers: { 'Cache-Control': 'no-store' },
})

export const ozonRoute = (handler) => async (...args) => {
  try {
    return await handler(...args)
  } catch (error) {
    if (error instanceof OzonPayError) return ozonJson({ message: error.message }, error.status)
    if (error instanceof OzonPayApiError) {
      const [message, status] = apiMessages[error.kind] || ['Ozon Pay временно недоступен. Повторите запрос', 503]
      return ozonJson({ message }, status)
    }
    console.error('Ozon Pay: сбой обработки запроса')
    return ozonJson({ message: 'Не удалось обработать запрос Ozon Pay. Попробуйте ещё раз' }, 503)
  }
}

export async function readOzonJson(request) {
  const maxBytes = 64 * 1024
  if (!request.body) throw new OzonPayError('Некорректный запрос')
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let body = ''
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > maxBytes) {
        await reader.cancel()
        throw new OzonPayError('Слишком большой запрос', 413)
      }
      body += decoder.decode(value, { stream: true })
    }
    const data = JSON.parse(body + decoder.decode())
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error()
    return data
  } catch (error) {
    if (error instanceof OzonPayError) throw error
    throw new OzonPayError('Некорректный запрос')
  } finally {
    reader.releaseLock()
  }
}

export async function ozonContext(request, { owner = false, ownerRequiredMessage } = {}) {
  const { tenantId, user, session } = await getRequestContext(request)
  if (!tenantId || !user?._id) throw new OzonPayError('Не авторизован', 401)
  const isOwner = String(user._id) === String(tenantId) && !user.archive &&
    !user.impersonation?.active && !session?.user?.impersonation?.active
  if (owner && !isOwner)
    throw new OzonPayError(ownerRequiredMessage || 'Настройки Ozon Pay доступны владельцу пространства', 403)
  await dbConnect()
  return { tenantId, isOwner }
}

export async function ozonEventContext(request, params, options) {
  const { tenantId, isOwner } = await ozonContext(request, options)
  const { id, paymentId } = await params
  if (!isOzonPayId(id) || (paymentId !== undefined && !isOzonPayId(paymentId)))
    throw new OzonPayError('Некорректный идентификатор')
  const event = await Events.findOne({ _id: id, tenantId }).select('_id status clientId').lean()
  if (!event) throw new OzonPayError('Запись не найдена', 404)
  return { tenantId, isOwner, event, paymentId }
}

export const hasOzonPayTariff = (tenantId) => isTenantIntegrationAllowed(tenantId, 'ozon-pay')

export async function requireOzonPayTariff(tenantId) {
  if (!(await hasOzonPayTariff(tenantId)))
    throw new OzonPayError(getIntegrationAccessError('ozon-pay'), 403)
}
