import { queuePersonalCalendarBackfill } from '@server/personalCalendarSync'

// A change of OAuth account or destination invalidates a decision made for the
// previous calendar. Older accounts may omit calendarId and use "primary".
export const connectionGuard = (settings) => ({
  'googleCalendar.refreshToken': settings.refreshToken,
  'googleCalendar.connectedAt': settings.connectedAt ?? null,
  'googleCalendar.calendarId': settings.calendarId || { $in: ['', null] },
})

export const sameCalendar = (settings, calendarId) =>
  typeof calendarId === 'string' && (calendarId || 'primary') === (settings.calendarId || 'primary')

export const calendarSelection = (settings, selected) => ({
  'googleCalendar.enabled': true,
  'googleCalendar.calendarId': selected.id,
  'googleCalendar.calendarIsPrimary': selected.primary === true,
  'googleCalendar.calendarName': selected.summary || '',
  'googleCalendar.syncToken': '',
  ...(!sameCalendar(settings, selected.id) && { 'googleCalendar.syncPersonalItems': false }),
})

export const backfillError =
  'Настройка сохранена. Не удалось запустить синхронизацию задач и событий. Повторите попытку.'

export const startPersonalCalendarSync = async (tenantId, saved, previous, requested = false) => {
  if (!saved.googleCalendar?.enabled || !saved.googleCalendar.syncPersonalItems) return true
  if (previous.enabled && !requested) return true
  try {
    await queuePersonalCalendarBackfill({ tenantId, ownerUserId: saved._id, user: saved })
    return true
  } catch {
    return false
  }
}
