import { useEffect, useRef, useState } from 'react'
import { getAuthSessionEpoch, subscribeAuthSession } from '../../shared/auth/tokenStore'
import { Button, ErrorNotice, Notice, SectionTitle, Surface } from '../../shared/ui/components'
import { diagnosticsConsentRequest, type DiagnosticsAction, type DiagnosticsConsent } from './diagnosticsConsentApi'

export const diagnosticsExplanation = 'Для разбора ошибок специалистами поддержки сохраняются части диалога: текст запросов, расшифровки и ответы помощника. В зашифрованном виде до 7 дней, без аудио. Отказ не влияет на работу помощника. Отозвать разрешение и удалить данные можно в профиле.'
const failure = 'Изменение не подтверждено. Помощник продолжит работу. Проверьте выбор в профиле.'

export function useDiagnosticsConsent() {
  const [epoch] = useState(getAuthSessionEpoch)
  const alive = useRef(true)
  const current = () => alive.current && epoch === getAuthSessionEpoch()
  const [consent, setConsent] = useState<DiagnosticsConsent | null>(null)
  const value = useRef<DiagnosticsConsent | null>(null)
  const [prompt, setPrompt] = useState(false)
  const [busy, setBusy] = useState(false)
  const locked = useRef(false)
  const bypass = useRef(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const pending = useRef<{ promise: Promise<boolean>; resolve: (value: boolean) => void } | null>(null)
  const gate = useRef<Promise<boolean> | null>(null)
  const publish = (next: DiagnosticsConsent) => { if (current()) { value.current = next; setConsent(next) } }
  useEffect(() => {
    alive.current = true
    const stop = subscribeAuthSession(() => {
      if (!current()) { pending.current?.resolve(false); setPrompt(false); setConsent(null); value.current = null }
    })
    return () => { alive.current = false; stop(); pending.current?.resolve(false) }
  }, [])
  const load = async () => {
    if (!current()) return null
    try { const next = await diagnosticsConsentRequest(current); publish(next); if (current()) setError(''); return next }
    catch { if (current()) setError('Не удалось загрузить конфиденциальность ИИ. Можно повторить проверку.'); return null }
  }
  const change = async (action: DiagnosticsAction) => {
    if (locked.current || !current() || !value.current) return false
    const previous = value.current
    if ((!previous.available && ['allow', 'audio-on'].includes(action)) ||
      (action === 'audio-on' && (!previous.audioEligible || previous.status !== 'allowed'))) return false
    locked.current = true; setBusy(true); setError(''); setMessage('')
    try {
      const next = await diagnosticsConsentRequest(current, action, previous)
      if (!current()) return false
      // POST acknowledges deletion; GET confirms the visible setting. No mutation retries.
      const read = await diagnosticsConsentRequest(current)
      if (!current()) return false
      publish(read)
      if (read.revision !== next.revision ||
        (action === 'allow' && read.status !== 'allowed') ||
        (action === 'deny' && (read.status !== 'denied' || read.audioUntil !== null)) ||
        (action === 'audio-on' && !read.audioUntil) ||
        (action === 'audio-off' && read.audioUntil !== null) ||
        (action === 'clear' && read.status !== previous.status)) throw new Error('Не подтверждено')
      setMessage(action === 'clear' ? 'Сохранённые диалоги удалены. Выбор сохранения не изменён.'
        : action === 'deny' ? 'Сохранение отключено, данные удалены.'
        : action === 'audio-off' ? 'Сохранение аудио отключено, звук удалён.'
        : action === 'audio-on' ? 'Сохранение аудио разрешено на 24 часа.' : 'Сохранение диалогов разрешено.')
      return true
    } catch (reason) {
      if ((reason as { status?: number })?.status === 409 && current()) {
        const refreshed = await load()
        if (current()) setError(refreshed ? 'Настройка изменилась. Данные обновлены; проверьте выбор и нажмите ещё раз.'
          : 'Настройка изменилась, но обновить данные не удалось. Повторите проверку.')
      } else if (current()) setError(failure)
      return false
    } finally { locked.current = false; if (current()) setBusy(false) }
  }
  const choose = async (action: 'allow' | 'deny') => {
    if (locked.current || !pending.current) return
    const saving = change(action)
    // Refusal must release text/microphone immediately, even if its POST stalls.
    if (action === 'allow') await saving
    else void saving
    // Failure is not consent. Do not trap the main action or ask repeatedly in this screen.
    bypass.current = true
    if (current()) setPrompt(false)
    pending.current?.resolve(current())
    pending.current = null
  }
  const ensure = (): Promise<boolean> => {
    if (!current()) return Promise.resolve(false)
    if (gate.current) return gate.current
    gate.current = (async () => {
      if (bypass.current) return current()
      const next = value.current || await load()
      if (!current()) return false
      if (!next || !next.available || next.status !== 'unknown') { bypass.current = true; return true }
      let resolve!: (value: boolean) => void
      const promise = new Promise<boolean>(done => { resolve = done })
      pending.current = { promise, resolve }
      setPrompt(true)
      return promise
    })().finally(() => { gate.current = null })
    return gate.current
  }
  const ui = <>
    {prompt && current() ? <Surface>
      <SectionTitle>Разрешить сохранение диалогов?</SectionTitle>
      <Notice message={diagnosticsExplanation} />
      <Button title="Не разрешать" variant="secondary" disabled={busy} onPress={() => void choose('deny')} />
      <Button title="Разрешить" variant="secondary" disabled={busy} onPress={() => void choose('allow')} />
    </Surface> : null}
    {current() && error ? <ErrorNotice message={error} /> : null}
  </>
  return { consent: current() ? consent : null, busy, error, message, load, change, ensure, ui, current }
}
