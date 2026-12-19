import type { Event, Transaction } from '../../shared/domain/types'
import { getEventCardFinance } from './eventCard'
import { parseEventDateInput } from '../../shared/domain/eventForm'

export const getEventDetailFinance = (event: Event, transactions: Transaction[]) => {
  const summary = getEventCardFinance(event, transactions)
  return { ...summary, clientPaid: summary.paid }
}
const dateValue = (value?: string | null) => {
  if (!value) return null
  const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? parseEventDateInput(value) || NaN : value)
  return Number.isFinite(date.getTime()) ? date : null
}
export const detailDate = (value?: string | null) => dateValue(value)?.toLocaleString('ru-RU') || 'Не указано'
export const eventDuration = (event: Event) => {
  const start = dateValue(event.eventDate), end = dateValue(event.dateEnd)
  if (!start || !end || end < start) return ''
  const minutes = Math.round((end.getTime() - start.getTime()) / 60_000)
  return `${Math.floor(minutes / 60)} ч ${minutes % 60} мин`
}
export const eventActionReasons = (event: Event, online: boolean) => ({
  payment: event.status === 'active' ? '' : 'Оплату или расход можно добавить только в статусе «Подтверждено».',
  history: event._id.startsWith('local-') ? 'История появится после первой синхронизации.' : '',
  conversations: event._id.startsWith('local-') ? 'Переписки доступны после первой синхронизации.'
    : !online ? 'Для переписок нужен интернет.' : '',
})
