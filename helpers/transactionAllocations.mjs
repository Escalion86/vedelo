// Списки и редактор работают с исходным платежом. Для конкретной работы
// используем только её часть, сохраняя идентификатор общего платежа.
export const hasAllocations = (transaction) =>
  Array.isArray(transaction?.allocations) && transaction.allocations.length > 0

export const toKopecks = (amount) => {
  if (typeof amount !== 'number' && typeof amount !== 'string') return null
  const value = String(amount).trim().replace(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) return null
  const [whole, fraction = ''] = value.split('.')
  const kopecks = Number(whole + fraction.padEnd(2, '0'))
  return Number.isSafeInteger(kopecks) ? kopecks : null
}

export const transactionEventFilter = (eventId) => ({
  $or: [{ eventId }, { 'allocations.eventId': eventId }],
})

const allocatedRow = (transaction, allocation) => ({
  ...transaction,
  allocatedFromAmount: transaction.amount,
  eventId: allocation.eventId,
  category: allocation.category,
  amount: allocation.amount,
})

export const transactionsForEvent = (transactions, eventId) => {
  if (!eventId || !Array.isArray(transactions)) return []
  const id = String(eventId)
  const rows = []
  for (const transaction of transactions) {
    if (transaction?.eventId) {
      if (String(transaction.eventId) === id) rows.push(transaction)
    } else if (hasAllocations(transaction)) {
      const allocation = transaction.allocations.find((part) => String(part.eventId) === id)
      if (allocation) rows.push(allocatedRow(transaction, allocation))
    }
  }
  return rows
}

export const expandTransactions = (transactions) =>
  transactions.flatMap((transaction) =>
    hasAllocations(transaction) && !transaction.eventId
      ? transaction.allocations.map((part) => allocatedRow(transaction, part))
      : [transaction]
  )

// Фильтр статистики относится к работам, которые могут попадать в разные
// месяцы, города и даже годы. В ответе не нужны детали остальных частей.
export const transactionsForStatistics = (transactions, eventIds) => {
  const selectedIds = new Set(eventIds.map(String))
  return expandTransactions(transactions)
    .filter((row) => !row.eventId || selectedIds.has(String(row.eventId)))
    .map((row) => {
      if (!hasAllocations(row)) return row
      const { allocations, ...part } = row
      return part
    })
}

export const transactionDeletePrompt = (transaction) =>
  hasAllocations(transaction)
    ? `Удалить весь платёж на ${transaction.amount.toLocaleString('ru-RU')} ₽? Будут удалены все его части (${transaction.allocations.length}). Чтобы изменить только одну часть, отредактируйте платёж.`
    : 'Вы уверены, что хотите удалить транзакцию?'
