jest.mock('expo-background-task', () => ({
  BackgroundTaskStatus: { Available: 'available', Restricted: 'restricted' },
  BackgroundTaskResult: { Success: 'success', Failed: 'failed' },
  getStatusAsync: jest.fn(),
  registerTaskAsync: jest.fn(),
  unregisterTaskAsync: jest.fn(),
}))

jest.mock('expo-task-manager', () => ({
  isTaskDefined: jest.fn(() => false),
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(),
}))

jest.mock('../api/terminologySettings', () => ({ readMobileTerminologySettings: jest.fn() }))
jest.mock('../auth/pendingLogout', () => ({ getPendingLogout: jest.fn() }))
jest.mock('../auth/tokenStore', () => ({ getAuthSession: jest.fn(), getAuthSessionEpoch: jest.fn() }))
jest.mock('../native/device', () => ({ deviceSession: jest.fn() }))
jest.mock('../native/publishDeviceProjection', () => ({ publishDeviceProjection: jest.fn() }))
jest.mock('./syncEngine', () => ({ runSync: jest.fn() }))

import * as BackgroundTask from 'expo-background-task'
import * as TaskManager from 'expo-task-manager'
import { readMobileTerminologySettings } from '../api/terminologySettings'
import { getPendingLogout } from '../auth/pendingLogout'
import { getAuthSession, getAuthSessionEpoch } from '../auth/tokenStore'
import type { AuthSession } from '../auth/types'
import { deviceSession } from '../native/device'
import { publishDeviceProjection } from '../native/publishDeviceProjection'
import { invalidateLocalDataEpoch } from '../storage/localEntityCoordination'
import { runSync } from './syncEngine'
import {
  getBackgroundSyncInfo,
  registerBackgroundSync,
  unregisterBackgroundSync,
} from './backgroundSync'

const background = BackgroundTask as jest.Mocked<typeof BackgroundTask>
const tasks = TaskManager as jest.Mocked<typeof TaskManager>
const pendingLogout = jest.mocked(getPendingLogout)
const getSession = jest.mocked(getAuthSession)
const getEpoch = jest.mocked(getAuthSessionEpoch)
const getDeviceSession = jest.mocked(deviceSession)
const publish = jest.mocked(publishDeviceProjection)
const sync = jest.mocked(runSync)
const backgroundExecutor = tasks.defineTask.mock.calls[0][1] as () => Promise<BackgroundTask.BackgroundTaskResult>

const session: AuthSession = {
  accessToken: 'access', refreshToken: 'refresh', tokenType: 'Bearer', expiresIn: 0,
  user: {
    _id: 'user', tenantId: 'tenant', firstName: '', secondName: '',
    phone: '', email: '', role: 'user', tariffId: null,
  },
}
const projectionSession = { identity: '["user","tenant"]', generation: 'generation' }

describe('backgroundSync', () => {
  beforeEach(() => {
    jest.resetAllMocks()
    pendingLogout.mockResolvedValue(null)
    getSession.mockResolvedValue(session)
    getEpoch.mockReturnValue(1)
    getDeviceSession.mockReturnValue(projectionSession)
    sync.mockResolvedValue({})
  })

  it('регистрирует доступную задачу с интервалом 15 минут', async () => {
    background.getStatusAsync.mockResolvedValue(
      BackgroundTask.BackgroundTaskStatus.Available
    )
    tasks.isTaskRegisteredAsync.mockResolvedValue(false)

    await expect(registerBackgroundSync()).resolves.toBe(true)
    expect(background.registerTaskAsync).toHaveBeenCalledWith(
      'artistcrm-background-sync',
      { minimumInterval: 15 }
    )
  })

  it('снимает только зарегистрированную задачу после logout', async () => {
    tasks.isTaskRegisteredAsync.mockResolvedValue(true)

    await expect(unregisterBackgroundSync()).resolves.toBe(true)
    expect(background.unregisterTaskAsync).toHaveBeenCalledWith(
      'artistcrm-background-sync'
    )
  })

  it('не запускает синхронизацию без сохранённой сессии', async () => {
    getSession.mockResolvedValue(null)

    await expect(backgroundExecutor()).resolves.toBe(
      BackgroundTask.BackgroundTaskResult.Success
    )
    expect(sync).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
  })

  it('не восстанавливает сессию после незавершённого выхода', async () => {
    pendingLogout.mockResolvedValue({ refreshToken: 'revoked-session', createdAt: '2026-12-06T00:00:00Z' })

    await expect(backgroundExecutor()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success)
    expect(getSession).not.toHaveBeenCalled()
    expect(sync).not.toHaveBeenCalled()
    expect(publish).not.toHaveBeenCalled()
  })

  it('публикует обновлённую копию только после окончания синхронизации и ждёт её записи', async () => {
    let finishSync!: () => void
    let startedSync!: () => void
    const syncStarted = new Promise<void>(resolve => { startedSync = resolve })
    sync.mockImplementation(() => new Promise(resolve => {
      finishSync = () => resolve({})
      startedSync()
    }))
    let finishPublish!: () => void
    let startedPublish!: () => void
    const publicationStarted = new Promise<void>(resolve => { startedPublish = resolve })
    publish.mockImplementation(() => new Promise(resolve => {
      finishPublish = () => resolve(true)
      startedPublish()
    }))

    const completed = jest.fn()
    const job = backgroundExecutor().then(completed)
    await syncStarted
    expect(publish).not.toHaveBeenCalled()

    finishSync()
    await publicationStarted
    expect(publish).toHaveBeenCalledWith(projectionSession, { isCurrent: expect.any(Function), getSettings: expect.any(Function) })
    expect(completed).not.toHaveBeenCalled()
    const options = publish.mock.calls[0][1]
    expect(options?.isCurrent?.()).toBe(true)
    getEpoch.mockReturnValue(2)
    expect(options?.isCurrent?.()).toBe(false)

    finishPublish()
    await job
    expect(completed).toHaveBeenCalledWith(BackgroundTask.BackgroundTaskResult.Success)
  })

  it('использует текущую терминологию с сервера и сохраняет офлайн-публикацию', async () => {
    const readSettings = jest.mocked(readMobileTerminologySettings)
    const settings = { _id: 'settings', custom: { primaryEntityTerminology: 'orders' as const } }
    readSettings.mockResolvedValueOnce(settings).mockRejectedValueOnce(new Error('Настройки недоступны'))
    publish.mockResolvedValue(true)

    await expect(backgroundExecutor()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success)
    const getSettings = publish.mock.calls[0][1]?.getSettings
    expect(getSettings?.('offline')).toBeUndefined()
    expect(readSettings).not.toHaveBeenCalled()
    await expect(getSettings?.('success')).resolves.toEqual(settings)
    await expect(getSettings?.('attention')).resolves.toBeUndefined()
  })

  it('не публикует копию при ошибке синхронизации', async () => {
    sync.mockRejectedValue(new Error('Синхронизация не завершилась'))

    await expect(backgroundExecutor()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Failed)
    expect(publish).not.toHaveBeenCalled()
  })

  it('не публикует копию после выхода или смены аккаунта за время синхронизации', async () => {
    sync.mockImplementation(async () => {
      getEpoch.mockReturnValue(2)
      return {}
    })

    await expect(backgroundExecutor()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success)
    expect(publish).not.toHaveBeenCalled()
  })

  it('не публикует копию после сброса локальных данных за время синхронизации', async () => {
    sync.mockImplementation(async () => {
      invalidateLocalDataEpoch()
      return {}
    })

    await expect(backgroundExecutor()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success)
    expect(publish).not.toHaveBeenCalled()
  })

  it.each([null, { identity: '["user","other-tenant"]', generation: 'another-generation' }])(
    'выполняет синхронизацию без публикации копии при несовпадении нативной сессии (%j)',
    async (nativeSession) => {
      getDeviceSession.mockReturnValue(nativeSession)

      await expect(backgroundExecutor()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Success)
      expect(sync).toHaveBeenCalledTimes(1)
      expect(publish).not.toHaveBeenCalled()
    }
  )

  it('сообщает об ошибке записи копии', async () => {
    publish.mockRejectedValue(new Error('Копия не записалась'))

    await expect(backgroundExecutor()).resolves.toBe(BackgroundTask.BackgroundTaskResult.Failed)
  })

  it('возвращает безопасный пользовательский статус фоновой работы', async () => {
    background.getStatusAsync.mockResolvedValue(
      BackgroundTask.BackgroundTaskStatus.Restricted
    )
    tasks.isTaskRegisteredAsync.mockResolvedValue(false)

    await expect(getBackgroundSyncInfo()).resolves.toEqual({
      available: false,
      registered: false,
    })
  })
})
