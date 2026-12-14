'use client'

import { useState } from 'react'
import AppButton from '@components/AppButton'
import ComboBox from '@components/ComboBox'
import Notice from '@components/Notice'
import { allowedTariffMonths, hasMonthlyTariff, TARIFF_MONTHS, tariffMonthsMessage } from '@helpers/tariffMonths.mjs'
import {
  hasRemainingTariffPeriod,
  sameTariffId,
} from '@helpers/personalTariffs.mjs'

export function PendingTariffNotice({ pending, busy, onCancel }) {
  if (!pending) return null
  const waiting = new Date(pending.startsAt) <= new Date()
  return (
    <Notice tone={waiting ? 'warning' : 'info'} role="status">
      <div className="flex flex-col gap-2">
        <span>
          {waiting ? 'Ожидает подключения' : 'Запланирован переход'}: «
          {pending.title}»
          {pending.price != null
            ? ` — ${pending.price.toLocaleString('ru-RU')} ₽/мес`
            : ''}
          .
        </span>
        <span>
          {waiting
            ? 'Для подключения пополните баланс. Переход выполнится при следующей проверке продления.'
            : `После окончания текущего периода ${new Date(pending.startsAt).toLocaleString('ru-RU')}. Сейчас списания не будет. В день перехода применяется действующая цена тарифа.`}
        </span>
        <AppButton variant="secondary" disabled={busy} onClick={onCancel}>
          Отменить переход
        </AppButton>
      </div>
    </Notice>
  )
}

export default function PersonalTariffSettings({ preferences }) {
  const { data, busy, error, mutate } = preferences
  const [selected, setSelected] = useState('')
  if (!data)
    return (
      <Notice tone={error ? 'error' : 'info'}>
        {error || 'Загружаем персональные тарифы…'}
      </Notice>
    )
  const hidden = data.tariffs.filter((tariff) => tariff.hidden)
  const scheduledOptions = data.tariffs.filter((tariff) =>
    !sameTariffId(tariff._id, data.tariffId) && hasMonthlyTariff(tariff)
  )
  return (
    <div className="flex flex-col gap-3 border-t border-gray-200 pt-3">
      <div className="font-semibold">Доступ к скрытым тарифам</div>
      <p className="text-sm">
        Изменения доступа сохраняются сразу. Разрешите только нужные тарифы.
        Доступ не меняет текущую подписку. Отзыв доступа отменяет
        запланированный переход. Оплаченный срок сохранится.
      </p>
      {hidden.length ? (
        hidden.map((tariff) => (
          <label
            key={tariff._id}
            className="flex min-h-10 cursor-pointer items-center gap-3"
          >
            <input
              type="checkbox"
              disabled={busy}
              checked={data.allowedTariffIds.some((id) =>
                sameTariffId(id, tariff._id)
              )}
              onChange={(event) =>
                mutate({
                  action: 'grant',
                  tariffId: tariff._id,
                  enabled: event.target.checked,
                })
              }
            />
            <span>
              {tariff.title} —{' '}
              {Number(tariff.price || 0).toLocaleString('ru-RU')} ₽/мес
              {tariff.price > 0 && allowedTariffMonths(tariff).length < TARIFF_MONTHS.length && (
                <span className="block text-sm">{tariffMonthsMessage(tariff)}.</span>
              )}
            </span>
          </label>
        ))
      ) : (
        <span>
          Скрытых тарифов пока нет. Создайте тариф с отметкой «Скрытый» в
          настройках тарифов.
        </span>
      )}
      <PendingTariffNotice
        pending={data.pendingTariffChange}
        busy={busy}
        onCancel={() => mutate({ action: 'cancel' })}
      />
      {scheduledOptions.length > 0 && hasRemainingTariffPeriod(data) ? (
        <>
          <ComboBox
            label="Тариф после окончания текущего периода"
            placeholder="Выберите тариф"
            activePlaceholder
            disabled={busy}
            fullWidth
            value={selected}
            onChange={setSelected}
            items={scheduledOptions
              .map((tariff) => ({
                value: tariff._id,
                name: `${tariff.title} — ${tariff.price} ₽/мес`,
              }))}
          />
          <AppButton
            variant="secondary"
            disabled={
              busy ||
              !scheduledOptions.some((tariff) => sameTariffId(tariff._id, selected)) ||
              sameTariffId(selected, data.pendingTariffChange?.tariffId)
            }
            aria-busy={busy}
            onClick={() => mutate({ action: 'schedule', tariffId: selected })}
          >
            Назначить после окончания текущего тарифа
          </AppButton>
          <p className="text-sm">
            При назначении скрытого тарифа доступ выдаётся только к выбранному
            тарифу.
          </p>
        </>
      ) : null}
      {error ? (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      ) : null}
    </div>
  )
}
