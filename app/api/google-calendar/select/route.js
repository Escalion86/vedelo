import { NextResponse } from 'next/server'

import Users from '@models/Users'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { googleImportUserFilter } from '@server/googleImportContext'
import {
  backfillError, calendarSelection, connectionGuard, startPersonalCalendarSync,
} from '../personal-items/settings'
import {
  listUserCalendars,
  normalizeCalendarSettings,
} from '@server/googleUserCalendarClient'

export const runtime = 'nodejs'

export const POST = async (req) => {
  const { user, tenantId } = await getTenantContext()
  if (!user?._id || !tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }

  const access = await getUserTariffAccess(user._id)
  if (!access?.allowCalendarSync) {
    return NextResponse.json(
      { success: false, error: 'Синхронизация недоступна по тарифу' },
      { status: 403 }
    )
  }

  const body = await req.json()
  const calendarId = String(body?.calendarId ?? '').trim()
  if (!calendarId) {
    return NextResponse.json(
      { success: false, error: 'Не указан календарь' },
      { status: 400 }
    )
  }

  await dbConnect()
  const filter = googleImportUserFilter(user._id, tenantId)
  const dbUser = await Users.findOne(filter)
  if (!dbUser) {
    return NextResponse.json(
      { success: false, error: 'Пользователь не найден' },
      { status: 404 }
    )
  }

  const settings = normalizeCalendarSettings(dbUser)
  if (!settings.refreshToken) {
    return NextResponse.json(
      { success: false, error: 'Google Calendar не подключен' },
      { status: 400 }
    )
  }

  const calendars = await listUserCalendars(dbUser)
  const selectedCalendar = calendars.find((item) =>
    item.id === calendarId && ['owner', 'writer'].includes(item.accessRole))
  if (!selectedCalendar) {
    return NextResponse.json(
      { success: false, error: 'Календарь не найден' },
      { status: 404 }
    )
  }

  const saved = await Users.findOneAndUpdate(
    { ...filter, ...connectionGuard(settings) },
    { $set: calendarSelection(settings, selectedCalendar) },
    { returnDocument: 'after' }
  )
  if (!saved) {
    return NextResponse.json(
      { success: false, error: 'Подключение изменилось. Обновите настройки.' },
      { status: 409 }
    )
  }
  if (!await startPersonalCalendarSync(tenantId, saved, settings)) {
    return NextResponse.json({ success: false, error: backfillError }, { status: 503 })
  }

  return NextResponse.json(
    { success: true, data: { calendarId, syncPersonalItems: Boolean(saved.googleCalendar.syncPersonalItems) } },
    { status: 200 }
  )
}
