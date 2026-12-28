import { NextResponse } from 'next/server'
import getTenantContext from '@server/getTenantContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { canUseRadist } from '@helpers/radistAccess'
import { changeRadist, radistStatus } from '@server/radistSettings'
import { discoverRadistMessenger } from '@server/radistClientHistory'
import { problem, radistOrigin } from '@server/radistApi'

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
      (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json' ||
        (req.headers.has('origin') && req.headers.get('origin') !== radistOrigin(req)) ||
        (req.headers.has('sec-fetch-site') && req.headers.get('sec-fetch-site') !== 'same-origin'))
    )
      throw problem('Недопустимый запрос.', 403)
    const input = req && await req.json().catch(() => null)
    const data = !req ? await radistStatus(tenantId)
      : input?.action === 'discover' ? await discoverRadistMessenger(context, input.clientId)
      : await changeRadist(tenantId, input, context.session.user.role)
    return NextResponse.json({ success: true, data }, { headers })
  } catch (error) {
    const safe = error?.publicError
    return NextResponse.json(
      {
        success: false,
        error: {
          ...(safe && error.wizardCode ? { code: error.wizardCode } : {}),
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
