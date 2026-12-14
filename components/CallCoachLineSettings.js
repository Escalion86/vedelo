'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Input from '@components/Input'
import Notice from '@components/Notice'
import Select from '@components/Select'
import { apiJson } from '@helpers/apiClient'

const statusText = {
  off: 'Помощник отключён. Укажите номера и включите помощника. Затем администратор АТС должен подтвердить маршрут.',
  pending:
    'Линия ждёт подтверждения. Попросите администратора АТС настроить и подтвердить маршрут.',
  ready:
    'Маршрут подтверждён. Во время входящего звонка откройте помощника в карточке клиента на Android.',
}

async function requestLine(ownerId, options) {
  let response
  try {
    response = await apiJson('/api/calls/coach/line', {
      ...options,
      cache: 'no-store',
      headers: { 'X-Coach-Owner': ownerId },
    })
  } catch (error) {
    response = error.payload
  }
  if (!response?.success || !Object.hasOwn(statusText, response.line?.status)) {
    throw new Error(
      typeof response?.error === 'string'
        ? response.error
        : 'Не удалось получить ответ от сервера. Попробуйте ещё раз.'
    )
  }
  return response.line
}

function PhoneField({ label, ...props }) {
  return (
    <Input
      type="tel"
      label={label}
      ariaLabel={label}
      autoComplete="off"
      fullWidth
      noMargin
      {...props}
    />
  )
}

export default function CallCoachLineSettings({ ownerId }) {
  const client = useQueryClient()
  const queryKey = ['call-coach-line', ownerId]
  const [draft, setDraft] = useState(null)
  const query = useQuery({
    queryKey,
    queryFn: ({ signal }) => requestLine(ownerId, { signal }),
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
  const save = useMutation({
    gcTime: 0,
    retry: false,
    networkMode: 'always',
    mutationFn: (body) =>
      requestLine(ownerId, { method: 'PUT', body: JSON.stringify(body) }),
  })

  if (query.isPending) return <p role="status">Загружаем настройки линии…</p>
  if (query.isError && !query.data)
    return (
      <Notice tone="error" role="alert">
        {query.error.message}
        <AppButton
          variant="secondary"
          className="ml-2"
          onClick={() => query.refetch()}
        >
          Повторить
        </AppButton>
      </Notice>
    )

  const line = query.data
  const busy = save.isPending || query.isFetching
  // Пустой АОН следует за входящим номером, пока не задан отдельный.
  const initial = {
    did: line.did,
    mobile: line.mobile,
    callerId: line.callerId === line.did ? '' : line.callerId,
    displayMode: line.displayMode,
  }
  const values = draft ?? initial
  const canSubmit =
    !busy &&
    values.did.trim() &&
    values.mobile.trim() &&
    (!line.enabled || Boolean(draft))
  const update = (key) => (value) => {
    if (save.isError) save.reset()
    const next = { ...values, [key]: value }
    setDraft(
      Object.keys(initial).some((field) => next[field] !== initial[field])
        ? next
        : null
    )
  }
  function submit(enabled) {
    if (busy || (enabled && !canSubmit)) return
    const body = enabled
      ? {
          enabled,
          did: values.did.trim(),
          mobile: values.mobile.trim(),
          callerId: values.callerId.trim() || values.did.trim(),
          displayMode: values.displayMode,
        }
      : { enabled }
    save.mutate(body, {
      onSuccess: (next) => {
        client.setQueryData(queryKey, next)
        setDraft(null)
      },
    })
  }

  return (
    <form
      className="flex min-w-0 flex-col gap-3 text-sm"
      onSubmit={(event) => {
        event.preventDefault()
        submit(true)
      }}
    >
      <Notice tone={line.status === 'ready' ? 'success' : 'info'} role="status">
        {statusText[line.status]}
      </Notice>
      <div className="grid min-w-0 grid-cols-1 gap-3 sm:grid-cols-2">
        <PhoneField
          label="Входящий номер Novofon"
          required
          disabled={busy}
          value={values.did}
          onChange={update('did')}
        />
        <PhoneField
          label="Мобильный для переадресации"
          required
          disabled={busy}
          value={values.mobile}
          onChange={update('mobile')}
        />
        <PhoneField
          label="Номер компании (АОН)"
          disabled={busy}
          value={values.callerId}
          onChange={update('callerId')}
          placeholder={values.did || 'Как входящий номер'}
        />
        <Select
          label="Какой номер виден на мобильном"
          aria-label="Какой номер виден на мобильном"
          fullWidth
          noMargin
          value={values.displayMode}
          disabled={busy}
          onChange={update('displayMode')}
          options={[
            { value: 'company', label: 'Номер компании' },
            { value: 'caller', label: 'Номер клиента' },
          ]}
        />
      </div>
      <p className="text-xs leading-5 text-gray-600">
        По умолчанию АОН совпадает с входящим номером. Номер на экране
        определяет оператор. Укажите, какой номер вы видите, чтобы помощник
        нашёл звонок.
        {line.status === 'ready' &&
          ' После изменений или повторного включения администратор АТС должен снова подтвердить маршрут.'}
      </p>
      {save.isError || query.isError ? (
        <Notice tone="error" role="alert">
          {(save.error || query.error).message}
        </Notice>
      ) : null}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <AppButton type="submit" disabled={!canSubmit}>
          {save.isPending && save.variables.enabled
            ? 'Сохраняем…'
            : line.enabled
              ? 'Сохранить изменения'
              : 'Включить помощника'}
        </AppButton>
        {line.status === 'pending' && !draft ? (
          <AppButton
            variant="secondary"
            disabled={busy}
            onClick={() => query.refetch()}
          >
            {query.isFetching ? 'Проверяем…' : 'Проверить статус'}
          </AppButton>
        ) : null}
        {line.enabled ? (
          <AppButton
            variant="secondary"
            disabled={busy}
            onClick={() => submit(false)}
          >
            {save.isPending && !save.variables.enabled
              ? 'Отключаем…'
              : 'Отключить помощника'}
          </AppButton>
        ) : null}
      </div>
      {line.enabled && (
        <p className="text-xs leading-5 text-gray-600">
          После отключения помощника переадресация Novofon продолжит работать.
        </p>
      )}
    </form>
  )
}
