import { addMonths } from './tariffMonths.mjs'

export const tariffGiftUntil = (activeUntil, unit, count, now = new Date()) => {
  const limit = unit === 'days' ? 3650 : unit === 'months' ? 120 : 0
  if (!Number.isInteger(count) || count < 1 || count > limit) return null
  const start = new Date(Math.max(+now, +new Date(activeUntil ?? now)))
  if (!Number.isFinite(+start)) return null
  if (unit === 'months') return addMonths(start, count)
  start.setDate(start.getDate() + count)
  return start
}
