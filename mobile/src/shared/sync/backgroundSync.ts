import * as BackgroundTask from 'expo-background-task'
import * as TaskManager from 'expo-task-manager'
import { readMobileTerminologySettings } from '../api/terminologySettings'
import { getPendingLogout } from '../auth/pendingLogout'
import { getAuthSession, getAuthSessionEpoch } from '../auth/tokenStore'
import { deviceSession } from '../native/device'
import { publishDeviceProjection } from '../native/publishDeviceProjection'
import { localDataEpoch } from '../storage/localEntityCoordination'
import { runSync } from './syncEngine'

const BACKGROUND_SYNC_TASK = 'artistcrm-background-sync'

const readBackgroundTerminology = async (isCurrent: () => boolean) => {
  const abort = new AbortController()
  const timeout = setTimeout(() => abort.abort(), 5000)
  try {
    return await readMobileTerminologySettings({
      signal: abort.signal,
      assertCurrent: () => { if (!isCurrent()) throw new Error('SESSION_CHANGED') },
    })
  } catch {
    return undefined
  } finally {
    clearTimeout(timeout)
  }
}

if (!TaskManager.isTaskDefined(BACKGROUND_SYNC_TASK)) {
  TaskManager.defineTask(BACKGROUND_SYNC_TASK, async () => {
    try {
      if (await getPendingLogout()) return BackgroundTask.BackgroundTaskResult.Success
      const session = await getAuthSession()
      if (!session) return BackgroundTask.BackgroundTaskResult.Success
      const { _id, tenantId } = session.user
      const projectionSession = deviceSession()
      const authEpoch = getAuthSessionEpoch()
      const dataEpoch = localDataEpoch()
      const isCurrent = () => authEpoch === getAuthSessionEpoch() && dataEpoch === localDataEpoch()
      await runSync()
      if (projectionSession?.identity === JSON.stringify([_id, tenantId || _id]) && isCurrent()) {
        await publishDeviceProjection(projectionSession, {
          isCurrent,
          getSettings: (status) => status === 'offline' ? undefined : readBackgroundTerminology(isCurrent),
        })
      }
      return BackgroundTask.BackgroundTaskResult.Success
    } catch {
      return BackgroundTask.BackgroundTaskResult.Failed
    }
  })
}

export const registerBackgroundSync = async () => {
  const status = await BackgroundTask.getStatusAsync()
  if (status !== BackgroundTask.BackgroundTaskStatus.Available) return false
  const registered =
    await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK)
  if (!registered) {
    await BackgroundTask.registerTaskAsync(BACKGROUND_SYNC_TASK, {
      minimumInterval: 15,
    })
  }
  return true
}

export const unregisterBackgroundSync = async () => {
  const registered =
    await TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK)
  if (!registered) return false
  await BackgroundTask.unregisterTaskAsync(BACKGROUND_SYNC_TASK)
  return true
}

export type BackgroundSyncInfo = {
  available: boolean
  registered: boolean
}

export const getBackgroundSyncInfo = async (): Promise<BackgroundSyncInfo> => {
  const [status, registered] = await Promise.all([
    BackgroundTask.getStatusAsync(),
    TaskManager.isTaskRegisteredAsync(BACKGROUND_SYNC_TASK),
  ])
  return {
    available: status === BackgroundTask.BackgroundTaskStatus.Available,
    registered,
  }
}
