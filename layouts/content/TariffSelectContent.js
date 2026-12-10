'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import { PendingTariffNotice } from '@components/PersonalTariffSettings'
import usePersonalTariffs from '@helpers/usePersonalTariffs'
import { canSelectTariff, hasRemainingTariffPeriod } from '@helpers/personalTariffs.mjs'
import ContentHeader from '@components/ContentHeader'
import Button from '@components/Button'
import EmptyState from '@components/EmptyState'
import IconCheckBox from '@components/IconCheckBox'
import TariffFeatureLabel from '@components/TariffFeatureLabel'
import { formatAiIncludedRowLabel } from '@helpers/tariffFeatureHelp'
import SectionCard from '@components/SectionCard'
import TariffConditions from '@components/TariffConditions'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { getWebBillingProvider } from '@helpers/billingProviders.mjs'
import { useWebBillingConfig } from '@helpers/useWebBillingConfig'
import { apiJson } from '@helpers/apiClient'
import { isRegistrationOfferTariff } from '@helpers/tariffAccess'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import loggedUserActiveRoleSelector from '@state/selectors/loggedUserActiveRoleSelector'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
import { useAtom, useAtomValue } from 'jotai'
import { useRouter, useSearchParams } from 'next/navigation'
import useSnackbar from '@helpers/useSnackbar'
import { reachGoal } from '@helpers/metrikaGoals'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { formatAiIncludedSentence } from '@helpers/aiIncludedEstimate.mjs'

const formatPrice = (price) => {
  if (!price || Number(price) === 0) return 'Бесплатно'
  return `${Number(price).toLocaleString('ru-RU')} ₽/мес`
}

const formatEventsLimit = (limit, terms) => {
  if (!Number.isFinite(limit) || Number(limit) === 0) {
    return `Без ограничений по ${terms.pluralDative}`
  }
  return `До ${limit} ${terms.pluralGenitive} в месяц`
}

const TariffSelectContent = () => {
  const router = useRouter()
  const searchParams = useSearchParams()
  const queryClient = useQueryClient()
  const snackbar = useSnackbar()
  const [loggedUser, setLoggedUser] = useAtom(loggedUserAtom)
  const itemsFunc = useAtomValue(itemsFuncAtom)
  const initialTariffs = useAtomValue(tariffsAtom)
  const loggedUserActiveRole = useAtomValue(loggedUserActiveRoleSelector)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const [isSaving, setIsSaving] = useState(false)
  const paymentRequestRef = useRef(null)
  const paymentAttemptKeys = useRef(new Map())
  const confirmedReturn = useRef(null)
  const configQuery = useWebBillingConfig()
  const paymentProvider = configQuery.data?.paymentProviderConfigured
    ? getWebBillingProvider(configQuery.data.paymentProvider)
    : null
  const returnId = searchParams?.get('paymentId')
  const paymentReturnId = searchParams?.get('payment') === 'ozon-pay' && /^[a-f\d]{24}$/i.test(returnId || '')
    ? returnId
    : null
  const paymentReturn = useQuery({
    queryKey: ['billing-return', loggedUser?.tenantId, loggedUser?._id, paymentReturnId],
    queryFn: () => apiJson('/api/billing/ozon-pay/sync', {
      method: 'POST',
      body: JSON.stringify({ paymentId: paymentReturnId }),
    }),
    enabled: Boolean(loggedUser?._id && paymentReturnId),
    retry: false,
    refetchOnWindowFocus: false,
  })
  const returnedStatus = paymentReturn.data?.data?.status
  const returnWarning = paymentReturn.data?.data?.warning
  const preferences = usePersonalTariffs(undefined, returnedStatus === 'succeeded' ? paymentReturnId : null)
  const tariffs = preferences.data?.tariffs ?? initialTariffs
  const tariffUser = preferences.data ?? loggedUser
  const terms = useWorkItemTerminology()

  useEffect(() => {
    reachGoal('tariff_page_open')
  }, [])

  useEffect(() => {
    if (returnedStatus !== 'succeeded' || confirmedReturn.current === paymentReturnId) return
    confirmedReturn.current = paymentReturnId
    void queryClient.invalidateQueries({ queryKey: ['paymentHistory'] })
    router.refresh()
  }, [paymentReturnId, queryClient, returnedStatus, router])

  const addMonths = (date, count) => {
    const next = new Date(date)
    const day = next.getDate()
    next.setMonth(next.getMonth() + count)
    if (next.getDate() < day) {
      next.setDate(0)
    }
    return next
  }

  const publicTariffs = useMemo(
    () =>
      tariffs
        .filter((tariff) => canSelectTariff(tariffUser, tariff))
        .sort((a, b) => {
          const priceDiff = (a.price ?? 0) - (b.price ?? 0)
          if (priceDiff !== 0) return priceDiff
          return (a.title || '').localeCompare(b.title || '', 'ru')
        }),
    [tariffs, tariffUser]
  )

  const handleSelectConfirmed = async (tariffId) => {
    if (!loggedUser?._id) return
    setIsSaving(true)
    const updated = await itemsFunc.user.set({
      _id: loggedUser._id,
      tariffId,
    })
    if (updated?._id) {
      setLoggedUser(updated)
      router.push('/cabinet/eventsUpcoming')
    } else {
      const message = 'Не удалось выбрать тариф'
      snackbar.error(message)
      modalsFunc.add({
        title: 'Ошибка',
        text: message,
        confirmButtonName: 'Понятно',
        onConfirm: true,
        showDecline: false,
      })
    }
    setIsSaving(false)
  }

  const handleTariffPayment = async ({ tariffId, amount, provider }) => {
    if (!tariffId || paymentRequestRef.current) return
    const fingerprint = JSON.stringify([provider, 'tariff', tariffId, amount])
    const idempotenceKey = paymentAttemptKeys.current.get(fingerprint) || crypto.randomUUID()
    paymentAttemptKeys.current.set(fingerprint, idempotenceKey)
    paymentRequestRef.current = idempotenceKey
    setIsSaving(true)
    let redirectStarted = false
    try {
      const response = await fetch(
        `/api/billing/${provider}/create`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            purpose: 'tariff',
            tariffId,
            amount,
            idempotenceKey,
          }),
        }
      )
      const payload = await response.json().catch(() => ({}))
      const confirmationUrl = payload?.data?.confirmationUrl
      if (!response.ok || !payload?.success || !confirmationUrl) {
        if (response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status)) {
          paymentAttemptKeys.current.delete(fingerprint)
        }
        if (response.status === 409 || response.status === 503) void configQuery.refetch()
        snackbar.error(payload?.error || 'Не удалось создать платеж')
        return
      }
      paymentAttemptKeys.current.delete(fingerprint)
      redirectStarted = true
      window.location.href = confirmationUrl
    } catch {
      snackbar.error('Не удалось создать платёж')
    } finally {
      if (!redirectStarted) {
        paymentRequestRef.current = null
        setIsSaving(false)
      }
    }
  }

  const handleSelect = async (tariffId) => {
    if (!loggedUser?._id) return
    const selectedTariff = tariffs.find(
      (item) => String(item?._id) === String(tariffId)
    )
    const currentTariff = tariffs.find(
      (item) => String(item?._id) === String(loggedUser?.tariffId)
    )
    const price = Number(selectedTariff?.price ?? 0)
    const currentPrice = Number(currentTariff?.price ?? 0)
    const balance = Number(loggedUser?.balance ?? 0)
    const hasPaidTariff = Number.isFinite(currentPrice) && currentPrice > 0
    const isTargetFree = !Number.isFinite(price) || price <= 0
    const isTargetPaid = Number.isFinite(price) && price > 0
    if (isTargetPaid) {
      reachGoal('payment_intent', {
        tariffId,
        price,
        balance,
      })
    }
    const now = new Date()
    const activeUntil = loggedUser?.tariffActiveUntil
      ? new Date(loggedUser.tariffActiveUntil)
      : null
    const isActivePaidTariff =
      hasPaidTariff &&
      !isRegistrationOfferTariff(loggedUser) &&
      activeUntil &&
      !Number.isNaN(activeUntil.getTime()) &&
      activeUntil.getTime() > now.getTime()

    if (isActivePaidTariff && isTargetFree) {
      modalsFunc.add({
        title: 'Тариф уже оплачен',
        text: 'У вас уже действует оплаченный тариф. Если не оплачивать его продление, после окончания срока он автоматически перейдет на бесплатный.',
        confirmButtonName: 'Понятно',
        onConfirm: true,
        showDecline: false,
      })
      return
    }

    let creditAmount = 0
    if (isActivePaidTariff) {
      const periodStart = addMonths(activeUntil, -1)
      const periodMs = activeUntil.getTime() - periodStart.getTime()
      const remainingMs = activeUntil.getTime() - now.getTime()
      if (periodMs > 0 && remainingMs > 0) {
        creditAmount = Math.floor((currentPrice * remainingMs) / periodMs)
      }
    }
    const availableBalance =
      (Number.isFinite(balance) ? balance : 0) + creditAmount
    const netCharge = Math.max(price - creditAmount, 0)

    if (isTargetPaid) {
      if (!Number.isFinite(availableBalance) || availableBalance < price) {
        if (!paymentProvider) {
          snackbar.error(configQuery.isPending ? 'Загружаем настройки оплаты' : 'Оплата пока недоступна')
          void configQuery.refetch()
          return
        }
        const missing = Math.max(price - availableBalance, 0)
        modalsFunc.add({
          title: 'Недостаточно средств',
          text: `Недостаточно средств для смены тарифа. Не хватает ${missing.toLocaleString(
            'ru-RU'
          )} руб.`,
          confirmButtonName: 'Понятно',
          onConfirm: true,
          showDecline: false,
          bottomLeftButtonProps: {
            name: paymentProvider.paymentButtonLabel,
            classBgColor: 'bg-general',
            className: 'modal-action-button',
            onClick: () =>
              handleTariffPayment({
                tariffId,
                amount: missing,
                provider: paymentProvider.id,
              }),
          },
        })
        return
      }

      if (isActivePaidTariff) {
        modalsFunc.add({
          title: 'Смена тарифа',
          text: `Компенсация за текущий тариф: ${creditAmount.toLocaleString(
            'ru-RU'
          )} руб. Со счета будет списано ${netCharge.toLocaleString(
            'ru-RU'
          )} руб для перехода на тариф "${selectedTariff?.title ?? 'Тариф'}".`,
          confirmButtonName: 'Продолжить',
          onConfirm: () => handleSelectConfirmed(tariffId),
          showDecline: true,
        })
        return
      }

      modalsFunc.add({
        title: 'Смена тарифа',
        text: `Со счета будет списано ${price.toLocaleString(
          'ru-RU'
        )} руб для перехода на тариф "${selectedTariff?.title ?? 'Тариф'}".`,
        confirmButtonName: 'Продолжить',
        onConfirm: () => handleSelectConfirmed(tariffId),
        showDecline: true,
      })
      return
    }

    return handleSelectConfirmed(tariffId)
  }

  const isAdmin = loggedUserActiveRole?.dev || loggedUserActiveRole?.users?.setRole

  return (
    <div className="flex h-full flex-col gap-4">
      <ContentHeader>
        <div className="text-sm font-semibold text-gray-700">
          Баланс:{' '}
          {Number(loggedUser?.balance ?? 0).toLocaleString('ru-RU')} ₽
        </div>
        <Button
          name="История операций"
          className="h-9 px-4 text-sm"
          onClick={() => router.push('/cabinet/billing-history')}
        />
      </ContentHeader>
      <SectionCard className="min-h-0 flex-1 overflow-auto p-4">
        {paymentReturnId ? (
          <Notice
            tone={returnWarning ? 'warning' : returnedStatus === 'succeeded' ? 'success' : 'info'}
            role="status"
            className="mb-3"
          >
            {returnedStatus === 'succeeded' ? (returnWarning || 'Платёж подтверждён') :
              returnedStatus === 'canceled' ? 'Платёж отменён' : returnedStatus === 'failed' ? 'Не удалось провести платёж' : (
                <div className="flex flex-wrap items-center gap-2">
                  <span>{paymentReturn.isFetching || paymentReturn.isPending
                    ? 'Проверяем платёж' : 'Статус платежа пока не подтверждён'}</span>
                  <AppButton size="sm" variant="secondary" disabled={paymentReturn.isFetching}
                    onClick={() => paymentReturn.refetch()}>Проверить оплату</AppButton>
                </div>
              )}
          </Notice>
        ) : null}
        {preferences.error ? <Notice tone="error" role="alert">{preferences.error}</Notice> : null}
        <PendingTariffNotice pending={preferences.data?.pendingTariffChange} busy={preferences.busy}
          onCancel={() => preferences.mutate({ action: 'cancel' })} />
        {publicTariffs.length > 0 ? (
          <TariffConditions tariffs={publicTariffs} className="mb-4" />
        ) : null}
        {publicTariffs.length > 0 ? (
          <div className="grid gap-4 lg:grid-cols-2">
            {publicTariffs.map((tariff) => (
              <div
                key={tariff._id}
                className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="text-lg font-semibold text-gray-900">
                      {tariff.title || 'Тариф'}
                      {tariff.hidden ? <div className="text-sm font-normal">Персональное предложение</div> : null}
                    </div>
                    <div className="mt-1 text-sm text-gray-600">
                      {formatEventsLimit(tariff.eventsPerMonth, terms)}
                    </div>
                  </div>
                  <div className="text-lg font-semibold text-gray-900">
                    {formatPrice(tariff.price)}
                  </div>
                </div>
                <div className="mt-4 grid gap-2 text-sm text-gray-700 sm:grid-cols-2">
                  <IconCheckBox
                    checked={tariff.allowCalendarSync}
                    label={<TariffFeatureLabel label="Синхронизация с календарем" helpKey="allowCalendarSync" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowStatistics}
                    label={<TariffFeatureLabel label="Просмотр статистики" helpKey="allowStatistics" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowDocuments}
                    label={<TariffFeatureLabel label="Работа с документами" helpKey="allowDocuments" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowTelephony}
                    label={<TariffFeatureLabel label="IP-телефония" helpKey="allowTelephony" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowAi}
                    label={
                      <TariffFeatureLabel
                        label={formatAiIncludedRowLabel(tariff, 'ИИ-возможности')}
                        helpKey="allowAi"
                        tariff={tariff}
                      />
                    }
                    readOnly
                    noMargin
                  />
                  {tariff.aiIncludedEstimate?.enabled ? (
                    <div className="ai-billing-tariff-estimate text-xs leading-5 opacity-70">
                      * {formatAiIncludedSentence(tariff.aiIncludedEstimate)}.{' '}
                      {tariff.aiIncludedEstimate.note}
                    </div>
                  ) : null}
                  <IconCheckBox
                    checked={tariff.allowProposals ?? tariff.allowDocuments}
                    label={<TariffFeatureLabel label="Коммерческие предложения" helpKey="allowProposals" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowClientReviews === true}
                    label={<TariffFeatureLabel label="Отзывы клиентов" helpKey="allowClientReviews" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowAvitoIntegration}
                    label={<TariffFeatureLabel label="Интеграция Avito" helpKey="allowAvitoIntegration" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowVkIntegration}
                    label={<TariffFeatureLabel label="Интеграция VK" helpKey="allowVkIntegration" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowTelegramIntegration}
                    label={<TariffFeatureLabel label="Интеграция Telegram" helpKey="allowTelegramIntegration" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowOzonPayIntegration === true}
                    label={<TariffFeatureLabel label="Интернет-эквайринг Ozon Pay" helpKey="allowOzonPayIntegration" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                  <IconCheckBox
                    checked={tariff.allowPublicLeadApi}
                    label={<TariffFeatureLabel label="Подключение сайта по API" helpKey="allowPublicLeadApi" tariff={tariff} />}
                    readOnly
                    noMargin
                  />
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                  {loggedUser?.tariffId === tariff._id && (
                    <span className="text-xs font-semibold text-general">
                      Текущий тариф
                    </span>
                  )}
                  {loggedUser?.tariffId !== tariff._id && (
                    <Button
                      name="Выбрать тариф"
                      className="h-9 px-4 text-sm"
                      disabled={isSaving || preferences.busy}
                      loading={isSaving}
                      onClick={() => handleSelect(tariff._id)}
                    />
                  )}
                  {loggedUser?.tariffId !== tariff._id && hasRemainingTariffPeriod(tariffUser) ? (
                    <AppButton variant="secondary" disabled={isSaving || preferences.busy || preferences.data?.pendingTariffChange?.tariffId === tariff._id}
                      onClick={() => modalsFunc.add({
                        title: 'Переход после окончания периода',
                        text: `Текущий тариф продолжит действовать до ${new Date(tariffUser.tariffActiveUntil).toLocaleString('ru-RU')}. Затем подключится «${tariff.title}» по действующей на день перехода цене (сейчас ${tariff.price} ₽/мес). При недостатке средств переход будет ожидать пополнения, прежний тариф не продлится.`,
                        confirmButtonName: 'Запланировать', showDecline: true,
                        onConfirm: () => preferences.mutate({ action: 'schedule', tariffId: tariff._id }),
                      })}>Перейти после окончания текущего тарифа</AppButton>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyState bordered={false}>
            <div className="flex flex-col items-center gap-3">
              <div>Нет доступных тарифов.</div>
              {isAdmin && (
                <Button
                  name="Настроить тарифы"
                  className="h-9 px-4 text-sm"
                  onClick={() => router.push('/cabinet/tariffs')}
                />
              )}
            </div>
          </EmptyState>
        )}
      </SectionCard>
    </div>
  )
}

export default TariffSelectContent
