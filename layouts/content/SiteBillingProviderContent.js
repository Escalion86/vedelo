'use client'

import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import SurfaceCard from '@components/SurfaceCard'
import { apiJson } from '@helpers/apiClient'
import useSnackbar from '@helpers/useSnackbar'

const endpoint = '/api/site/billing-provider'
const settingsKey = ['site-billing-provider']

const SiteBillingProviderContent = () => {
  const snackbar = useSnackbar()
  const queryClient = useQueryClient()
  const [draft, setDraft] = useState(null)
  const settings = useQuery({
    queryKey: settingsKey,
    queryFn: async ({ signal }) => (await apiJson(endpoint, { signal, cache: 'no-store' })).data,
    retry: false,
  })
  const save = useMutation({
    mutationFn: async (paymentProvider) => (await apiJson(endpoint, {
      method: 'PUT', body: JSON.stringify({ paymentProvider }),
    })).data,
    onSuccess: async (data) => {
      await queryClient.cancelQueries({ queryKey: settingsKey })
      queryClient.setQueryData(settingsKey, data)
      setDraft(null)
      void queryClient.invalidateQueries({ queryKey: ['billing-config'] })
      snackbar.success('Платёжный провайдер сохранён')
    },
    onError: (error) => snackbar.error(error.message || 'Не удалось сохранить платёжного провайдера'),
  })

  const selected = draft ?? settings.data?.paymentProvider
  const canSave = selected !== settings.data?.paymentProvider &&
    settings.data?.providers.some(({ id, configured }) => id === selected && configured)

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-3 sm:p-4">
      <SurfaceCard className="mx-auto max-w-xl space-y-4 p-4 sm:p-5">
        <h2 className="text-lg font-semibold">Платёжный провайдер Ведело</h2>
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
            if (canSave && !save.isPending) save.mutate(selected)
          }}>
            <p className="text-sm text-gray-600">
              Провайдер для новых оплат тарифов и пополнений баланса в Ведело.
            </p>
            <fieldset className="space-y-2" disabled={save.isPending}>
              <legend className="mb-2 text-sm font-medium">Принимать оплату через</legend>
              {settings.data.providers.map(({ id, title, configured }) => (
                <label key={id} className="flex min-h-11 items-center gap-3 rounded-lg border border-gray-200 px-3 py-2 has-enabled:cursor-pointer">
                  <input type="radio" name="paymentProvider" value={id} checked={selected === id}
                    disabled={!configured} onChange={() => setDraft(id)} className="size-4 accent-general" />
                  <span className="text-sm">{title}</span>
                  {!configured ? <span className="ml-auto text-xs text-gray-600">Требуется настройка на сервере</span> : null}
                </label>
              ))}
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
