import { NextResponse } from 'next/server'
import SiteSettings from '@models/SiteSettings'
import dbConnect from '@server/dbConnect'
import { requireTenantIntegrationAccess } from '@server/integrationAccess'
import { linkAvitoDraft, normalizeAvitoSettings } from '@server/avito'

const fail = (status, message) =>
  NextResponse.json({ success: false, error: { message } }, { status })
export const POST = async (req) => {
  const access = await requireTenantIntegrationAccess('avito', req)
  if (!access.ok) return fail(access.status, access.error)
  const { tenantId } = access
  const body = await req.json().catch(() => null)
  if (
    typeof body?.eventId !== 'string' ||
    !/^[a-f0-9]{24}$/i.test(body.eventId) ||
    Object.keys(body).length !== 1
  )
    return fail(400, 'Некорректная заявка')
  await dbConnect()
  const settings = normalizeAvitoSettings(
    (await SiteSettings.findOne({ tenantId }).lean())?.custom
  )
  if (!settings.enabled || !settings.userId)
    return fail(409, 'Проверьте подключение и номер профиля Авито')
  try {
    const data = await linkAvitoDraft({
      tenantId,
      eventId: body.eventId,
      account: settings.userId,
    })
    if (!data) return fail(404, 'Заявка или чат Авито не найдены')
    return NextResponse.json({ success: true, data })
  } catch (error) {
    if (error.status === 409)
      return fail(
        409,
        'Проверьте привязку клиента и аккаунт Авито. Нельзя автоматически объединить данные.'
      )
    return fail(500, 'Не удалось подтвердить привязку. Обновите заявку.')
  }
}
