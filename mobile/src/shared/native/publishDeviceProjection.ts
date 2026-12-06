import type { Client, Event, MobileSettings } from '../domain/types'
import { listCachedEntities } from '../storage/cache'
import { localDataEpoch } from '../storage/localEntityCoordination'
import { getSyncRunState, type SyncRunStatus } from '../sync/syncState'
import { device, deviceSession } from './device'
import { buildDeviceProjection, serializeDeviceProjection } from './projection'

type ProjectionOptions = {
  isCurrent?: () => boolean
  getSettings?: (status: SyncRunStatus) => MobileSettings | null | undefined | Promise<MobileSettings | null | undefined>
}

export const publishDeviceProjection = async (
  session: NonNullable<ReturnType<typeof deviceSession>>,
  { isCurrent, getSettings }: ProjectionOptions = {}
) => {
  const epoch = localDataEpoch()
  const current = () => session === deviceSession() && epoch === localDataEpoch() && isCurrent?.() !== false
  if (!device || !current()) return false

  const revision = device.reserveProjectionRevision(session.generation)
  if (revision < 0) return false
  const [clients, events, state, cachedSettings] = await Promise.all([
    listCachedEntities<Client>('clients'),
    listCachedEntities<Event>('events'),
    getSyncRunState(),
    listCachedEntities<MobileSettings>('siteSettings').catch(() => []),
  ])
  if (!current()) return false

  const querySettings = await getSettings?.(state.status)
  if (!current()) return false
  const custom = querySettings?.custom
  const settings = custom?.primaryEntityTerminology !== undefined || custom?.onboardingActivityPreset !== undefined
    ? querySettings
    : cachedSettings[0]
  // Pull freshness includes runs with pending uploads or conflicts in the outbox.
  const syncedAt = state.lastCompletedAt ?? state.lastSuccessAt
  const json = serializeDeviceProjection(buildDeviceProjection(clients, events, syncedAt, settings))
  return device.publishProjection(session.generation, revision, json)
}
