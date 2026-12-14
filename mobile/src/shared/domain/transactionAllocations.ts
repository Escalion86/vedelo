import type { Client, Event, Transaction, TransactionAllocation } from './types'

export const hasAllocations = (transaction?: Record<string, unknown> | null) =>
  Array.isArray(transaction?.allocations) && transaction.allocations.length > 0

// В кэше и общих суммах остаётся исходная транзакция. Проекция для карточки
// сохраняет её ID и признак распределения. Повторно её не разворачиваем.
export const transactionParts = <T extends { eventId?: string | null; allocations?: TransactionAllocation[] }>(transaction: T): T[] =>
  !transaction.eventId && transaction.allocations?.length
    ? transaction.allocations.map(({ eventId, amount, category }) => ({ ...transaction, eventId, amount, category }))
    : [transaction]

export const eventTransactionsFor = (transactions: Transaction[], eventId?: string | null) => {
  if (!eventId) return []
  const rows: Transaction[] = []
  for (const transaction of transactions) {
    if (transaction.eventId === eventId) rows.push(transaction)
    else if (!transaction.eventId) {
      const part = transaction.allocations?.find(item => item.eventId === eventId)
      if (part) rows.push({ ...transaction, eventId, amount: part.amount, category: part.category })
    }
  }
  return rows
}

export const groupTransactionsByEvent = (transactions: Transaction[]) => {
  const grouped = new Map<string, Transaction[]>()
  for (const transaction of transactions) {
    for (const row of transactionParts(transaction)) {
      if (!row.eventId) continue
      const items = grouped.get(row.eventId) || []
      items.push(row)
      grouped.set(row.eventId, items)
    }
  }
  return grouped
}

export type AllocationRow = Omit<TransactionAllocation, 'amount'> & { amount: string }

export const isAllocationSynced = (item?: Client | Event | Transaction | null) =>
  Boolean(item?._id && !item._id.startsWith('local-') && (!item.syncStatus || item.syncStatus === 'synced'))

export const toKopecks = (amount?: number | string | null) => {
  const raw = String(amount ?? '').replace(/\s/g, '').replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(raw)) return null
  const [whole, fraction = ''] = raw.split('.')
  const value = Number(whole + fraction.padEnd(2, '0'))
  return Number.isSafeInteger(value) && Math.round((value / 100) * 100) === value ? value : null
}

export const suggestAllocation = (event?: Event, payments: Transaction[] = []): AllocationRow => {
  const facts = payments.filter(item => item.type === 'income' && item.paymentMethod !== 'obligation')
  const deposit = event?.waitDeposit && !facts.some(item =>
    ['deposit', 'advance'].includes(item.category || '') && item.amount > 0)
  const paid = facts.reduce((sum, item) =>
    ['deposit', 'advance', 'final_payment', 'client_payment'].includes(item.category || '')
      ? sum + (toKopecks(item.amount) ?? 0) : sum, 0)
  const expected = deposit ? toKopecks(event?.depositExpectedAmount)
    : Math.max(0, (toKopecks(event?.contractSum) ?? 0) - paid)
  return {
    eventId: event?._id || '',
    category: deposit ? 'deposit' : 'final_payment',
    amount: expected ? String(expected / 100) : '',
  }
}

export const validateAllocationPayment = (values: Partial<Transaction>, events: Event[], clients: Client[]) => {
  if (values.type !== 'income' || !['transfer', 'account', 'cash', 'barter'].includes(values.paymentMethod || ''))
    return 'Распределить можно только полученный платёж.'
  if (!isAllocationSynced(clients.find(client => client._id === values.clientId)))
    return 'Выберите синхронизированного клиента.'
  const total = toKopecks(values.amount)
  if (!total) return 'Введите общую сумму платежа с точностью до копейки.'
  const rows = values.allocations
  if (!rows || rows.length === 1 || (rows.length > 0 && values.eventId))
    return 'Для распределения выберите хотя бы две разные работы.'
  const seen = new Set<string>()
  let sum = 0
  for (const row of rows.length ? rows : [values]) {
    if (!row.eventId) return 'Выберите работу в каждой строке.'
    if (seen.has(row.eventId)) return 'Укажите каждую работу только один раз.'
    const event = events.find(item => item._id === row.eventId)
    if (event?.status !== 'active' || event.clientId !== values.clientId || !isAllocationSynced(event))
      return 'Выберите синхронизированные подтверждённые работы одного клиента.'
    const amount = toKopecks(row.amount)
    if (!amount || !['deposit', 'final_payment'].includes(row.category || ''))
      return 'Укажите сумму и категорию в каждой строке.'
    sum += amount
    seen.add(row.eventId)
  }
  if (sum === total) return null
  const difference = (Math.abs(total - sum) / 100).toLocaleString('ru-RU')
  return `${sum > total ? 'Сверх суммы платежа' : 'Осталось распределить'} — ${difference} ₽`
}

export const allocationLockReason = (transaction: Transaction | null, events: Event[], clients: Client[]) => {
  if (!transaction?.allocations) return ''
  if (!isAllocationSynced(transaction)) return 'Сначала завершите синхронизацию платежа.'
  if (!transaction.allocations.length) return ''
  if (!isAllocationSynced(clients.find(client => client._id === transaction.clientId)))
    return 'Клиент недоступен. Обновите данные и откройте платёж заново.'
  for (const part of transaction.allocations) {
    const event = events.find(item => item._id === part.eventId)
    if (event?.status === 'closed') return 'Платёж доступен только для просмотра. Одна из связанных работ закрыта.'
    if (!event || !isAllocationSynced(event) || event.clientId !== transaction.clientId)
      return 'Связанная работа недоступна. Обновите данные и откройте платёж заново.'
  }
  return ''
}
