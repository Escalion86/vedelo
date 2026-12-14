import React, { useContext } from 'react'
import { AppState, Keyboard, Platform, Text } from 'react-native'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { AutomaticAppUpdates } from './AutomaticAppUpdates'
import { AppUpdateSection } from './AppUpdateSection'
import { UpdateAvailableContext } from './updateNavigation'

const mockStorage = new Map<string, string>()
const mockDownload = jest.fn()
const mockInstall = jest.fn()
const mockInstallState = jest.fn()
let mockChannel = 'apk'
let mockConnected = true
let mockInCall = false
let mockCallChange: ((active: boolean) => void) | undefined
let mockNetworkChange: ((connected: boolean) => void) | undefined

jest.mock('expo-application', () => ({
  applicationId: 'ru.escalion.vedelo', nativeApplicationVersion: '1.1.16', nativeBuildVersion: '42',
}))
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { get expoConfig() { return { extra: { androidUpdateChannel: mockChannel } } } },
}))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }),
}))
jest.mock('../../shared/config/env', () => ({ env: { apiBaseUrl: 'https://vedelo.ru/api' } }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockStorage.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => { mockStorage.set(key, value) },
}))
jest.mock('@react-native-community/netinfo', () => ({
  addEventListener(callback: (state: { isConnected: boolean }) => void) {
    mockNetworkChange = connected => callback({ isConnected: connected })
    mockNetworkChange(mockConnected)
    return () => { mockNetworkChange = undefined }
  },
}))
jest.mock('../../shared/native/updateCallGuard', () => ({
  subscribeUpdateCallState(callback: (active: boolean) => void) {
    mockCallChange = callback
    callback(mockInCall)
    return () => { mockCallChange = undefined }
  },
}))
jest.mock('../../shared/native/appUpdateInstaller', () => ({
  hasAppUpdateInstaller: () => true,
  getAppUpdateInstallState: (...args: unknown[]) => mockInstallState(...args),
  addAppUpdateDownloadProgressListener: () => ({ remove: jest.fn() }),
  downloadAppUpdate: (...args: unknown[]) => mockDownload(...args),
  installAppUpdate: (...args: unknown[]) => mockInstall(...args),
}))

const hour = 3_600_000
const apk = {
  packageName: 'ru.escalion.vedelo', versionName: '1.1.17', versionCode: 43,
  downloadUrl: 'https://vedelo.ru/43.apk', releaseNotes: 'Обновили поиск.',
}
const response = (data: unknown) => ({ ok: true, json: async () => ({ success: true, data }) }) as Response
const platform = Platform.OS
const appState = AppState.currentState
const fetchRelease = jest.spyOn(global, 'fetch')
const Badge = () => useContext(UpdateAvailableContext) ? <Text>Есть обновление</Text> : null
const tree = ({ enabled = true, overview = true, settings = false } = {}) => (
  <ThemeProvider forcedMode="light" storage={null}>
    <AutomaticAppUpdates enabled={enabled} overview={overview}>
      <Badge />
      {settings ? <AppUpdateSection /> : null}
    </AutomaticAppUpdates>
  </ThemeProvider>
)
const advance = async (ms = 0) => {
  await act(async () => { await jest.advanceTimersByTimeAsync(ms) })
}

beforeEach(() => {
  jest.useFakeTimers({ now: Date.UTC(2026, 11, 14, 8) })
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' })
  AppState.currentState = 'active'
  jest.spyOn(Keyboard, 'isVisible').mockReturnValue(false)
  mockChannel = 'apk'
  mockStorage.clear()
  mockConnected = true
  mockInCall = false
  mockCallChange = undefined
  mockNetworkChange = undefined
  mockDownload.mockReset().mockResolvedValue(undefined)
  mockInstall.mockReset().mockResolvedValue(undefined)
  mockInstallState.mockReset().mockResolvedValue('missing')
  fetchRelease.mockReset().mockResolvedValue(response(apk))
})
afterEach(() => {
  jest.useRealTimers()
  jest.mocked(Keyboard.isVisible).mockRestore()
  AppState.currentState = appState
  Object.defineProperty(Platform, 'OS', { configurable: true, value: platform })
})
afterAll(() => { fetchRelease.mockRestore() })

it('проверяет только после входа и не прерывает работу вне обзора или во время звонка', async () => {
  const screen = render(tree({ enabled: false }))
  await advance()
  expect(fetchRelease).not.toHaveBeenCalled()
  screen.rerender(tree({ overview: false }))
  await advance()
  expect(fetchRelease).toHaveBeenCalledTimes(1)
  expect(screen.getByText('Есть обновление')).toBeTruthy()
  expect(screen.queryByTestId('app-update-sheet')).toBeNull()
  act(() => mockCallChange?.(true))
  screen.rerender(tree())
  expect(screen.queryByTestId('app-update-sheet')).toBeNull()
  act(() => mockCallChange?.(false))
  expect(screen.getByText('Доступно обновление Ведело')).toBeTruthy()
  act(() => mockCallChange?.(true))
  expect(screen.queryByTestId('app-update-sheet')).toBeNull()
  expect(mockDownload).not.toHaveBeenCalled()
  expect(mockInstall).not.toHaveBeenCalled()
})

it('после «Напомнить позже» сохраняет бейдж и паузу при перезапуске, разделяет интервалы 6 и 24 часа', async () => {
  const first = render(tree())
  await advance()
  fireEvent.press(first.getByText('Напомнить позже'))
  await advance()
  expect(first.queryByTestId('app-update-sheet')).toBeNull()
  expect(first.getByText('Есть обновление')).toBeTruthy()
  first.unmount()
  const second = render(tree())
  await advance()
  expect(second.getByText('Есть обновление')).toBeTruthy()
  await advance(6 * hour - 1)
  expect(fetchRelease).toHaveBeenCalledTimes(1)
  expect(second.queryByTestId('app-update-sheet')).toBeNull()
  await advance(1)
  expect(fetchRelease).toHaveBeenCalledTimes(2)
  expect(second.queryByTestId('app-update-sheet')).toBeNull()
  await advance(18 * hour - 1)
  expect(second.queryByTestId('app-update-sheet')).toBeNull()
  await advance(1)
  expect(second.getByText('Напомнить позже')).toBeTruthy()
})

it('ручная проверка не ждёт 6 часов, использует общий результат и снимает бейдж', async () => {
  const screen = render(tree({ overview: false, settings: true }))
  await advance()
  const settings = within(screen.getByTestId('settings-app-update'))
  expect(settings.getByText('Доступна версия 1.1.17.')).toBeTruthy()
  expect(screen.getByText('Есть обновление')).toBeTruthy()
  fetchRelease.mockResolvedValueOnce(response({ ...apk, versionCode: 42, versionName: '1.1.16' }))
  fireEvent.press(settings.getByText('Проверить обновление'))
  await advance()
  expect(settings.getByText('У вас актуальная версия.')).toBeTruthy()
  expect(fetchRelease).toHaveBeenCalledTimes(2)
  expect(screen.queryByText('Есть обновление')).toBeNull()
  screen.rerender(tree())
  expect(screen.queryByTestId('app-update-sheet')).toBeNull()
})

it('после закрытия панели загрузка продолжается, файл можно установить из настроек', async () => {
  let finish!: () => void
  mockDownload.mockReturnValueOnce(new Promise<void>(resolve => { finish = resolve }))
  const screen = render(tree())
  await advance()
  fireEvent.press(screen.getByText('Скачать обновление'))
  expect(mockDownload).toHaveBeenCalledWith(apk.downloadUrl, apk.versionCode)
  fireEvent.press(screen.getByText('Напомнить позже'))
  screen.rerender(tree({ overview: false, settings: true }))
  expect(screen.getByText('Скачиваем обновление…')).toBeDisabled()
  mockInstallState.mockResolvedValue('ready')
  await act(async () => { finish() })
  expect(mockInstall).not.toHaveBeenCalled()
  fireEvent.press(screen.getByText('Установить обновление'))
  await advance()
  expect(mockInstall).toHaveBeenCalledWith(apk.versionCode)
  expect(mockDownload).toHaveBeenCalledTimes(1)
  expect(fetchRelease).toHaveBeenCalledTimes(1)
})

it('обязательное обновление вытесняет отсрочку, доступно после перезапуска, допускает повтор после ошибки', async () => {
  const first = render(tree())
  await advance()
  fireEvent.press(first.getByText('Напомнить позже'))
  fetchRelease.mockResolvedValueOnce(response({ ...apk, mandatory: true }))
  await advance(6 * hour)
  expect(first.getByText('Требуется обновление Ведело')).toBeTruthy()
  first.unmount()
  mockInstallState.mockResolvedValue('ready')
  const second = render(tree())
  await advance()
  expect(second.getByText('Установить обновление')).toBeTruthy()
  expect(second.queryByText('Напомнить позже')).toBeNull()
  expect(fetchRelease).toHaveBeenCalledTimes(2)
  fetchRelease.mockRejectedValueOnce(new Error('offline'))
  fireEvent.press(second.getByText('Проверить ещё раз'))
  await advance()
  expect(second.getByText(/Не удалось проверить обновление/)).toBeTruthy()
  expect(second.getByText('Требуется обновление Ведело')).toBeTruthy()
  fetchRelease.mockResolvedValueOnce(response(null))
  fireEvent.press(second.getByText('Проверить ещё раз'))
  await advance()
  expect(second.queryByTestId('app-update-sheet')).toBeNull()
  expect(second.queryByText('Есть обновление')).toBeNull()
})

it('ждёт подключения к сети, тихо обрабатывает ошибку и повторяет проверку с задержкой', async () => {
  mockConnected = false
  fetchRelease.mockRejectedValueOnce(new Error('offline'))
  const screen = render(tree({ overview: false, settings: true }))
  await advance()
  expect(fetchRelease).not.toHaveBeenCalled()
  act(() => mockNetworkChange?.(true))
  await advance()
  expect(fetchRelease).toHaveBeenCalledTimes(1)
  expect(screen.queryByText(/Не удалось проверить обновление/)).toBeNull()
  await advance(15 * 60_000)
  expect(fetchRelease).toHaveBeenCalledTimes(2)
  expect(screen.getByText('Есть обновление')).toBeTruthy()
})

it('не запрашивает APK на сборке Google Play', async () => {
  mockChannel = 'play'
  const screen = render(tree({ overview: false, settings: true }))
  await advance()
  expect(fetchRelease).not.toHaveBeenCalled()
  expect(screen.getByText('Открыть Google Play')).toBeTruthy()
  expect(screen.queryByText('Есть обновление')).toBeNull()
})
