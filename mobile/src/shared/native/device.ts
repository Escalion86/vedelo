import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'
import { clearSharedDraft } from './shareDraft'
import { canUseCallerCoach, type CoachUser } from './callerCoach'

export type DeviceStatus = {
  roleAvailable: boolean; roleHeld: boolean; overlayAllowed: boolean; callerEnabled: boolean
  overlayEnabled: boolean; showWhileLocked: boolean; contactsAllowed: boolean; snapshotAvailable: boolean
  calendarWidgetTitles?: boolean
  upcomingWidgetTitles?: boolean
}
export type PhoneContact = { id: string; name: string; phones: string[] }
export type AppLockStatus = { generation: string | null; requiresAuthentication: boolean; visible: boolean }
export type AppUpdateInstallState = 'ready' | 'permission' | 'missing'
export type AppUpdateDownloadProgress = { versionCode: number; receivedBytes: number; totalBytes?: number }
type CallerCoachEvent = { generation: string; listenerId: string } & (
  | { action: 'read'; id: string; phone: string; script: string }
  | { action: 'detach' }
)
export const device = Platform.OS === 'android' ? requireOptionalNativeModule<{
  pushCapabilities(): Promise<{ googleAvailable: boolean; ruStoreConfigured: boolean; ruStoreAvailable: boolean }>
  ruStorePushToken(): Promise<string>
  activatePush(generation: string, provider: 'expo' | 'rustore'): boolean
  clearPush(): void
  addListener(name: 'pushTokenChanged' | 'appLockChanged', listener: () => void): { remove(): void }
  addListener(name: 'callerCoachPoll', listener: (event: CallerCoachEvent) => void): { remove(): void }
  isCallerCoachRequestCurrent?(id: string): boolean
  setCallerCoachAccess?(generation: string, allowed: boolean): void
  receiveCallerCoachTip?(id: string, state: string, tip: string, ttl: number): Promise<void>
  addListener(name: 'appUpdateDownloadProgress', listener: (progress: AppUpdateDownloadProgress) => void): { remove(): void }
  transcribeVoice?(uri: string): Promise<string>
  voiceChoice?(voice: string): string
  speakVoice?(text: string, voice: string): Promise<void>
  stopVoice?(): void
  voicePack?(pack: string, action: 'check' | 'install' | 'remove', token: string): Promise<boolean>
  downloadAppUpdate?(downloadUrl: string, versionCode: number): Promise<void>
  getAppUpdateInstallState?(versionCode: number): Promise<AppUpdateInstallState>
  requestAppUpdateInstallPermission?(): Promise<void>
  installAppUpdate?(versionCode: number): Promise<void>
  beginSession(identity: string): string
  clearSession(): void
  clearSessionPreservingShare?(): void
  readShare?(generation: string, id: string): Promise<string>
  exportSharedFile?(generation: string, id: string, fileId: string): Promise<string>
  releaseSharedFile?(fileId: string): Promise<void>
  discardShare?(generation: string, id: string): Promise<void>
  setAppLockState(generation: string, locked: boolean): boolean
  getAppLockStatus?(): AppLockStatus
  confirmAppAuthentication?(generation: string): boolean
  reserveProjectionRevision(generation: string): number
  publishProjection(generation: string, revision: number, json: string): Promise<boolean>
  getStatus(): Promise<DeviceStatus>
  setCalendarWidgetTitles?(generation: string, enabled: boolean): Promise<boolean>
  setUpcomingWidgetTitles?(generation: string, enabled: boolean): Promise<boolean>
  setPreference(name: 'callerEnabled' | 'overlayEnabled' | 'showWhileLocked' | 'appLocked' | 'biometricEnabled', enabled: boolean): Promise<void>
  requestCallerRole(): Promise<void>
  openOverlaySettings(): Promise<void>
  startCallerSetupStep?(step: 'role' | 'overlay' | 'notifications' | 'contacts'): Promise<void>
  lookupNumber(number: string): Promise<string>
  readContacts(): Promise<PhoneContact[]>
  saveContact(name: string, phone: string): Promise<void>
  locateTown(): Promise<{ town: string; region: string }>
  installShortcuts(): Promise<void>
}>('VedeloDevice') : null

let session: { identity: string; generation: string } | null = null
let epoch = 0
export const activateDeviceSession = async (user: CoachUser) => {
  if (!device) return
  const identity = JSON.stringify([user._id, user.tenantId || user._id])
  if (session?.identity === identity) {
    device.setCallerCoachAccess?.(session.generation, canUseCallerCoach(user))
    return
  }
  const ticket = ++epoch
  clearSharedDraft()
  session = null
  const generation = await device.beginSession(identity)
  if (ticket === epoch) {
    session = { identity, generation }
    device.setCallerCoachAccess?.(generation, canUseCallerCoach(user))
  }
}
export const clearDeviceSession = async (preserveAnonymousShare = false) => {
  clearSharedDraft()
  epoch++; session = null
  if (preserveAnonymousShare && device?.clearSessionPreservingShare) await device.clearSessionPreservingShare()
  else await device?.clearSession()
}
export const deviceSession = () => session
