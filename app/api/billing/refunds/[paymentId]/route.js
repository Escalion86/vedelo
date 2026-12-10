import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import { PlatformRefundError, processPlatformRefund } from '@server/platformRefunds'

const isId = (value) => typeof value === 'string' && /^[a-f\d]{24}$/i.test(value)
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
const fail = (error, status) => json({ success: false, error }, status)

export async function POST(request, { params }) {
  const context = await getTenantContext()
  if (!context?.user?._id || !context.tenantId) return fail('Не авторизован', 401)
  if (context.user.role !== 'dev' || context.user.archive || context.user.impersonation?.active ||
    context.session?.user?.impersonation?.active) return fail('Нет доступа', 403)

  const { paymentId } = await params
  const body = await request.json().catch(() => null)
  if (!isId(paymentId) || !['start', 'sync'].includes(body?.action) ||
    (body.tenantId !== null && !isId(body.tenantId))) return fail('Некорректный запрос возврата', 400)

  try {
    await dbConnect()
    const data = await processPlatformRefund({ paymentId, tenantId: body.tenantId, actorId: context.user._id, action: body.action })
    return json({ success: true, data })
  } catch (error) {
    if (error instanceof PlatformRefundError) return fail(error.message, error.status)
    console.error('Platform refund: processing failed')
    return fail('Не удалось завершить сверку возврата. Проверьте статус', 503)
  }
}
