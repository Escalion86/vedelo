'use client'

import fieldHelp from '@helpers/fieldHelp.json'

import Link from 'next/link'
import Icon from '@components/CabinetIcon'
import Notice from '@components/Notice'
import s from './CabinetExtraWorkspace.module.css'
import Input from '@components/Input'
import LoadingSpinner from '@components/LoadingSpinner'
import { getTariffFeatureLabels } from '@helpers/tariffFeatures'
import useSnackbar from '@helpers/useSnackbar'
import { useEffect, useMemo, useState } from 'react'

const EMPTY_FORM = {
  enabled: false,
  tariffId: '',
  durationDays: 14,
  welcomeMessage:
    'Добро пожаловать! Мы бесплатно подключили вам тариф «{tariff}» до {date}.',
}

const RegistrationTrialSettingsContent = ({ tariffs = [] }) => {
  const snackbar = useSnackbar()
  const [form, setForm] = useState(EMPTY_FORM)
  const [initialForm, setInitialForm] = useState(EMPTY_FORM)
  const [isLoading, setIsLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [registeredAt] = useState(() => Date.now())
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    const load = async () => {
      try {
        const response = await fetch('/api/site/registration-trial', {
          cache: 'no-store',
        })
        const result = await response.json().catch(() => ({}))
        if (!response.ok || result?.success === false) {
          throw new Error(result?.error || 'Не удалось загрузить настройки')
        }
        if (cancelled) return
        const next = { ...EMPTY_FORM, ...result.data }
        setForm(next)
        setInitialForm(next)
        setLoaded(true)
      } catch (loadError) {
        if (!cancelled) {
          setError(loadError?.message || 'Не удалось загрузить настройки')
        }
      } finally {
        if (!cancelled) setIsLoading(false)
      }
    }
    load()
    return () => {
      cancelled = true
    }
  }, [])

  const selectedTariff = useMemo(
    () =>
      tariffs.find((item) => String(item?._id) === String(form.tariffId)) ??
      null,
    [form.tariffId, tariffs]
  )
  const featureLabels = useMemo(
    () => getTariffFeatureLabels(selectedTariff),
    [selectedTariff]
  )
  const hasChanges = JSON.stringify(form) !== JSON.stringify(initialForm)

  const updateForm = (patch) => setForm((current) => ({ ...current, ...patch }))

  const save = async () => {
    if (isSaving || !loaded) return
    setIsSaving(true)
    setError('')
    try {
      const response = await fetch('/api/site/registration-trial', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      })
      const result = await response.json().catch(() => ({}))
      if (!response.ok || result?.success === false) {
        throw new Error(result?.error || 'Не удалось сохранить настройки')
      }
      const next = { ...form, ...result.data }
      setForm(next)
      setInitialForm(next)
      setEditing(false)
      snackbar.success('Настройки пробного тарифа сохранены')
    } catch (saveError) {
      const message = saveError?.message || 'Не удалось сохранить настройки'
      setError(message)
      snackbar.error(message)
    } finally {
      setIsSaving(false)
    }
  }

  if (isLoading) {
    return (
      <div className="flex h-full items-center justify-center">
        <LoadingSpinner text="Загрузка настроек..." />
      </div>
    )
  }

  if (!loaded) return <div className={s.frame}><Notice tone="error" role="alert">{error}</Notice></div>
  const days = Math.round(Number(form.durationDays))
  const valid = days >= 1 && days <= 365
  const endsAt = valid ? new Date(registeredAt + days * 86400000) : null
  const date = value => new Date(value).toLocaleDateString('ru-RU', { timeZone: 'UTC' })
  const title = selectedTariff?.title || 'Не выбран'
  const welcome = selectedTariff && endsAt ? String(form.welcomeMessage || '')
    .replaceAll('{tariff}', title)
    .replaceAll('{date}', endsAt.toLocaleDateString('ru-RU', { day:'2-digit', month:'long', year:'numeric', timeZone:'UTC' }))
    .replaceAll('{days}', String(days))
    .replaceAll('{functions}', featureLabels.join(', ') || 'возможности тарифа') : ''
  const preview = <>
    <h3 className={s.label}>Предпросмотр</h3>
    <dl className={s.info}>
      <div><dt>При регистрации</dt><dd>{date(registeredAt)}</dd></div>
      <div><dt>Тариф</dt><dd>{form.enabled ? title : 'Не подключится'}</dd></div>
      <div><dt>Окончание доступа</dt><dd>{form.enabled && endsAt && selectedTariff ? date(endsAt) : '—'}</dd></div>
    </dl>
    {form.enabled && welcome && <p className={s.highlight}>{welcome}</p>}
    {form.enabled && selectedTariff && <p className={s.muted}>{featureLabels.length
      ? featureLabels.join(' • ') : 'В тарифе пока не включены дополнительные функции.'}</p>}
    <div><Link className={s.action} href="/cabinet/tariffs"><Icon name="layers" size={18} />К тарифам</Link></div>
  </>
  return <div className={s.frame}>
    <div className={s.grid + ' ' + s.admin + ' ' + s.trial}>
      <section className={s.catalog}>
        <div className={s.caption}><h2>Первые дни в Ведело</h2><p>Доступ для новых пользователей</p></div>
        <dl className={s.info}>
          <div><dt>Тариф</dt><dd>{title}</dd></div>
          <div><dt>Длительность, дней</dt><dd>{valid ? days : '—'}</dd></div>
        </dl>
        {!editing && <div><button type="button" className={s.primary} onClick={() => setEditing(true)}>
          <Icon name="edit" size={17} />Изменить
        </button></div>}
        {editing && <fieldset className={s.stack} disabled={isSaving}>
          <div className={s.formGrid}>
            <label className="flex flex-col gap-1 text-sm font-medium text-gray-700">
              Тариф
              <select
                value={form.tariffId}
                onChange={(event) => updateForm({ tariffId: event.target.value })}
                className="h-10 cursor-pointer rounded-lg border border-gray-300 bg-white px-3 text-gray-900 outline-none focus:border-general"
              >
                <option value="">Выберите тариф</option>
                {tariffs.map((tariff) => (
                  <option key={tariff._id} value={tariff._id}>
                    {tariff.title} — {Number(tariff.price ?? 0)} ₽
                  </option>
                ))}
              </select>
            </label>
            <Input
              label="Срок, дней"
              help={fieldHelp['admin.trial']}
              type="number"
              min={1}
              max={365}
              fullWidth
              value={form.durationDays}
              onChange={(durationDays) => updateForm({ durationDays })}
            />
          </div>

          <label className="mt-4 flex flex-col gap-1 text-sm font-medium text-(--cabinet-ink)">
            Приветственное сообщение
            <textarea
              value={form.welcomeMessage}
              maxLength={2000}
              rows={5}
              onChange={(event) =>
                updateForm({ welcomeMessage: event.target.value })
              }
              className="resize-y rounded-lg border border-(--cabinet-divider) bg-(--cabinet-surface) p-3 font-normal text-(--cabinet-ink) focus:border-(--cabinet-accent)"
              placeholder="Расскажите пользователю о пробном доступе"
            />
          </label>
          <p className="mt-2 text-sm text-(--cabinet-muted)">
            Текст виден в подробностях пробного периода в конце настройки и в разделе «Тариф и баланс».
          </p>
          <p className="mt-2 text-sm text-(--cabinet-muted)">
            {'{tariff}'} — тариф, {'{date}'} — дата окончания по UTC,{' '}
            {'{days}'} — срок, {'{functions}'} — список функций.
          </p>
          {!valid && <Notice tone="error" role="alert">Укажите срок от 1 до 365 дней.</Notice>}
        </fieldset>}
        <h3 className={s.label}>Параметры</h3>
        <div className={s.info}><label>
          Включить пробный период
          <input type="checkbox" role="switch" checked={form.enabled} disabled={isSaving}
            onChange={event => updateForm({ enabled: event.target.checked })} />
        </label></div>
        <p className={s.muted}>Бесплатно при регистрации. Автоматического списания после окончания нет.</p>
        {error && <Notice tone="error" role="alert">{error}</Notice>}
        {(editing || hasChanges) && <div className={s.actions}>
          <button type="button" className={s.primary} disabled={isSaving || !hasChanges || !selectedTariff || !valid}
            onClick={save}>{isSaving ? 'Сохраняем…' : 'Сохранить'}</button>
          <button type="button" className={s.action} disabled={isSaving}
            onClick={() => {setForm(initialForm); setError(''); setEditing(false)}}>Отмена</button>
        </div>}
      </section>
      <aside className={s.detail}>{preview}</aside>
    </div>
  </div>
}

export default RegistrationTrialSettingsContent
