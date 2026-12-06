import { PermissionsAndroid } from 'react-native'
import * as Notifications from 'expo-notifications'
import { ensureCallerNotificationChannel, readCallerNotifications } from './callerNotifications'
import type { device as nativeDevice } from './device'

export type CallerSetupStep = 'role' | 'contacts' | 'notifications' | 'overlay'

export type CallerSetupResult =
  | { status: 'unavailable' | 'role-declined' }
  | { status: 'finished'; contactsAllowed: boolean; notificationsAllowed: boolean; overlayEnabled: boolean }

type CallerSetupDevice = Pick<NonNullable<typeof nativeDevice>, 'getStatus' | 'setPreference' | 'startCallerSetupStep'>

export const runCallerSetup = async (
  device: CallerSetupDevice,
  options: { contacts: boolean; overlay: boolean },
  onStep: (step: CallerSetupStep) => void,
  signal: AbortSignal,
): Promise<CallerSetupResult> => {
  if (!device.startCallerSetupStep) throw new Error('Caller setup requires the native Android module')

  const checkActive = () => {
    if (signal.aborted) throw new Error('Caller setup cancelled')
  }
  const advance = (step: CallerSetupStep) => {
    checkActive()
    onStep(step)
    checkActive()
  }

  checkActive()
  let status = await device.getStatus()
  checkActive()
  if (!status.roleAvailable) return { status: 'unavailable' }
  if (!status.roleHeld) {
    advance('role')
    await device.startCallerSetupStep('role')
    checkActive()
    status = await device.getStatus()
    checkActive()
    if (!status.roleHeld) return { status: 'role-declined' }
  }

  if (!status.callerEnabled) {
    await device.setPreference('callerEnabled', true)
    checkActive()
  }
  if (options.contacts && !status.contactsAllowed) {
    advance('contacts')
    await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CONTACTS)
    checkActive()
  }

  const notifications = await readCallerNotifications()
  checkActive()
  if (!notifications.allowed) {
    advance('notifications')
    if (notifications.canRequest) {
      await ensureCallerNotificationChannel(notifications.channel)
      checkActive()
      await Notifications.requestPermissionsAsync()
    } else {
      await device.startCallerSetupStep('notifications')
    }
    checkActive()
  }

  if (options.overlay) {
    status = await device.getStatus()
    checkActive()
    if (!status.overlayAllowed) {
      advance('overlay')
      await device.startCallerSetupStep('overlay')
      checkActive()
      status = await device.getStatus()
      checkActive()
    }
    if (status.overlayAllowed && !status.overlayEnabled) {
      await device.setPreference('overlayEnabled', true)
      checkActive()
    }
  }

  const [finishedStatus, finishedNotifications] = await Promise.all([device.getStatus(), readCallerNotifications()])
  checkActive()
  return {
    status: 'finished',
    contactsAllowed: finishedStatus.contactsAllowed,
    notificationsAllowed: finishedNotifications.allowed && finishedNotifications.channel?.importance !== Notifications.AndroidImportance.NONE,
    overlayEnabled: finishedStatus.overlayAllowed && finishedStatus.overlayEnabled,
  }
}
