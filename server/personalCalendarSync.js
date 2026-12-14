import { createHash, randomUUID } from 'node:crypto'
import { after } from 'next/server'
import PersonalItems from '@models/PersonalItems'
import Users from '@models/Users'
import dbConnect from '@server/dbConnect'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { googleImportUserFilter } from '@server/googleImportContext'
import { googleCalendarConnectionKey, markGoogleCalendarResource } from '@server/googleCalendarStableInsert.mjs'
import { getUserCalendarClient, getUserCalendarId, normalizeCalendarSettings } from '@server/googleUserCalendarClient'

const hash = (value) => createHash('sha256').update(value).digest('hex')
const retryDelays = [15_000, 60_000, 300_000]
const technicalWrite = { timestamps: false }
const statusCode = (error) => Number(error?.response?.status ?? error?.code)
const ownerFilter = ({ tenantId, ownerUserId }) => ({ tenantId, ownerUserId })
const itemFilter = (item) => ({ ...ownerFilter(item), _id: item._id })
const eligible = (item) => !item.deletedAt && item.status === 'open' && Boolean(item.startAt)
class ObsoleteJob extends Error {}
class InvalidLink extends Error {}
class AwaitingInsert extends Error {}

const getAccount = ({ ownerUserId, tenantId }) => Users.findOne({
  ...googleImportUserFilter(ownerUserId, tenantId),
  'googleCalendar.syncPersonalItems': true,
  'googleCalendar.enabled': true,
}).select('googleCalendar').lean()

const connection = (user) => {
  if (!user?._id) return null
  const settings = normalizeCalendarSettings(user)
  if (!settings.enabled || !settings.syncPersonalItems || !settings.refreshToken) return null
  const calendarId = getUserCalendarId(user)
  return {
    calendarId,
    key: googleCalendarConnectionKey(user, settings, calendarId),
    // Google also lists the "primary" calendar under its explicit ID. Selecting
    // it again in the picker must reuse the link made before selection.
    destination: hash(settings.calendarIsPrimary ? 'primary' : calendarId),
  }
}

const makeJob = ({ key }) => ({
  generation: randomUUID(), connectionKey: key, nextAttemptAt: new Date(), attempts: 0,
})

// Build the job before the CAS write so even a process restart after commit
// cannot lose a new item, date removal or deletion.
const needsSync = (item, previous) =>
  eligible(item) || Boolean(previous?.startAt || Object.keys(previous?.calendarLinks || {}).length)

export const personalCalendarJob = async (scope, item, previous) => {
  if (!needsSync(item, previous)) return null
  const target = connection(await getAccount(scope))
  return target ? makeJob(target) : null
}

export const getPersonalCalendarCounts = async ({ tenantId, ownerUserId, user }) => {
  const target = connection(user)
  if (!target) return { pending: 0, failed: 0 }
  const filter = { tenantId, ownerUserId, 'calendarJob.connectionKey': target.key }
  const [pending, failed] = await Promise.all([
    PersonalItems.countDocuments({ ...filter, 'calendarJob.nextAttemptAt': { $ne: null } }),
    PersonalItems.countDocuments({ ...filter, 'calendarJob.failed': true }),
  ])
  return { pending, failed }
}

export const queuePersonalCalendarBackfill = async ({ tenantId, ownerUserId, user }) => {
  const target = connection(user)
  if (!target || String(user._id) !== String(ownerUserId)) return
  const scope = { tenantId, ownerUserId }
  const result = await PersonalItems.updateMany({
    ...scope,
    $or: [
      { deletedAt: null, status: 'open', startAt: { $ne: null } },
      { [`calendarLinks.${target.destination}`]: { $exists: true } },
    ],
  }, { $set: { calendarJob: makeJob(target) } }, technicalWrite)
  if (result.matchedCount) schedulePersonalCalendarSync(scope)
}

const resourceFor = (item, key) => {
  const start = item.startAt
  const end = item.endAt || new Date(start.getTime() + 30 * 60_000)
  const minutes = item.remindAt && Math.round((start - item.remindAt) / 60_000)
  const overrides = Number.isInteger(minutes) && minutes >= 0 && minutes <= 40320
    ? [{ method: 'popup', minutes }] : []
  return markGoogleCalendarResource({
    summary: `${item.kind === 'task' ? 'Задача' : 'Событие'}: ${item.title}`,
    visibility: 'private',
    start: { dateTime: start.toISOString(), timeZone: item.timeZone },
    end: { dateTime: end.toISOString(), timeZone: item.timeZone },
    reminders: { useDefault: false, overrides },
    extendedProperties: { private: { vedeloSource: 'personalItem' } },
  }, key)
}

// A stable, reserved ID survives a timeout after insert. A deleted Google
// event may leave a cancelled stub, so reopening needs a fresh reservation.
const writeCalendarItem = async ({ item, target, events, options, guard, beforeWrite }) => {
  const { calendarId, destination } = target
  const linkField = `calendarLinks.${destination}`
  let key = item.calendarLinks?.[destination]
  let remote
  if (key) {
    try {
      remote = (await events.get({ calendarId, eventId: key }, options)).data
    } catch (error) {
      if (![404, 410].includes(statusCode(error))) throw error
      // An earlier insert can still reach Google after its HTTP timeout.
      // Keep the reservation until a second check confirms the absence.
      if (statusCode(error) === 404 && !eligible(item) && !item.calendarJob.attempts) {
        throw new AwaitingInsert()
      }
      if (statusCode(error) === 410) key = null
    }
    if (remote?.status === 'cancelled') {
      remote = null
      key = null
    }
    const marker = remote?.extendedProperties?.private
    if (remote && (remote.id !== key || marker?.vedeloKey !== key || marker?.vedeloSource !== 'personalItem')) {
      throw new InvalidLink()
    }
  }

  if (!eligible(item)) {
    if (remote) {
      await beforeWrite()
      try {
        await events.delete({ calendarId, eventId: key }, options)
      } catch (error) {
        if (![404, 410].includes(statusCode(error))) throw error
      }
    }
    return { [linkField]: 1 }
  }

  if (!key) {
    key = 'vedelopi' + hash(randomUUID())
    const reserved = await PersonalItems.updateOne(guard, { $set: { [linkField]: key } }, technicalWrite)
    if (!reserved.matchedCount) throw new ObsoleteJob()
  }
  const resource = resourceFor(item, key)
  await beforeWrite()
  if (remote) {
    await events.patch({ calendarId, eventId: key, resource }, options)
  } else {
    await events.insert({ calendarId, resource: { ...resource, id: key } }, options)
  }
  return {}
}

const due = (now) => ({
  'calendarJob.nextAttemptAt': { $lte: now },
  $or: [{ calendarLeaseUntil: null }, { calendarLeaseUntil: { $lte: now } }],
})

export const runPersonalCalendarSync = async (scope) => {
  const now = new Date()
  const lease = randomUUID()
  const item = await PersonalItems.findOneAndUpdate(
    { ...itemFilter(scope), ...due(now) },
    { $set: { calendarLease: lease, calendarLeaseUntil: new Date(now.getTime() + 60_000) } },
    { returnDocument: 'after', timestamps: false }
  ).select('+calendarJob +calendarLinks').lean()
  if (!item) return 'busy'

  const job = item.calendarJob
  const leased = { ...itemFilter(item), calendarLease: lease }
  const guard = { ...leased, syncVersion: item.syncVersion, 'calendarJob.generation': job.generation }
  const options = { timeout: 8000, retry: false, signal: AbortSignal.timeout(35_000) }
  const readAccount = async () => {
    const user = await getAccount(item)
    const target = connection(user)
    if (target?.key !== job.connectionKey || !(await getUserTariffAccess(item.ownerUserId))?.allowCalendarSync) {
      throw new ObsoleteJob()
    }
    return { user, target }
  }
  const beforeWrite = async () => {
    await readAccount()
    if (!await PersonalItems.exists({ ...guard, calendarLeaseUntil: { $gt: new Date() } })) {
      throw new ObsoleteJob()
    }
    options.signal.throwIfAborted()
  }

  try {
    const { user, target } = await readAccount()
    const calendar = getUserCalendarClient(user, options)
    if (!calendar) throw new InvalidLink()
    const unset = await writeCalendarItem({ item, target, events: calendar.events, options, guard, beforeWrite })
    const saved = await PersonalItems.updateOne(guard, { $unset: { calendarJob: 1, ...unset } }, technicalWrite)
    return saved.matchedCount ? 'synced' : 'obsolete'
  } catch (error) {
    if (error instanceof ObsoleteJob) {
      await PersonalItems.updateOne(guard, { $unset: { calendarJob: 1 } }, technicalWrite)
      return 'obsolete'
    }
    const code = statusCode(error)
    const transient = !(error instanceof InvalidLink) &&
      (!code || [408, 409, 429].includes(code) || code >= 500 ||
       ['rateLimitExceeded', 'userRateLimitExceeded'].includes(error?.response?.data?.error?.errors?.[0]?.reason))
    const delay = error instanceof AwaitingInsert ? 60_000 : transient && retryDelays[job.attempts]
    const update = delay ? {
      $set: { 'calendarJob.nextAttemptAt': new Date(Date.now() + delay) },
      $inc: { 'calendarJob.attempts': 1 },
    } : {
      $set: { 'calendarJob.failed': true },
      $unset: { 'calendarJob.nextAttemptAt': 1 },
    }
    const saved = await PersonalItems.updateOne(guard, update, technicalWrite)
    return saved.matchedCount ? (delay ? 'retrying' : 'failed') : 'obsolete'
  } finally {
    await PersonalItems.updateOne(leased, { $unset: { calendarLease: 1, calendarLeaseUntil: 1 } }, technicalWrite)
  }
}

// The authenticated cron scans only due IDs. Every claim and every subsequent
// query is scoped to the tenant and owner stored with the original record.
export const runDuePersonalCalendarJobs = async (scope = {
  tenantId: { $ne: null }, ownerUserId: { $ne: null },
}) => {
  await dbConnect()
  const until = Date.now() + 25_000
  do {
    const items = await PersonalItems.find({ ...scope, ...due(new Date()) })
      .sort({ 'calendarJob.nextAttemptAt': 1 }).limit(3).select('_id tenantId ownerUserId').lean()
    if (!items.length) break
    const results = await Promise.allSettled(items.map(runPersonalCalendarSync))
    if (results.some((result) => result.status === 'rejected')) throw new Error('Calendar worker failed')
  } while (Date.now() < until)
}

export const schedulePersonalCalendarSync = (item, job, previous) => {
  const filter = item._id ? itemFilter(item) : ownerFilter(item)
  const recheck = item._id && !job
  if (recheck && !needsSync(item, previous)) return
  after(async () => {
    try {
      if (recheck) {
        // Opt-in and its bulk update may have landed between our initial
        // settings read and the item commit. Never replace a newer job.
        const target = connection(await getAccount(filter))
        if (!target) return
        await PersonalItems.updateOne(
          { ...filter, syncVersion: item.syncVersion, calendarJob: null },
          { $set: { calendarJob: makeJob(target) } },
          technicalWrite
        )
      }
      await runDuePersonalCalendarJobs(filter)
    } catch {
      console.error('Не удалось обработать очередь задач и событий Google Calendar')
    }
  })
}
