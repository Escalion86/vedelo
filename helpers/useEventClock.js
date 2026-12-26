'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { getAdditionalEventEnd } from './additionalEvents.js'

const listeners = new Set()
let timer
let snapshot = null
const getSnapshot = () => snapshot
const inactive = () => null
const skip = () => () => {}

let deadline = Infinity
const minute = 60000
function schedule(at) {
  if (at >= deadline || document.hidden || !listeners.size) return
  clearTimeout(timer)
  deadline = at
  timer = setTimeout(refresh, Math.max(0, at - Date.now()))
}

// Задача просрочена строго после срока. Границы интервала события включают
// секунды и требуют отдельного пробуждения, но не отдельного таймера.
function scheduleMinute() {
  const now = snapshot.getTime()
  const offset = now % minute
  schedule(now + (offset ? minute - offset : 0) + 1)
}

function consider(item, now) {
  if (item?.kind !== 'event') return
  const end = getAdditionalEventEnd(item)?.getTime()
  if (!(end > now)) return
  const start = +new Date(item.date)
  if (start <= now) schedule(end)
  else schedule(start - Math.min(15, Math.ceil((start - now) / minute) - 1) * minute)
}

export function useEventBoundaries(items, now) {
  useEffect(() => {
    if (!items || !now) return
    if (!Array.isArray(items)) return consider(items, +now)
    for (const row of items) {
      if (Array.isArray(row?.additionalEvents)) {
        for (const item of row.additionalEvents) consider(item, +now)
      } else consider(row, +now)
    }
  }, [items, now])
}

function refresh() {
  clearTimeout(timer)
  deadline = Infinity
  if (document.hidden) return
  snapshot = new Date()
  listeners.forEach((notify) => notify())
  scheduleMinute()
}

function subscribe(notify) {
  listeners.add(notify)
  if (listeners.size === 1) {
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('pageshow', refresh)
    snapshot = new Date()
    window.addEventListener('focus', refresh)
    scheduleMinute()
  }
  return () => {
    listeners.delete(notify)
    if (!listeners.size) {
      clearTimeout(timer)
      deadline = Infinity
      snapshot = null
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('pageshow', refresh)
    }
  }
}

export function useEventClock(enabled = true, items) {
  const [initial] = useState(() => new Date())
  const now = useSyncExternalStore(
    enabled ? subscribe : skip,
    enabled ? getSnapshot : inactive,
    inactive
  ) ?? initial
  useEventBoundaries(enabled ? items : null, now)
  return now
}
