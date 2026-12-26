import type { Event } from './types'

type Item = NonNullable<Event['additionalEvents']>[number]
const minute = 60_000

export const linkedEventTiming = (item: Item, now: number) => {
  if (item.kind !== 'event' || !item.date) return null
  const start = Date.parse(item.date)
  if (!Number.isFinite(start)) return null
  const explicitEnd = Date.parse(item.dateEnd || '')
  const duration = Number(item.googleDurationMinutes)
  const end = explicitEnd > start ? explicitEnd : start + (duration >= 5 && duration <= 1440 ? duration : 30) * minute
  if (now >= end) return { phase: 'past', tone: 'neutral', label: 'Прошло', next: Infinity } as const
  if (now >= start) return { phase: 'current', tone: 'success', label: 'Сейчас', next: end } as const
  const remaining = Math.ceil((start - now) / minute)
  if (remaining <= 15) return { phase: 'soon', tone: 'warning', label: `Через ${remaining} мин`, next: start - (remaining - 1) * minute } as const
  return { phase: 'future', tone: 'info', label: '', next: start - 15 * minute } as const
}

export const isPendingItem = (item: Item, now: Date) => {
  if (item.kind !== 'event') return !item.done
  const timing = linkedEventTiming(item, now.getTime())
  return timing !== null && timing.phase !== 'past'
}
