import Users from '@models/Users'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { googleImportUserFilter } from '@server/googleImportContext'
import { normalizeCalendarSettings } from '@server/googleUserCalendarClient'
import { getPersonalCalendarCounts } from '@server/personalCalendarSync'
import {
  backfillError, connectionGuard, sameCalendar, startPersonalCalendarSync,
} from './settings'

const reply = (data, status = 200) => Response.json(
  status === 200 ? { success: true, data } : { success: false, error: data },
  { status, headers: { 'Cache-Control': 'private, no-store' } }
)

const withCalendar = (handler) => async (request) => {
  try {
    const { user, tenantId } = await getTenantContext()
    if (!user?._id || !tenantId) return reply('Не авторизован', 401)
    if (!(await getUserTariffAccess(user._id))?.allowCalendarSync)
      return reply('Синхронизация недоступна по тарифу', 403)
    await dbConnect()
    const filter = googleImportUserFilter(user._id, tenantId)
    const account = await Users.findOne(filter).select('tenantId googleCalendar').lean()
    if (!account) return reply('Пользователь не найден', 404)
    const settings = normalizeCalendarSettings(account)
    if (!settings.refreshToken) return reply('Подключите Google Calendar', 409)
    return await handler(request, { account, tenantId, filter, settings })
  } catch {
    return reply('Не удалось получить или сохранить настройки Google Calendar.', 500)
  }
}

export const GET = withCalendar(async (_request, { account, tenantId }) => {
  const { pending, failed } = await getPersonalCalendarCounts({
    tenantId, ownerUserId: account._id, user: account,
  })
  return reply({ pending, failed })
})

export const POST = withCalendar(async (request, { tenantId, filter, settings }) => {
  const body = await request.json().catch(() => null)
  if (typeof body?.syncPersonalItems !== 'boolean' || typeof body.calendarId !== 'string')
    return reply('Проверьте настройки синхронизации.', 400)
  if (!sameCalendar(settings, body.calendarId))
    return reply('Выбран другой календарь. Обновите настройки.', 409)
  if (body.syncPersonalItems && !settings.enabled)
    return reply('Включите синхронизацию с Google Calendar.', 409)
  const saved = await Users.findOneAndUpdate(
    { ...filter, ...connectionGuard(settings), ...(body.syncPersonalItems && { 'googleCalendar.enabled': true }) },
    { $set: { 'googleCalendar.syncPersonalItems': body.syncPersonalItems } },
    { returnDocument: 'after', runValidators: true }
  )
  if (!saved) return reply('Подключение изменилось. Обновите настройки.', 409)
  if (!await startPersonalCalendarSync(tenantId, saved, settings, body.syncPersonalItems))
    return reply(backfillError, 503)
  return reply({ syncPersonalItems: saved.googleCalendar.syncPersonalItems })
})
