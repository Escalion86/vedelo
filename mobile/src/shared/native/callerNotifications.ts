import { Linking, Platform } from 'react-native'
import { applicationId } from 'expo-application'
import * as Notifications from 'expo-notifications'

const callerChannelId = 'vedelo-caller'

export const readCallerNotifications = async () => {
  const [permission, channel] = await Promise.all([
    Notifications.getPermissionsAsync(),
    Notifications.getNotificationChannelAsync(callerChannelId),
  ])
  return {
    allowed: permission.status === 'granted',
    canRequest: Number(Platform.Version) >= 33 && !permission.granted && permission.canAskAgain,
    channel,
  }
}

export const ensureCallerNotificationChannel = (channel: Notifications.NotificationChannel | null) =>
  channel ? Promise.resolve(channel) : Notifications.setNotificationChannelAsync(callerChannelId, {
    name: 'Определитель звонков',
    importance: Notifications.AndroidImportance.HIGH,
  })

export const openCallerNotificationSettings = async (openChannel: boolean) => {
  if (!applicationId) return Linking.openSettings()
  const app = { key: 'android.provider.extra.APP_PACKAGE', value: applicationId }
  if (openChannel) {
    try {
      await Linking.sendIntent('android.settings.CHANNEL_NOTIFICATION_SETTINGS', [
        app,
        { key: 'android.provider.extra.CHANNEL_ID', value: callerChannelId },
      ])
      return
    } catch {
      // Some Android variants only expose the app-wide settings.
    }
  }
  try {
    await Linking.sendIntent('android.settings.APP_NOTIFICATION_SETTINGS', [app])
  } catch {
    await Linking.openSettings()
  }
}
