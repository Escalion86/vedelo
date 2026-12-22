import { useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import { modalsFuncAtom } from '@state/atoms'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import usersAtom from '@state/atoms/usersAtom'
import { queryKeys } from '@helpers/queryKeys'
import getPersonFullName from '@helpers/getPersonFullName'
import { getNounDays } from '@helpers/getNoun'
import { canSelectTariff, sameTariffId } from '@helpers/personalTariffs.mjs'
import { extendTariffTrialUntil, TARIFF_TRIAL_MAX_DAYS } from '@helpers/tariffTrial.mjs'
import useSnackbar from '@helpers/useSnackbar'
import AppButton from '@components/AppButton'
import ComboBox from '@components/ComboBox'
import Input from '@components/Input'

const dateLabel = (date) => new Date(date).toLocaleString('ru-RU', {
  dateStyle: 'short', timeStyle: 'medium',
})

export default function TariffTrial({ user, preferences, disabled, onSuccess }) {
  const { data, busy, mutate } = preferences
  const modals = useAtomValue(modalsFuncAtom)
  const setUsers = useSetAtom(usersAtom)
  const setLoggedUser = useSetAtom(loggedUserAtom)
  const queryClient = useQueryClient()
  const snackbar = useSnackbar()
  const [selectedId, setSelectedId] = useState('')
  const [value, setValue] = useState('')
  const { tariffId, endsAt, revision } = data.registrationTrial
  const currentTitle = data.tariffs.find((tariff) => sameTariffId(tariff._id, tariffId))?.title ||
    data.registrationOffer?.tariffTitle || 'Текущий тариф'
  const alternatives = data.tariffs.filter((tariff) => !sameTariffId(tariff._id, tariffId) && canSelectTariff(data, tariff))
  const selected = alternatives.find((tariff) => sameTariffId(tariff._id, selectedId))
  const days = /^\d+$/.test(value) ? Number(value) : 0
  const until = extendTariffTrialUntil(endsAt, days)
  const locked = busy || disabled

  const confirm = (switching) => {
    if (locked || (switching ? !selected : !until)) return
    const name = getPersonFullName(user, { fallback: 'Пользователь' })
    const title = switching ? 'Сменить пробный тариф?' : 'Продлить пробный период?'
    const text = switching
      ? `${name}: с «${currentTitle}» на «${selected.title}». Пробный срок до ${dateLabel(endsAt)} не изменится.`
      : `${name}: «${currentTitle}», ещё ${getNounDays(days)} с конца текущего срока. Новый срок до ${dateLabel(until)}.`
    modals.add({
      title,
      text: `${text} Списания не будет.`,
      confirmButtonName: switching ? 'Сменить тариф' : 'Продлить',
      declineButtonName: 'Отмена',
      compactConfirm: true,
      confirmButtonPendingName: 'Сохраняем…',
      waitForConfirm: true,
      onConfirm: async () => {
        const result = await mutate({
          ...(switching ? { action: 'switchTrial', tariffId: selected._id } : { action: 'extendTrial', days }),
          expectedTariffId: tariffId, expectedUntil: endsAt, expectedRevision: revision,
        })
        if (!result) return
        const update = (item) => {
          if (!sameTariffId(item?._id, user._id) || item.billingRevision > result.billingRevision) return item
          const { tariffId, tariffActiveUntil, trialEndsAt, registrationOffer, billingRevision, nextChargeAt, pendingTariffChange, balance } = result
          return { ...item, tariffId, tariffActiveUntil, trialEndsAt, registrationOffer, billingRevision, nextChargeAt, pendingTariffChange, balance }
        }
        const detail = { queryKey: queryKeys.user(user._id) }
        const self = sameTariffId(queryClient.getQueryData(queryKeys.loggedUser)?._id, user._id)
        await Promise.all([
          queryClient.cancelQueries({ queryKey: queryKeys.users() }),
          queryClient.cancelQueries(detail),
          ...(self ? [queryClient.cancelQueries({ queryKey: queryKeys.loggedUser })] : []),
        ])
        setUsers((items) => items.map(update))
        queryClient.setQueriesData(detail, update)
        if (self) setLoggedUser(update)
        if (switching) setSelectedId('')
        else setValue('')
        snackbar.success(switching ? 'Пробный тариф изменён' : 'Пробный период продлён')
        onSuccess?.()
      },
    })
  }

  return (
    <section aria-label="Пробный период после регистрации" className="surface-card flex min-w-0 flex-col gap-3 rounded-lg border border-[var(--surface-card-border)] p-3">
      <h3 className="font-semibold">Пробный период после регистрации</h3>
      <p className="text-sm">
        «{currentTitle}» действует до <time dateTime={endsAt}>{dateLabel(endsAt)}</time>.
        {' '}Смена тарифа не меняет срок и не требует оплаты.
      </p>
      {alternatives.length > 0 ? (
        <div className="flex min-w-0 flex-col items-start gap-2">
          <ComboBox
            label="Новый тариф на пробный период"
            items={alternatives.map((tariff) => ({
              value: tariff._id, name: tariff.hidden ? `${tariff.title} (скрытый)` : tariff.title,
            }))}
            value={selected?._id ?? ''}
            onChange={setSelectedId}
            placeholder="Выберите тариф"
            disabled={locked}
            noMargin
            fullWidth
          />
          <AppButton disabled={!selected || locked} aria-busy={busy} onClick={() => confirm(true)}>
            Сменить пробный тариф
          </AppButton>
        </div>
      ) : <p className="text-sm text-[var(--cabinet-muted)]">Нет других доступных тарифов.</p>}
      <div className="flex min-w-0 flex-col items-start gap-2 border-t border-[var(--surface-card-border)] pt-3">
        <Input
          label="Дней продления"
          ariaLabel="Дней продления"
          inputMode="numeric"
          placeholder={`1–${TARIFF_TRIAL_MAX_DAYS}`}
          value={value}
          onChange={setValue}
          error={Boolean(value && !until)}
          disabled={locked}
          noMargin
        />
        {value && !until && <p role="alert" className="text-danger text-sm">Введите целое число от 1 до {TARIFF_TRIAL_MAX_DAYS}.</p>}
        {until && <p role="status" className="text-sm">Новый срок: <time dateTime={until.toISOString()} className="font-semibold">{dateLabel(until)}</time>.</p>}
        <AppButton variant="secondary" disabled={!until || locked} aria-busy={busy} onClick={() => confirm(false)}>
          Продлить пробный период
        </AppButton>
      </div>
    </section>
  )
}
