import SiteSettings from '@models/SiteSettings'
import dbConnect from './dbConnect'
import {
  getUserCalendarClient,
  getUserCalendarId,
  normalizeCalendarSettings,
} from '@server/googleUserCalendarClient'

const DEFAULT_TIME_ZONE = 'Asia/Krasnoyarsk'

export const getSiteTimeZone = async (tenantId) => {
  if (!tenantId) return DEFAULT_TIME_ZONE
  await dbConnect()
  const settings = await SiteSettings.findOne({ tenantId })
    .select('timeZone')
    .lean()
  return settings?.timeZone || DEFAULT_TIME_ZONE
}

export const getCalendarContext = async (user, requestOptions) => {
  if (!user) return null
  const settings = normalizeCalendarSettings(user)
  if (!settings.refreshToken || !settings.enabled) return null
  const calendar = getUserCalendarClient(user, requestOptions)
  if (!calendar) return null
  return { calendar, calendarId: getUserCalendarId(user) }
}

export const addBlankEventToCalendar = async (tenantId, user) => {
  const context = await getCalendarContext(user)
  if (!context) return null
  const { calendar, calendarId } = context
  const timeZone = await getSiteTimeZone(tenantId)
  const settings = normalizeCalendarSettings(user)
  const reminders = settings?.reminders ?? {}
  const calendarReminders = reminders.useDefault
    ? { useDefault: true }
    : { useDefault: false, overrides: reminders.overrides ?? [] }

  const calendarEvent = {
    summary: '[blank]',
    description: '',
    start: {
      dateTime: new Date(),
      timeZone,
    },
    end: {
      dateTime: new Date(),
      timeZone,
    },
    attendees: [],
    reminders: calendarReminders,
  }

  const calendarEventData = await new Promise((resolve, reject) => {
    calendar.events.insert(
      {
        calendarId,
        resource: calendarEvent,
      },
      (error, result) => {
        if (error) {
          console.log({ error })
          reject(error)
          // res.send(JSON.stringify({ error: error }))
        } else {
          if (result) {
            console.log(result)
            resolve(result)
            // res.send(JSON.stringify({ events: result.data.items }))
          } else {
            console.log({ message: 'Что-то пошло не так' })
            reject('Что-то пошло не так')
            // res.send(JSON.stringify({ message: 'No upcoming events found.' }))
          }
        }
      }
    )
  })

  return {
    googleCalendarId: calendarEventData?.data?.id ?? null,
    googleCalendarCalendarId: calendarId,
  }
}
