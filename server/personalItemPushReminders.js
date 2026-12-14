import PersonalItems from '@models/PersonalItems'
import SiteSettings from '@models/SiteSettings'
import Users from '@models/Users'
import { sendPushToTenant } from '@server/pushNotifications'
import { sendExpoPushToTenant } from '@server/expoPushNotifications'

const LEASE_MS = 5 * 60 * 1000

const sendReminder = async (candidate, now, due) => {
  const { _id, tenantId, ownerUserId: userId, reminderVersion, remindAt } = candidate
  if (!tenantId || !userId) return 'skipped'
  const owner = await Users.exists({
    _id: userId,
    tenantId: String(tenantId) === String(userId) ? { $in: [tenantId, null] } : tenantId,
    archive: { $ne: true },
  })
  if (!owner) return 'skipped'

  const scope = { _id, tenantId, ownerUserId: userId, reminderVersion, remindAt }
  const reminderLeaseUntil = new Date(now.getTime() + LEASE_MS)
  // Claim the current time/version atomically. An edit, completion or deletion
  // after the initial scan must not resurrect the previous reminder.
  const item = await PersonalItems.findOneAndUpdate(
    { ...due, ...scope },
    { $set: { reminderLeaseUntil } },
    { returnDocument: 'after', timestamps: false }
  ).select('title kind').lean()
  if (!item) return 'skipped'

  const key = `personal-${item.kind}-${_id}-${reminderVersion}`
  const payload = {
    title: item.kind === 'event' ? 'Событие' : 'Задача',
    body: item.title,
    tag: key,
    ttl: 3600,
    data: { type: 'personal_item_reminder', url: `/cabinet/tasks?personalItemId=${_id}` },
  }
  // A browser profile can be shared. Leave the details behind the cabinet's
  // access check. The Android receiver separately enforces its privacy setting.
  const channels = await Promise.allSettled([
    sendPushToTenant({
      tenantId,
      userId,
      payload: { ...payload, body: 'Откройте Ведело, чтобы посмотреть напоминание.' },
      source: 'personal_reminder',
    }),
    sendExpoPushToTenant({ tenantId, userId, payload, messageId: key }),
  ])
  // Once any channel accepts the reminder, don't notify those devices twice.
  // If none did, a subsequent cron invocation can retry after the lease.
  if (!channels.some(result => result.status === 'fulfilled' && result.value.sent > 0)) {
    return 'pending'
  }
  await PersonalItems.updateOne(
    { ...scope, reminderLeaseUntil, deletedAt: null },
    { $set: { reminderSentAt: now, reminderLeaseUntil: null } },
    { timestamps: false }
  )
  return 'sent'
}

export async function sendPersonalItemPushReminders({ now = new Date() } = {}) {
  const stats = { sent: 0, pending: 0, skipped: 0, failed: 0 }
  // Explicit personal reminders are independent of the daily team summary.
  const tenants = await SiteSettings.distinct('tenantId', {
    tenantId: { $ne: null },
    'custom.publicLeadPushEnabled': true,
  })
  if (!tenants.length) return stats
  const due = {
    deletedAt: null,
    status: 'open',
    reminderSentAt: null,
    $or: [{ reminderLeaseUntil: null }, { reminderLeaseUntil: { $lte: now } }],
  }
  const queue = PersonalItems.find({
    ...due,
    tenantId: { $in: tenants },
    remindAt: { $ne: null, $lte: now },
  }).select('tenantId ownerUserId remindAt reminderVersion').lean().cursor()
  await queue.eachAsync(async candidate => {
    try {
      const outcome = await sendReminder(candidate, now, due)
      stats[outcome] += 1
    } catch {
      stats.failed += 1
    }
  }, { parallel: 5 })
  return stats
}
