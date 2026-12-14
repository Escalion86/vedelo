'use client'

import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { faFileAudio, faSpinner } from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  CALL_AUDIO_ACCEPT,
  CALL_AUDIO_FORMATS,
  MAX_CALL_AUDIO_BYTES,
  callAudioExtension,
  validateCallAudioFile,
} from '@helpers/callAudioUpload.mjs'
import { queryKeys } from '@helpers/queryKeys'
import AiBadge from './AiBadge'
import AppButton from './AppButton'
import Input from './Input'
import Notice from './Notice'

const unknownResult =
  'Нет ответа от сервера. Проверьте журнал или повторите запрос в этом окне, чтобы избежать повторной оплаты.'

export default function CallAudioUpload({
  ownerId,
  callId,
  onResult,
  onCancel,
}) {
  const queryClient = useQueryClient()
  const fileInput = useRef(null)
  const pending = useRef(null)
  const operation = useRef(null)
  const [file, setFile] = useState(null)
  const [phone, setPhone] = useState('')
  const [consent, setConsent] = useState(false)
  const [busy, setBusy] = useState(false)
  const [retry, setRetry] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => () => pending.current?.abort(), [])

  const choose = (event) => {
    const next = event.target.files?.[0]
    event.target.value = ''
    if (!next || pending.current || retry) return
    const issue = validateCallAudioFile(next)
    operation.current = null
    setConsent(false)
    setFile(issue ? null : next)
    setError(issue)
  }

  const submit = async (event) => {
    event.preventDefault()
    if (pending.current || !file || !consent) return
    const number = phone.trim()
    if (
      number &&
      (!/^\+?[\d ()-]{7,40}$/.test(number) ||
        !/^\d{7,15}$/.test(number.replace(/\D/g, '')))
    ) {
      setError(
        'Проверьте телефон или оставьте поле пустым. В номере должно быть от 7 до 15 цифр.'
      )
      return
    }
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setError('')
    try {
      // Preserve the key across timeouts and disconnects. Never queue audio for offline sync.
      operation.current ||= crypto.randomUUID()
      const body = new FormData()
      body.append('audio', file, 'recording.' + callAudioExtension(file.name))
      body.append('operationId', operation.current)
      if (callId) body.append('callId', callId)
      else if (number) body.append('phone', number)

      const response = await fetch('/api/calls/upload-audio', {
        method: 'POST',
        body,
        headers: { Accept: 'application/json', 'X-Call-Owner': ownerId },
        signal: controller.signal,
        redirect: 'error',
      })
      const payload = await response.json().catch(() => null)
      if (controller.signal.aborted) return
      const call = payload?.data
      const issue = typeof payload?.error === 'string' ? payload.error : ''
      if (call?._id && (!callId || String(call._id) === callId)) {
        onResult(
          call,
          response.ok && payload.success
            ? ''
            : issue || 'Обработка не завершена.'
        )
      } else {
        if (
          response.status >= 500 ||
          [408, 409].includes(response.status) ||
          !payload
        )
          setRetry(true)
        setError(
          issue ||
            (response.status === 413
              ? 'Файл слишком большой для загрузки.'
              : unknownResult)
        )
      }
    } catch {
      if (!controller.signal.aborted) {
        setRetry(true)
        setError(unknownResult)
      }
    } finally {
      pending.current = null
      if (!controller.signal.aborted) setBusy(false)
      void queryClient.invalidateQueries({
        queryKey: queryKeys.calls({ tenantId: ownerId }),
      })
    }
  }

  return (
    <form
      className="mx-auto flex max-w-3xl min-w-0 flex-col gap-4 py-2 text-sm"
      onSubmit={submit}
    >
      <p className="card-meta">
        {callId
          ? 'Добавьте аудио к этому звонку.'
          : 'Запись появится в журнале как новый звонок.'}{' '}
        Ведело сохранит текст и краткий разбор разговора. Сам файл в CRM не
        хранится.
      </p>
      <div className="border-input flex min-w-0 flex-col items-center gap-2 rounded-xl border border-dashed p-4 text-center">
        <input
          ref={fileInput}
          hidden
          type="file"
          aria-label="Аудиозапись разговора"
          accept={CALL_AUDIO_ACCEPT}
          disabled={busy || retry}
          onChange={choose}
        />
        {file && (
          <p className="card-title max-w-full [overflow-wrap:anywhere]">
            {file.name} · {Math.ceil(file.size / 1024).toLocaleString('ru-RU')}{' '}
            КБ
          </p>
        )}
        <AppButton
          className="gap-2"
          variant="secondary"
          onClick={() => fileInput.current?.click()}
          disabled={busy || retry}
        >
          <FontAwesomeIcon icon={faFileAudio} className="h-4 w-4" />
          {file ? 'Выбрать другой файл' : 'Выбрать файл'}
        </AppButton>
        <span className="card-muted text-xs">
          {CALL_AUDIO_FORMATS} ·{' '}
          <span className="whitespace-nowrap">
            до {MAX_CALL_AUDIO_BYTES / 1024 / 1024} МБ
          </span>
        </span>
      </div>
      {!callId && (
        <Input
          label="Телефон клиента (необязательно)"
          ariaLabel="Телефон клиента"
          placeholder="+7 (999) 123-45-67"
          type="tel"
          value={phone}
          autoComplete="off"
          disabled={busy || retry}
          onChange={(value) => {
            operation.current = null
            setPhone(value)
          }}
          noMargin
          fullWidth
        />
      )}
      <label className="card-meta flex cursor-pointer items-start gap-2">
        <input
          type="checkbox"
          checked={consent}
          disabled={busy}
          onChange={(event) => setConsent(event.target.checked)}
          className="accent-general mt-0.5 h-5 w-5 shrink-0 cursor-pointer"
        />
        <span>
          У меня есть согласие участников. Разрешаю передать запись и текст
          ИИ-провайдеру. Распознавание и анализ оплачиваются по тарифу.
        </span>
      </label>
      {busy && (
        <Notice tone="info" role="status">
          Отправляем запись и разбираем разговор. Если прервать ожидание,
          обработка на сервере может продолжиться.
        </Notice>
      )}
      {error && (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <AppButton variant="secondary" onClick={onCancel}>
          {busy ? 'Прервать ожидание' : 'Отмена'}
        </AppButton>
        <AppButton
          type="submit"
          className="gap-2"
          disabled={!file || !consent || busy}
          aria-busy={busy}
        >
          {busy && (
            <FontAwesomeIcon
              icon={faSpinner}
              className="h-4 w-4 animate-spin"
            />
          )}
          {busy
            ? 'Обрабатываем…'
            : retry
              ? 'Повторить запрос'
              : 'Распознать и разобрать'}
          <AiBadge />
        </AppButton>
      </div>
    </form>
  )
}
