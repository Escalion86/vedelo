import * as Crypto from 'expo-crypto'
import { getStoredUser } from '../auth/tokenStore'
import { isOwnedPersonalItem, personalValues, validatePersonalValues, type PersonalItem, type PersonalValues } from '../domain/personalItems'
import { markSyncPending, refreshSyncStateFromQueue } from '../sync/syncState'
import { getCachedEntity, removeCachedEntity, upsertEntities } from './cache'
import { assertLocalDataEpoch, localDataEpoch, withLocalEntityWrite } from './localEntityCoordination'
import { assertLocalEntityIdentity, localEntityIdentity, resolveLocalEntityId } from './localEntityIds'
import { enqueueOperation, updateOperationStatus } from './outbox'

export const personalType = 'personalItems'

// One durable operation per record. Edits during a request remain in the cache
// with a new revision. The acknowledgement queues that revision atomically.
export const queuePersonalItem = (item: PersonalItem) => enqueueOperation({
  entityType: personalType,
  entityId: item._id,
  method: item._id.startsWith('local-') ? 'create' : item.deletedAt ? 'delete' : 'update',
  payload: personalValues(item),
  baseVersion: String(item.syncVersion),
  baseValues: {
    ownerUserId: item.ownerUserId, tenantId: item.tenantId,
    revision: item.revision, requestId: item.requestId,
  },
}, item.revision, false)

export const writePersonalItem = async (
  base: PersonalItem | undefined,
  values: PersonalValues | 'delete' | 'useServer',
  owner: { _id: string; tenantId: string }
) => {
  const epoch = localDataEpoch()
  const identity = await localEntityIdentity()
  const result = await withLocalEntityWrite(async () => {
    assertLocalDataEpoch(epoch)
    await assertLocalEntityIdentity(identity)
    const user = await getStoredUser()
    if (!user || owner._id !== user._id || owner.tenantId !== user.tenantId) throw new Error('Сменился пользователь.')
    const current = base ? await getCachedEntity<PersonalItem>(personalType, base._id) : null
    // Saving a pending record may race its acknowledgement. Accept the new
    // server ID/version only if all fields the user saw are unchanged.
    const acknowledged = base?.syncStatus === 'pending' && current && !current.syncStatus &&
      JSON.stringify(personalValues(base)) === JSON.stringify(personalValues(current))
    if (base && (!current || !isOwnedPersonalItem(current, user) || !isOwnedPersonalItem(base, user) ||
      current.deletedAt || current.requestId !== base.requestId ||
      (!acknowledged && (current.revision !== base.revision || current.syncVersion !== base.syncVersion ||
      current.syncStatus !== base.syncStatus)))) {
      throw new Error('Запись изменилась. Откройте её заново и проверьте данные.')
    }
    const conflict = current?.conflict
    const remote = conflict?.remote
    if (values === 'useServer') {
      if (!current || !conflict) throw new Error('Нет конфликта.')
      const resolve = () => updateOperationStatus(conflict.operationId, 'synced')
      if (remote && !remote.deletedAt) await upsertEntities(personalType, [remote], resolve)
      else if (remote?.deletedAt || current._id.startsWith('local-')) await removeCachedEntity(personalType, current._id, resolve)
      else throw new Error('Исправьте данные и сохраните запись.')
      return null
    }
    if (!current && values === 'delete') throw new Error('Запись не найдена.')
    if (remote?.deletedAt) throw new Error('Запись удалена на сервере.')
    const data = values === 'delete' ? personalValues(current!) : validatePersonalValues(values)
    if (data.clientId) data.clientId = await resolveLocalEntityId('clients', data.clientId)
    const now = new Date().toISOString()
    const revision = Crypto.randomUUID()
    const item: PersonalItem = {
      ...data,
      _id: current?._id || 'local-' + revision,
      requestId: current?.requestId || revision,
      tenantId: user.tenantId, ownerUserId: user._id,
      updatedAt: now, revision,
      completedAt: data.status === 'completed' ? current?.completedAt || now : null,
      deletedAt: values === 'delete' ? now : null,
      syncVersion: remote?.syncVersion ?? current?.syncVersion ?? 0,
      syncStatus: 'pending',
    }
    assertLocalDataEpoch(epoch)
    await assertLocalEntityIdentity(identity)
    await upsertEntities(personalType, [item], async () => {
      if (conflict) await updateOperationStatus(conflict.operationId, 'synced')
      if (current?.syncStatus !== 'pending') await queuePersonalItem(item)
      assertLocalDataEpoch(epoch)
    })
    return item
  })
  assertLocalDataEpoch(epoch)
  if (result) await markSyncPending().catch(() => undefined)
  else await refreshSyncStateFromQueue().catch(() => undefined)
  return result
}
