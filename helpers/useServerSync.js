'use client'

import { useEffect, useRef } from 'react'
import { readServerSyncDisabledFromStorage } from '@helpers/serverSyncMode'
import {
  appendServerSyncQueueItem,
  belongsToServerSyncOwner,
  cleanServerSyncQueueForOwner,
  getReadyServerSyncQueueItems,
  getServerSyncQueueSummary,
  markServerSyncQueueItemConflict,
  markServerSyncQueueItemFailed,
  markServerSyncQueueItemSynced,
  markServerSyncQueueItemSyncing,
  readServerSyncQueue,
  SERVER_SYNC_FLUSH_LOCK,
  SERVER_SYNC_FLUSH_NOW_EVENT,
  SERVER_SYNC_QUEUE_CHANGED_EVENT,
  updateServerSyncQueueItem,
  warnAboutUnassignedServerSyncItems,
  withServerSyncQueueWrite,
} from '@helpers/serverSyncQueue'

const useServerSyncFetchGate = ({ serverSyncDisabled, snackbar, ownerKey }) => {
  const privacyWarningShownRef = useRef(false)

  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const nativeFetch = window.fetch.bind(window)

    const getMethod = (input, init) =>
      String(
        init?.method ??
          (typeof input === 'object' && input ? input.method : 'GET') ??
          'GET'
      ).toUpperCase()

    const normalizeBody = (body) => {
      if (!body) return ''
      if (typeof body === 'string') return body
      if (body instanceof URLSearchParams) return body.toString()
      if (body instanceof FormData) return '[form-data]'
      if (body instanceof Blob || body instanceof ArrayBuffer) return '[binary]'
      try {
        return JSON.stringify(body)
      } catch {
        return '[unserializable]'
      }
    }

    const normalizeHeaders = (headersValue) => {
      if (!headersValue) return {}
      if (headersValue instanceof Headers) {
        return Object.fromEntries(headersValue.entries())
      }
      if (Array.isArray(headersValue)) return Object.fromEntries(headersValue)
      if (typeof headersValue === 'object') return { ...headersValue }
      return {}
    }

    const hasReplayHeader = (headersValue) => {
      const headers = normalizeHeaders(headersValue)
      return Object.entries(headers).some(
        ([key, value]) =>
          key.toLowerCase() === 'x-artistcrm-sync-replay' &&
          String(value) === '1'
      )
    }

    const isQueueableWrite = (input, init) => {
      const method = getMethod(input, init)
      if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return false
      if (hasReplayHeader(init?.headers)) return false

      const inputUrl =
        typeof input === 'string'
          ? input
          : typeof input?.url === 'string'
            ? input.url
            : ''
      if (!inputUrl) return false

      const url = new URL(inputUrl, window.location.origin)
      const isSameOriginApi =
        url.origin === window.location.origin &&
        url.pathname.startsWith('/api/')
      if (!isSameOriginApi || url.pathname.startsWith('/api/auth/'))
        return false
      return true
    }

    const queueWrite = async (input, init, reason = '') => {
      const method = getMethod(input, init)
      const inputUrl =
        typeof input === 'string'
          ? input
          : typeof input?.url === 'string'
            ? input.url
            : ''
      const url = new URL(inputUrl, window.location.origin)

      try {
        const item = {
          ownerKey,
          id: `queue-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
          url: `${url.pathname}${url.search}`,
          method,
          body: normalizeBody(init?.body),
          headers: normalizeHeaders(init?.headers),
          createdAt: new Date().toISOString(),
          lastError: reason,
        }
        await withServerSyncQueueWrite(() => appendServerSyncQueueItem(item))
      } catch (error) {
        const message =
          error?.message === 'SERVER_SYNC_QUEUE_FULL'
            ? 'Очередь заполнена. Подключитесь к сети и повторите сохранение.'
            : 'Не удалось сохранить изменение на устройстве. Не закрывайте форму и повторите сохранение.'
        snackbar.error(message)
        throw new Error(message, { cause: error })
      }
    }

    const queuedResponse = () =>
      new Response(
        JSON.stringify({
          success: true,
          data: null,
          localOnly: true,
          queued: true,
        }),
        {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        }
      )

    window.fetch = async (input, init = {}) => {
      const queueableWrite = isQueueableWrite(input, init)
      // Один ключ сохраняется с первой попытки, включая online-запрос,
      // ответ на который может потеряться до записи в offline-очередь.
      const inputUrl = typeof input === 'string' ? input : input?.url
      if (
        queueableWrite && getMethod(input, init) === 'POST' &&
        new URL(inputUrl, window.location.origin).pathname === '/api/clients'
      ) {
        const headers = new Headers(init.headers || input?.headers)
        if (!headers.has('Idempotency-Key')) {
          headers.set('Idempotency-Key', crypto.randomUUID())
        }
        init = { ...init, headers }
      }
      const disabledFromStorage = readServerSyncDisabledFromStorage()
      const disabled =
        typeof disabledFromStorage === 'boolean'
          ? disabledFromStorage
          : serverSyncDisabled

      if (queueableWrite && disabled) {
        await queueWrite(input, init, 'server_sync_disabled')
        if (!privacyWarningShownRef.current) {
          snackbar.warning(
            'Серверная синхронизация отключена: запрос сохранен локально'
          )
          privacyWarningShownRef.current = true
        }
        return queuedResponse()
      }

      if (queueableWrite && navigator.onLine === false) {
        await queueWrite(input, init, 'offline')
        snackbar.warning(
          'Нет сети: изменение сохранено и будет синхронизировано'
        )
        return queuedResponse()
      }

      try {
        return await nativeFetch(input, init)
      } catch (error) {
        if (!queueableWrite) throw error
        await queueWrite(input, init, error?.message || 'network_error')
        snackbar.warning(
          'Нет связи: изменение сохранено и будет синхронизировано'
        )
        return queuedResponse()
      }
    }

    return () => {
      window.fetch = nativeFetch
    }
  }, [serverSyncDisabled, snackbar, ownerKey])
}

const useServerSyncQueueFlush = ({
  queryClient,
  serverSyncDisabled,
  snackbar,
  ownerKey,
}) => {
  const syncFlushInProgressRef = useRef(false)

  useEffect(() => {
    if (typeof window === 'undefined') return undefined

    let retryTimer
    let disposed = false
    const ownItems = (queue) => queue.filter((item) => belongsToServerSyncOwner(item, ownerKey))
    const updateItem = (item, updater) => withServerSyncQueueWrite(() =>
      updateServerSyncQueueItem(item.id, updater, ownerKey)
    )
    const scheduleRetry = () => {
      window.clearTimeout(retryTimer)
      if (disposed || !ownerKey || serverSyncDisabled || !navigator.onLine) return
      const retryTimes = ownItems(readServerSyncQueue())
        .filter((item) => item.status === 'failed' && item.nextRetryAt)
        .map((item) => new Date(item.nextRetryAt).getTime())
        .filter(Number.isFinite)
      if (retryTimes.length === 0) return
      retryTimer = window.setTimeout(
        () => {
          flushQueue()
        },
        Math.max(0, Math.min(...retryTimes) - Date.now())
      )
    }

    const flushQueueUnlocked = async () => {
      if (disposed || syncFlushInProgressRef.current || !ownerKey || serverSyncDisabled || !navigator.onLine) return

      const initialSummary = getServerSyncQueueSummary(ownItems(readServerSyncQueue()))
      if (initialSummary.ready === 0) {
        scheduleRetry()
        return
      }

      syncFlushInProgressRef.current = true
      let queueProcessingCompleted = false
      try {
        let processed = 0
        let failed = 0
        let conflicts = 0

        while (!disposed) {
          const item = getReadyServerSyncQueueItems(ownItems(readServerSyncQueue()))[0]
          if (!item) break
          await withServerSyncQueueWrite(() => {
            if (!disposed) updateServerSyncQueueItem(item.id, markServerSyncQueueItemSyncing, ownerKey)
          })
          if (disposed) break

          const method = String(item?.method || 'POST').toUpperCase()
          const body =
            typeof item?.body === 'string' &&
            item.body !== '[form-data]' &&
            item.body !== '[binary]' &&
            item.body !== '[unserializable]'
              ? item.body
              : undefined
          const headers =
            item?.headers && typeof item.headers === 'object'
              ? { ...item.headers }
              : { 'Content-Type': 'application/json' }
          headers['x-artistcrm-sync-replay'] = '1'
          if (method === 'POST' && item.url?.split('?')[0] === '/api/clients') {
            const hasKey = Object.keys(headers).some(
              (name) => name.toLowerCase() === 'idempotency-key'
            )
            if (!hasKey) headers['Idempotency-Key'] = item.id
          }

          try {
            const response = await fetch(item.url, { method, headers, body })
            if (response.ok) {
              processed += 1
              await updateItem(item, markServerSyncQueueItemSynced)
              continue
            }
            if (response.status === 409) {
              conflicts += 1
              await updateItem(item, (current) =>
                markServerSyncQueueItemConflict(
                  current,
                  `HTTP ${response.status}`
                )
              )
              break
            }
            failed += 1
            await updateItem(item, (current) =>
              markServerSyncQueueItemFailed(current, `HTTP ${response.status}`)
            )
            break
          } catch (error) {
            failed += 1
            await updateItem(item, (current) =>
              markServerSyncQueueItemFailed(current, error)
            )
            break
          }
        }

        await withServerSyncQueueWrite(() => cleanServerSyncQueueForOwner(ownerKey))
        if (processed > 0) {
          queryClient.invalidateQueries()
          snackbar.success(`Синхронизировано локальных изменений: ${processed}`)
        }
        if (conflicts > 0) {
          snackbar.warning(
            'Есть конфликт синхронизации. Проверьте блок "Синхронизация".'
          )
        } else if (failed > 0) {
          snackbar.warning(
            'Не удалось синхронизировать часть очереди. Повторим позже.'
          )
        }
        queueProcessingCompleted = true
      } catch {
        snackbar.warning('Синхронизация очереди прервана')
      } finally {
        syncFlushInProgressRef.current = false
        // При ошибке localStorage не запускаем бесконечный цикл немедленных
        // повторов по просроченному nextRetryAt, который не удалось обновить.
        if (queueProcessingCompleted) scheduleRetry()
      }
    }

    // localStorage общий для всех вкладок. Локального ref недостаточно,
    // чтобы две вкладки не отправили один POST одновременно.
    const flushQueue = async () => {
      if (navigator.locks?.request) {
        await navigator.locks.request(
          SERVER_SYNC_FLUSH_LOCK,
          { ifAvailable: true },
          async (lock) => {
            if (lock) await flushQueueUnlocked()
          }
        )
      } else {
        await flushQueueUnlocked()
      }
    }

    const handleFlush = (event) => {
      if (event?.detail?.localRemoval) return
      void warnAboutUnassignedServerSyncItems(
        (marker) => snackbar.warning(
          'Для старых изменений не удалось определить кабинет. Проверьте раздел «Синхронизация» в общих настройках.',
          marker ? { key: `legacy-sync-${marker}` } : undefined
        ),
        () => !disposed
      )
      void flushQueue()
    }
    window.addEventListener('online', handleFlush)
    window.addEventListener(SERVER_SYNC_FLUSH_NOW_EVENT, handleFlush)
    window.addEventListener(SERVER_SYNC_QUEUE_CHANGED_EVENT, handleFlush)
    handleFlush()

    return () => {
      disposed = true
      window.clearTimeout(retryTimer)
      window.removeEventListener('online', handleFlush)
      window.removeEventListener(SERVER_SYNC_FLUSH_NOW_EVENT, handleFlush)
      window.removeEventListener(SERVER_SYNC_QUEUE_CHANGED_EVENT, handleFlush)
    }
  }, [queryClient, serverSyncDisabled, snackbar, ownerKey])
}

const useServerSync = (options) => {
  useServerSyncFetchGate(options)
  useServerSyncQueueFlush(options)
}

export default useServerSync
