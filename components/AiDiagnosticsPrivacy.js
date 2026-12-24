'use client'

import { useEffect, useRef, useState } from 'react'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import { ConsentDialog, consentExplanation, diagnosticsConsentRequest } from '@components/AiDiagnosticsConsent'

const failure = 'Не удалось изменить настройку. Изменение не подтверждено; проверьте состояние и повторите попытку.'
const results = {
  allow: 'Разрешение сохранено',
  deny: 'Сохранение отключено; сохранённые данные удалены',
  clear: 'Диалоги удалены; дальнейшее сохранение не изменено',
  'audio-on': 'Сохранение аудио разрешено на 24 часа',
  'audio-off': 'Аудио отключено и удалено',
}

export default function AiDiagnosticsPrivacy() {
  const [state, setState] = useState(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const controller = useRef(null)
  const lock = useRef(false)
  useEffect(() => {
    const request = new AbortController()
    controller.current = request
    diagnosticsConsentRequest(null, null, request.signal).then(data => {
      if (!request.signal.aborted) setState(data)
    }).catch(() => {
      if (!request.signal.aborted) setError('Не удалось загрузить настройку. Помощник доступен без изменения выбора.')
    })
    return () => request.abort()
  }, [])
  const reload = async () => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    try {
      const fresh = await diagnosticsConsentRequest(null, null, controller.current.signal)
      if (!controller.current.signal.aborted) setState(fresh)
    } catch { if (!controller.current.signal.aborted) setError('Не удалось загрузить настройку. Повторите попытку.') }
    finally { lock.current = false; if (!controller.current.signal.aborted) setBusy(false) }
  }
  const change = async action => {
    if (lock.current || !state) return
    lock.current = true
    setBusy(true)
    setMessage('')
    setError('')
    setConfirmClear(false)
    try {
      const next = await diagnosticsConsentRequest(action, state, controller.current.signal)
      if (controller.current.signal.aborted) return
      setState(next)
      setMessage(results[action])
    } catch (e) {
      if (controller.current.signal.aborted) return
      // Конфликт не повторяет POST: новый revision требует нового действия человека.
      if (e.conflict) {
        try {
          const fresh = await diagnosticsConsentRequest(null, null, controller.current.signal)
          if (!controller.current.signal.aborted) setState(fresh)
        } catch { if (!controller.current.signal.aborted) setState(null) }
      }
      if (!controller.current.signal.aborted) setError(e.conflict ? e.message : failure)
    } finally { lock.current = false; if (!controller.current.signal.aborted) setBusy(false) }
  }
  const audioActive = Boolean(state?.audioUntil && Date.parse(state.audioUntil) > Date.now())
  return <section aria-label="Настройки конфиденциальности ИИ" className="flex min-w-0 flex-col gap-4" aria-busy={busy}>
    <h2 className="text-xl font-semibold">Конфиденциальность ИИ</h2>
    <p className="text-sm">{consentExplanation}</p>
    {error ? <Notice tone="error" role="alert">{error}</Notice> : null}
    {message ? <Notice tone="info" role="status">{message}</Notice> : null}
    {!state ? <>
      {!error ? <p role="status">Загружаем настройку…</p> : null}
      {error ? <AppButton variant="secondary" className="min-h-11 self-start" disabled={busy} onClick={reload}>Повторить загрузку</AppButton> : null}
    </> : <>
      <p>{state.status === 'allowed' ? 'Сохранение диалогов разрешено' : state.status === 'denied' ? 'Сохранение диалогов запрещено' : 'Выбор ещё не сделан'}</p>
      {state.decidedAt ? <p className="text-sm">Решение на сервере: {new Date(state.decidedAt).toLocaleString('ru-RU')}. Версия {state.version}.</p> : null}
      {!state.available ? <Notice tone="info">Сохранение сейчас недоступно. Отзыв разрешения и удаление данных остаются доступны.</Notice> : null}
      <div className="flex flex-wrap gap-3">
        <AppButton variant="secondary" className="min-h-11 whitespace-normal" disabled={busy || !state.available || state.status === 'allowed'} onClick={() => change('allow')}>Разрешить сохранение диалогов</AppButton>
        <AppButton variant="secondary" className="min-h-11 whitespace-normal" disabled={busy} onClick={() => change('deny')}>Не разрешать и удалить данные</AppButton>
        <AppButton variant="secondary" className="min-h-11 whitespace-normal" disabled={busy} onClick={() => setConfirmClear(true)}>Удалить сохранённые диалоги</AppButton>
      </div>
      {state.audioEligible ? <div className="flex flex-col gap-3 border-t pt-4" style={{ borderColor: 'var(--surface-card-border)' }}>
        <h3 className="font-semibold">Аудио на 24 часа</h3>
        <p className="text-sm">Отдельное добровольное разрешение: исходные записи для разбора ошибок специалистами поддержки, в зашифрованном виде не более 24 часов. По умолчанию звук не сохраняется. Можно отключить и удалить звук.</p>
        <p>{audioActive ? `Аудио разрешено до ${new Date(state.audioUntil).toLocaleString('ru-RU')}` : 'Сохранение аудио выключено'}</p>
        <div className="flex flex-wrap gap-3">
          <AppButton variant="secondary" className="min-h-11 whitespace-normal" disabled={busy || !state.available || state.status !== 'allowed' || audioActive} onClick={() => change('audio-on')}>Разрешить аудио на 24 часа</AppButton>
          <AppButton variant="secondary" className="min-h-11 whitespace-normal" disabled={busy} onClick={() => change('audio-off')}>Отключить и удалить звук</AppButton>
        </div>
      </div> : null}
    </>}
    {confirmClear ? <ConsentDialog title="Удалить сохранённые диалоги?" onCancel={() => setConfirmClear(false)}>
      <p>Сохранённые диалоги будут удалены. Разрешение на дальнейшее сохранение не изменится.</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <AppButton variant="secondary" className="min-h-11" onClick={() => setConfirmClear(false)}>Отмена</AppButton>
        <AppButton variant="danger" className="min-h-11" onClick={() => change('clear')}>Удалить</AppButton>
      </div>
    </ConsentDialog> : null}
  </section>
}
