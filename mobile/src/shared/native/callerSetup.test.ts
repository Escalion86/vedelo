import { PermissionsAndroid } from 'react-native'
import * as Notifications from 'expo-notifications'
import { ensureCallerNotificationChannel, readCallerNotifications } from './callerNotifications'
import { runCallerSetup, type CallerSetupStep } from './callerSetup'
import type { DeviceStatus } from './device'

jest.mock('expo-notifications', () => ({
  AndroidImportance: { NONE: 0, HIGH: 4 },
  requestPermissionsAsync: jest.fn(),
}))

jest.mock('./callerNotifications', () => ({
  ensureCallerNotificationChannel: jest.fn(),
  readCallerNotifications: jest.fn(),
}))

const options = { contacts: true, overlay: true }
const requestNotifications = jest.mocked(Notifications.requestPermissionsAsync)
const readNotifications = jest.mocked(readCallerNotifications)
const ensureChannel = jest.mocked(ensureCallerNotificationChannel)

const channel = (importance: Notifications.AndroidImportance) => ({
  id: 'vedelo-caller', name: 'Определитель звонков', importance,
}) as Notifications.NotificationChannel

const notificationStatus = (allowed: boolean, canRequest: boolean, importance?: Notifications.AndroidImportance) => ({
  allowed, canRequest, channel: importance === undefined ? null : channel(importance),
})

const createDevice = (overrides: Partial<DeviceStatus> = {}) => {
  const current: DeviceStatus = {
    roleAvailable: true, roleHeld: false, overlayAllowed: false, callerEnabled: false,
    overlayEnabled: false, showWhileLocked: false, contactsAllowed: false, snapshotAvailable: false,
    ...overrides,
  }
  const device = {
    getStatus: jest.fn(async () => ({ ...current })),
    setPreference: jest.fn(async (name: string, enabled: boolean) => {
      if (name === 'callerEnabled' || name === 'overlayEnabled') current[name] = enabled
    }),
    startCallerSetupStep: jest.fn(async (_step: CallerSetupStep) => {}),
  }
  return { current, device }
}

beforeEach(() => {
  jest.resetAllMocks()
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.DENIED)
  ensureChannel.mockResolvedValue(channel(Notifications.AndroidImportance.HIGH))
  readNotifications.mockResolvedValue(notificationStatus(true, true, Notifications.AndroidImportance.HIGH))
})

afterEach(() => jest.restoreAllMocks())

it('waits for the role and walks through the chosen settings in order', async () => {
  const { current, device } = createDevice()
  const order: string[] = []
  let completeRole!: () => void
  let roleOpened!: () => void
  const roleOpening = new Promise<void>((resolve) => { roleOpened = resolve })
  const roleResult = new Promise<void>((resolve) => { completeRole = resolve })
  device.startCallerSetupStep.mockImplementation(async (step) => {
    if (step === 'role') {
      roleOpened()
      await roleResult
      current.roleHeld = true
    }
    if (step === 'overlay') current.overlayAllowed = true
  })
  jest.mocked(PermissionsAndroid.request).mockImplementation(async () => {
    current.contactsAllowed = true
    return PermissionsAndroid.RESULTS.GRANTED
  })
  readNotifications.mockResolvedValueOnce(notificationStatus(false, true))
  requestNotifications.mockImplementation(async () => {
    expect(ensureChannel).toHaveBeenCalledWith(null)
    return { status: 'granted' } as Awaited<ReturnType<typeof Notifications.requestPermissionsAsync>>
  })

  const completion = runCallerSetup(device, options, (step) => order.push(step), new AbortController().signal)
  await roleOpening
  expect(order).toEqual(['role'])
  expect(PermissionsAndroid.request).not.toHaveBeenCalled()
  expect(device.setPreference).not.toHaveBeenCalled()
  completeRole()

  await expect(completion).resolves.toEqual({ status: 'finished', contactsAllowed: true, notificationsAllowed: true, overlayEnabled: true })
  expect(order).toEqual(['role', 'contacts', 'notifications', 'overlay'])
  expect(PermissionsAndroid.request).toHaveBeenCalledWith(PermissionsAndroid.PERMISSIONS.READ_CONTACTS)
  expect(device.startCallerSetupStep.mock.calls).toEqual([['role'], ['overlay']])
  expect(device.setPreference.mock.calls).toEqual([['callerEnabled', true], ['overlayEnabled', true]])
})

it('skips granted permissions and leaves a blocked notification channel untouched', async () => {
  const { device } = createDevice({ roleHeld: true, callerEnabled: true, contactsAllowed: true, overlayAllowed: true, overlayEnabled: true })
  readNotifications.mockResolvedValue(notificationStatus(true, true, Notifications.AndroidImportance.NONE))
  const advance = jest.fn()

  await expect(runCallerSetup(device, options, advance, new AbortController().signal)).resolves.toEqual({
    status: 'finished', contactsAllowed: true, notificationsAllowed: false, overlayEnabled: true,
  })
  expect(advance).not.toHaveBeenCalled()
  expect(device.startCallerSetupStep).not.toHaveBeenCalled()
  expect(device.setPreference).not.toHaveBeenCalled()
  expect(ensureChannel).not.toHaveBeenCalled()
  expect(requestNotifications).not.toHaveBeenCalled()
})

it.each([[false, 'unavailable'], [true, 'role-declined']] as const)(
  'stops before other permissions if the role cannot be selected (%s)', async (roleAvailable, result) => {
    const { device } = createDevice({ roleAvailable })
    await expect(runCallerSetup(device, options, jest.fn(), new AbortController().signal)).resolves.toEqual({ status: result })
    expect(device.startCallerSetupStep.mock.calls).toEqual(roleAvailable ? [['role']] : [])
    expect(device.setPreference).not.toHaveBeenCalled()
    expect(PermissionsAndroid.request).not.toHaveBeenCalled()
    expect(readNotifications).not.toHaveBeenCalled()
  },
)

it('opens general notification settings when Android cannot prompt and skips unselected access', async () => {
  const { device } = createDevice({ roleHeld: true })
  readNotifications.mockResolvedValueOnce(notificationStatus(false, false))

  await expect(runCallerSetup(device, { contacts: false, overlay: false }, jest.fn(), new AbortController().signal)).resolves.toEqual({
    status: 'finished', contactsAllowed: false, notificationsAllowed: true, overlayEnabled: false,
  })
  expect(device.startCallerSetupStep.mock.calls).toEqual([['notifications']])
  expect(device.setPreference.mock.calls).toEqual([['callerEnabled', true]])
  expect(PermissionsAndroid.request).not.toHaveBeenCalled()
  expect(requestNotifications).not.toHaveBeenCalled()
})

it('continues after optional refusals without re-requesting or enabling the denied permissions', async () => {
  const { device } = createDevice({ roleHeld: true, callerEnabled: true })
  readNotifications.mockResolvedValue(notificationStatus(false, true))
  const advance = jest.fn()

  await expect(runCallerSetup(device, options, advance, new AbortController().signal)).resolves.toEqual({
    status: 'finished', contactsAllowed: false, notificationsAllowed: false, overlayEnabled: false,
  })
  expect(advance.mock.calls).toEqual([['contacts'], ['notifications'], ['overlay']])
  expect(device.startCallerSetupStep.mock.calls).toEqual([['overlay']])
  expect(device.setPreference).not.toHaveBeenCalled()
  expect(requestNotifications).toHaveBeenCalledTimes(1)
})

it('does not open another permission or enable anything after cancellation during a system screen', async () => {
  const { current, device } = createDevice()
  const controller = new AbortController()
  device.startCallerSetupStep.mockImplementation(async () => {
    current.roleHeld = true
    controller.abort()
  })

  await expect(runCallerSetup(device, options, jest.fn(), controller.signal)).rejects.toThrow('Caller setup cancelled')
  expect(device.startCallerSetupStep.mock.calls).toEqual([['role']])
  expect(device.setPreference).not.toHaveBeenCalled()
  expect(PermissionsAndroid.request).not.toHaveBeenCalled()
  expect(readNotifications).not.toHaveBeenCalled()
})
