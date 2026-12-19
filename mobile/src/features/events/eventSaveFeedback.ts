import { useEffect, useState } from 'react'
import { AccessibilityInfo } from 'react-native'
import type { QueryClient } from '@tanstack/react-query'
import { getAuthSessionEpoch } from '../../shared/auth/tokenStore'
import type { SyncState } from '../../shared/domain/types'
import { getDatabase } from '../../shared/storage/database'
import { localDataEpoch } from '../../shared/storage/localEntityCoordination'
import { resolveLocalEntityId } from '../../shared/storage/localEntityIds'
import { subscribeSyncRunState } from '../../shared/sync/syncState'

type Receipt = { id: string; originalId: string; auth: number; epoch: number; created: number }
// An external link, a restored route or a different login must never imply a save.
const receipts = new WeakMap<QueryClient, Receipt>()
const current = (receipt: Receipt) =>
  receipt.auth === getAuthSessionEpoch() && receipt.epoch === localDataEpoch()

export const rememberEventSave = (client: QueryClient, originalId: string, id: string) => {
  receipts.set(client, {
    id, originalId, auth: getAuthSessionEpoch(), epoch: localDataEpoch(), created: Date.now(),
  })
}

// Server DTOs can omit syncStatus. An applied operation remains in the outbox
// under its original local ID, while later edits may already use the server ID.
const readProgress = async (receipt: Receipt) => {
  const id = await resolveLocalEntityId('events', receipt.id)
  const database = await getDatabase()
  const operation = await database.getFirstAsync<{ status: SyncState }>(
    `SELECT status FROM outbox WHERE entity_type = 'events' AND entity_id IN (?, ?)
     ORDER BY CASE status WHEN 'conflict' THEN 0 WHEN 'failed' THEN 1 WHEN 'synced' THEN 3 ELSE 2 END,
     created_at DESC, rowid DESC LIMIT 1`,
    receipt.originalId, id
  )
  return { id, status: operation?.status }
}

export const useEventSaveFeedback = (client: QueryClient, routeId: string) => {
  const [receipt] = useState(() => {
    const item = receipts.get(client)
    if (item && item.id === routeId && current(item) && Date.now() - item.created < 15000) return item
  })
  const active = receipt && receipt.id === routeId && current(receipt) ? receipt : undefined
  const [visible, setVisible] = useState(!!active)
  const [progress, setProgress] = useState<{ id: string; status?: SyncState }>()
  useEffect(() => {
    if (!active) return
    if (receipts.get(client) === active) receipts.delete(client)
    let request = 0
    let confirmedId: string | undefined
    const refresh = () => {
      if (!current(active)) return
      const version = ++request
      void readProgress(active).then(result => {
        if (version !== request || !current(active)) return
        setProgress(result)
        if (result.status !== 'synced') confirmedId = undefined
        else if (confirmedId !== result.id && !result.id.startsWith('local-')) {
          // A newly created event can change ID while its detail screen is open.
          confirmedId = result.id
          void client.invalidateQueries({ queryKey: ['cached-entities', 'events'] }).catch(() => undefined)
        }
      }).catch(() => {
        // A queue read failure is not proof of server acceptance.
        if (version === request && current(active)) setProgress(previous => previous && { id: previous.id })
      })
    }
    const unsubscribe = subscribeSyncRunState(refresh)
    refresh()
    return () => { request++; unsubscribe() }
  }, [active, client])
  useEffect(() => {
    if (!active || !visible) return
    let mounted = true
    const base = 6000
    let timer: ReturnType<typeof setTimeout>
    const schedule = (timeout: number) => {
      if (mounted) timer = setTimeout(() => setVisible(false), Math.max(base, timeout || base))
    }
    void AccessibilityInfo.getRecommendedTimeoutMillis(base).then(schedule, () => schedule(base))
    return () => { mounted = false; clearTimeout(timer) }
  }, [active, visible])
  return {
    id: active && progress ? progress.id : routeId,
    status: active && progress?.status,
    visible: !!active && visible,
    dismiss: () => setVisible(false),
  }
}
