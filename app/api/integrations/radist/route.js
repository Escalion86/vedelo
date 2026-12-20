import { NextResponse } from 'next/server'
import getTenantContext from '@server/getTenantContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { canUseRadist } from '@helpers/radistAccess'
import { changeRadist, radistStatus } from '@server/radistSettings'
import { problem } from '@server/radistApi'

const headers = { 'Cache-Control': 'private, no-store' }
async function serve(req) {
  try {
    const context = await getTenantContext()
    if (!context?.tenantId) throw problem('Не авторизован', 401)
    const tenantId = String(context.tenantId)
    const access = await getUserTariffAccess(tenantId)
    if (!canUseRadist(context, access)) throw problem('Нет доступа', 403)
    if (
      req &&
      (!req.headers
        .get('content-type')
        ?.toLowerCase()
        .startsWith('application/json') ||
        req.headers.get('sec-fetch-site') === 'cross-site')
    )
      throw problem('Недопустимый запрос.', 403)
    const data = req
      ? await changeRadist(tenantId, await req.json().catch(() => null))
      : await radistStatus(tenantId)
    return NextResponse.json({ success: true, data }, { headers })
  } catch (error) {
    const safe = error?.publicError
    return NextResponse.json(
      {
        success: false,
        error: {
          message: safe
            ? error.message
            : 'Не удалось обновить настройки Радиста.',
        },
      },
      { status: safe ? error.status : 500, headers }
    )
  }
}
export const GET = () => serve()
export const POST = (req) => serve(req)
