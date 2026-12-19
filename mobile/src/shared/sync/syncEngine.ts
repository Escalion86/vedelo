import { assertLocalEntityIdentity, localEntityIdentity, recordLocalEntityId } from '../storage/localEntityIds'
import { assertLocalDataEpoch, localDataEpoch, withLocalEntityWrite } from '../storage/localEntityCoordination'
import NetInfo from '@react-native-community/netinfo'
import { api } from '../api/client'
import { getAuthSessionEpoch, syncCallCoachAccess } from '../auth/tokenStore'
import { hasAllocations } from '../domain/transactionAllocations'
import { filterPersonalPull, pushPersonalItem } from './personalItems'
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
  access?: { allowCallCoach?: boolean }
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
          if (entityType === 'transactions' && current && hasAllocations(capture.entity)) {
            // До подтверждения следующий CRUD общего платежа заблокирован.
            // Публикуем серверную запись, удаление local и квитанцию одной
            // фиксацией SQLite, чтобы сумма не задваивалась даже после сбоя.
            // Ссылки на локальный платёж в других формах недоступны.
            const serverId = String(serverEntity._id)
            const database = await getDatabase()
            assertSyncCapture(capture.session)
            await upsertEntities(entityType, [serverEntity], async () => {
              await recordLocalEntityId(entityType, localId, serverId, capture.identity)
              await database.runAsync('DELETE FROM entity_cache WHERE entity_type = ? AND entity_id = ?', entityType, localId)
              await updateOperationStatus(result.operationId, 'synced')
              assertSyncCapture(capture.session)
            })
            return
          }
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
    if (result.entityType === 'transactions' && result.entityId &&
      result.conflicts?.some(item => item.path === 'allocations') && result.entity !== undefined) {
      // Отменяем и оптимистичное удаление, и неподтверждённое поступление.
      // Сервер мог отклонить их без изменения своей даты updatedAt.
      if (result.entity?._id === result.entityId) {
        await upsertEntities('transactions', [{ ...result.entity, _id: result.entityId }])
      } else if (result.entity === null) {
        await removeCachedEntity('transactions', result.entityId)
      }
    }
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
    if (!isLocalCreate && operation.entityType !== 'personalItems') await withSyncWrite(session, () => updateOperationStatus(operation.operationId, 'syncing', {
      attempts: operation.attempts,
    }))
    let capture: LocalCreateCapture | null = null
    try {
      if (operation.entityType === 'personalItems') {
        await pushPersonalItem(operation, () => assertSyncCapture(session))
        continue
      }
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
      const payment = requestOperation.entityType === 'transactions'
      const hasField = (field: string) => Object.prototype.hasOwnProperty.call(requestOperation.payload, field)
      // Не отправляем новые поля через старый push даже после потери связи или отката сервера.
      const endpoint = payment && (hasField('partyClientId') || hasField('customPurpose'))
        ? '/mobile/v1/sync/participants'
        : payment && hasField('allocations') ? '/mobile/v1/sync/allocations' : '/mobile/v1/sync/push'
      const response = await api.post<{
        success: true
        data: { results: PushResult[] }
      }>(endpoint, { operations: [requestOperation] }, {
        assertCurrent: () => assertSyncCapture(session),
      })
      assertSyncCapture(session)
      const result = response.data.results[0]
      if (!result || result.operationId !== requestOperation.operationId) throw new Error('Сервер не вернул результат синхронизации')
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
  // The old cursor may be newer than personal records created in Web/PWA.
  const scope = 'with-personal-items'
  let cursor = fullPull ? '' : await getSyncCursor(scope)
  // Если push создания прошёл, но ответ потерялся, до повтора на телефоне
  // ещё есть local-копия. Не загружаем вторую запись с тем же requestId.
  const summary = await getOutboxSummary()
  const pending = summary.failed ? await (await getDatabase()).getAllAsync<{ operation_id: string }>(
    `SELECT operation_id FROM outbox WHERE entity_type = 'transactions' AND method = 'create'
       AND status = 'failed' AND json_array_length(payload, '$.allocations') > 0 LIMIT 100`) : []
  const headers = pending.length
    ? { 'x-pending-allocation-ids': pending.map(item => item.operation_id).join(',') } : undefined
  const tombstones: PullPayload['tombstones'] = []
  for (let page = 0; page < 100; page += 1) {
    const query = '?personalItems=1' + (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '')
    assertSyncCapture(capture)
    const response = await api.get<{ success: true; data: PullPayload }>(
      `/mobile/v1/sync/pull${query}`,
      { ...(headers && { headers }), assertCurrent: () => assertSyncCapture(capture) }
    )
    assertSyncCapture(capture)
    if (!response.data.hasMore) {
      await syncCallCoachAccess(capture.authEpoch, response.data.access?.allowCallCoach === true)
      assertSyncCapture(capture)
    }
    await withSyncWrite(capture, async () => {
      for (const [entityType, entities] of Object.entries(response.data.entities)) {
        assertSyncCapture(capture)
        const incoming = entityType === 'personalItems' ? await filterPersonalPull(entities) : entities
        await upsertEntities(entityType, incoming)
      }
      tombstones.push(...response.data.tombstones)
      if (!response.data.hasMore) {
        assertSyncCapture(capture)
        const personal = tombstones.filter(item => item.entityType === 'personalItems')
        await applyTombstones(personal.length
          ? [...tombstones.filter(item => item.entityType !== 'personalItems'), ...await filterPersonalPull(personal, true)]
          : tombstones)
        assertSyncCapture(capture)
        await setSyncCursor(response.data.cursor, scope)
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
