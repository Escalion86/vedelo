import { assertLocalEntityIdentity, localEntityIdentity, recordLocalEntityId } from '../storage/localEntityIds'
import { assertLocalDataEpoch, localDataEpoch, withLocalEntityWrite } from '../storage/localEntityCoordination'
import NetInfo from '@react-native-community/netinfo'
import { api } from '../api/client'
import { getAuthSessionEpoch } from '../auth/tokenStore'
import {
  applyTombstones,
  getSyncCursor,
  getCachedEntity,
  removeCachedEntity,
  setSyncCursor,
  upsertEntities,
} from '../storage/cache'
import { getDatabase } from '../storage/database'
import { syncFileQueue } from '../storage/encryptedFiles'
import {
  getOutboxSummary,
  enqueueOperation,
  listPendingOperations,
  replacePendingEntityId,
  replacePendingLocalReferences,
  updateOperationStatus,
} from '../storage/outbox'
import {
  classifySyncError,
  markSyncCompleted,
  markSyncFailed,
  markSyncOffline,
  markSyncStarted,
} from './syncState'

type PushResult = {
  operationId: string
  status: 'applied' | 'conflict' | 'failed'
  entityType?: string
  entityId?: string
  localEntityId?: string
  entity?: Record<string, unknown> | null
  remoteVersion?: number
  conflicts?: Array<{
    path: string
    base: unknown
    local: unknown
    remote: unknown
  }>
  error?: { code?: string; message?: string }
}

// Only previews without a confirmation or progress can be discarded. The
// outbox and recovery receipts keep their own retention rules.
const pruneAbandonedAiPreviews = (epoch: number) => withLocalEntityWrite(async () => {
  assertLocalDataEpoch(epoch)
  const database = await getDatabase()
  assertLocalDataEpoch(epoch)
  await database.runAsync(`DELETE FROM entity_cache
    WHERE entity_type IN ('__ai_event_review', '__ai_create_review')
      AND updated_at <= ? AND json_valid(payload)
      AND CASE entity_type
        WHEN '__ai_event_review' THEN
          json_extract(payload, '$.attempt') IS NULL
          AND json_array_length(payload, '$.plan.completed') = 0
        WHEN '__ai_create_review' THEN
          json_extract(payload, '$.clientAttempt') IS NULL
          AND json_extract(payload, '$.eventAttempt') IS NULL
          AND json_extract(payload, '$.clientId') IS NULL
        ELSE 0 END`, new Date(Date.now() - 7 * 86400_000).toISOString())
})

type PullPayload = {
  cursor: string
  hasMore?: boolean
  entities: Record<string, Array<Record<string, unknown> & { _id: string }>>
  tombstones: Array<{ entityType: string; entityId: string; deletedAt: string }>
}

type SyncCapture = {
  authEpoch: number
  dataEpoch: number
}

let activeSync: {
  capture: SyncCapture
  fullPull: boolean
  result: ReturnType<typeof getOutboxSummary>
} | null = null

type SyncOptions = {
  fullPull?: boolean
}

const assertSyncCapture = ({ authEpoch, dataEpoch }: SyncCapture) => {
  assertLocalDataEpoch(dataEpoch)
  if (authEpoch !== getAuthSessionEpoch()) throw new Error('SESSION_CHANGED')
}

const withSyncWrite = <T>(capture: SyncCapture, write: () => Promise<T>) =>
  withLocalEntityWrite(async () => {
    assertSyncCapture(capture)
    return write()
  })

const saveConflicts = async (result: PushResult) => {
  const database = await getDatabase()
  for (const conflict of result.conflicts || []) {
    await database.runAsync(
      `INSERT OR REPLACE INTO sync_conflicts (
        id, operation_id, entity_type, entity_id, path, base_value,
        local_value, remote_value, remote_version, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      `${result.operationId}:${conflict.path}`,
      result.operationId,
      result.entityType || '',
      result.entityId || result.localEntityId || '',
      conflict.path,
      JSON.stringify(conflict.base),
      JSON.stringify(conflict.local),
      JSON.stringify(conflict.remote),
      String(result.remoteVersion || ''),
      new Date().toISOString()
    )
  }
}

type LocalCreateCapture = {
  identity: string
  session: SyncCapture
  entity: Record<string, unknown> | null
}

const processPushResult = async (result: PushResult, attempts: number, capture: LocalCreateCapture | null) => {
  if (result.status === 'applied') {
    const entityType = result.entityType
    const serverEntity = result.entity as (Record<string, unknown> & { _id: string }) | null
    const localId = result.localEntityId
    if (capture) {
      await withSyncWrite(capture.session, async () => {
        await assertLocalEntityIdentity(capture.identity)
        assertSyncCapture(capture.session)
        if (entityType && serverEntity?._id && localId && localId !== String(serverEntity._id)) {
          const current = await getCachedEntity<Record<string, unknown>>(entityType, localId)
          // Save may have completed while create was on the network. Preserve only
          // edits since capture; the server still owns ID and syncVersion.
          const edits = Object.fromEntries(Object.entries(current || {}).filter(([key, value]) =>
            !['_id', 'syncVersion', 'updatedAt', 'syncStatus'].includes(key) &&
            JSON.stringify(value) !== JSON.stringify(capture.entity?.[key])
          ))
          await assertLocalEntityIdentity(capture.identity)
          assertSyncCapture(capture.session)
          if (current) await upsertEntities(entityType, [{ ...serverEntity, ...edits }])
          await recordLocalEntityId(entityType, localId, String(serverEntity._id), capture.identity)
          await replacePendingEntityId(entityType, localId, String(serverEntity._id))
          await replacePendingLocalReferences(localId, String(serverEntity._id))
          await removeCachedEntity(entityType, localId)
          if (!current) {
            // Delete won while create was in flight. The server create is already
            // applied, so finish the deletion using the unchanged server delete DTO.
            await enqueueOperation({
              entityType,
              entityId: String(serverEntity._id),
              method: 'delete',
              payload: {},
              baseVersion: serverEntity.syncVersion ? String(serverEntity.syncVersion) : null,
              baseValues: null,
              attachments: [],
            })
          }
        } else if (entityType && serverEntity?._id) {
          await upsertEntities(entityType, [serverEntity])
        }
        await updateOperationStatus(result.operationId, 'synced')
      })
      return
    }
    if (entityType && serverEntity?._id) await upsertEntities(entityType, [serverEntity])
    await updateOperationStatus(result.operationId, 'synced')
    return
  }
  if (result.status === 'conflict') {
    await saveConflicts(result)
    await updateOperationStatus(result.operationId, 'conflict', {
      lastError: 'Требуется разрешить конфликт',
    })
    return
  }

  const nextAttempts = attempts + 1
  const retryMs = Math.min(60 * 60 * 1000, 30 * 1000 * 2 ** nextAttempts)
  await updateOperationStatus(result.operationId, 'failed', {
    attempts: nextAttempts,
    nextRetryAt: new Date(Date.now() + retryMs).toISOString(),
    lastError: result.error?.message || 'Ошибка синхронизации',
  })
}

const pushOutbox = async (session: SyncCapture) => {
  for (let processed = 0; processed < 50; processed += 1) {
    assertSyncCapture(session)
    const [operation] = await listPendingOperations(1)
    assertSyncCapture(session)
    let requestOperation = operation
    if (!operation) return
    const isLocalCreate = operation.method === 'create' && operation.entityId.startsWith('local-')
    if (!isLocalCreate) await withSyncWrite(session, () => updateOperationStatus(operation.operationId, 'syncing', {
      attempts: operation.attempts,
    }))
    let capture: LocalCreateCapture | null = null
    try {
      if (isLocalCreate) {
        const identity = await localEntityIdentity()
        capture = await withSyncWrite(session, async () => {
          await assertLocalEntityIdentity(identity)
          // The selected create may have been merged/discarded before capture.
          const [pending] = await listPendingOperations(1)
          if (!pending || pending.operationId !== operation.operationId) throw new Error('LOCAL_CREATE_CHANGED')
          requestOperation = pending
          const entity = await getCachedEntity<Record<string, unknown>>(operation.entityType, operation.entityId)
          if (!entity) throw new Error('LOCAL_ENTITY_DELETED')
          assertSyncCapture(session)
          await updateOperationStatus(operation.operationId, 'syncing', { attempts: pending.attempts })
          return { session, identity, entity }
        })
        await assertLocalEntityIdentity(capture.identity)
      }
      assertSyncCapture(session)
      const response = await api.post<{
        success: true
        data: { results: PushResult[] }
      }>('/mobile/v1/sync/push', { operations: [requestOperation] }, {
        assertCurrent: () => assertSyncCapture(session),
      })
      assertSyncCapture(session)
      const result = response.data.results[0]
      if (!result) throw new Error('Сервер не вернул результат синхронизации')
      if (capture && result.status === 'applied') {
        await processPushResult(result, requestOperation.attempts, capture)
      } else {
        await withSyncWrite(session, () => processPushResult(result, requestOperation.attempts, null))
      }
    } catch (error) {
      assertSyncCapture(session)
      const nextAttempts = operation.attempts + 1
      await withSyncWrite(session, () => updateOperationStatus(operation.operationId, 'failed', {
        attempts: nextAttempts,
        nextRetryAt: new Date(
          Date.now() + Math.min(60 * 60 * 1000, 30 * 1000 * 2 ** nextAttempts)
        ).toISOString(),
        lastError: error instanceof Error ? error.message : 'Нет соединения',
      }))
      return
    }
  }
}

const pullChanges = async (capture: SyncCapture, fullPull: boolean) => {
  let cursor = fullPull ? '' : await getSyncCursor()
  const tombstones: PullPayload['tombstones'] = []
  for (let page = 0; page < 100; page += 1) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : ''
    assertSyncCapture(capture)
    const response = await api.get<{ success: true; data: PullPayload }>(
      `/mobile/v1/sync/pull${query}`,
      { assertCurrent: () => assertSyncCapture(capture) }
    )
    assertSyncCapture(capture)
    await withSyncWrite(capture, async () => {
      for (const [entityType, entities] of Object.entries(response.data.entities)) {
        assertSyncCapture(capture)
        await upsertEntities(entityType, entities)
      }
      tombstones.push(...response.data.tombstones)
      if (!response.data.hasMore) {
        assertSyncCapture(capture)
        await applyTombstones(tombstones)
        assertSyncCapture(capture)
        await setSyncCursor(response.data.cursor)
      }
    })
    cursor = response.data.cursor
    if (!response.data.hasMore) return
  }
  throw new Error('Превышен лимит страниц синхронизации')
}

const runCapturedSync = async (
  capture: SyncCapture,
  fullPull: boolean
): ReturnType<typeof getOutboxSummary> => {
  assertSyncCapture(capture)
  if (activeSync) {
    const active = activeSync
    if (active.capture.authEpoch !== capture.authEpoch || active.capture.dataEpoch !== capture.dataEpoch) {
      await active.result.catch(() => undefined)
      return runCapturedSync(capture, fullPull)
    }
    if (fullPull && !active.fullPull) {
      await active.result
      return runCapturedSync(capture, fullPull)
    }
    return active.result
  }
  const result = (async () => {
    await withSyncWrite(capture, markSyncStarted)
    try {
      await pruneAbandonedAiPreviews(capture.dataEpoch).catch(() => undefined)
      assertSyncCapture(capture)
      const network = await NetInfo.fetch()
      assertSyncCapture(capture)
      if (network.isConnected) {
        await pushOutbox(capture)
        assertSyncCapture(capture)
        await syncFileQueue()
        assertSyncCapture(capture)
        await pullChanges(capture, fullPull)
        assertSyncCapture(capture)
      }
      const summary = await getOutboxSummary()
      await withSyncWrite(capture, network.isConnected ? markSyncCompleted : markSyncOffline)
      assertSyncCapture(capture)
      return summary
    } catch (error) {
      await withSyncWrite(capture, () => markSyncFailed(classifySyncError(error))).catch(() => undefined)
      assertSyncCapture(capture)
      throw error
    }
  })().finally(() => {
    activeSync = null
  })
  activeSync = { capture, fullPull, result }
  return result
}

export const runSync = (
  { fullPull = false }: SyncOptions = {}
): ReturnType<typeof getOutboxSummary> =>
  runCapturedSync({ authEpoch: getAuthSessionEpoch(), dataEpoch: localDataEpoch() }, fullPull)
