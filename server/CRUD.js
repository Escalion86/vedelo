import { buildGoogleEventDescription, sanitizeToPlainText, isValidDateValue } from '@server/googleEventDescription'
import { isGoogleTasksBeta } from '@helpers/googleTasksBeta.mjs'
import { syncGoogleAdditionalEvents } from '@server/googleAdditionalSync'
import formatAddress from '@helpers/formatAddress'
import Events from '@models/Events'
import Histories from '@models/Histories'
import SiteSettings from '@models/SiteSettings'
import Services from '@models/Services'
import Clients from '@models/Clients'
import Transactions from '@models/Transactions'
import { transactionEventFilter, transactionsForEvent } from '@helpers/transactionAllocations.mjs'
import dbConnect from './dbConnect'
// import { DEFAULT_ROLES } from '@helpers/constants'
// import Roles from '@models/Roles'
import mongoose from 'mongoose'
import compareObjectsWithDif from '@helpers/compareObjectsWithDif'
import { NextResponse } from 'next/server'
import {
  getUserCalendarClient,
  getUserCalendarId,
  normalizeCalendarSettings,
} from '@server/googleUserCalendarClient'
import {
  buildGoogleCalendarStatusIconsPrefix,
  shouldSkipGoogleCalendarEventSync,
} from '@helpers/googleCalendarStatusIcons'
import { resolveWorkItemTerminology } from '@helpers/workItemTerminology.mjs'
import { getCanonicalBaseUrl } from '@helpers/brand.mjs'
import { googleCalendarResourceKey, insertOrReadGoogleCalendarResource, markGoogleCalendarResource } from '@server/googleCalendarStableInsert.mjs'

function isJson(str) {
  try {
    JSON.parse(str)
  } catch (e) {
    return false
  }
  return true
}

// const test_callback = {
//   update_id: 173172137,
//   callback_query: {
//     id: '1121425242543370968',
//     from: {
//       id: 261102161,
//       is_bot: false,
//       first_name: 'Алексей',
//       last_name: 'Белинский Иллюзионист',
//       username: 'Escalion',
//       language_code: 'ru',
//       is_premium: true,
//     },
//     message: {
//       message_id: 91,
//       from: '[Object]',
//       chat: ' [Object]',
//       date: 1683689196,
//       text: 'Неизвестная команда',
//       reply_markup: '[Object]',
//     },
//     chat_instance: '3955131192076482535',
//     data: '/createTeam',
//   },
// }
// const rtest = {
//   body: {
//     update_id: 173172081,
//     message: {
//       message_id: 14,
//       from: {
//         id: 261102161,
//         is_bot: false,
//         first_name: 'Алексей',
//         last_name: 'Белинский Иллюзионист',
//         username: 'Escalion',
//         language_code: 'ru',
//         is_premium: true,
//       },
//       chat: {
//         id: 261102161,
//         first_name: 'Алексей',
//         last_name: 'Белинский Иллюзионист',
//         username: 'Escalion',
//         type: 'private',
//       },
//       date: 1683645745,
//       text: '/new_team',
//       entities: [{ offset: 0, length: 12, type: 'bot_command' }],
//     },
//   },
// }

const DEFAULT_TIME_ZONE = 'Asia/Krasnoyarsk'

const getSiteTimeZone = async (tenantId) => {
  if (!tenantId) return DEFAULT_TIME_ZONE
  await dbConnect()
  const settings = await SiteSettings.findOne({ tenantId })
    .select('timeZone')
    .lean()
  return settings?.timeZone || DEFAULT_TIME_ZONE
}

const getCalendarContext = async (user, requestOptions) => {
  if (!user) return null
  const settings = normalizeCalendarSettings(user)
  if (!settings.refreshToken || !settings.enabled) return null
  const calendar = getUserCalendarClient(user, requestOptions)
  if (!calendar) return null
  return { calendar, calendarId: getUserCalendarId(user) }
}

const addBlankEventToCalendar = async (tenantId, user) => {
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

const deleteEventFromCalendar = async (googleCalendarId, calendarId, user) => {
  if (!googleCalendarId) return
  const context = await getCalendarContext(user)
  if (!context) return undefined
  const { calendar } = context
  const calendarIds = Array.from(
    new Set([calendarId, context.calendarId].filter(Boolean))
  )
  if (calendarIds.length === 0) return undefined

  let lastError = null
  for (const effectiveCalendarId of calendarIds) {
    try {
      const calendarEventData = await new Promise((resolve, reject) => {
        calendar.events.delete(
          {
            calendarId: effectiveCalendarId,
            eventId: googleCalendarId,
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

      return calendarEventData
    } catch (error) {
      lastError = error
      if (error?.code !== 404 && error?.code !== 410) throw error
    }
  }

  if (lastError) throw lastError
  return undefined
}

const deleteRelatedEventsFromCalendar = async (eventId, calendarId, user) => {
  if (!eventId) return
  const context = await getCalendarContext(user)
  if (!context) return undefined
  const { calendar } = context
  const calendarIds = Array.from(
    new Set([calendarId, context.calendarId].filter(Boolean))
  )
  if (calendarIds.length === 0) return undefined

  const eventIdText = String(eventId)
  const linkNeedle = `/event/${eventIdText}`
  const deletedIds = new Set()

  for (const effectiveCalendarId of calendarIds) {
    const listResult = await new Promise((resolve, reject) => {
      calendar.events.list(
        {
          calendarId: effectiveCalendarId,
          maxResults: 2500,
          q: eventIdText,
          showDeleted: false,
          singleEvents: true,
          timeMin: '2000-01-01T00:00:00.000Z',
          timeMax: '2100-01-01T00:00:00.000Z',
        },
        (error, result) => {
          if (error) return reject(error)
          return resolve(result)
        }
      )
    })

    const items = Array.isArray(listResult?.data?.items)
      ? listResult.data.items
      : []
    const relatedItems = items.filter((item) => {
      const description =
        typeof item?.description === 'string' ? item.description : ''
      return item?.id && description.includes(linkNeedle)
    })

    for (const item of relatedItems) {
      if (deletedIds.has(item.id)) continue
      try {
        await deleteEventFromCalendar(item.id, effectiveCalendarId, user)
        deletedIds.add(item.id)
      } catch (error) {
        if (error?.code !== 404 && error?.code !== 410) throw error
      }
    }
  }

  return deletedIds.size
}

const isMissingCalendarResource = (error) =>
  [404, 410].includes(Number(error?.response?.status ?? error?.code))

const deleteCalendarResource = async (events, calendarId, eventId, beforeWrite, requestOptions, ownedKey) => {
  try {
    if (ownedKey) {
      const { data } = await events.get({ calendarId, eventId }, requestOptions)
      if (data?.id !== eventId || data.extendedProperties?.private?.vedeloKey !== ownedKey ||
          data.status === 'cancelled') return
    }
    await beforeWrite?.()
    await events.delete({ calendarId, eventId }, requestOptions)
  } catch (error) {
    if (!isMissingCalendarResource(error)) throw error
  }
}

export const deleteCalendarResourcesForWork = async (job, user, requestOptions, beforeWrite) => {
  const context = await getCalendarContext(user, requestOptions)
  if (!context) throw Error('Calendar disconnected')
  const { calendar } = context
  const { tenantId, eventId, calendarId } = job
  const targets = new Map()
  const collect = (googleId, taskId) => {
    const key = googleCalendarResourceKey(tenantId, calendarId, eventId, taskId)
    if (!targets.has(key)) targets.set(key, key)
    if (googleId) targets.set(googleId, undefined)
  }
  collect(job.googleCalendarId)
  for (const task of job.tasks) collect(task.googleCalendarEventId, task._id)

  for (const [id, ownedKey] of targets) {
    await deleteCalendarResource(calendar.events, calendarId, id, beforeWrite, requestOptions, ownedKey)
  }

  // Older versions could leave related entries with legacy IDs and a CRM link.
  const { data } = await calendar.events.list({
    calendarId,
    q: String(eventId),
    maxResults: 2500,
    showDeleted: false,
    singleEvents: true,
    timeMin: '2000-01-01T00:00:00.000Z',
    timeMax: '2100-01-01T00:00:00.000Z',
  }, requestOptions)
  const link = `/event/${eventId}`
  for (const item of data?.items ?? []) {
    if (!item.id || targets.has(item.id) || !item.description?.includes(link)) continue
    await deleteCalendarResource(calendar.events, calendarId, item.id, beforeWrite, requestOptions)
  }

  if (job.tasksBeta) {
    const { errors } = await syncGoogleAdditionalEvents(user, {
      eventId,
      previousEvent: { _id: eventId, tenantId, googleCalendarCalendarId: calendarId, additionalEvents: job.tasks },
      requestOptions,
      beforeWrite,
    })
    if (errors.length) throw Error('Calendar task deletion failed')
  }
}

const updateEventInCalendar = async (
  event,
  req,
  user,
  previousEvent = null,
  beforeWrite,
  { requestOptions, eventGuard } = {}
) => {
  if (event?.importedFromFile && event.fileImportChecked !== true) return undefined
  if (!event?.tenantId || String(event.tenantId) !== String(user?.tenantId || user?._id)) return undefined
  const tasksBeta = isGoogleTasksBeta(user)
  const syncBetaTasks = async () => {
    if (!tasksBeta) return
    if (beforeWrite) await beforeWrite()
    const { errors } = await syncGoogleAdditionalEvents(user, {
      eventId: event._id, previousEvent, requestOptions, beforeWrite,
    })
    if (eventGuard && errors.length) throw Error('Calendar task sync failed')
  }
  const context = await getCalendarContext(user, requestOptions)
  if (!context) return undefined
  const { calendar, calendarId } = context
  const effectiveCalendarId = event?.googleCalendarCalendarId || calendarId
  const previousAdditionalEvents = Array.isArray(
    previousEvent?.additionalEvents
  )
    ? previousEvent.additionalEvents
    : []
  const settings = normalizeCalendarSettings(user)
  const syncSettings = settings?.syncSettings ?? {}

  const toAdditionalEventPayload = (item) => {
    if (!item || typeof item !== 'object') return null
    const title = typeof item.title === 'string' ? item.title.trim() : ''
    const description =
      typeof item.description === 'string' ? item.description.trim() : ''
    const rawDate = item.date ? new Date(item.date) : null
    const date = isValidDateValue(rawDate) ? rawDate : null
    const googleCalendarEventId =
      typeof item.googleCalendarEventId === 'string'
        ? item.googleCalendarEventId.trim()
        : ''
    const done = Boolean(item.done)
    return {
      _id: item._id,
      title,
      description,
      date,
      done,
      googleCalendarEventId,
      googleSyncMode: item.googleSyncMode,
    }
  }

  const eventFilter = { _id: event._id, tenantId: event.tenantId, ...eventGuard }
  const resourceKey = (taskId) => googleCalendarResourceKey(event.tenantId, effectiveCalendarId, event._id, taskId)
  const calendarInsert = (resource, taskId) =>
    insertOrReadGoogleCalendarResource(calendar.events, effectiveCalendarId, resource, resourceKey(taskId), beforeWrite, requestOptions)

  const calendarUpdate = async (eventId, resource, taskId) => {
    await beforeWrite?.()
    return calendar.events.update({
      calendarId: effectiveCalendarId,
      eventId,
      resource: markGoogleCalendarResource(resource, resourceKey(taskId)),
    }, requestOptions)
  }

  const calendarDelete = (eventId, ownedKey) =>
    deleteCalendarResource(calendar.events, effectiveCalendarId, eventId, beforeWrite, requestOptions, ownedKey)

  const normalizedAdditionalEvents = (
    Array.isArray(event?.additionalEvents) ? event.additionalEvents : []
  )
    .map((item) => toAdditionalEventPayload(item))
    .filter(Boolean)
  const removeSupersededTasks = async () => {
    const currentAdditionalGoogleIds = new Set(normalizedAdditionalEvents
      .map((item) => item.googleCalendarEventId)
      .filter(Boolean))
    const activeTaskIds = new Set(normalizedAdditionalEvents
      .filter((item) => item.date && !item.done && item.googleSyncMode !== 'task' && item.googleSyncMode !== 'none')
      .map((item) => String(item._id)))
    for (const item of previousAdditionalEvents) {
      const googleId = item?.googleCalendarEventId
      if (googleId && !currentAdditionalGoogleIds.has(googleId)) {
        await calendarDelete(googleId)
      } else if (!googleId && eventGuard && item?._id && !activeTaskIds.has(String(item._id))) {
        const key = resourceKey(item._id)
        await calendarDelete(key, key)
      }
    }
  }

  if (shouldSkipGoogleCalendarEventSync(event, settings)) {
    if (event.googleCalendarId) {
      await calendarDelete(event.googleCalendarId)
    } else if (eventGuard) {
      const key = resourceKey()
      await calendarDelete(key, key)
    }

    // Tasks use the original calendar binding. Reconcile them only after the
    // main copy has been removed, while the binding is still available.
    await syncBetaTasks()
    if (event.googleCalendarId) {
      await Events.updateOne({ ...eventFilter, googleCalendarId: event.googleCalendarId }, {
        googleCalendarId: '',
        googleCalendarCalendarId: '',
      })
      event.googleCalendarId = ''
      event.googleCalendarCalendarId = ''
    }
    if (eventGuard && !tasksBeta) await removeSupersededTasks()
    return null
  }

  const timeZone = await getSiteTimeZone(event?.tenantId)
  const tenantSiteSettings = event?.tenantId
    ? await SiteSettings.findOne({ tenantId: event.tenantId }).select('custom').lean()
    : null
  const workItemTerms = resolveWorkItemTerminology(tenantSiteSettings)
  // calendar.events.list(
  //   {
  //     calendarId: GOOGLE_CALENDAR_ID,
  //     timeMin: new Date().toISOString(),
  //     maxResults: 10,
  //     singleEvents: true,
  //     orderBy: 'startTime',
  //   },
  //   (error, result) => {
  //     if (error) {
  //       console.log({ error })
  //       // res.send(JSON.stringify({ error: error }))
  //     } else {
  //       if (result.data.items.length) {
  //         console.log({ events: result.data.items })
  //         // res.send(JSON.stringify({ events: result.data.items }))
  //       } else {
  //         console.log({ message: 'No upcoming events found.' })
  //         // res.send(JSON.stringify({ message: 'No upcoming events found.' }))
  //       }
  //     }
  //   }
  // )
  const { preparedText, clientName, clientContactLines, colleagueName, colleagueContactLines } =
    await buildGoogleEventDescription(event, syncSettings)

  const rawStart = event.eventDate ?? event.dateEnd ?? null
  const rawEnd =
    event.dateEnd ??
    (rawStart ? new Date(new Date(rawStart).getTime() + 60 * 60 * 1000) : null)
  const startDate = rawStart ? new Date(rawStart) : null
  const endDate = rawEnd ? new Date(rawEnd) : null
  const formatDateTimeInZone = (value, zone) => {
    if (!isValidDateValue(value)) return null
    const parts = new Intl.DateTimeFormat('sv-SE', {
      timeZone: zone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(value)
    const map = Object.fromEntries(parts.map((part) => [part.type, part.value]))
    return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}:${map.second}`
  }
  let startDateTime = formatDateTimeInZone(startDate, timeZone)
  let endDateTime = formatDateTimeInZone(endDate, timeZone)
  if (startDateTime && isValidDateValue(startDate)) {
    const startMs = startDate.getTime()
    const endMs = isValidDateValue(endDate) ? endDate.getTime() : NaN
    if (!Number.isFinite(endMs) || endMs <= startMs) {
      endDateTime = formatDateTimeInZone(
        new Date(startMs + 60 * 60 * 1000),
        timeZone
      )
    }
  }
  const calendarLocation = formatAddress(event.address, event.location)
  const eventTypeTitle =
    typeof event?.eventType === 'string' ? event.eventType.trim() : ''
  let servicesTitle = ''
  if (Array.isArray(event?.servicesIds) && event.servicesIds.length > 0) {
    const services = await Services.find({
      _id: { $in: event.servicesIds },
      tenantId: event?.tenantId,
    })
      .select('title')
      .lean()
    servicesTitle = services
      .map((item) => item?.title)
      .filter(Boolean)
      .join(', ')
  }

  // Определяем иконки статуса оплаты и передачи для заголовка
  let statusIconsPrefix = ''
  if (syncSettings.showStatusIcons && event?._id) {
    await dbConnect()
    const statusTransactions = await Transactions.find({
      tenantId: event.tenantId,
      ...transactionEventFilter(event._id),
    })
      .select('eventId allocations amount type category')
      .lean()
    statusIconsPrefix = buildGoogleCalendarStatusIconsPrefix(
      event,
      transactionsForEvent(statusTransactions, event._id)
    )
  }

  const buildCalendarTitle = () => {
    const eventTitle =
      typeof event?.title === 'string' ? event.title.trim() : ''
    const titleMode = syncSettings.titleMode || 'eventType_services'
    const modes = {
      eventType_services: [eventTypeTitle, servicesTitle],
      services_eventType: [servicesTitle, eventTypeTitle],
      eventType: [eventTypeTitle],
      services: [servicesTitle],
      eventTitle: [eventTitle],
      client_eventType: [clientName, eventTypeTitle],
    }
    const titleParts = modes[titleMode] ?? modes.eventType_services
    const title = titleParts.filter(Boolean).join(' • ')
    if (title) return title
    return (
      [eventTypeTitle, servicesTitle, eventTitle, clientName]
        .filter(Boolean)
        .join(' • ') || workItemTerms.labelCapitalized
    )
  }
  const calendarTitle = buildCalendarTitle()

  const reminders = settings?.reminders ?? {}
  const statusColors = settings?.statusColors ?? {}
  const calendarReminders = reminders.useDefault
    ? { useDefault: true }
    : { useDefault: false, overrides: reminders.overrides ?? [] }
  const calendarColorId =
    statusColors?.[event?.status] || statusColors?.active || undefined

  const isCanceled = event.status === 'canceled'
  const isTransferred = Boolean(event?.isTransferred)
  const eventReminders = isCanceled
    ? { useDefault: false, overrides: [] }
    : calendarReminders
  const statusPrefix = isCanceled
    ? '[ОТМЕНЕНО] '
    : isTransferred
      ? '[ПЕРЕДАНО] '
      : event.status === 'draft'
        ? '[ЗАЯВКА] '
        : ''
  const calendarEvent = {
    summary: `${statusIconsPrefix}${statusPrefix}${calendarTitle}`,
    description: [
      sanitizeToPlainText(
        preparedText
          .replaceAll('<p><br></p>', '\n')
          .replaceAll('</blockquote>', '\n</blockquote>')
          // .replaceAll('<ul>', '\n<ul>')
          // .replaceAll('<ol>', '\n<ol>')
          .replaceAll('<li>', '\u{2764} <li>')
          .replaceAll('</li>', '\n</li>')
          .replaceAll('</p>', '\n</p>')
          .replaceAll('<br>', '\n')
          .replaceAll('&nbsp;', ' ')
          .trim('\n')
      ),
      syncSettings.showEventLink
        ? `Ссылка на ${workItemTerms.accusative}:\n${getCanonicalBaseUrl(process.env.DOMAIN) + '/event/' + event._id}`
        : '',
    ]
      .filter(Boolean)
      .join('\n\n'),
    start: {
      dateTime: startDateTime,
      timeZone,
    },
    end: {
      dateTime: endDateTime,
      timeZone,
    },
    location: calendarLocation,
    attendees: [],
    reminders: eventReminders,
    colorId: calendarColorId,
    // visibility: event.showOnSite ? 'default' : 'private',
  }

  const eventLink = `${getCanonicalBaseUrl(process.env.DOMAIN) + '/event/' + event._id}`
  const eventDateLabel = isValidDateValue(startDate)
    ? startDate.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      })
    : 'не указана'
  const clientBlock =
    syncSettings.showClient && clientName
      ? `Клиент: ${clientName}${
          clientContactLines.length ? `\n${clientContactLines.join('\n')}` : ''
        }`
      : ''
  const colleagueBlock =
    syncSettings.showColleague && isTransferred
      ? `Передано: ${colleagueName || 'Контакт не указан'}${
          colleagueContactLines.length
            ? `\n${colleagueContactLines.join('\n')}`
            : ''
        }`
      : ''
  const additionalBaseDescriptionLines = [
    `Доп. событие по ${workItemTerms.dative}`,
    `${workItemTerms.labelCapitalized}: ${calendarTitle}`,
    `Дата ${workItemTerms.genitive}: ${eventDateLabel}`,
    `Статус: ${
      event.status === 'draft'
        ? 'Заявка'
        : event.status === 'canceled'
          ? 'Отменено'
          : event.status === 'closed'
            ? 'Закрыто'
            : workItemTerms.labelCapitalized
    }`,
    clientBlock,
    colleagueBlock,
    syncSettings.showEventLink ? `Ссылка на ${workItemTerms.accusative}:\n${eventLink}` : '',
  ].filter(Boolean)

  let updatedCalendarEvent
  if (!event.googleCalendarId) {
    console.log('Создаем новое событие в календаре')
    const createdCalendarEvent = await calendarInsert(calendarEvent)
    event.googleCalendarId = createdCalendarEvent?.data?.id ?? null

    await dbConnect()
    const saved = await Events.updateOne(
      { ...eventFilter, googleCalendarId: { $in: [null, '', event.googleCalendarId] } },
      {
        googleCalendarId: createdCalendarEvent.data.id,
        googleCalendarCalendarId: effectiveCalendarId,
      }
    )
    if (!saved.matchedCount) throw Error('Calendar work link changed')
    updatedCalendarEvent = createdCalendarEvent
  } else {
    console.log('Обновляем событие в календаре')
    updatedCalendarEvent = await calendarUpdate(
      event.googleCalendarId ?? undefined,
      calendarEvent
    )
  }

  if (tasksBeta) {
    await syncBetaTasks()
    return updatedCalendarEvent
  }
  await removeSupersededTasks()

  const setTaskGoogleId = async (item, previousId) => {
    if (!item._id) throw Error('Calendar task ID required')
    const saved = await Events.updateOne({
      ...eventFilter,
      additionalEvents: { $elemMatch: { _id: item._id, googleCalendarEventId: { $in: [previousId || null, item.googleCalendarEventId, ...(previousId ? [] : [''])] } } },
    }, { $set: { 'additionalEvents.$.googleCalendarEventId': item.googleCalendarEventId } })
    if (!saved.matchedCount) throw Error('Calendar task link changed')
  }
  for (const item of normalizedAdditionalEvents) {
    if (item.googleSyncMode === 'task' || item.googleSyncMode === 'none') {
      continue
    }
    const hasContent = Boolean(item.title || item.description || item.date)
    if (!hasContent) continue

    if (item.done) {
      if (item.googleCalendarEventId) {
        await calendarDelete(item.googleCalendarEventId)
        const previousId = item.googleCalendarEventId
        item.googleCalendarEventId = ''
        await setTaskGoogleId(item, previousId)
      }
      continue
    }

    if (!item.date) {
      if (item.googleCalendarEventId) {
        await calendarDelete(item.googleCalendarEventId)
        const previousId = item.googleCalendarEventId
        item.googleCalendarEventId = ''
        await setTaskGoogleId(item, previousId)
      }
      continue
    }

    const startValue = formatDateTimeInZone(item.date, timeZone)
    const endValue = formatDateTimeInZone(
      new Date(item.date.getTime() + 30 * 60 * 1000),
      timeZone
    )
    if (!startValue || !endValue) {
      continue
    }

    const detailsLines = []
    if (item.description) detailsLines.push(`Описание:\n${item.description}`)
    const additionalEventDescription = [
      ...additionalBaseDescriptionLines,
      ...detailsLines,
    ].join('\n\n')
    const additionalCalendarEvent = {
      summary: `${item.done ? '✓ ' : ''}${item.title || 'Доп. событие'}`,
      description: additionalEventDescription,
      start: {
        dateTime: startValue,
        timeZone,
      },
      end: {
        dateTime: endValue,
        timeZone,
      },
      reminders: item.done
        ? { useDefault: false, overrides: [] }
        : calendarReminders,
    }

    if (!item._id) throw Error('Calendar task ID required')
    const previousId = item.googleCalendarEventId
    if (previousId) {
      try {
        await calendarUpdate(
          item.googleCalendarEventId,
          additionalCalendarEvent, item._id
        )
      } catch (error) {
        if (error?.code === 404) {
          const created = await calendarInsert(additionalCalendarEvent, item._id)
          item.googleCalendarEventId = created?.data?.id || ''
        } else {
          throw error
        }
      }
    } else {
      const created = await calendarInsert(additionalCalendarEvent, item._id)
      item.googleCalendarEventId = created?.data?.id || ''
    }

    if (previousId !== item.googleCalendarEventId) await setTaskGoogleId(item, previousId)
  }

  if (!event.googleCalendarCalendarId) await Events.updateOne(
    { ...eventFilter, googleCalendarCalendarId: { $in: ['', null] } },
    { $set: { googleCalendarCalendarId: effectiveCalendarId } }
  )

  return updatedCalendarEvent
}

export {
  addBlankEventToCalendar,
  deleteEventFromCalendar,
  deleteRelatedEventsFromCalendar,
  updateEventInCalendar,
}

export default async function handler(Schema, req, res, params = null) {
  const { query, method } = req
  const body = await req.json()
  // console.log('req :>> ', req)
  // console.log('res.params :>> ', res.params)

  const id = query?.id || res.params?.id

  await dbConnect()

  let data
  console.log('CRUD', { Schema, method, params, id, body, query })

  switch (method) {
    case 'GET':
      try {
        if (id) {
          data = await Schema.findById(id).select({ password: 0 })
          if (!data) {
            return NextResponse.json({ success: false }, { status: 400 })
          }
          return NextResponse.json({ success: true }, { status: 200 })
        } else if (Object.keys(query).length > 0) {
          const preparedQuery = { ...query }
          for (const [key, value] of Object.entries(preparedQuery)) {
            if (isJson(value)) preparedQuery[key] = JSON.parse(value)
          }
          if (preparedQuery['data._id'])
            preparedQuery['data._id'] = new mongoose.Types.ObjectId(
              preparedQuery['data._id']
            )
          data = await Schema.find(preparedQuery).select({ password: 0 })
          if (!data) {
            return NextResponse.json({ success: false }, { status: 400 })
          }
          return NextResponse.json({ success: true }, { status: 200 })
        } else if (params) {
          data = await Schema.find(params).select({ password: 0 })
          if (!data) {
            return NextResponse.json({ success: false }, { status: 400 })
          }
          return NextResponse.json({ success: true, data }, { status: 200 })
        } else {
          data = await Schema.find().select({ password: 0 })
          return NextResponse.json({ success: true, data }, { status: 200 })
        }
      } catch (error) {
        console.log(error)
        return NextResponse.json({ success: false, error }, { status: 400 })
      }
      break
    case 'POST':
      try {
        if (id) {
          return NextResponse.json(
            { success: false, error: 'No need to set Id' },
            { status: 400 }
          )
        } else {
          const clearedBody = { ...body.data }
          delete clearedBody._id

          // Создаем пустой календарь и получаем его id
          if (Schema === Events) {
            clearedBody.googleCalendarId = await addBlankEventToCalendar(
              clearedBody?.tenantId
            )
          }

          data = await Schema.create(clearedBody)
          if (!data) {
            return NextResponse.json({ success: false }, { status: 400 })
          }
          const jsonData = data.toJSON()

          if (Schema === Events) {
            // Вносим данные в календарь так как теперь мы имеем id мероприятия
            const calendarEvent = updateEventInCalendar(jsonData, req)
          }

          await Histories.create({
            schema: Schema.collection.collectionName,
            action: 'add',
            data: jsonData,
            userId: body.userId,
          })

          return NextResponse.json(
            { success: true, data: jsonData },
            { status: 201 }
          )
        }
      } catch (error) {
        console.log(error)
        return NextResponse.json({ success: false, error }, { status: 400 })
      }
      break
    case 'PUT':
      try {
        if (id) {
          const oldData = await Schema.findById(id).lean()
          if (!oldData) {
            return NextResponse.json({ success: false }, { status: 400 })
          }

          data = await Schema.findByIdAndUpdate(id, body.data, {
            returnDocument: 'after',
            runValidators: true,
          }).lean()

          if (!data) {
            return NextResponse.json({ success: false }, { status: 400 })
          }

          if (Schema === Events) {
            const calendarEvent = updateEventInCalendar(data, req)
          }

          const difference = compareObjectsWithDif(oldData, data)
          difference._id = new mongoose.Types.ObjectId(id)

          await Histories.create({
            schema: Schema.collection.collectionName,
            action: 'update',
            data: difference,
            userId: body.userId,
            difference: true,
          })

          return NextResponse.json({ success: true, data }, { status: 200 })
        } else {
          return NextResponse.json(
            { success: false, error: 'No Id' },
            { status: 400 }
          )
        }
      } catch (error) {
        console.log(error)
        return NextResponse.json({ success: false }, { status: 400 })
      }
      break
    case 'DELETE':
      try {
        if (params) {
          data = await Schema.deleteMany(params)
          if (!data) {
            return NextResponse.json({ success: false }, { status: 400 })
          }
          await Histories.create({
            schema: Schema.collection.collectionName,
            action: 'delete',
            data,
            userId: body.userId,
          })
          return res?.status(200).json({ success: true, data })
        } else if (id) {
          const existingData = await Schema.findById(id)
          if (!existingData) {
            return NextResponse.json({ success: false }, { status: 400 })
          }
          data = await Schema.deleteOne({
            _id: id,
          })
          if (!data) {
            return NextResponse.json({ success: false }, { status: 400 })
          }

          if (Schema === Events) {
            deleteEventFromCalendar(existingData.googleCalendarId)
          }

          await Histories.create({
            schema: Schema.collection.collectionName,
            action: 'delete',
            data,
            userId: body.userId,
          })
          return NextResponse.json({ success: true }, { status: 200 })
        } else if (body?.params) {
          data = await Schema.deleteMany({
            _id: { $in: body.params },
          })
          if (!data) {
            return NextResponse.json({ success: false }, { status: 400 })
          }
          await Histories.create({
            schema: Schema.collection.collectionName,
            action: 'delete',
            data,
            userId: body.userId,
          })
          return NextResponse.json({ success: true }, { status: 200 })
        } else {
          return NextResponse.json({ success: false }, { status: 400 })
        }
      } catch (error) {
        console.log(error)
        return NextResponse.json({ success: false, error }, { status: 400 })
      }
      break
    default:
      return NextResponse.json({ success: false }, { status: 400 })
      break
  }
}
