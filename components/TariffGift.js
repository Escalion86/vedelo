import { useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import { modalsFuncAtom } from '@state/atoms'
import usersAtom from '@state/atoms/usersAtom'
import { queryKeys } from '@helpers/queryKeys'
import { getNounDays, getNounMonths } from '@helpers/getNoun'
import getPersonFullName from '@helpers/getPersonFullName'
import { tariffGiftUntil } from '@helpers/tariffGift.mjs'
import useSnackbar from '@helpers/useSnackbar'
import AppButton from '@components/AppButton'
import ComboBox from '@components/ComboBox'
import Input from '@components/Input'

const units = [
  { value: 'days', name: 'Дни' },
  { value: 'months', name: 'Месяцы' },
]
const dateLabel = (date) => new Date(date).toLocaleString('ru-RU', {
  dateStyle: 'short', timeStyle: 'short',
})

export default function TariffGift({ user, preferences, disabled, onSuccess }) {
  const { data, busy, mutate } = preferences
  const modals = useAtomValue(modalsFuncAtom)
  const setUsers = useSetAtom(usersAtom)
  const queryClient = useQueryClient()
  const snackbar = useSnackbar()
  const [value, setValue] = useState('')
  const [unit, setUnit] = useState('days')
  const tariff = data.tariffs.find((item) => item._id === data.tariffId)
  if (!(tariff?.price > 0)) return null

  const count = /^\d+$/.test(value) ? Number(value) : 0
  const until = tariffGiftUntil(data.tariffActiveUntil, unit, count)
  const active = new Date(data.tariffActiveUntil) > new Date()
  const duration = unit === 'days' ? getNounDays(count) : getNounMonths(count)
  const transfer = data.pendingTariffChange
    ? ` Переход на «${data.pendingTariffChange.title}» тоже сдвинется на эту дату.` : ''

  const confirm = () => {
    if (!until || busy || disabled) return
    const name = getPersonFullName(user, { fallback: user.email || user.phone || 'Пользователь' })
    modals.add({
      title: `Подарить ${duration}?`,
      text: `${name} получит доступ к тарифу «${tariff.title}» до ${dateLabel(until)} без списания с баланса.${transfer}`,
      confirmButtonName: 'Подарить',
      declineButtonName: 'Отмена',
      compactConfirm: true,
      confirmButtonPendingName: 'Продлеваем…',
      waitForConfirm: true,
      onConfirm: async () => {
        const result = await mutate({
          action: 'gift', tariffId: data.tariffId, expectedUntil: data.tariffActiveUntil ?? null,
          unit, count,
        })
        if (!result) return
        const { tariffId, tariffActiveUntil, nextChargeAt, pendingTariffChange, balance } = result
        const update = (item) => item?._id === user._id
          ? { ...item, tariffId, tariffActiveUntil, nextChargeAt, pendingTariffChange, balance }
          : item
        const updateList = (items) => items?.map(update)
        const list = { queryKey: queryKeys.users() }
        const detail = { queryKey: queryKeys.user(user._id) }
        await Promise.all([queryClient.cancelQueries(list), queryClient.cancelQueries(detail)])
        queryClient.setQueriesData(list, updateList)
        queryClient.setQueriesData(detail, update)
        setUsers(updateList)
        setValue('')
        snackbar.success(`Тариф продлён до ${dateLabel(tariffActiveUntil)}`)
        onSuccess?.()
      },
    })
  }

  return (
    <section className="flex flex-col gap-3 border-t border-gray-200 pt-3">
      <h3 className="font-semibold">Подарить продление</h3>
      <p className="text-sm">
        {active
          ? `«${tariff.title}» действует до ${dateLabel(data.tariffActiveUntil)}.`
          : `Срок тарифа «${tariff.title}» начнётся сегодня.`}{' '}
        Баланс не изменится.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Input
          label="Количество"
          ariaLabel="Количество"
          inputMode="numeric"
          inputClassName="min-w-0"
          placeholder={unit === 'days' ? '1–3650' : '1–120'}
          value={value}
          onChange={setValue}
          error={Boolean(value && !until)}
          disabled={busy || disabled}
          noMargin
          fullWidth
        />
        <ComboBox
          label="Единица срока"
          items={units}
          value={unit}
          onChange={setUnit}
          disabled={busy || disabled}
          noMargin
          fullWidth
        />
      </div>
      {value && !until && (
        <p role="alert" className="text-danger text-sm">
          Введите целое число от 1 до {unit === 'days' ? 3650 : 120}.
        </p>
      )}
      {until && <p role="status" className="text-sm">
        Новый срок до <strong>{dateLabel(until)}</strong>.{transfer}
      </p>}
      <AppButton variant="secondary" disabled={!until || busy || disabled} aria-busy={busy} onClick={confirm}>
        {until ? `Подарить ${duration}` : 'Подарить продление'}
      </AppButton>
    </section>
  )
}
