import type { Event, Transaction } from './types'
import { groupTransactionsByEvent } from './transactionAllocations'
import { addMoney, paymentSummary } from './paymentSummary.generated'

export const TRANSACTION_CATEGORIES = [
  { value: 'deposit', label: 'Задаток', type: 'income' },
  { value: 'final_payment', label: 'Остаток оплаты', type: 'income' },
  { value: 'referral_in', label: 'Рекомендация (входящий %)', type: 'income' },
  { value: 'tips', label: 'Чаевые', type: 'income' },
  { value: 'referral_out', label: 'Рекомендация (исходящий %)', type: 'expense' },
  { value: 'refund', label: 'Возврат клиенту', type: 'expense' },
  { value: 'organizer', label: 'Организатору', type: 'expense' },
  { value: 'travel', label: 'Дорога', type: 'expense' },
  { value: 'taxes', label: 'Налоги', type: 'expense' },
  { value: 'expense', label: 'Расходники', type: 'expense' },
  { value: 'other', label: 'Другое', type: 'both' },
] as const

export const categoryLabel = (value?: string) =>
  TRANSACTION_CATEGORIES.find((item) => item.value === value)?.label || value || 'Без категории'

export const parseTransactionDateInput = (value: string) => {
  const match = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return undefined
  const [, year, month, day] = match.map(Number)
  const date = new Date(year, month - 1, day, 12)
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) return undefined
  return date.toISOString()
}

export const formatTransactionDateInput = (value?: string | null) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const offset = date.getTimezoneOffset() * 60_000
  return new Date(date.getTime() - offset).toISOString().slice(0, 10)
}

export const summarizeTransactions = (transactions: Transaction[]) => {
  const { income, expense, promisedIncome, plannedExpense } = paymentSummary(transactions)
  return { income, expense, obligation: addMoney(promisedIncome, plannedExpense) }
}

export type EventPaymentControl = {
  event: Event
  paid: number
  contractRemaining: number
  depositPaid: number
  depositRemaining: number
  depositPending: boolean
}

export const buildEventPaymentControl = (
  events: Event[],
  transactions: Transaction[],
): EventPaymentControl[] => {
  const byEvent = groupTransactionsByEvent(transactions)
  return events
    .filter((event) => event.status === 'active')
    .map((event) => {
      const { paid, remaining, depositPaid, depositRemaining, depositPending } =
        paymentSummary(byEvent.get(event._id) || [], event)
      return { event, paid, contractRemaining: remaining, depositPaid, depositRemaining, depositPending }
    })
    .filter((row) => row.contractRemaining > 0 || row.depositPending)
    .sort((a, b) => new Date(a.event.eventDate || 0).getTime() - new Date(b.event.eventDate || 0).getTime())
}
