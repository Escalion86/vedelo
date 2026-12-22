export const SERVER_SYNC_QUEUE_KEY = 'artistcrm:server-sync-queue'
export const SERVER_SYNC_QUEUE_CHANGED_EVENT = 'artistcrm:server-sync-queue-changed'
export const SERVER_SYNC_FLUSH_NOW_EVENT = 'artistcrm:server-sync-flush-now'
export const SERVER_SYNC_FLUSH_LOCK = 'artistcrm-server-sync'
const SERVER_SYNC_WRITE_LOCK = 'artistcrm-server-sync-write'
const LEGACY_SYNC_WARNING_LOCK = 'vedelo:legacy-sync-warning'
const MAX_QUEUE_SIZE = 500
const QUEUE_STATUSES = new Set([
  'pending',
  'syncing',
  'failed',
  'conflict',
  'synced',
])
const RETRY_BACKOFF_MS = [5000, 30000, 120000, 600000]

export const isUnassignedServerSyncItem = (item) => !item?.ownerKey
export const belongsToServerSyncOwner = (item, ownerKey) =>
  Boolean(ownerKey) && item?.ownerKey === ownerKey

const toIsoString = (value) => {
  const date = value ? new Date(value) : new Date()
  if (Number.isNaN(date.getTime())) return new Date().toISOString()
  return date.toISOString()
}

const toTime = (value) => {
  if (!value) return 0
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 0 : date.getTime()
}

const normalizeStatus = (status) =>
  QUEUE_STATUSES.has(status) ? status : 'pending'

const getBackoffMs = (attempts) => {
  const index = Math.max(0, Number(attempts || 1) - 1)
  return RETRY_BACKOFF_MS[Math.min(index, RETRY_BACKOFF_MS.length - 1)]
}

const isReadyToSync = (item, now) => {
  const status = normalizeStatus(item?.status)
  if (status === 'pending') return true
  if (status !== 'failed') return false
  const retryAt = item?.nextRetryAt ? toTime(item.nextRetryAt) : 0
  return retryAt === 0 || retryAt <= toTime(now)
}

export const createServerSyncQueueItem = (item, now = new Date()) => {
  const timestamp = toIsoString(now)
  return {
    ...item,
    method: String(item?.method || 'POST').toUpperCase(),
    status: normalizeStatus(item?.status),
    attempts: Number.isFinite(Number(item?.attempts))
      ? Number(item.attempts)
      : 0,
    createdAt: item?.createdAt || timestamp,
    updatedAt: timestamp,
    nextRetryAt: item?.nextRetryAt ?? null,
    lastError: item?.lastError || '',
  }
}

export const markServerSyncQueueItemSyncing = (item, now = new Date()) => ({
  ...createServerSyncQueueItem(item, now),
  status: 'syncing',
  updatedAt: toIsoString(now),
})

export const markServerSyncQueueItemFailed = (
  item,
  error,
  now = new Date()
) => {
  const timestamp = toIsoString(now)
  const attempts = Number(item?.attempts || 0) + 1
  const retryAt = new Date(toTime(timestamp) + getBackoffMs(attempts))

  return {
    ...createServerSyncQueueItem(item, timestamp),
    status: 'failed',
    attempts,
    updatedAt: timestamp,
    nextRetryAt: retryAt.toISOString(),
    lastError:
      typeof error === 'string'
        ? error
        : error?.message
          ? String(error.message)
          : 'sync_failed',
  }
}

export const markServerSyncQueueItemConflict = (
  item,
  error,
  now = new Date()
) => ({
  ...createServerSyncQueueItem(item, now),
  status: 'conflict',
  updatedAt: toIsoString(now),
  nextRetryAt: null,
  lastError:
    typeof error === 'string'
      ? error
      : error?.message
        ? String(error.message)
        : 'sync_conflict',
})

export const markServerSyncQueueItemSynced = (item, now = new Date()) => ({
  ...createServerSyncQueueItem(item, now),
  status: 'synced',
  updatedAt: toIsoString(now),
  nextRetryAt: null,
  lastError: '',
})

export const getReadyServerSyncQueueItems = (queue = [], now = new Date()) =>
  (Array.isArray(queue) ? queue : []).filter((item) => isReadyToSync(item, now))

export const removeSyncedServerSyncQueueItems = (
  queue = [],
  now = new Date(),
  shouldClean = () => true
) =>
  (Array.isArray(queue) ? queue : [])
    .filter((item) => !shouldClean(item) || normalizeStatus(item?.status) !== 'synced')
    .map((item) =>
      shouldClean(item) && normalizeStatus(item?.status) === 'syncing'
        ? {
            ...createServerSyncQueueItem(item, now),
            status: 'pending',
            updatedAt: toIsoString(now),
          }
        : item
    )

export const getServerSyncQueueSummary = (queue = [], now = new Date()) => {
  const summary = {
    total: 0,
    pending: 0,
    syncing: 0,
    failed: 0,
    conflict: 0,
    synced: 0,
    ready: 0,
    waitingRetry: 0,
  }

  ;(Array.isArray(queue) ? queue : []).forEach((item) => {
    const status = normalizeStatus(item?.status)
    summary.total += 1
    summary[status] += 1
    if (isReadyToSync(item, now)) summary.ready += 1
    if (
      status === 'failed' &&
      item?.nextRetryAt &&
      toTime(item.nextRetryAt) > toTime(now)
    ) {
      summary.waitingRetry += 1
    }
  })

  return summary
}

const safeParse = (value) => {
  if (!value) return []
  try {
    const parsed = JSON.parse(value)
    return Array.isArray(parsed) ? parsed : []
  } catch (error) {
    return []
  }
}

const emitQueueChanged = (detail) => {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(SERVER_SYNC_QUEUE_CHANGED_EVENT, { detail }))
}

export const readServerSyncQueue = () => {
  if (typeof window === 'undefined') return []
  try {
    return safeParse(window.localStorage.getItem(SERVER_SYNC_QUEUE_KEY))
  } catch (error) {
    return []
  }
}

export const getServerSyncQueueCount = () => readServerSyncQueue().length

export const withServerSyncQueueWrite = (write) =>
  globalThis.navigator?.locks?.request
    ? navigator.locks.request(SERVER_SYNC_WRITE_LOCK, write)
    : write()

const readQueueForWrite = () => {
  const raw = window.localStorage.getItem(SERVER_SYNC_QUEUE_KEY)
  const queue = raw === null ? [] : JSON.parse(raw)
  if (!Array.isArray(queue)) throw new Error('SERVER_SYNC_QUEUE_INVALID')
  return queue
}

export const appendServerSyncQueueItem = (item) => {
  if (typeof window === 'undefined' || !item) return
  // Ошибку чтения/записи нельзя превращать в успешное «сохранено локально».
  const queue = readQueueForWrite()
  const pending = queue.filter((entry) =>
    isUnassignedServerSyncItem(entry) || entry.status !== 'synced'
  )
  if (pending.filter((entry) => entry?.status !== 'synced').length >= MAX_QUEUE_SIZE) {
    throw new Error('SERVER_SYNC_QUEUE_FULL')
  }
  const nextQueue = [...pending, createServerSyncQueueItem(item)]
  window.localStorage.setItem(SERVER_SYNC_QUEUE_KEY, JSON.stringify(nextQueue))
  emitQueueChanged()
}

const saveServerSyncQueue = (queue, detail) => {
  if (typeof window === 'undefined') return
  window.localStorage.setItem(SERVER_SYNC_QUEUE_KEY, JSON.stringify(queue))
  emitQueueChanged(detail)
}

export const shiftServerSyncQueue = (count = 1) => {
  if (typeof window === 'undefined') return
  if (!Number.isFinite(count) || count <= 0) return
  const queue = readServerSyncQueue()
  if (queue.length === 0) return
  saveServerSyncQueue(queue.slice(count))
}

export const cleanServerSyncQueueForOwner = (ownerKey) => {
  if (!ownerKey) return
  saveServerSyncQueue(removeSyncedServerSyncQueueItems(
    readQueueForWrite(), new Date(), (item) => belongsToServerSyncOwner(item, ownerKey)
  ))
}

export const updateServerSyncQueueItem = (id, updater, ownerKey) => {
  if (!id || !ownerKey || typeof updater !== 'function') return
  const queue = readQueueForWrite()
  const nextQueue = queue.map((item) =>
    belongsToServerSyncOwner(item, ownerKey) &&
    String(item?.id) === String(id) ? updater(item) : item
  )
  saveServerSyncQueue(nextQueue)
}

const legacyId = (item) => {
  const id = item?.id
  if (typeof id === 'string' && id !== '') return id
  return Number.isFinite(id) ? String(id) : null
}

export const LEGACY_SYNC_WARNING_KEY = 'vedelo:legacy-sync-warning-v1'
let lastUnstoredWarning

const warnAboutLegacyQueue = async (notify, isActive) => {
  if (!isActive()) return
  let queue
  try {
    queue = readQueueForWrite()
  } catch {
    return
  }
  const signatures = queue.filter(isUnassignedServerSyncItem).map((item) => {
    const id = legacyId(item)
    return id === null ? JSON.stringify(['row', item]) : JSON.stringify(['id', id])
  })
  const signature = JSON.stringify(signatures.sort())
  let marker = ''
  if (signatures.length > 0) {
    try {
      // Храним только отпечаток всего набора; для записи без id различаем снимки.
      const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(signature))
      marker = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    } catch {
      // Без защищённого контекста не кладём в хранилище исходные данные.
      marker = null
    }
  }
  if (!isActive()) return

  let stored = null
  try {
    const value = window.localStorage.getItem(LEGACY_SYNC_WARNING_KEY)
    if (typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)) stored = value
  } catch {}
  const fallback = marker ?? signature
  if ((marker && marker === stored) ||
    (lastUnstoredWarning?.value === fallback && lastUnstoredWarning?.stored === stored)) return
  if (marker !== null) {
    const sessionMarker = JSON.stringify([stored, marker])
    try {
      if (window.sessionStorage.getItem(LEGACY_SYNC_WARNING_KEY) === sessionMarker) return
    } catch {}
    try {
      if (marker) window.localStorage.setItem(LEGACY_SYNC_WARNING_KEY, marker)
      else if (stored !== null) window.localStorage.removeItem(LEGACY_SYNC_WARNING_KEY)
      lastUnstoredWarning = undefined
      try { window.sessionStorage.removeItem(LEGACY_SYNC_WARNING_KEY) } catch {}
    } catch {
      lastUnstoredWarning = { value: fallback, stored }
      try { window.sessionStorage.setItem(LEGACY_SYNC_WARNING_KEY, sessionMarker) } catch {}
    }
  } else {
    lastUnstoredWarning = { value: fallback, stored }
  }
  if (signatures.length > 0) notify(marker)
}

export const warnAboutUnassignedServerSyncItems = async (notify, isActive) => {
  if (globalThis.navigator?.locks?.request) {
    try {
      await navigator.locks.request(LEGACY_SYNC_WARNING_LOCK, () => warnAboutLegacyQueue(notify, isActive))
      return
    } catch {
      // Отсутствие блокировки не мешает синхронизации и предупреждению в этой вкладке.
    }
  }
  await warnAboutLegacyQueue(notify, isActive)
}

const LEGACY_ACTIONS = new Map([
  ['POST', 'Создание'], ['PUT', 'Изменение'], ['PATCH', 'Изменение'], ['DELETE', 'Удаление'],
])
const LEGACY_CATEGORIES = new Map([
  ['events', 'workItems'], ['clients', 'clients'], ['transactions', 'payments'],
  ['services', 'services'], ['site', 'settings'],
])

const isQueueRecord = (item) => item !== null && typeof item === 'object' && !Array.isArray(item)
const describeLegacyRow = (item) => {
  const path = typeof item?.url === 'string' ? item.url.split('?')[0] : ''
  const resource = /^\/api\/([a-z]+)(?:\/[a-f0-9]{24})?\/?$/i.exec(path)?.[1]
  const createdAt = item?.createdAt
  const date = typeof createdAt === 'string' &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/.test(createdAt)
    ? new Date(createdAt) : null
  const time = date && Number.isFinite(date.getTime()) &&
    date.toISOString() === (createdAt.length === 20 ? createdAt.replace('Z', '.000Z') : createdAt)
    ? date.getTime() : null
  return {
    time,
    action: LEGACY_ACTIONS.get(item?.method) ?? 'Неизвестное действие',
    category: LEGACY_CATEGORIES.get(resource) ?? 'unknown',
  }
}

// В представление уходит только безопасная сводка и замыкание для выбранной строки.
export const getUnassignedServerSyncRows = (queue) => {
  const snapshots = queue.map((item) => isUnassignedServerSyncItem(item) ? JSON.stringify(item) : null)
  return queue.flatMap((item, index) => {
    if (!isUnassignedServerSyncItem(item)) return []
    const snapshot = snapshots[index]
    const id = legacyId(item)
    const matches = (entry, exact) => id !== null ? legacyId(entry) === id :
      isUnassignedServerSyncItem(entry) && (exact ?? JSON.stringify(entry)) === snapshot
    const unique = queue.filter((entry, pos) => matches(entry, snapshots[pos])).length === 1
    return [{
      ...describeLegacyRow(item),
      remove: async (canRemove) => {
        if (!unique || !isQueueRecord(item)) throw new Error('SERVER_SYNC_ROW_AMBIGUOUS')
        if (!globalThis.navigator?.locks?.request) throw new Error('SERVER_SYNC_LOCK_UNAVAILABLE')
        await navigator.locks.request(SERVER_SYNC_FLUSH_LOCK, { ifAvailable: true }, (lock) => {
          if (!lock) throw new Error('SERVER_SYNC_LOCK_BUSY')
          return withServerSyncQueueWrite(() => {
            if (!canRemove()) throw new Error('SERVER_SYNC_REMOVE_FORBIDDEN')
            const current = readQueueForWrite()
            const matchingIndexes = current.flatMap((entry, pos) =>
              matches(entry) ? [pos] : []
            )
            const [selected] = matchingIndexes
            if (matchingIndexes.length !== 1 || !isUnassignedServerSyncItem(current[selected]) ||
              JSON.stringify(current[selected]) !== snapshot) {
              throw new Error('SERVER_SYNC_ROW_CHANGED')
            }
            saveServerSyncQueue(current.filter((_, pos) => pos !== selected), { localRemoval: true })
          })
        })
      },
    }]
  })
}
