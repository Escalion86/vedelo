import Expo from 'expo-server-sdk'
import ExpoPushTokens from '@models/ExpoPushTokens'
import {
  buildPushTokenDeactivationFilter,
  normalizePushDeviceId,
  persistDevicePushToken,
} from './mobile/pushTokens.js'
import { getActiveExpoPushTokensFilter } from './pushSubscriptionState.mjs'
import { currentMobilePushSubscriptions, deactivateRegisteredMobilePush, migratedPushDevices, sendRegisteredMobilePush } from './mobilePushDelivery'

let expo = null

const getExpoClient = () => {
  if (!expo) {
    expo = new Expo.Expo()
  }
  return expo
}

const isExpoPushToken = (value) => {
  if (typeof value !== 'string') return false
  const trimmed = value.trim()
  return (
    trimmed.startsWith('ExponentPushToken[') ||
    trimmed.startsWith('ExpoPushToken[')
  )
}

const normalizePushToken = (value) => {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (isExpoPushToken(trimmed)) return trimmed
  return ''
}

const saveExpoPushToken = async ({
  tenantId,
  pushToken,
  deviceId = '',
  platform = '',
  appVersion = '',
}) => {
  const normalized = normalizePushToken(pushToken)
  if (!tenantId || !normalized) return null
  return persistDevicePushToken({
    model: ExpoPushTokens,
    tenantId,
    pushToken: normalized,
    deviceId,
    platform,
    appVersion,
  })
}

const deactivateExpoPushToken = async ({ tenantId, pushToken, deviceId }) => {
  const normalized = normalizePushToken(pushToken)
  if (!tenantId || !normalized) return 0
  const filter = buildPushTokenDeactivationFilter({
    tenantId,
    pushToken: normalized,
    deviceId,
  })
  if (!filter) return 0
  const result = await ExpoPushTokens.updateOne(filter, {
    $set: { isActive: false },
  })
  return Number(result?.modifiedCount || 0)
}

const deactivateExpoPushTokenByDevice = async ({ tenantId, deviceId }) => {
  const normalizedDeviceId = normalizePushDeviceId(deviceId)
  if (!tenantId || !normalizedDeviceId) return 0
  const result = await ExpoPushTokens.updateMany(
    { tenantId, deviceId: normalizedDeviceId, isActive: true },
    { $set: { isActive: false } }
  )
  return Number(result?.modifiedCount || 0)
}

const deactivateAllExpoPushTokens = async (tenantId) => {
  if (!tenantId) return 0
  const [result, current] = await Promise.all([
    ExpoPushTokens.updateMany(getActiveExpoPushTokensFilter(tenantId), { $set: { isActive: false } }),
    deactivateRegisteredMobilePush(tenantId),
  ])
  return Number(result?.modifiedCount || 0) + current
}

const countActiveExpoPushTokens = async (tenantId) => {
  if (!tenantId) return 0
  const [legacy, current] = await Promise.all([getActiveTokensForTenant(tenantId), currentMobilePushSubscriptions(tenantId)])
  return legacy.length + current.length
}

const getActiveTokensForTenant = async (tenantId) => {
  if (!tenantId) return []
  const migrated = await migratedPushDevices(tenantId)
  const docs = await ExpoPushTokens.find({ tenantId, isActive: true,
    pushToken: { $nin: migrated.map(row => row.pushToken) },
    deviceId: { $nin: migrated.map(row => row.deviceId).filter(Boolean) },
  }).select('pushToken').lean()
  return docs.map((d) => normalizePushToken(d?.pushToken)).filter(Boolean)
}

const sendLegacyExpoPushToTenant = async ({ tenantId, payload }) => {
  if (!tenantId || !payload || typeof payload !== 'object') {
    return { ok: false, sent: 0, failed: 0, invalid: 0 }
  }

  const tokens = await getActiveTokensForTenant(tenantId)
  if (tokens.length === 0) {
    return { ok: true, sent: 0, failed: 0, invalid: 0 }
  }

  const expoClient = getExpoClient()

  const messages = tokens.map((token) => ({
    to: token,
    sound: 'default',
    title: payload?.title || '',
    body: payload?.body || '',
    data: payload?.data || {},
    priority: payload?.priority || 'high',
    badge: payload?.badge,
    channelId: payload?.channelId || 'default',
    categoryId: payload?.categoryId,
  }))

  const chunks = expoClient.chunkPushNotifications(messages)
  let sent = 0
  let failed = 0
  const invalidTokens = []

  for (const chunk of chunks) {
    try {
      const receipts = await expoClient.sendPushNotificationsAsync(chunk)
      receipts.forEach((receipt, index) => {
        if (receipt.status === 'ok') {
          sent += 1
        } else if (receipt.status === 'error') {
          failed += 1
          const code = receipt.details?.error
          if (code === 'DeviceNotRegistered' || code === 'InvalidCredentials') {
            invalidTokens.push(chunk[index]?.to || '')
          }
        }
      })
    } catch (error) {
      failed += chunk.length
    }
  }

  // Deactivate invalid tokens
  if (invalidTokens.length > 0) {
    await ExpoPushTokens.updateMany(
      { tenantId, pushToken: { $in: invalidTokens } },
      { $set: { isActive: false } }
    )
  }

  // Update lastSentAt for active tokens
  if (sent > 0) {
    await ExpoPushTokens.updateMany(
      { tenantId, pushToken: { $in: tokens }, isActive: true },
      { $set: { lastSentAt: new Date() } }
    )
  }

  return {
    ok: true,
    sent,
    failed,
    invalidTokens,
    invalid: invalidTokens.length,
  }
}

// Historical export is retained for all existing callers. New installations use
// the session-bound registry; legacy APK subscriptions retain the original path.
const sendExpoPushToTenant = async ({ tenantId, userId, payload, messageId }) => {
  if (!tenantId || !payload || typeof payload !== 'object' ||
      (payload.data?.type === 'personal_item_reminder' && !userId)) {
    return { ok: false, sent: 0, failed: 0, invalid: 0 }
  }
  // Legacy Expo tokens identify an organization only, never a particular user.
  if (userId) {
    return sendRegisteredMobilePush({ tenantId, userId, payload, messageId, expoClient: getExpoClient() })
  }
  const [legacy, current] = await Promise.all([
    sendLegacyExpoPushToTenant({ tenantId, payload }),
    sendRegisteredMobilePush({ tenantId, payload, expoClient: getExpoClient() }),
  ])
  return { ok: legacy.ok || current.ok, sent: legacy.sent + current.sent, failed: legacy.failed + current.failed,
    invalid: legacy.invalid + current.invalid, invalidTokens: legacy.invalidTokens || [] }
}

export {
  isExpoPushToken,
  normalizePushToken,
  saveExpoPushToken,
  deactivateExpoPushToken,
  deactivateExpoPushTokenByDevice,
  deactivateAllExpoPushTokens,
  countActiveExpoPushTokens,
  getActiveTokensForTenant,
  sendExpoPushToTenant,
}
