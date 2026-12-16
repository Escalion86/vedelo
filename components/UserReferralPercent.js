'use client'

import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import AppButton from '@components/AppButton'
import InputWrapper from '@components/InputWrapper'
import Notice from '@components/Notice'
import useSnackbar from '@helpers/useSnackbar'

const queryKey = (id) => ['user-referral-percent', id]
const formatPercent = (value) => `${value.toLocaleString('ru-RU')} %`

async function requestPercent(id, options) {
  const response = await fetch(`/api/users/${id}/referral-percent`, {
    cache: 'no-store',
    ...options,
  })
  const result = await response.json()
  if (!response.ok || !result?.success)
    throw new Error('referral_percent_failed')
  return result.data
}

function PercentEditor({
  userId,
  name,
  globalPercent,
  percentOverride,
  onSaved,
  closeModal,
  setOnConfirmFunc,
  setDisableConfirm,
  setOnShowOnCloseConfirmDialog,
}) {
  const snackbar = useSnackbar()
  const client = useQueryClient()
  const [value, setValue] = useState(
    String(percentOverride ?? '').replace('.', ',')
  )
  const [useGlobal, setUseGlobal] = useState(false)
  const [saving, setSaving] = useState(false)
  const number = Number(value.replace(',', '.'))
  const invalid =
    !useGlobal && (!/^\d+([.,]\d{1,2})?$/.test(value) || number > 100)
  const next = useGlobal ? null : number
  const changed = invalid
    ? Boolean(value || percentOverride != null)
    : next !== percentOverride

  useEffect(() => {
    setDisableConfirm(!changed || invalid)
    setOnShowOnCloseConfirmDialog(changed)
    setOnConfirmFunc(async () => {
      if (!changed || invalid) return
      setSaving(true)
      try {
        const data = await requestPercent(userId, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ percentOverride: next }),
        })
        client.setQueryData(queryKey(userId), data)
        onSaved?.(data)
        snackbar.success(
          next === null
            ? 'Пользователь перешёл на общий процент'
            : 'Персональный процент сохранён'
        )
        closeModal()
      } catch {
        setSaving(false)
        snackbar.error('Не удалось сохранить процент. Попробуйте ещё раз')
      }
    })
  }, [
    changed,
    client,
    closeModal,
    invalid,
    next,
    onSaved,
    setDisableConfirm,
    setOnConfirmFunc,
    setOnShowOnCloseConfirmDialog,
    snackbar,
    userId,
  ])

  return (
    <div className="flex flex-col gap-3 py-2 text-sm">
      <p className="break-words font-semibold">{name}</p>
      <p>
        Пользователь получает бонус от пополнений баланса приглашённых им людей.
        Изменения касаются только новых начислений.
      </p>
      {percentOverride == null ? (
        <p>Общий процент — {formatPercent(globalPercent)}.</p>
      ) : (
        <label className="flex min-h-10 cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 cursor-pointer accent-general focus-visible:outline-2"
            checked={useGlobal}
            disabled={saving}
            onChange={(event) => setUseGlobal(event.target.checked)}
          />
          Использовать общий процент ({formatPercent(globalPercent)})
        </label>
      )}
      {!useGlobal && (
        <>
          <InputWrapper
            label="Персональный процент"
            postfix="%"
            value={value}
            error={
              invalid && value
                ? 'От 0 до 100, до двух знаков после запятой'
                : ''
            }
            showErrorText
            disabled={saving}
          >
            <input
              aria-label="Персональный процент"
              aria-invalid={Boolean(invalid && value)}
              className="min-w-0 flex-1 bg-transparent px-1 focus:outline-none"
              inputMode="decimal"
              placeholder="От 0 до 100"
              value={value}
              disabled={saving}
              onChange={(event) => setValue(event.target.value)}
            />
          </InputWrapper>
          <p className="card-muted">При 0 % бонусы не начисляются.</p>
        </>
      )}
    </div>
  )
}

export function ReferralPercentControl({
  user,
  globalPercent,
  percentOverride,
  onSaved,
}) {
  const modals = useAtomValue(modalsFuncAtom)
  const name =
    [user.secondName, user.firstName, user.thirdName]
      .filter(Boolean)
      .join(' ') || `Пользователь ${user._id}`
  const personal = percentOverride != null
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span>
        {personal ? 'Персональный процент' : 'Общий процент'}{' '}
        <strong>{formatPercent(percentOverride ?? globalPercent)}</strong>
      </span>
      <AppButton
        variant="secondary"
        size="sm"
        className="min-h-10"
        aria-label={`Изменить реферальный процент для ${name}`}
        onClick={() =>
          modals.add({
            title: 'Реферальный процент',
            confirmButtonName: 'Сохранить',
            confirmButtonPendingName: 'Сохраняем…',
            declineButtonBgClassName: 'bg-transparent',
            Children: PercentEditor,
            childrenProps: {
              userId: user._id,
              name,
              globalPercent,
              percentOverride,
              onSaved,
            },
          })
        }
      >
        {personal ? 'Изменить процент' : 'Задать свой процент'}
      </AppButton>
    </div>
  )
}

export default function UserReferralPercent({ user }) {
  const query = useQuery({
    queryKey: queryKey(user._id),
    queryFn: ({ signal }) => requestPercent(user._id, { signal }),
    staleTime: 0,
    retry: false,
  })
  if (query.isPending) return <p role="status">Загрузка процента…</p>
  if (query.error)
    return (
      <Notice tone="error" role="alert">
        Не удалось загрузить реферальный процент.{' '}
        <AppButton variant="secondary" onClick={() => query.refetch()}>
          Повторить
        </AppButton>
      </Notice>
    )
  return <ReferralPercentControl user={user} {...query.data} />
}
