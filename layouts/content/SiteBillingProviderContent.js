'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Input from '@components/Input'
import Notice from '@components/Notice'
import CabinetIcon from '@components/CabinetIcon'
import styles from './CabinetAdministration.module.css'
import { apiJson } from '@helpers/apiClient'
import { TARIFF_MONTHS, tariffMonthsLabel } from '@helpers/tariffMonths.mjs'
import useSnackbar from '@helpers/useSnackbar'

const endpoint = '/api/site/billing-provider'
const settingsKey = ['site-billing-provider']
const discountTerms = TARIFF_MONTHS.filter((months) => months > 1)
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
  const savedDiscounts = { 3: 0, ...settings.data?.tariffDiscounts }
  const discounts = { ...savedDiscounts, ...draft.tariffDiscounts }
  const discountsChanged = discountTerms.some((term) =>
    Number(discounts[term]) !== savedDiscounts[term])
  const canSave = (providerChanged || discountsChanged) &&
    discountTerms.every((term) => validPercent(discounts[term])) &&
    (!providerChanged || settings.data?.providers.some(({ id, configured }) => id === selected && configured))

  return (
    <div className={styles.page}>
      <div className={styles.stack}>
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
          <form className={styles.provider} aria-busy={save.isPending || undefined} onSubmit={(event) => {
            event.preventDefault()
            if (!canSave || save.isPending) return
            save.mutate({
              ...(providerChanged && { paymentProvider: selected }),
              ...(discountsChanged && {
                tariffDiscounts: Object.fromEntries(discountTerms.map((term) => [term, Number(discounts[term])])),
              }),
            })
          }}>
            <fieldset className={styles.card} disabled={save.isPending}>
              <legend><CabinetIcon name="credit" size={20} />Платёжный провайдер</legend>
              <p className="text-sm text-gray-600">
                Через него пройдут новые оплаты тарифов и пополнения баланса.
              </p>
              {settings.data.providers.map(({ id, title, configured }) => (
                <label key={id} className={styles.method}>
                  <input type="radio" name="paymentProvider" value={id} checked={selected === id}
                    disabled={!configured} onChange={() => setDraft({ ...draft, paymentProvider: id })} className="size-4 accent-general" />
                  <span className="text-sm">{title}</span>
                  {!configured ? <span className="ml-auto text-xs text-gray-600">Требуется настройка на сервере</span> : null}
                </label>
              ))}
            </fieldset>
            <fieldset className={`${styles.card} @container`} disabled={save.isPending}>
              <legend><CabinetIcon name="medal" size={20} />Скидки на подписку</legend>
              <p className="text-sm text-gray-600">
                Скидка действует при оплате всего срока сразу. Укажите 0, чтобы отключить её.
                Стоимость уже оплаченных периодов сохранится.
              </p>
              <div className="grid gap-3 @lg:grid-cols-3">
                {discountTerms.map((term) => (
                  <Input
                    key={term}
                    label={`За ${tariffMonthsLabel(term)}`}
                    ariaLabel={`Скидка за ${tariffMonthsLabel(term)}, %`}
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
              <AppButton type="submit" disabled={!canSave || save.isPending}>
                {save.isPending ? 'Сохраняем…' : 'Сохранить'}
              </AppButton>
            </fieldset>
          </form>
        ) : null}
      </div>
    </div>
  )
}

export default SiteBillingProviderContent
