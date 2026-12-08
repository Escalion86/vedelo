'use client'

import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import ComboBox from '@components/ComboBox'
import Input from '@components/Input'
import Notice from '@components/Notice'
import { apiJson } from '@helpers/apiClient'
import copyToClipboard from '@helpers/copyToClipboard'
import useSnackbar from '@helpers/useSnackbar'

const settingsUrl = '/api/integrations/ozon-pay'
const vatOptions = [
  { value: 'VAT_NONE', name: 'Без НДС' },
  { value: 'VAT_0', name: '0%' },
  { value: 'VAT_5', name: '5%' },
  { value: 'VAT_7', name: '7%' },
  { value: 'VAT_10', name: '10%' },
  { value: 'VAT_22', name: '22%' },
  { value: 'VAT_5_105', name: '5/105' },
  { value: 'VAT_7_107', name: '7/107' },
  { value: 'VAT_10_110', name: '10/110' },
  { value: 'VAT_22_122', name: '22/122' },
]

export const useOzonPaySettings = (tenantId, enabled) =>
  useQuery({
    queryKey: ['ozon-pay', 'settings', tenantId],
    queryFn: ({ signal }) => apiJson(settingsUrl, { signal, cache: 'no-store' }),
    enabled,
    retry: false,
  })

const OzonPaySettings = ({ tenantId, settingsQuery }) => {
  const queryClient = useQueryClient()
  const snackbar = useSnackbar()
  const busy = useRef(false)
  const [draft, setDraft] = useState({})
  const [saving, setSaving] = useState(false)
  const settings = settingsQuery.data

  if (!settings) {
    return settingsQuery.isError ? (
      <Notice tone="error" role="alert" className="space-y-2">
        <p>Не удалось загрузить настройки Ozon Банка</p>
        <AppButton
          size="sm"
          variant="secondary"
          disabled={settingsQuery.isFetching}
          onClick={() => settingsQuery.refetch()}
        >
          Повторить
        </AppButton>
      </Notice>
    ) : (
      <Notice role="status">Загружаем настройки Ozon Банка…</Notice>
    )
  }

  const enabled = draft.enabled ?? (settings.configured ? settings.enabled : true)
  const accessKey = draft.accessKey ?? settings.accessKey ?? ''
  const vat = draft.vat ?? settings.vat ?? ''
  const secretKey = draft.secretKey?.trim() || ''
  const notificationSecretKey = draft.notificationSecretKey?.trim() || ''
  const accessKeyChanged = accessKey.trim() !== settings.accessKey
  const requiresNewKeys = !settings.configured || accessKeyChanged
  const edit = (name, value) => setDraft((current) => ({ ...current, [name]: value }))
  const canSave = accessKey.trim() && (!requiresNewKeys || (secretKey && notificationSecretKey)) &&
    vatOptions.some((item) => item.value === vat) &&
    (enabled !== settings.enabled || accessKeyChanged || vat !== settings.vat ||
      secretKey || notificationSecretKey)

  const save = async (event) => {
    event.preventDefault()
    if (!canSave || busy.current) return
    busy.current = true
    setSaving(true)
    try {
      const result = await apiJson(settingsUrl, {
        method: 'PUT',
        body: JSON.stringify({
          enabled,
          ...(vat !== settings.vat ? { vat } : {}),
          ...(accessKeyChanged ? { accessKey: accessKey.trim() } : {}),
          ...(secretKey ? { secretKey } : {}),
          ...(notificationSecretKey ? { notificationSecretKey } : {}),
        }),
      })
      await queryClient.cancelQueries({ queryKey: ['ozon-pay', 'settings', tenantId] })
      setDraft({})
      queryClient.setQueryData(['ozon-pay', 'settings', tenantId], result)
      void queryClient.invalidateQueries({ queryKey: ['ozon-pay', 'event', tenantId] })
      snackbar.success('Настройки Ozon Банка сохранены')
    } catch (error) {
      snackbar.error(error.payload?.message || 'Не удалось сохранить настройки Ozon Банка')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }

  const copy = async (url) => {
    try {
      await copyToClipboard(url)
      snackbar.info('Адрес скопирован')
    } catch {
      snackbar.error('Не удалось скопировать адрес')
    }
  }

  return (
    <form className="flex flex-col gap-3" onSubmit={save} aria-busy={saving || undefined}>
      <p className="text-sm text-gray-600">
        В личном кабинете Ozon Банка откройте настройки интернет-эквайринга,
        получите ключи и укажите адреса из этого раздела. Режим тестовых платежей
        настраивается в Ozon Банке.
      </p>
      <div className="grid min-w-0 gap-3 tablet:grid-cols-2">
        {[
          { label: 'URL уведомлений об оплате', url: settings.webhookUrl },
          { label: 'URL возврата после успешной или неуспешной оплаты', url: settings.returnUrl },
        ].filter(({ url }) => url).map(({ label, url }) => (
          <div className="flex min-w-0 flex-col items-start gap-1" key={label}>
            <p className="text-sm font-medium">{label}</p>
            <p className="break-all text-sm text-gray-600">{url}</p>
            <AppButton
              variant="secondary"
              size="sm"
              onClick={() => copy(url)}
              aria-label={`Скопировать ${label.toLowerCase()}`}
            >
              Скопировать адрес
            </AppButton>
          </div>
        ))}
      </div>
      <div className="grid min-w-0 gap-3 tablet:grid-cols-2">
        <Input
          label="Идентификатор токена (Access Key)"
          ariaLabel="Идентификатор токена (Access Key)"
          value={accessKey}
          onChange={(value) => edit('accessKey', value)}
          autoComplete="off"
          maxLength={256}
          required
          disabled={saving}
          fullWidth
          noMargin
        />
        <ComboBox
          label="Ставка НДС в чеке"
          items={vatOptions}
          placeholder="Выберите ставку"
          value={vat}
          onChange={(value) => edit('vat', value ?? '')}
          required
          disabled={saving}
          fullWidth
          noMargin
        />
        <Input
          label="Секретный ключ (Secret Key)"
          ariaLabel="Секретный ключ (Secret Key)"
          type="password"
          value={draft.secretKey ?? ''}
          onChange={(value) => edit('secretKey', value)}
          placeholder={settings.configured ? 'Введите новый ключ для замены' : undefined}
          autoComplete="new-password"
          maxLength={256}
          required={requiresNewKeys}
          disabled={saving}
          fullWidth
          noMargin
        />
        <Input
          label="Секрет уведомлений (Notification Secret Key)"
          ariaLabel="Секрет уведомлений (Notification Secret Key)"
          type="password"
          value={draft.notificationSecretKey ?? ''}
          onChange={(value) => edit('notificationSecretKey', value)}
          placeholder={settings.configured ? 'Введите новый секрет для замены' : undefined}
          autoComplete="new-password"
          maxLength={256}
          required={requiresNewKeys}
          disabled={saving}
          fullWidth
          noMargin
        />
      </div>
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
        <input
          className="size-5 cursor-pointer accent-[var(--ui-primary)]"
          type="checkbox"
          checked={enabled}
          disabled={saving}
          onChange={(event) => edit('enabled', event.target.checked)}
        />
        Принимать оплату через Ozon Банк
      </label>
      <div>
        <AppButton type="submit" disabled={saving || !canSave}>
          {saving ? 'Сохраняем…' : 'Сохранить настройки'}
        </AppButton>
      </div>
    </form>
  )
}

export default OzonPaySettings
