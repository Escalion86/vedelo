'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Input from '@components/Input'
import Notice from '@components/Notice'
import SurfaceCard from '@components/SurfaceCard'
import { apiJson } from '@helpers/apiClient'
import useSnackbar from '@helpers/useSnackbar'

const endpoint = '/api/site/billing-provider'
const settingsKey = ['site-billing-provider']
const discountTerms = [6, 12]
const validPercent = (value) => /^\d{1,2}$/.test(value)

const SiteBillingProviderContent = () => {
  const snackbar = useSnackbar()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState({})
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: async ({ signal }) => (await apiJson(endpoint, { signal, cache: 'no-store' })).data,
    retry: false,
  })
  const save = useMutation({
    mutationFn: async (changes) => (await apiJson(endpoint, {
      method: 'PUT', body: JSON.stringify(changes),
    })).data,
    onSuccess: async (data) => {
      await queryClient.cancelQueries({ queryKey: settingsKey })
      queryClient.setQueryData(settingsKey, data)
      setDraft({})
      void queryClient.invalidateQueries({ queryKey: ['billing-config'] })
      snackbar.success('Настройки оплаты сохранены')
    },
    onError: (error) => snackbar.error(error.message || 'Не удалось сохранить настройки оплаты'),
  })

  const selected = draft.paymentProvider ?? settings.data?.paymentProvider
  const providerChanged = selected !== settings.data?.paymentProvider
  const discounts = { ...settings.data?.tariffDiscounts, ...draft.tariffDiscounts }
  const discountsChanged = discountTerms.some((term) =>
    Number(discounts[term]) !== settings.data?.tariffDiscounts?.[term])
  const canSave = (providerChanged || discountsChanged) &&
    discountTerms.every((term) => validPercent(discounts[term])) &&
    (!providerChanged || settings.data?.providers.some(({ id, configured }) => id === selected && configured))

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
      <SurfaceCard className="mx-auto max-w-xl space-y-4 p-4 sm:p-5">
        {settings.isPending ? <Notice role="status">Загружаем настройки оплаты…</Notice> : null}
        {settings.isError ? (
          <Notice tone="error" role="alert" className="space-y-2">
            <p>Не удалось загрузить настройки оплаты</p>
            <AppButton size="sm" variant="secondary" disabled={settings.isFetching} onClick={() => settings.refetch()}>
              Повторить
            </AppButton>
          </Notice>
        ) : null}
        {settings.data ? (
          <form className="space-y-4" aria-busy={save.isPending || undefined} onSubmit={(event) => {
            event.preventDefault()
            if (!canSave || save.isPending) return
            save.mutate({
              ...(providerChanged && { paymentProvider: selected }),
              ...(discountsChanged && {
                tariffDiscounts: { 6: Number(discounts[6]), 12: Number(discounts[12]) },
              }),
            })
          }}>
            <fieldset className="space-y-2" disabled={save.isPending}>
              <legend className="text-base font-semibold">Платёжный провайдер</legend>
              <p className="text-sm text-gray-600">
                Через него пройдут новые оплаты тарифов и пополнения баланса.
              </p>
              {settings.data.providers.map(({ id, title, configured }) => (
                <label key={id} className="flex min-h-11 items-center gap-3 rounded-lg border border-gray-200 px-3 py-2 has-enabled:cursor-pointer">
                  <input type="radio" name="paymentProvider" value={id} checked={selected === id}
                    disabled={!configured} onChange={() => setDraft({ ...draft, paymentProvider: id })} className="size-4 accent-general" />
                  <span className="text-sm">{title}</span>
                  {!configured ? <span className="ml-auto text-xs text-gray-600">Требуется настройка на сервере</span> : null}
                </label>
              ))}
            </fieldset>
            <fieldset className="space-y-2" disabled={save.isPending}>
              <legend className="text-base font-semibold">Скидки на подписку</legend>
              <p className="text-sm text-gray-600">
                Скидка действует при оплате всего срока сразу. Укажите 0, чтобы отключить её.
                Стоимость уже оплаченных периодов сохранится.
              </p>
              <div className="grid gap-3 sm:grid-cols-2">
                {discountTerms.map((term) => (
                  <Input
                    key={term}
                    label={`За ${term} месяцев`}
                    ariaLabel={`Скидка за ${term} месяцев, %`}
                    postfix="%"
                    value={String(discounts[term] ?? 0)}
                    disabled={save.isPending}
                    error={!validPercent(discounts[term]) && 'Целое число от 0 до 99'}
                    showErrorText
                    fullWidth
                    onChange={(value) => setDraft({
                      ...draft,
                      tariffDiscounts: { ...draft.tariffDiscounts, [term]: value },
                    })}
                  />
                ))}
              </div>
            </fieldset>
            <AppButton type="submit" disabled={!canSave || save.isPending}>
              {save.isPending ? 'Сохраняем…' : 'Сохранить'}
            </AppButton>
          </form>
        ) : null}
      </SurfaceCard>
    </div>
  )
}

export default SiteBillingProviderContent
