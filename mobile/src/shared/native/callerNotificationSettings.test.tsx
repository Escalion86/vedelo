import { act, configure, fireEvent, render, waitFor } from '@testing-library/react-native'
import { AppState, Linking, PermissionsAndroid, Platform, type AppStateStatus } from 'react-native'
import * as Notifications from 'expo-notifications'
import * as SecureStore from 'expo-secure-store'
import AndroidSettingsScreen from '../../../app/native/settings'
import { defaultCallerScript, parseCallerScript } from './callerCoach'
import { subscribeCallerScript } from './callerScriptStore'

const mockUseAuth = jest.fn()
const mockGetStatus = jest.fn()
const mockSetPreference = jest.fn()
const mockSetCalendarWidgetTitles = jest.fn()
const mockSetUpcomingWidgetTitles = jest.fn()
const mockStartCallerSetupStep = jest.fn()
let mockSupportsSetup = false
let mockSupportsCalendarTitles = false
let mockSupportsUpcomingTitles = false
let onAppState: ((state: AppStateStatus) => void) | undefined

jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (effect: () => void) => jest.requireActual('react').useEffect(effect, [effect]),
}))
jest.mock('expo-application', () => ({ applicationId: 'ru.escalion.vedelo.dev' }))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null, Ionicons: () => null }))
jest.mock('react-native/Libraries/Components/Switch/Switch', () => ({
  __esModule: true,
  default: (props: object) => jest.requireActual('react').createElement('Switch', props),
}))
jest.mock('expo-notifications', () => ({
  AndroidImportance: { NONE: 0, HIGH: 4 },
  getPermissionsAsync: jest.fn(),
  requestPermissionsAsync: jest.fn(),
  getNotificationChannelAsync: jest.fn(),
  setNotificationChannelAsync: jest.fn(),
}))
jest.mock('./device', () => ({
  deviceSession: () => ({ generation: 'current-widget-session' }),
  device: {
    getStatus: (...args: unknown[]) => mockGetStatus(...args),
    setPreference: (...args: unknown[]) => mockSetPreference(...args),
    get startCallerSetupStep() { return mockSupportsSetup ? mockStartCallerSetupStep : undefined },
    get setCalendarWidgetTitles() { return mockSupportsCalendarTitles ? mockSetCalendarWidgetTitles : undefined },
    get setUpcomingWidgetTitles() { return mockSupportsUpcomingTitles ? mockSetUpcomingWidgetTitles : undefined },
  },
}))
jest.mock('../auth/AppLockProvider', () => ({ useAppLock: () => ({ enabled: false }) }))
jest.mock('../auth/AuthProvider', () => ({ useAuth: () => mockUseAuth() }))
jest.mock('expo-secure-store', () => ({ getItemAsync: jest.fn(), setItemAsync: jest.fn() }))

jest.setTimeout(20000)
configure({ asyncUtilTimeout: 5000 })

const versionProperty = Object.getOwnPropertyDescriptor(Platform, 'Version')
const setAndroidVersion = (version: number) => Object.defineProperty(Platform, 'Version', { configurable: true, value: version })
const permissions = jest.mocked(Notifications.getPermissionsAsync)
const request = jest.mocked(Notifications.requestPermissionsAsync)
const channel = jest.mocked(Notifications.getNotificationChannelAsync)
const createChannel = jest.mocked(Notifications.setNotificationChannelAsync)

const permission = (status: 'granted' | 'denied', canAskAgain: boolean, granted = status === 'granted') =>
  ({ status, canAskAgain, granted, expires: 'never' }) as Awaited<ReturnType<typeof Notifications.getPermissionsAsync>>

const callerChannel = (importance: Notifications.AndroidImportance) => ({
  id: 'vedelo-caller', name: 'Определитель звонков', importance,
}) as Notifications.NotificationChannel

const appExtra = { key: 'android.provider.extra.APP_PACKAGE', value: 'ru.escalion.vedelo.dev' }
const channelExtra = { key: 'android.provider.extra.CHANNEL_ID', value: 'vedelo-caller' }

beforeEach(() => {
  jest.resetAllMocks()
  mockUseAuth.mockReturnValue({ user: { _id: 'owner', tenantId: 'owner', role: 'user' } })
  mockSupportsSetup = false
  mockSupportsCalendarTitles = false
  mockSupportsUpcomingTitles = false
  setAndroidVersion(36)
  onAppState = undefined
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    onAppState = listener
    return { remove: jest.fn() }
  })
  jest.spyOn(Linking, 'sendIntent').mockResolvedValue(undefined)
  jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined)
  mockGetStatus.mockResolvedValue({ roleAvailable: true, roleHeld: true, overlayAllowed: true, overlayEnabled: true })
  permissions.mockResolvedValue(permission('granted', true))
  channel.mockResolvedValue(callerChannel(Notifications.AndroidImportance.HIGH))
})

it('полностью скрывает помощника от разработчика без опции в тарифе', async () => {
  mockUseAuth.mockReturnValue({ user: { _id: 'owner', tenantId: 'owner', role: 'dev', allowCallCoach: false } })
  const screen = render(<AndroidSettingsScreen />)
  await screen.findByText('Уведомления о звонках разрешены. Они появятся, когда всплывающая карточка выключена или недоступна.')
  expect(screen.queryByText('Помощник разговора')).toBeNull()
  expect(screen.queryByText('Настроить сценарий')).toBeNull()
  expect(SecureStore.getItemAsync).not.toHaveBeenCalled()
})

it('показывает готовые шаги, проверяет их размер и уведомляет проекцию после сохранения', async () => {
  mockUseAuth.mockReturnValue({ user: { _id: 'owner', tenantId: 'owner', role: 'user', allowCallCoach: true } })
  jest.mocked(SecureStore.getItemAsync).mockResolvedValue(null)
  jest.mocked(SecureStore.setItemAsync).mockResolvedValue()
  const changed = jest.fn()
  const unsubscribe = subscribeCallerScript(changed)
  try {
    const screen = render(<AndroidSettingsScreen />)
    fireEvent.press(await screen.findByText('Настроить сценарий'))
    const field = await screen.findByLabelText('Каждая строка — один шаг')
    expect(field.props.value).toBe(defaultCallerScript)
    expect(parseCallerScript(defaultCallerScript).error).toBe('')
    const save = screen.getByRole('button', { name: 'Сохранить сценарий' })
    for (const invalid of [' ', 'Шаг\n'.repeat(13), 'А'.repeat(241)]) {
      fireEvent.changeText(field, invalid)
      expect(save).toBeDisabled()
    }
    fireEvent.changeText(field, '  Уточнить сроки\n\n  Договориться о встрече ')
    fireEvent.press(save)
    await screen.findByText('Сценарий сохранён на этом телефоне.')
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(
      'vedelo_caller_script_owner', 'Уточнить сроки\nДоговориться о встрече', expect.any(Object)
    )
    expect(changed).toHaveBeenCalledTimes(1)
  } finally {
    unsubscribe()
  }
})

it('показ названий календаря сохраняется только для текущей сессии и переключается независимо от звонков', async () => {
  mockSupportsCalendarTitles = true
  let enabled = false
  mockGetStatus.mockImplementation(async () => ({ calendarWidgetTitles: enabled }))
  mockSetCalendarWidgetTitles.mockImplementation(async (_generation, value: boolean) => {
    enabled = value
    return true
  })
  const screen = render(<AndroidSettingsScreen />)
  const show = await screen.findByRole('button', { name: 'Показывать названия в виджете календаря' })
  await waitFor(() => expect(show).toBeEnabled())
  fireEvent.press(show)
  const hide = await screen.findByRole('button', { name: 'Скрывать названия в виджете календаря' })
  await waitFor(() => expect(hide).toBeEnabled())
  fireEvent.press(hide)
  await waitFor(() => expect(mockSetCalendarWidgetTitles.mock.calls).toEqual([
    ['current-widget-session', true],
    ['current-widget-session', false],
  ]))
  expect(mockSetPreference).not.toHaveBeenCalled()
})

it('показ названий предстоящих событий сохраняется отдельно от календаря и звонков', async () => {
  mockSupportsCalendarTitles = true
  mockSupportsUpcomingTitles = true
  let enabled = false
  mockGetStatus.mockImplementation(async () => ({ calendarWidgetTitles: false, upcomingWidgetTitles: enabled }))
  mockSetUpcomingWidgetTitles.mockImplementation(async (_generation, value: boolean) => {
    enabled = value
    return true
  })
  const screen = render(<AndroidSettingsScreen />)
  const show = await screen.findByRole('button', { name: 'Показывать названия предстоящих событий' })
  await waitFor(() => expect(show).toBeEnabled())
  fireEvent.press(show)
  await screen.findByRole('button', { name: 'Скрывать названия предстоящих событий' })
  expect(mockSetUpcomingWidgetTitles).toHaveBeenCalledWith('current-widget-session', true)
  expect(screen.getByRole('button', { name: 'Показывать названия в виджете календаря' })).toBeTruthy()
  expect(mockSetCalendarWidgetTitles).not.toHaveBeenCalled()
  expect(mockSetPreference).not.toHaveBeenCalled()
})

afterEach(() => {
  jest.restoreAllMocks()
  if (versionProperty) Object.defineProperty(Platform, 'Version', versionProperty)
  else Reflect.deleteProperty(Platform, 'Version')
})

it('creates the caller channel before asking once and shows that permission was granted', async () => {
  permissions.mockResolvedValue(permission('denied', true))
  channel.mockResolvedValue(null)
  createChannel.mockImplementation(async () => {
    const created = callerChannel(Notifications.AndroidImportance.HIGH)
    channel.mockResolvedValue(created)
    return created
  })
  request.mockImplementation(async () => {
    const granted = permission('granted', true)
    permissions.mockResolvedValue(granted)
    return granted
  })
  const screen = render(<AndroidSettingsScreen />)
  fireEvent.press(await screen.findByRole('button', { name: 'Разрешить уведомления о звонках' }))
  await screen.findByText(/Уведомления о звонках разрешены/)
  expect(createChannel).toHaveBeenCalledWith('vedelo-caller', { name: 'Определитель звонков', importance: 4 })
  expect(createChannel.mock.invocationCallOrder[0]).toBeLessThan(request.mock.invocationCallOrder[0])
  expect(Linking.sendIntent).not.toHaveBeenCalled()
  expect(mockSetPreference).not.toHaveBeenCalled()
})

it('offers Android settings following a denial without opening them automatically', async () => {
  permissions.mockResolvedValue(permission('denied', true))
  request.mockResolvedValue(permission('denied', true))
  const screen = render(<AndroidSettingsScreen />)
  fireEvent.press(await screen.findByRole('button', { name: 'Разрешить уведомления о звонках' }))
  await screen.findByText(/пока запрещены/)
  expect(Linking.sendIntent).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('button', { name: 'Настройки уведомлений о звонках' }))
  await waitFor(() => expect(Linking.sendIntent).toHaveBeenCalledWith('android.settings.APP_NOTIFICATION_SETTINGS', [appExtra]))
  expect(request).toHaveBeenCalledTimes(1)
})

it.each([
  [32, permission('denied', true)],
  [36, permission('denied', false)],
  [36, permission('denied', true, true)],
])('opens app-wide settings for blocked notifications on API %s', async (version, value) => {
  setAndroidVersion(version)
  permissions.mockResolvedValue(value)
  const screen = render(<AndroidSettingsScreen />)
  await screen.findByText('Уведомления о звонках запрещены в Android.')
  fireEvent.press(screen.getByRole('button', { name: 'Настройки уведомлений о звонках' }))
  await waitFor(() => expect(Linking.sendIntent).toHaveBeenCalledWith('android.settings.APP_NOTIFICATION_SETTINGS', [appExtra]))
  expect(request).not.toHaveBeenCalled()
})

it('manages just the caller channel when permission is granted and refreshes after returning', async () => {
  channel.mockResolvedValue(callerChannel(Notifications.AndroidImportance.NONE))
  const screen = render(<AndroidSettingsScreen />)
  await screen.findByText('Категория «Определитель звонков» отключена в Android.')
  fireEvent.press(screen.getByRole('button', { name: 'Настройки уведомлений о звонках' }))
  await waitFor(() => expect(Linking.sendIntent).toHaveBeenCalledWith('android.settings.CHANNEL_NOTIFICATION_SETTINGS', [appExtra, channelExtra]))
  expect(createChannel).not.toHaveBeenCalled()
  expect(request).not.toHaveBeenCalled()
  channel.mockResolvedValue(callerChannel(Notifications.AndroidImportance.HIGH))
  act(() => onAppState?.('active'))
  await screen.findByText(/Уведомления о звонках разрешены/)
})

it('falls back to the app settings if Android has neither notification settings screen', async () => {
  jest.mocked(Linking.sendIntent).mockRejectedValue(new Error('No activity'))
  const screen = render(<AndroidSettingsScreen />)
  await screen.findByText(/Уведомления о звонках разрешены/)
  fireEvent.press(screen.getByRole('button', { name: 'Настройки уведомлений о звонках' }))
  await waitFor(() => expect(Linking.openSettings).toHaveBeenCalledTimes(1))
  expect(Linking.sendIntent).toHaveBeenNthCalledWith(1, 'android.settings.CHANNEL_NOTIFICATION_SETTINGS', [appExtra, channelExtra])
  expect(Linking.sendIntent).toHaveBeenNthCalledWith(2, 'android.settings.APP_NOTIFICATION_SETTINGS', [appExtra])
})

it('starts the walkthrough with the optional steps the user selected', async () => {
  mockSupportsSetup = true
  mockGetStatus.mockResolvedValue({ roleAvailable: true, roleHeld: true, callerEnabled: true })
  const screen = render(<AndroidSettingsScreen />)
  fireEvent.press(await screen.findByRole('button', { name: 'Настроить определитель' }))
  fireEvent(screen.getByLabelText('Искать в контактах телефона'), 'valueChange', false)
  fireEvent(screen.getByLabelText('Показывать карточку поверх приложений'), 'valueChange', false)
  fireEvent.press(screen.getByRole('button', { name: 'Начать настройку' }))
  await screen.findByText('Определитель включён. Телефонная книга недоступна. Уведомления разрешены. Карточка выключена.')
  expect(mockStartCallerSetupStep).not.toHaveBeenCalled()
  expect(request).not.toHaveBeenCalled()
})

it('shows the unfinished result when the system role was declined', async () => {
  mockSupportsSetup = true
  mockGetStatus.mockResolvedValue({ roleAvailable: true, roleHeld: false })
  mockStartCallerSetupStep.mockResolvedValue(undefined)
  const screen = render(<AndroidSettingsScreen />)
  fireEvent.press(await screen.findByRole('button', { name: 'Настроить определитель' }))
  fireEvent.press(screen.getByRole('button', { name: 'Начать настройку' }))
  await screen.findByText('Android не назначил определитель. Можно запустить настройку снова.')
  expect(mockStartCallerSetupStep.mock.calls).toEqual([['role']])
  expect(mockSetPreference).not.toHaveBeenCalled()
})

it('opens system settings when the separate contacts button cannot ask again', async () => {
  mockSupportsSetup = true
  mockStartCallerSetupStep.mockResolvedValue(undefined)
  jest.spyOn(PermissionsAndroid, 'request').mockResolvedValue(PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN)
  const screen = render(<AndroidSettingsScreen />)
  fireEvent.press(await screen.findByRole('button', { name: 'Разрешить определение номеров из контактов' }))
  await waitFor(() => expect(mockStartCallerSetupStep).toHaveBeenCalledWith('contacts'))
})
