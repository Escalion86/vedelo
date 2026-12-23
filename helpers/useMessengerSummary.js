'use client'

import { useQuery } from '@tanstack/react-query'
import { queryKeys } from '@helpers/queryKeys'
import {
  isRadistMaxPushId,
  RADIST_MAX_PUSH_IDS_HEADER,
  RADIST_MAX_PUSH_IDS_LIMIT,
  RADIST_MAX_PUSH_TYPE,
} from '@helpers/radistMaxPush'

const cabinetIsVisible = () =>
  typeof document !== 'undefined' && document.visibilityState === 'visible'

const getRadistMaxPushes = async () => {
  const byId = new Map()
  if (!cabinetIsVisible()) return byId
  try {
    const registration = await navigator.serviceWorker?.getRegistration?.('/')
    const notifications = await registration?.getNotifications?.() || []
    for (const notification of notifications) {
      const { type, radistMessageId: id } = notification.data || {}
      if (type !== RADIST_MAX_PUSH_TYPE || !isRadistMaxPushId(id)) continue
      if (!byId.has(id)) byId.set(id, [])
      byId.get(id).push(notification)
    }
  } catch {
    return new Map()
  }
  return byId
}

let nextPushOffset = 0

export const fetchMessengerSummary = async ({ signal } = {}) => {
  const pushes = await getRadistMaxPushes()
  const pushIds = cabinetIsVisible() ? [...pushes.keys()] : []
  const start = nextPushOffset < pushIds.length ? nextPushOffset : 0
  const batch = pushIds.slice(start, start + RADIST_MAX_PUSH_IDS_LIMIT)
  // Следующее обновление проверит оставшиеся, даже если первая пачка не закрылась.
  nextPushOffset = start + batch.length < pushIds.length ? start + batch.length : 0
  const response = await fetch('/api/clients/messenger-summary', {
    signal,
    ...(batch.length ? { cache: 'no-store', headers: { [RADIST_MAX_PUSH_IDS_HEADER]: batch.join(',') } } : {}),
  })
  const result = await response.json().catch(() => ({}))
  if (!response.ok || result?.success === false) {
    throw new Error(result?.error?.message || 'Не удалось загрузить чаты')
  }
  if (batch.length && !signal?.aborted && cabinetIsVisible() &&
      result?.success === true && Array.isArray(result.readRadistMaxPushIds)) {
    const readIds = new Set(result.readRadistMaxPushIds)
    for (const id of batch) {
      if (!readIds.has(id)) continue
      for (const notification of pushes.get(id)) {
        try { notification.close() } catch { /* Не мешаем обновлению сводки. */ }
      }
    }
  }
  return result?.data
}

export const useMessengerSummaryQuery = (options = {}) =>
  useQuery({
    queryKey: queryKeys.messengerSummary,
    queryFn: fetchMessengerSummary,
    staleTime: 15 * 1000,
    refetchOnWindowFocus: 'always',
    refetchInterval: 30 * 1000,
    refetchIntervalInBackground: false,
    ...options,
  })
