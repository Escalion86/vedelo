import { parseEventDateInput, type EventDraft } from '../../shared/domain/eventForm'
import type { Client, Transaction } from '../../shared/domain/types'
import { formatEventCardMoney, getEventCardClientName } from './eventCard'
import { hasDepositPaidTransaction, splitEventTransactions } from './eventFinance'

export type CompactSectionId = 'client' | 'services' | 'dates' | 'location' | 'finance' | 'tasks' | 'documents' | 'details' | 'status'
export const compactFieldGroups: Record<CompactSectionId, readonly string[]> = {
  client: ['clientId', 'description'], services: ['servicesIds', 'eventType'], dates: ['eventDate', 'dateEnd'],
  location: ['town', 'street', 'house', 'entrance', 'floor', 'flat', 'addressComment'],
  finance: ['contractSum', 'waitDeposit', 'depositExpectedAmount', 'depositDueAt', 'isByContract', 'financeComment'],
  tasks: [], documents: [], details: ['isTransferred', 'colleagueId', 'requestCreatedAt', 'fileImportChecked', 'calendarImportChecked'], status: ['status', 'cancelReason'],
}
export const transferSummary = (draft: EventDraft, clients: Client[]) => {
  if (!draft.values.isTransferred) return ''
  const colleague = clients.find(client => client._id === draft.values.colleagueId)
  return colleague ? `Передано: ${getEventCardClientName(colleague)}` : 'Передано коллеге'
}
export const clientSummary = (draft: EventDraft, clients: Client[]) => {
  const id = draft.values.clientId
  const client = id ? clients.find(item => item._id === id) : undefined
  return [
    client ? getEventCardClientName(client) : id ? 'Клиент недоступен на устройстве' : 'Клиент не выбран',
    draft.otherContacts.length ? `Прочих контактов: ${draft.otherContacts.length}` : '',
  ].filter(Boolean).join(' · ')
}

const dayLabel = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' })
const timeLabel = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' })

export const datesSummary = (startInput: string, endInput: string, currentYear = new Date().getFullYear()) => {
  const startIso = parseEventDateInput(startInput)
  if (!startIso) return startInput.trim() ? 'Проверьте дату начала' : 'Дата пока неизвестна'
  const endIso = parseEventDateInput(endInput)
  const start = new Date(startIso)
  const label = (date: Date) => {
    const year = date.getFullYear() === currentYear ? '' : ` ${date.getFullYear()}`
    return `${dayLabel.format(date)}${year}, ${timeLabel.format(date)}`
  }
  if (!endIso) return label(start)
  const end = new Date(endIso)
  return `${label(start)} — ${start.toDateString() === end.toDateString() ? timeLabel.format(end) : label(end)}`
}

export const tasksSummary = (tasks: EventDraft['tasks']) => {
  let next: { date: string; title: string } | undefined
  let undated = 0
  for (const task of tasks) {
    if (task.done) continue
    const date = parseEventDateInput(task.dateInput)
    if (!date) undated++
    else if (!next || date < next.date) next = { date, title: task.title?.trim() || 'Без названия' }
  }
  if (!next) return undated ? `Задач без даты: ${undated}` : 'Добавить напоминание'
  const date = new Date(next.date)
  return `${dayLabel.format(date)}, ${timeLabel.format(date)} · ${next.title}`
}

export const financeSummary = (values: EventDraft['values'], transactions: Transaction[], transactionsError?: boolean) => {
  const { totals } = splitEventTransactions(transactions)
  return [
    transactionsError ? 'Оплаты недоступны' : `Оплачено: ${formatEventCardMoney(totals.income)}`,
    !transactionsError && totals.expense ? `Затраты: ${formatEventCardMoney(totals.expense)}` : '',
    `Договорная сумма: ${Number(values.contractSum) ? formatEventCardMoney(Number(values.contractSum)) : 'не согласована'}`,
    values.waitDeposit && (transactionsError || !hasDepositPaidTransaction(transactions))
      ? `Ждём задаток${Number(values.depositExpectedAmount) ? ` ${formatEventCardMoney(Number(values.depositExpectedAmount))}` : ''}`
      : '',
  ].filter(Boolean).join(' · ')
}
export const validationSection = (message: string): CompactSectionId => {
  if (/коллег|передач|дат[ауые] заявки/i.test(message)) return 'details'
  if (/клиент|контакт недоступен|дополнительн|повторяться/i.test(message)) return 'client'
  if (/следующего контакта|срок контакта/i.test(message)) return 'tasks'
  if (/статус|причину отмены/i.test(message)) return 'status'
  if (/сумм|задат/i.test(message)) return 'finance'
  return 'dates'
}
