import * as Crypto from 'expo-crypto'
import { api } from '../../shared/api/client'
import { getAuthSessionEpoch } from '../../shared/auth/tokenStore'
import { isAllocationSynced } from '../../shared/domain/transactionAllocations'
import type { Event, Transaction } from '../../shared/domain/types'
import { getCachedEntity, publishEntityReadback } from '../../shared/storage/cache'
import { localDataEpoch } from '../../shared/storage/localEntityCoordination'
import { getOutboxOperation } from '../../shared/storage/outbox'
import { allocationCloseLocks } from '../../shared/storage/transactionWrites'
import { runSync } from '../../shared/sync/syncEngine'

export type CloseCandidate = {
  _id: string
  title: string
  eventDate?: string | null
  dateEnd?: string | null
  syncVersion: number
}

export function prepareAllocationCheck(eventIds: string[], source: Transaction | null, excludedId?: string) {
  const auth = getAuthSessionEpoch()
  const epoch = localDataEpoch()
  return {
    operationId: Crypto.randomUUID(),
    eventIds, excludedId,
    paymentSyncVersion: source ? (source.syncVersion ?? 1) + 1 : 1,
    isCurrent: () => auth === getAuthSessionEpoch() && epoch === localDataEpoch(),
  }
}
export type AllocationCheck = ReturnType<typeof prepareAllocationCheck>
type ConfirmedPayment = AllocationCheck & { paymentId: string }
type CheckResult =
  | { status: 'pending' | 'changed' }
  | { status: 'confirmed'; payment: ConfirmedPayment; candidates: CloseCandidate[] }

const requestGuard = (check: AllocationCheck, signal: AbortSignal) => ({
  signal,
  assertCurrent: () => {
    if (!check.isCurrent() || signal.aborted) throw new Error('SESSION_CHANGED')
  },
})

async function availableCandidates(payment: ConfirmedPayment, candidates: CloseCandidate[]) {
  const { eventIds, excludedId, paymentId, paymentSyncVersion } = payment
  const blocked = await allocationCloseLocks(paymentId, eventIds)
  const saved = await getCachedEntity<Transaction>('transactions', paymentId)
  if (!saved || saved._id !== paymentId || !isAllocationSynced(saved) || (saved.syncVersion ?? 1) !== paymentSyncVersion ||
    saved.allocations?.length !== eventIds.length || !saved.allocations.every(part => eventIds.includes(part.eventId))) return []
  const choices = new Map(candidates.map(item => [item._id, item]))
  const result: CloseCandidate[] = []
  for (const id of eventIds) {
    const choice = choices.get(id)
    if (!choice || id === excludedId || blocked.has(id)) continue
    const event = await getCachedEntity<Event>('events', id)
    if (event?.status === 'active' && isAllocationSynced(event) &&
      event.clientId === saved.clientId && (event.syncVersion ?? 1) === choice.syncVersion) result.push(choice)
  }
  return result
}

export async function checkAllocationClosing(check: AllocationCheck, signal: AbortSignal, sync: boolean): Promise<CheckResult> {
  const options = requestGuard(check, signal)
  let operation = await getOutboxOperation(check.operationId)
  options.assertCurrent()
  if (sync && operation && operation.status !== 'synced' && operation.status !== 'conflict') {
    // Сохранение уже запустило синхронизацию. Даже при ошибке pull проверяем
    // квитанцию именно этой операции, а не только оптимистичный кэш.
    await runSync().catch(() => undefined)
    options.assertCurrent()
    operation = await getOutboxOperation(check.operationId)
  }
  if (!operation || operation.entityType !== 'transactions' || operation.status === 'conflict') return { status: 'changed' }
  if (operation.status !== 'synced') return { status: 'pending' }
  // getCachedEntity разрешает local-id по квитанции подтверждённого создания.
  const saved = await getCachedEntity<Transaction>('transactions', operation.entityId)
  if (!saved || !isAllocationSynced(saved) || (saved.syncVersion ?? 1) !== check.paymentSyncVersion)
    return { status: 'changed' }
  const payment = { ...check, paymentId: saved._id }
  const response = await api.get<{ data: CloseCandidate[] }>(
    `/mobile/v1/transactions/${encodeURIComponent(saved._id)}/close-candidates?syncVersion=${check.paymentSyncVersion}`, options)
  const candidates = await availableCandidates(payment, response.data)
  options.assertCurrent()
  return { status: 'confirmed', payment, candidates }
}

export async function closeAfterPayment(payment: ConfirmedPayment, choice: CloseCandidate, signal: AbortSignal) {
  const options = requestGuard(payment, signal)
  if (!(await availableCandidates(payment, [choice])).length) throw new Error('LOCAL_CHANGES')
  options.assertCurrent()
  const path = `/mobile/v1/events/${encodeURIComponent(choice._id)}`
  const { paymentId, paymentSyncVersion } = payment
  let event: Event
  try {
    event = (await api.put<{ data: Event }>(path, {
      status: 'closed',
      afterPayment: { paymentId, paymentSyncVersion, eventSyncVersion: choice.syncVersion },
    }, options)).data
  } catch {
    // Ответ мог потеряться после записи. Проверяем результат до повтора.
    options.assertCurrent()
    event = (await api.get<{ data: Event }>(path, options)).data
  }
  options.assertCurrent()
  if (event._id !== choice._id || event.status !== 'closed') throw new Error('NOT_CLOSED')
  // Ошибка публикации локальной копии не отменяет закрытия на сервере.
  return publishEntityReadback<Event>('events', event, payment.isCurrent, () => {})
    .then(() => true, () => false)
}
