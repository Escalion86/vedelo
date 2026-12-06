import React from 'react'
import { AppState, Linking, Platform, type AppStateStatus } from 'react-native'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { AppUpdateSection } from './AppUpdateSection'
import { checkAppUpdate, parseNativeVersionCode } from './appUpdate'

let mockChannel: string
let mockPackageName: string
const mockDownloadAppUpdate = jest.fn()
const mockGetAppUpdateInstallState = jest.fn()
const mockRequestAppUpdateInstallPermission = jest.fn()
const mockInstallAppUpdate = jest.fn()
const mockAddAppUpdateProgressListener = jest.fn()
const mockRemoveAppUpdateProgressListener = jest.fn()
const mockHasAppUpdateInstaller = jest.fn()
jest.mock('expo-application', () => ({
  get applicationId() { return mockPackageName },
  nativeApplicationVersion: '1.1.4',
  nativeBuildVersion: '30',
}))
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { get expoConfig() { return { extra: { androidUpdateChannel: mockChannel } } } },
}))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('../../shared/config/env', () => ({ env: { apiBaseUrl: 'https://vedelo.ru/api/' } }))
jest.mock('../../shared/native/appUpdateInstaller', () => ({
  downloadAppUpdate: (...args: unknown[]) => mockDownloadAppUpdate(...args),
  getAppUpdateInstallState: (...args: unknown[]) => mockGetAppUpdateInstallState(...args),
  requestAppUpdateInstallPermission: () => mockRequestAppUpdateInstallPermission(),
  installAppUpdate: (...args: unknown[]) => mockInstallAppUpdate(...args),
  addAppUpdateDownloadProgressListener: (...args: unknown[]) => mockAddAppUpdateProgressListener(...args),
  hasAppUpdateInstaller: () => mockHasAppUpdateInstaller(),
}))

const openURL = jest.spyOn(Linking, 'openURL')
const fetchRelease = jest.spyOn(global, 'fetch')
const platform = Platform.OS
const packageName = 'ru.escalion.vedelo'
const apkUrl = 'https://vedelo.ru/download/vedelo.apk'
const release = { packageName, downloadUrl: apkUrl, versionCode: 31, versionName: '1.1.5' }
const response = (data: unknown) => ({ ok: true, json: async () => ({ success: true, data }) }) as Response
const draw = (mode: 'light' | 'dark' = 'light') => render(
  <ThemeProvider forcedMode={mode} storage={null}><AppUpdateSection /></ThemeProvider>
)

beforeEach(() => {
  mockChannel = 'apk'
  mockPackageName = packageName
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' })
  fetchRelease.mockReset()
  openURL.mockReset().mockResolvedValue(undefined)
  mockDownloadAppUpdate.mockReset().mockResolvedValue(undefined)
  mockGetAppUpdateInstallState.mockReset().mockResolvedValue('missing')
  mockRequestAppUpdateInstallPermission.mockReset().mockResolvedValue(undefined)
  mockInstallAppUpdate.mockReset().mockResolvedValue(undefined)
  mockRemoveAppUpdateProgressListener.mockReset()
  mockAddAppUpdateProgressListener.mockReset().mockReturnValue({ remove: mockRemoveAppUpdateProgressListener })
  mockHasAppUpdateInstaller.mockReset().mockReturnValue(true)
})

afterAll(() => {
  Object.defineProperty(Platform, 'OS', { configurable: true, value: platform })
  jest.restoreAllMocks()
})

it.each(['light', 'dark'] as const)('downloads and verifies the release, then explicitly opens the system installer in %s', async (mode) => {
  fetchRelease.mockResolvedValue(response(release))
  mockGetAppUpdateInstallState.mockResolvedValueOnce('missing').mockResolvedValue('ready')
  const screen = draw(mode)
  expect(screen.getByText('Версия 1.1.4 · сборка 30')).toBeTruthy()
  expect(fetchRelease).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('button', { name: 'Проверить обновление' }))

  await screen.findByText('Доступна версия 1.1.5.')
  expect(fetchRelease).toHaveBeenCalledWith('https://vedelo.ru/api/mobile/v1/app-update?packageName=ru.escalion.vedelo', {
    headers: { Accept: 'application/json' }, credentials: 'omit', signal: expect.anything(),
  })
  expect(openURL).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('button', { name: 'Скачать обновление' }))
  const installButton = await screen.findByRole('button', { name: 'Установить обновление' })
  expect(mockDownloadAppUpdate).toHaveBeenCalledWith(apkUrl, 31)
  expect(mockInstallAppUpdate).not.toHaveBeenCalled()
  fireEvent.press(installButton)
  await waitFor(() => expect(mockInstallAppUpdate).toHaveBeenCalledWith(31))
  expect(openURL).not.toHaveBeenCalled()
})

it('shows progress for the selected release and detaches the progress listener when leaving', async () => {
  fetchRelease.mockResolvedValue(response(release))
  let finish!: () => void
  mockDownloadAppUpdate.mockImplementation(() => new Promise<void>(resolve => { finish = resolve }))
  const screen = draw()
  fireEvent.press(screen.getByRole('button', { name: 'Проверить обновление' }))
  fireEvent.press(await screen.findByRole('button', { name: 'Скачать обновление' }))
  const progress = mockAddAppUpdateProgressListener.mock.calls[0][0]
  act(() => progress({ versionCode: 32, receivedBytes: 5_000_000, totalBytes: 20_000_000 }))
  expect(screen.queryByRole('progressbar')).toBeNull()
  act(() => progress({ versionCode: 31, receivedBytes: 5_000_000, totalBytes: 20_000_000 }))
  expect(screen.getByRole('progressbar', { value: { now: 25 } })).toBeTruthy()
  expect(screen.getByText('25% · 5 из 20 МБ')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Скачиваем обновление…' })).toBeDisabled()
  screen.unmount()
  await act(async () => finish())
  expect(mockRemoveAppUpdateProgressListener).toHaveBeenCalledTimes(1)
  expect(mockGetAppUpdateInstallState).toHaveBeenCalledTimes(1)
  expect(mockInstallAppUpdate).not.toHaveBeenCalled()
})

it('keeps a downloaded update when permission is denied and shows install only after permission is granted', async () => {
  fetchRelease.mockResolvedValue(response(release))
  let onAppState!: (status: AppStateStatus) => void
  const subscription = { remove: jest.fn() }
  const subscribe = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, callback) => {
    onAppState = callback
    return subscription
  })
  try {
    mockGetAppUpdateInstallState.mockResolvedValueOnce('missing').mockResolvedValue('permission')
    const screen = draw()
    fireEvent.press(screen.getByRole('button', { name: 'Проверить обновление' }))
    fireEvent.press(await screen.findByRole('button', { name: 'Скачать обновление' }))
    const settingsButton = await screen.findByRole('button', { name: 'Открыть настройки установки' })
    fireEvent.press(settingsButton)
    await waitFor(() => expect(mockRequestAppUpdateInstallPermission).toHaveBeenCalledTimes(1))
    await act(async () => { onAppState('active') })
    expect(screen.getByRole('button', { name: 'Открыть настройки установки' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Установить обновление' })).toBeNull()

    mockGetAppUpdateInstallState.mockResolvedValue('ready')
    await act(async () => { onAppState('active') })
    expect(mockInstallAppUpdate).not.toHaveBeenCalled()
    fireEvent.press(screen.getByRole('button', { name: 'Установить обновление' }))
    await waitFor(() => expect(mockInstallAppUpdate).toHaveBeenCalledWith(31))
    expect(mockDownloadAppUpdate).toHaveBeenCalledTimes(1)
    expect(openURL).not.toHaveBeenCalled()
  } finally {
    subscribe.mockRestore()
  }
})

it('retries download in the app after a network error', async () => {
  fetchRelease.mockResolvedValue(response(release))
  mockDownloadAppUpdate.mockRejectedValueOnce({ code: 'APK_UPDATE_DOWNLOAD' })
  mockGetAppUpdateInstallState.mockResolvedValueOnce('missing').mockResolvedValue('ready')
  const screen = draw()
  fireEvent.press(screen.getByRole('button', { name: 'Проверить обновление' }))
  fireEvent.press(await screen.findByRole('button', { name: 'Скачать обновление' }))
  await screen.findByText('Не удалось скачать обновление. Проверьте подключение и попробуйте ещё раз.')
  fireEvent.press(screen.getByRole('button', { name: 'Скачать обновление' }))
  await screen.findByRole('button', { name: 'Установить обновление' })
  expect(mockDownloadAppUpdate).toHaveBeenCalledTimes(2)
  expect(openURL).not.toHaveBeenCalled()
})

it('offers to redownload when Android has cleared the app cache', async () => {
  fetchRelease.mockResolvedValue(response(release))
  mockGetAppUpdateInstallState.mockResolvedValueOnce('ready').mockResolvedValue('missing')
  const screen = draw()
  fireEvent.press(screen.getByRole('button', { name: 'Проверить обновление' }))
  fireEvent.press(await screen.findByRole('button', { name: 'Установить обновление' }))
  await screen.findByText('Файл обновления недоступен. Скачайте его ещё раз.')
  expect(screen.getByRole('button', { name: 'Скачать обновление' })).toBeTruthy()
  expect(mockDownloadAppUpdate).not.toHaveBeenCalled()
  expect(mockInstallAppUpdate).not.toHaveBeenCalled()
})

it('recovers after a network error and distinguishes absent and current releases', async () => {
  fetchRelease.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(response(null))
    .mockResolvedValueOnce(response({ ...release, versionName: '9.9.9', versionCode: 30 }))
  const screen = draw()
  fireEvent.press(screen.getByRole('button', { name: 'Проверить обновление' }))
  fireEvent.press(await screen.findByRole('button', { name: 'Повторить проверку' }))
  await screen.findByText('Обновление пока не опубликовано.')
  fireEvent.press(screen.getByRole('button', { name: 'Проверить обновление' }))
  await screen.findByText('У вас актуальная версия.')
  expect(screen.queryByRole('button', { name: 'Скачать обновление' })).toBeNull()
  expect(openURL).not.toHaveBeenCalled()
})

it('opens the official Play listing without checking for an APK', async () => {
  mockChannel = 'play'
  const screen = draw()
  expect(screen.queryByRole('button', { name: 'Проверить обновление' })).toBeNull()
  fireEvent.press(screen.getByRole('button', { name: 'Открыть Google Play' }))
  await waitFor(() => expect(openURL).toHaveBeenCalledWith('https://play.google.com/store/apps/details?id=ru.escalion.vedelo'))
  expect(fetchRelease).not.toHaveBeenCalled()
  expect(mockHasAppUpdateInstaller).not.toHaveBeenCalled()
})

it('does not expose install controls to unsupported Android packages', () => {
  mockPackageName = 'ru.escalion.artistcrm'
  expect(draw().queryByTestId('settings-app-update')).toBeNull()
  expect(mockHasAppUpdateInstaller).not.toHaveBeenCalled()
})

it('explains when the native update installer is absent', () => {
  mockHasAppUpdateInstaller.mockReturnValue(false)
  const screen = draw()
  expect(screen.getByText('В этой сборке встроенное обновление недоступно.')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Проверить обновление' })).toBeDisabled()
  expect(fetchRelease).not.toHaveBeenCalled()
})

it('checks the separate EAS APK channel when installed from that build', async () => {
  mockChannel = 'eas-apk'
  fetchRelease.mockResolvedValue(response(null))
  const screen = draw()
  fireEvent.press(screen.getByRole('button', { name: 'Проверить обновление' }))
  await screen.findByText('Обновление пока не опубликовано.')
  expect(fetchRelease.mock.calls[0][0]).toBe('https://vedelo.ru/api/mobile/v1/app-update?packageName=ru.escalion.vedelo&channel=eas-apk')
})

it.each([
  { packageName: 'ru.escalion.vedelo.dev' },
  { versionCode: '31' },
  { versionCode: 31.5 },
  { versionCode: 2_100_000_001 },
  { versionName: '<b>1.1.5</b>' },
  { downloadUrl: 'http://vedelo.ru/vedelo.apk' },
  { downloadUrl: 'https://vedelo.ru.example.org/vedelo.apk' },
  { downloadUrl: 'https://vedelo.ru@example.org/vedelo.apk' },
  { downloadUrl: 'https://user@vedelo.ru/vedelo.apk' },
  { downloadUrl: 'https://vedelo.ru:8443/vedelo.apk' },
  { downloadUrl: 'https://vedelo.ru/vedelo.apk#file' },
  { downloadUrl: 'https://vedelo.ru/vedelo.apk\n' },
])('rejects malformed or untrusted release fields: %j', async (overrides) => {
  fetchRelease.mockResolvedValue(response({ ...release, ...overrides }))
  await expect(checkAppUpdate(packageName, 30, new AbortController().signal)).rejects.toThrow()
})

it('compares the numeric Android build and preserves the cloud download address exactly', async () => {
  const downloadUrl = 'https://cloud.escalion.ru/api/download?file=android&key=demo'
  fetchRelease.mockResolvedValue(response({ ...release, downloadUrl }))

  expect(parseNativeVersionCode('30')).toBe(30)
  expect(parseNativeVersionCode('1.1.4')).toBeNull()
  expect(parseNativeVersionCode('2100000001')).toBeNull()
  await expect(checkAppUpdate(packageName, 32, new AbortController().signal)).resolves.toEqual({ kind: 'current' })
  await expect(checkAppUpdate(packageName, 30, new AbortController().signal)).resolves.toEqual({
    kind: 'available', release: { versionName: '1.1.5', versionCode: 31, downloadUrl },
  })
})
