import { NextResponse } from 'next/server'

import Users from '@models/Users'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import { googleImportUserFilter } from '@server/googleImportContext'
import { clearGoogleCalendarCredentials } from '@server/mobile/googleCalendar'

export const runtime = 'nodejs'

export const POST = async () => {
  const { user, tenantId } = await getTenantContext()
  if (!user?._id || !tenantId) {
    return NextResponse.json(
      { success: false, error: 'Не авторизован' },
      { status: 401 }
    )
  }

  await dbConnect()
  const cleared = clearGoogleCalendarCredentials({}).googleCalendar
  const result = await Users.updateOne(googleImportUserFilter(user._id, tenantId), {
    $set: Object.fromEntries(Object.entries(cleared).map(([key, value]) => ['googleCalendar.' + key, value])),
  })
  if (!result.matchedCount) {
    return NextResponse.json(
      { success: false, error: 'Пользователь не найден' },
      { status: 404 }
    )
  }

  return NextResponse.json({ success: true }, { status: 200 })
}
