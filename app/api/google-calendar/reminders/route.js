import { NextResponse } from 'next/server'

import Users from '@models/Users'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import { googleImportUserFilter } from '@server/googleImportContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import {
  normalizeCalendarReminders,
  normalizeCalendarSyncSettings,
  normalizeCalendarStatusColors,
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
  const reminders = normalizeCalendarReminders(
    body?.reminders ?? {
      useDefault: body?.useDefault,
      overrides: body?.overrides,
    }
  )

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
  const statusColors =
    body?.statusColors !== undefined
      ? normalizeCalendarStatusColors(body.statusColors)
      : normalizeCalendarStatusColors(settings.statusColors)
  const syncSettings =
    body?.syncSettings !== undefined
      ? normalizeCalendarSyncSettings(body.syncSettings)
      : normalizeCalendarSyncSettings(settings.syncSettings)
  const deleteCanceledFromCalendar =
    body?.deleteCanceledFromCalendar !== undefined
      ? Boolean(body.deleteCanceledFromCalendar)
      : Boolean(settings.deleteCanceledFromCalendar)
  const skipTransferredFromCalendar =
    body?.skipTransferredFromCalendar !== undefined
      ? Boolean(body.skipTransferredFromCalendar)
      : Boolean(settings.skipTransferredFromCalendar)
  // Do not restore an old OAuth connection or opt-in from this form's snapshot.
  const result = await Users.updateOne(filter, {
    $set: {
      'googleCalendar.reminders': reminders,
      'googleCalendar.statusColors': statusColors,
      'googleCalendar.syncSettings': syncSettings,
      'googleCalendar.deleteCanceledFromCalendar': deleteCanceledFromCalendar,
      'googleCalendar.skipTransferredFromCalendar': skipTransferredFromCalendar,
    },
  })
  if (!result.matchedCount)
    return NextResponse.json({ success: false, error: 'Пользователь не найден' }, { status: 404 })

  return NextResponse.json(
    {
      success: true,
      data: {
        reminders,
        statusColors,
        syncSettings,
        deleteCanceledFromCalendar,
        skipTransferredFromCalendar,
      },
    },
    { status: 200 }
  )
}
