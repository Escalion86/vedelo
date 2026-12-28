import { NextResponse } from 'next/server'
import getTenantContext from '@server/getTenantContext'
import { problem, radistOrigin } from '@server/radistApi'
import { activateRequest, listRequests } from '@server/radistRequests'

const headers = { 'Cache-Control': 'private, no-store' }
async function serve(req, write) {
  try {
    const context = await getTenantContext()
    if (!context?.tenantId) throw problem('Не авторизован', 401)
    const origin = req.headers.get('origin')
    const site = req.headers.get('sec-fetch-site')
    if (((write || origin !== null) && origin !== radistOrigin(req)) ||
      (site !== null && site !== 'same-origin') ||
      (write && req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json'))
      throw problem('Недопустимый запрос.', 403)
    const data = write
      ? await activateRequest(context, await req.json().catch(() => null), getTenantContext)
      : await listRequests(context)
    return NextResponse.json({ success: true, data }, { headers })
  } catch (error) {
    const message = error?.publicError ? error.message : 'Не удалось обработать заявку Радиста.'
    return NextResponse.json({ success: false, error: { message } }, {
      status: error?.publicError ? error.status : 500, headers,
    })
  }
}
export const GET = (req) => serve(req, false)
export const POST = (req) => serve(req, true)
