import type { Client, Event, Transaction } from '../domain/types'
import { allocationLockReason, hasAllocations, isAllocationSynced, validateAllocationPayment } from '../domain/transactionAllocations'
import { getCachedEntity } from './cache'
import { getDatabase } from './database'

const changed = 'Платёж изменился. Откройте его заново и проверьте распределение.'
const pending = 'Сначала завершите синхронизацию платежа.'

// Загрузка с сервера могла заменить оптимистичную запись в кэше. Проверяем
// саму очередь, включая предыдущую привязку перенесённого платежа.
export async function allocationCloseLocks(paymentId: string, eventIds: string[]) {
  const rows = await (await getDatabase()).getAllAsync<{
    entity_type: string; entity_id: string; method: string; payload: string; base_values: string | null
  }>(`SELECT entity_type, entity_id, method, payload, base_values FROM outbox
       WHERE entity_type IN ('events', 'transactions') AND status <> 'synced'`)
  const blocked = new Set<string>()
  for (const row of rows) {
    if (row.entity_type === 'events') {
      blocked.add(row.entity_id)
      continue
    }
    if (row.entity_id === paymentId) return new Set(eventIds)
    const values: Partial<Transaction> = JSON.parse(row.payload)
    // У старых удалений нет ни связи, ни записи в кэше для её восстановления.
    if (row.method === 'delete' && !values.eventId && !values.allocations?.length) return new Set(eventIds)
    for (const item of [values, row.base_values && JSON.parse(row.base_values)] as (Partial<Transaction> | null)[]) {
      if (item?.eventId) blocked.add(item.eventId)
      for (const part of item?.allocations || []) blocked.add(part.eventId)
    }
  }
  return blocked
}

// Проверяем повторно под общей блокировкой записи. Пока форма была открыта,
// pull мог заменить платёж, клиента или одну из связанных работ.
export async function checkAllocationWrite(
  id: string | undefined,
  cached: Record<string, unknown> | null,
  opened?: Record<string, unknown>,
  patch?: Record<string, unknown>,
) {
  const current = cached as Transaction | null
  const source = opened as Transaction | undefined
  const next = patch as Partial<Transaction> | undefined
  const wasSplit = hasAllocations(current)
  const explicit = next && Object.prototype.hasOwnProperty.call(next, 'allocations')
  if (!explicit && !wasSplit && !hasAllocations(source)) {
    // У перехода к одной работе до ответа сервера остаётся явный [].
    if (current?.allocations && !isAllocationSynced(current)) throw new Error(pending)
    return false
  }
  if (id) {
    if (!current || !source || current._id !== id || source._id !== id ||
      (source.syncVersion ?? 1) !== (current.syncVersion ?? 1) ||
      hasAllocations(source) !== wasSplit || (wasSplit && (source.eventId || source.amount !== current.amount)))
      throw new Error(changed)
    if (!isAllocationSynced(current) || !isAllocationSynced(source)) throw new Error(pending)
    const database = await getDatabase()
    const queued = await database.getFirstAsync(
      "SELECT operation_id FROM outbox WHERE entity_type = 'transactions' AND entity_id = ? AND status <> 'synced' LIMIT 1", id)
    if (queued) throw new Error(pending)
  }
  if (next && (!Array.isArray(next.allocations) || (!wasSplit && !next.allocations.length)))
    throw new Error(changed)

  const payments = [current, next].filter((row): row is Partial<Transaction> => !!row)
  const eventIds = new Set<string>()
  const clientIds = new Set<string>()
  for (const payment of payments) {
    if (payment.eventId) eventIds.add(payment.eventId)
    if (payment.clientId) clientIds.add(payment.clientId)
    for (const item of payment.allocations || []) eventIds.add(item.eventId)
  }
  if ([...eventIds, ...clientIds].some(value => !value || value.startsWith('local-')))
    throw new Error('Сначала синхронизируйте клиента и связанные работы.')
  const events = await Promise.all([...eventIds].map(async eventId => {
    const event = await getCachedEntity<Event>('events', eventId)
    if (!event || !isAllocationSynced(event)) throw new Error('Сначала синхронизируйте связанные работы.')
    if (event.status === 'closed') throw new Error('Одна из связанных работ закрыта.')
    const retained = next?.eventId === eventId || next?.allocations?.some(part => part.eventId === eventId)
    if (id && (!retained || next?.paymentMethod === 'barter') &&
      event.documents?.some(doc => 'transactionId' in doc && doc.transactionId === id))
      throw new Error('Сначала отвяжите чек от платежа в документах работы.')
    return event
  }))
  const clients = await Promise.all([...clientIds].map(async clientId => {
    const client = await getCachedEntity<Client>('clients', clientId)
    if (!client || !isAllocationSynced(client)) throw new Error('Сначала синхронизируйте клиента.')
    return client
  }))
  const reason = allocationLockReason(current, events, clients) || (next && validateAllocationPayment(next, events, clients))
  if (reason) throw new Error(reason)
  return true
}
