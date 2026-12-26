import { useEffect, useState } from 'react'
import { AppState } from 'react-native'
import type { Event } from '../../shared/domain/types'
import { linkedEventTiming } from '../../shared/domain/linkedEvent'

// Один таймер для списка, календаря и просмотра, включая границы не на целой минуте.
const listeners = new Map<(now: Date) => void, Event['additionalEvents']>()
let timer: ReturnType<typeof setTimeout> | undefined
let subscription: ReturnType<typeof AppState.addEventListener> | undefined
let paused = false

function schedule(now = Date.now()) {
  clearTimeout(timer)
  if (paused || !listeners.size) return
  let next = Infinity
  for (const items of listeners.values()) {
    if (!items) {
      next = Math.min(next, now + 30_000 - now % 30_000)
      continue
    }
    for (const item of items) {
      if (item.kind === 'event') next = Math.min(next, linkedEventTiming(item, now)?.next ?? Infinity)
      else if (!item.done && item.date) {
        const due = Date.parse(item.date)
        if (due >= now) next = Math.min(next, due + 1)
      }
    }
  }
  if (Number.isFinite(next)) timer = setTimeout(refresh, Math.min(next - Date.now(), 2_147_483_647))
}

function refresh() {
  const now = new Date()
  listeners.forEach((_, update) => update(now))
  schedule(now.getTime())
}

export function subscribeEventClock(update: (now: Date) => void, items?: Event['additionalEvents']) {
  if (!subscription) {
    paused = AppState.currentState === 'background'
    subscription = AppState.addEventListener('change', state => {
      paused = state !== 'active'
      if (paused) clearTimeout(timer)
      else refresh()
    })
  }
  listeners.set(update, items)
  update(new Date())
  schedule()
  return () => {
    listeners.delete(update)
    if (!listeners.size) {
      subscription?.remove()
      subscription = undefined
    }
    schedule()
  }
}

export function useEventClock(items: Event['additionalEvents']) {
  const [now, setNow] = useState(() => new Date())
  const linked = items?.some(item => item.kind === 'event') ? items : undefined
  useEffect(() => {
    if (linked) return subscribeEventClock(setNow, linked)
  }, [linked])
  return linked ? now : new Date()
}
