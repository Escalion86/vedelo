'use client'

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@helpers/queryKeys'
import { isMessenger, orderMessages } from '@helpers/messengerChannels'
import useSnackbar from '@helpers/useSnackbar'

export const messageKey = (message) =>
  `${message.provider || ''}:${message._id}`
export const mergePages = (previous, rows) =>
  [
    ...new Map(
      [...previous, ...rows].map((row) => [messageKey(row), row])
    ).values(),
  ].sort(orderMessages)

export function useMessengerStream({
  messages,
  conversations,
  clientId,
  provider,
  conversationId,
  enabled,
}) {
  const stream = useRef(null)
  const position = useRef(null)
  const acknowledged = useRef(new Set())
  const retries = useRef(new Map())
  const wake = useRef(null)
  const queryClient = useQueryClient()
  const rememberPosition = useCallback((unlessAtBottom = false) => {
    const node = stream.current
    if (!node) return
    if (unlessAtBottom && node.scrollHeight - node.clientHeight - node.scrollTop < 24) return
    const top = node.getBoundingClientRect().top
    const first = [...node.querySelectorAll('[data-message]')].find(
      (row) => row.getBoundingClientRect().bottom > top
    )
    if (first)
      position.current = { first, offset: first.getBoundingClientRect().top - top }
  }, [])
  useLayoutEffect(() => {
    const node = stream.current
    if (!node) return
    const anchor = position.current
    position.current = null
    if (anchor && node.contains(anchor.first))
      node.scrollTop += anchor.first.getBoundingClientRect().top - node.getBoundingClientRect().top - anchor.offset
    else node.scrollTop = node.scrollHeight
  }, [messages])

  useEffect(() => {
    const node = stream.current
    if (!node || !enabled || !window.IntersectionObserver) return
    const threads = new Map(
      conversations
        .filter((c) => !c.archived)
        .map((c) => [`${c.provider || provider}:${c._id}`, c])
    )
    const candidates = new Map()
    for (const message of messages) {
      const channel = message.provider || provider,
        thread = message.conversationId || conversationId
      const current = threads.get(`${channel}:${thread}`)
      if (
        isMessenger(channel) &&
        current && (clientId || thread === conversationId) &&
        message.direction === 'incoming' &&
        ((message.unread !== false && current.unreadCount > 0) ||
          // После локальной отметки квитанция Авито ещё может ждать повтора.
          (channel === 'avito' && message.unread === false))
      ) {
        candidates.set(messageKey(message), {
          provider: channel,
          conversationId: thread,
          id: message._id,
          eventId: channel === 'avito' ? current.eventId : null,
        })
      }
    }
    if (!candidates.size) return
    const seen = acknowledged.current
    const visible = new Set()
    const retry = retries.current
    let timer, due,
      active = true
    const schedule = (delay = 150) => {
      if (!active || document.visibilityState !== 'visible') return
      const at = Date.now() + delay
      if (timer && due <= at) return
      clearTimeout(timer)
      due = at
      timer = setTimeout(flush, delay)
    }
    const mark = async ({ provider, conversationId, eventId, rows }) => {
      const path = clientId
        ? `/api/clients/${clientId}/messenger`
        : `/api/integrations/${provider}/conversations/${conversationId}`
      const url = eventId ? `${path}?eventId=${encodeURIComponent(eventId)}` : path
      const messageIds = rows.map((r) => r.id)
      const keys = messageIds.map((id) => `${provider}:${conversationId}:${eventId || ''}:${id}`)
      keys.forEach((key) => seen.add(key))
      const defer = (delay) => {
        keys.forEach((key) => {
          const attempts = (retry.get(key)?.attempts || 0) + 1
          if (attempts > 2) return
          seen.delete(key)
          retry.set(key, { attempts, at: Date.now() + delay })
        })
        wake.current?.()
      }
      try {
        const response = await fetch(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(
            clientId
              ? { provider, conversationId, messageIds }
              : { markRead: true, messageIds }
          ),
        })
        // Ошибки доступа и устаревшие связи не повторяем по таймеру.
        if (provider === 'avito' && response.status >= 400 && response.status < 500) return
        const result = await response.json()
        if (!response.ok || !result.success)
          throw new Error('Не удалось подтвердить прочтение')
        void queryClient.invalidateQueries({
          queryKey: queryKeys.messengerSummary,
        })
        if (provider === 'avito' && result.data?.externalRead === 'pending')
          defer(Math.max(1000, result.data.retryAfterMs || 0))
        else keys.forEach((key) => retry.delete(key))
      } catch {
        if (provider === 'avito') defer(5000)
        else keys.forEach((key) => seen.delete(key))
      }
    }
    const flush = () => {
      timer = undefined
      if (!active || document.visibilityState !== 'visible') return
      const groups = new Map()
      const bounds = node.getBoundingClientRect()
      for (const row of visible) {
        const meta = candidates.get(row.dataset.message)
        if (!meta || !row.isConnected) continue
        const key = `${meta.provider}:${meta.conversationId}:${meta.eventId || ''}`
        if (seen.has(`${key}:${meta.id}`)) continue
        const rect = row.getBoundingClientRect()
        const top = Math.max(rect.top, bounds.top, 0),
          bottom = Math.min(rect.bottom, bounds.bottom, window.innerHeight)
        if (bottom - top < Math.min(32, rect.height / 2) || rect.width < 1)
          continue
        // Диалог может оставаться смонтированным под другим окном.
        const hit = document.elementFromPoint(
          rect.left + rect.width / 2,
          (top + bottom) / 2
        )
        if (!hit || !row.contains(hit)) continue
        const at = retry.get(`${key}:${meta.id}`)?.at
        if (at > Date.now()) {
          schedule(at - Date.now())
          continue
        }
        if (!groups.has(key)) groups.set(key, { ...meta, rows: [] })
        groups.get(key).rows.push(meta)
      }
      for (const group of groups.values()) void mark(group)
    }
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target)
          else visible.delete(entry.target)
        }
        schedule()
      },
      { threshold: [0, 0.25, 0.5, 1] }
    )
    const sync = () => {
      observer.disconnect()
      visible.clear()
      clearTimeout(timer)
      timer = undefined
      if (document.visibilityState === 'visible')
        for (const el of node.querySelectorAll('[data-message]')) {
          if (candidates.has(el.dataset.message)) observer.observe(el)
        }
    }
    sync()
    wake.current = schedule
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('focus', sync)
    const onScroll = () => schedule()
    node.addEventListener('scroll', onScroll, { passive: true })
    document.addEventListener('focusin', onScroll)
    return () => {
      active = false
      wake.current = null
      observer.disconnect()
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('focus', sync)
      node.removeEventListener('scroll', onScroll)
      document.removeEventListener('focusin', onScroll)
    }
  }, [
    messages,
    conversations,
    clientId,
    provider,
    conversationId,
    enabled,
    queryClient,
  ])
  return { stream, rememberPosition }
}

// Номер не меняется при потере ответа. Отправка другого текста — другое намерение.
export function useMessageSend() {
  const snackbar = useSnackbar()
  const active = useRef(false)
  const attempts = useRef(new Map())
  const [sending, setSending] = useState(false)
  const send = async (url, payload) => {
    if (active.current) return null
    active.current = true
    setSending(true)
    const body = JSON.stringify(payload)
    const identity = JSON.stringify([url, body])
    const notice =
      'Отправка не подтверждена. Проверьте переписку перед повтором.'
    try {
      const keys = attempts.current
      if (!keys.has(identity))
        keys.set(
          identity,
          crypto.randomUUID?.() ||
            Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
        )
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': keys.get(identity),
        },
        body,
      })
      const result = await response.json()
      if (
        response.ok &&
        result?.success &&
        (result.data?.message?._id ||
          (Array.isArray(result.data?.messages) &&
            Array.isArray(result.data?.conversations)))
      ) {
        keys.delete(identity)
        return result.data
      }
      if (
        [
          'bad_key',
          'send_failed',
          'auth_error',
          'not_connected',
          'missing_user_id',
          'reply_window_closed',
          'reply_not_allowed',
          'tariff_required',
        ].includes(result?.error?.code)
      )
        keys.delete(identity)
      snackbar.error(result?.error?.message || notice)
    } catch {
      snackbar.error(notice)
    } finally {
      active.current = false
      setSending(false)
    }
    return null
  }
  return { send, sending }
}
