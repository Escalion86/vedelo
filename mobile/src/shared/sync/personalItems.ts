import { api } from '../api/client'
import { ApiError } from '../api/errors'
import { getStoredUser } from '../auth/tokenStore'
import { isOwnedPersonalItem, personalValues, type PersonalItem } from '../domain/personalItems'
import { getCachedEntity, removeCachedEntity, upsertEntities } from '../storage/cache'
import { getDatabase } from '../storage/database'
import { withLocalEntityWrite } from '../storage/localEntityCoordination'
import { assertLocalEntityIdentity, localEntityIdentity, recordLocalEntityId } from '../storage/localEntityIds'
import { updateOperationStatus, type OutboxOperation } from '../storage/outbox'
import { personalType, queuePersonalItem } from '../storage/personalItems'

const currentOwner = async () => {
  const owner = await getStoredUser()
  if (!owner?._id || !owner.tenantId) throw new Error('Сменился пользователь.')
  return owner
}

// Called under the sync write lock. Preserve unsent edits, including a local
// create for which the server applied POST but the response never arrived.
export const filterPersonalPull = async <T extends { _id?: string; entityId?: string; requestId?: unknown }>(
  rows: T[], tombstones = false
) => {
  if (!rows.length) return rows
  const owner = await currentOwner()
  const db = await getDatabase()
  const pending = await db.getAllAsync<{ entity_id: string; request_id: string }>(
    "SELECT entity_id, json_extract(base_values, '$.requestId') AS request_id FROM outbox " +
    "WHERE entity_type = ? AND status != 'synced'", personalType)
  const ids = new Set(pending.map(op => op.entity_id))
  const creating = new Set(pending.map(op => op.request_id))
  return rows.filter(row => !ids.has(row._id || row.entityId || '') && (tombstones ||
    (isOwnedPersonalItem(row as unknown as PersonalItem, owner) && !creating.has(String(row.requestId)))))
}

export const pushPersonalItem = async (op: OutboxOperation, assertCurrent: () => void) => {
  const owner = await currentOwner()
  const identity = await localEntityIdentity()
  const check = async () => {
    assertCurrent()
    await assertLocalEntityIdentity(identity)
    if (op.baseValues?.ownerUserId !== owner._id || op.baseValues?.tenantId !== owner.tenantId)
      throw new Error('Запись принадлежит другому пользователю.')
    const item = await getCachedEntity<PersonalItem>(personalType, op.entityId)
    assertCurrent()
    if (!item || !isOwnedPersonalItem(item, owner) || item.requestId !== op.baseValues.requestId)
      throw new Error('Не удалось проверить запись.')
    return item
  }
  const request = await withLocalEntityWrite(async () => {
    const current = await check()
    const db = await getDatabase()
    // Freeze the first submitted snapshot. Retries must send the original
    // requestId, version and content, even after an application restart.
    if (!op.baseValues?.submitted) {
      if (current.deletedAt && op.method === 'create') {
        await removeCachedEntity(personalType, current._id, () => updateOperationStatus(op.operationId, 'synced'))
        return null
      }
      const method = current.deletedAt ? 'delete' as const : op.method
      const payload = personalValues(current)
      const base = { ...op.baseValues, submitted: true, revision: current.revision }
      if (payload.clientId?.startsWith('local-')) throw new Error('Дождитесь синхронизации клиента.')
      await db.runAsync(
        "UPDATE outbox SET method = ?, payload = ?, base_values = ?, status = 'syncing' WHERE operation_id = ?",
        method, JSON.stringify(payload), JSON.stringify(base), op.operationId)
      return { method, payload, revision: current.revision }
    }
    await updateOperationStatus(op.operationId, 'syncing')
    return { method: op.method, payload: op.payload, revision: op.baseValues.revision }
  })
  if (!request) return
  const path = '/personal-items/' + encodeURIComponent(op.entityId)
  const version = { syncVersion: Number(op.baseVersion) }
  const options = { assertCurrent }
  const { method, payload, revision } = request
  const verify = (item: PersonalItem) => {
    if (!item || !isOwnedPersonalItem(item, owner) || !item._id || !item.syncVersion ||
      (method === 'create' ? item.requestId !== op.baseValues?.requestId : item._id !== op.entityId))
      throw new Error('Сервер не подтвердил запись.')
  }
  let server: PersonalItem
  type Response = { success: true; data: PersonalItem }
  try {
    assertCurrent()
    const response = method === 'create'
      ? await api.post<Response>('/personal-items', { ...payload, requestId: op.baseValues?.requestId }, options)
      : method === 'delete'
        ? await api.delete<Response>(path, version, options)
        : await api.put<Response>(path, { ...payload, ...version }, options)
    server = response.data
    verify(server)
    if (method === 'delete' && !server.deletedAt) throw new Error('Сервер не подтвердил удаление.')
  } catch (error) {
    if (!(error instanceof ApiError) || ![400, 409, 422].includes(error.status)) throw error
    const remote = error.conflictData as PersonalItem | undefined
    if (remote) verify(remote)
    await withLocalEntityWrite(async () => {
      const current = await check()
      const conflict = { operationId: op.operationId, message: error.message, remote }
      const id = remote?._id ?? current._id
      await upsertEntities(personalType, [{ ...current, _id: id, syncStatus: 'conflict', conflict, deletedAt: null }], async () => {
        if (id !== current._id) {
          const db = await getDatabase()
          await recordLocalEntityId(personalType, current._id, id, identity)
          await db.runAsync('DELETE FROM entity_cache WHERE entity_type = ? AND entity_id = ?', personalType, current._id)
          await db.runAsync('UPDATE outbox SET entity_id = ? WHERE operation_id = ?', id, op.operationId)
        }
        await updateOperationStatus(op.operationId, 'conflict', { lastError: 'Откройте запись в разделе «Задачи».' })
        assertCurrent()
      })
    })
    return
  }
  await withLocalEntityWrite(async () => {
    const current = await check()
    const db = await getDatabase()
    const followUp = revision !== current.revision
    const next = followUp ? { ...current, _id: server._id, syncVersion: server.syncVersion } : server
    const complete = async () => {
      if (method === 'create') {
        await recordLocalEntityId(personalType, current._id, server._id, identity)
        await db.runAsync('DELETE FROM entity_cache WHERE entity_type = ? AND entity_id = ?', personalType, current._id)
      }
      await updateOperationStatus(op.operationId, 'synced')
      if (followUp && !server.deletedAt) await queuePersonalItem(next)
      assertCurrent()
    }
    if (server.deletedAt) await removeCachedEntity(personalType, server._id, complete)
    else await upsertEntities(personalType, [next], complete)
  })
}
