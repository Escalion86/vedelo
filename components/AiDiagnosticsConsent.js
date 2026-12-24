'use client'

import { createContext, useContext, useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAtomValue } from 'jotai'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'

const ConsentScope = createContext(false)
const endpoint = '/api/ai/diagnostics-consent'
const failure = 'Не удалось изменить настройку. Сохранение не подтверждено. Помощник продолжит работать; изменить выбор можно в профиле.'
export const consentExplanation = 'Для разбора ошибок специалистами поддержки сохраняются текст запросов, расшифровки и ответы помощника (части диалога) в зашифрованном виде до 7 дней, без аудио. Отказ на работу помощника не влияет. Отозвать разрешение и удалить данные можно в профиле.'

// Никакого общего или локального кэша: ответ относится только к текущей сессии.
export async function diagnosticsConsentRequest(action, state, signal) {
  const controller = new AbortController()
  const abort = () => controller.abort()
  if (signal?.aborted) controller.abort()
  signal?.addEventListener('abort', abort, { once: true })
  let timer
  try {
    return await Promise.race([
      (async () => {
        const response = await fetch(endpoint, {
          method: action ? 'POST' : 'GET',
          credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
          ...(action ? {
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action, version: state.version, revision: state.revision }),
          } : {}),
        })
        if (response.status === 409) throw Object.assign(new Error('Настройка изменилась. Проверьте обновлённый выбор и повторите действие.'), { conflict: true })
        if (!response.ok) throw new Error(failure)
        const data = await response.json()
        if (typeof data?.available !== 'boolean' || !['unknown', 'allowed', 'denied'].includes(data.status) ||
            data.version !== '1' || typeof data.revision !== 'string' || !data.revision ||
            typeof data.audioEligible !== 'boolean' ||
            !(data.decidedAt === null || typeof data.decidedAt === 'string') ||
            !(data.audioUntil === null || typeof data.audioUntil === 'string')) throw new Error(failure)
        return data
      })(),
      new Promise((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new Error(failure)) }, 3000) }),
    ])
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', abort)
  }
}

export function ConsentDialog({ children, onCancel, title = 'Разрешить сохранение диалогов?' }) {
  const titleId = useId()
  const root = useRef(null)
  useEffect(() => {
    const previous = document.activeElement
    root.current?.querySelector('button')?.focus()
    return () => { if (previous?.isConnected) previous.focus() }
  }, [])
  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-3">
      <section ref={root} role="dialog" aria-modal="true" aria-labelledby={titleId}
        className="max-h-[calc(100dvh-24px)] w-full max-w-lg overflow-y-auto rounded-2xl border p-5 shadow-xl"
        style={{ background: 'var(--cabinet-surface)', borderColor: 'var(--surface-card-border)', color: 'var(--cabinet-ink)' }}
        onKeyDown={event => {
          if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onCancel?.(); return }
          if (event.key !== 'Tab') return
          event.stopPropagation()
          const buttons = Array.from(root.current.querySelectorAll('button:not(:disabled)'))
          const first = buttons[0], last = buttons.at(-1)
          if (event.shiftKey && event.target === first) { event.preventDefault(); last?.focus() }
          else if (!event.shiftKey && event.target === last) { event.preventDefault(); first?.focus() }
        }}>
        <h2 id={titleId} className="mb-3 text-xl font-semibold">{title}</h2>
        {children}
      </section>
    </div>, document.body)
}

function ConsentGate({ children, onCancel }) {
  const [state, setState] = useState(null)
  const [ready, setReady] = useState(false)
  const [cancelled, setCancelled] = useState(false)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const lock = useRef(false)
  const lifetime = useRef(null)
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    diagnosticsConsentRequest(null, null, controller.signal).then(data => {
      if (controller.signal.aborted) return
      setState(data)
      setReady(!data.available || data.status !== 'unknown')
    }).catch(() => {
      if (!controller.signal.aborted) setReady(true)
    })
    return () => controller.abort()
  }, [])
  const decide = async action => {
    if (lock.current || !state) return
    lock.current = true
    setBusy(true)
    try {
      await diagnosticsConsentRequest(action, state, lifetime.current.signal)
      if (!lifetime.current.signal.aborted) setReady(true)
    } catch (error) {
      if (lifetime.current.signal.aborted) return
      if (error.conflict) {
        try {
          const fresh = await diagnosticsConsentRequest(null, null, lifetime.current.signal)
          if (lifetime.current.signal.aborted) return
          setState(fresh)
          setMessage(error.message)
        } catch { if (!lifetime.current.signal.aborted) { setMessage(failure); setReady(true) } }
      } else { setMessage(failure); setReady(true) }
    } finally { lock.current = false; if (!lifetime.current.signal.aborted) setBusy(false) }
  }
  if (cancelled) return null
  if (ready) return <ConsentScope.Provider value={true}>
    {message ? <Notice tone="warning" role="status">{message}</Notice> : null}
    {children}
  </ConsentScope.Provider>
  if (!state) return <p role="status">Проверяем настройку конфиденциальности…</p>
  return <ConsentDialog onCancel={() => { if (!busy) { setCancelled(true); onCancel?.() } }}>
    <p className="mb-4 text-sm">{consentExplanation}</p>
    {message ? <Notice tone="warning" role="status">{message}</Notice> : null}
    <div className="mt-4 flex flex-wrap gap-3" aria-busy={busy}>
      <AppButton variant="secondary" className="min-h-11 flex-1" disabled={busy} onClick={() => decide('deny')}>Не разрешать</AppButton>
      <AppButton variant="secondary" className="min-h-11 flex-1" disabled={busy || !state.available} onClick={() => decide('allow')}>Разрешить</AppButton>
    </div>
    {message ? <AppButton variant="secondary" className="mt-3 min-h-11" disabled={busy} onClick={() => setReady(true)}>Продолжить без изменения</AppButton> : null}
  </ConsentDialog>
}

export default function AiDiagnosticsConsent({ children, onCancel }) {
  const nested = useContext(ConsentScope)
  const user = useAtomValue(loggedUserAtom)
  const account = JSON.stringify([user?._id, user?.tenantId, user?.impersonation])
  return nested ? children : <ConsentGate key={account} onCancel={onCancel}>{children}</ConsentGate>
}
