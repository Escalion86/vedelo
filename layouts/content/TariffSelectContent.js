'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import { PendingTariffNotice } from '@components/PersonalTariffSettings'
import SubscriptionSummary from '@components/SubscriptionSummary'
import usePersonalTariffs from '@helpers/usePersonalTariffs'
import { canSelectTariff, hasRemainingTariffPeriod } from '@helpers/personalTariffs.mjs'
import { TARIFF_MONTHS, allowedTariffMonths, hasMonthlyTariff, tariffMonthsLabel, tariffMonthsMessage } from '@helpers/tariffMonths.mjs'
import { ServiceRow } from './CabinetServices'
import styles from './CabinetServices.module.css'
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
import { queryKeys } from '@helpers/queryKeys'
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

const formatRubles = (value) => `${Number(value).toLocaleString('ru-RU', { maximumFractionDigits: 2 })} ₽`
const upgradeCost = (quote) => Math.max(0, Math.round((quote.chargeAmount - quote.creditAmount) * 100) / 100)
const formatDate = (value) => new Date(value).toLocaleDateString('ru-RU')

const PurchaseSummary = ({ quote, pending, activeUntil, autoRenew, monthly }) => {
  const { chargeAmount, creditAmount, missingAmount, paymentAmount, balanceAfter, months, discountPercent } = quote
  const fromBalance = Math.max(0, chargeAmount - creditAmount - missingAmount)
  return (
    <div className="space-y-3 text-sm leading-5">
      {chargeAmount > 0 && (
        <dl className="space-y-1 tabular-nums">
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt>{quote.upgrade ? `За остаток срока до ${formatDate(quote.activeUntil)}` : `За ${tariffMonthsLabel(months)}`}
              {discountPercent > 0 && ` со скидкой ${discountPercent}%`}</dt>
            <dd>{formatRubles(chargeAmount)}</dd>
          </div>
          {creditAmount > 0 && (
            <div className="flex flex-wrap justify-between gap-x-3">
              <dt>Зачтём за остаток срока</dt>
              <dd>{formatRubles(creditAmount)}</dd>
            </div>
          )}
          {quote.upgrade && (
            <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
              <dt>Доплата за переход</dt>
              <dd>{formatRubles(upgradeCost(quote))}</dd>
            </div>
          )}
          {fromBalance > 0 && (
            <div className="flex flex-wrap justify-between gap-x-3">
              <dt>Спишем с баланса</dt>
              <dd>{formatRubles(fromBalance)}</dd>
            </div>
          )}
          {missingAmount > 0 && (
            <div className="flex flex-wrap justify-between gap-x-3 font-semibold">
              <dt>К оплате</dt>
              <dd>{formatRubles(paymentAmount)}</dd>
            </div>
          )}
          <div className="flex flex-wrap justify-between gap-x-3">
            <dt>Баланс после оплаты</dt>
            <dd>{formatRubles(balanceAfter)}</dd>
          </div>
        </dl>
      )}
      {paymentAmount > missingAmount && (
        <p>Не хватает {formatRubles(missingAmount)}. Минимальный платёж — {formatRubles(paymentAmount)}. Разница останется на балансе.</p>
      )}
      {quote.upgrade ? (
        <p>Остаток зачтём по цене покупки. Дата окончания подписки, скидки каждого оплаченного периода и настройка автопродления сохранятся. Срок продления можно выбрать отдельно.</p>
      ) : creditAmount > 0 && (
        <p>Остаток рассчитан по сумме, которую вы заплатили за текущий тариф. Новый срок начнётся сразу после оплаты.</p>
      )}
      {quote.current && activeUntil && (
        <p>Новый срок начнётся после окончания текущего периода {new Date(activeUntil).toLocaleDateString('ru-RU')}.</p>
      )}
      {months > 1 && <p>{monthly
        ? 'Затем тариф будет продлеваться на месяц по действующей цене.'
        : 'Продление только вручную. После окончания срока без новой оплаты платный доступ завершится.'}</p>}
      {monthly && !quote.upgrade && chargeAmount > 0 && autoRenew === false && <p>При оплате включится автопродление.</p>}
      {pending && <p>Запланированный переход на «{pending.title}» {quote.upgrade ? 'сохранится' : 'отменится'}.</p>}
    </div>
  )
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
  const [months, setMonths] = useState(1)
  const [revision, setRevision] = useState(0)
  const [selectedPlanId, setSelectedPlanId] = useState(null)
  const planList = useRef(null)
  const planDetail = useRef(null)
  const refreshQuotes = () => setRevision((value) => value + 1)
  const paymentRequestRef = useRef(null)
  const paymentAttemptKeys = useRef(new Map())
  const confirmedReturn = useRef(null)
  const configQuery = useWebBillingConfig()
  const paymentProvider = configQuery.data?.paymentProviderConfigured
    ? getWebBillingProvider(configQuery.data.paymentProvider)
    : null
  const returnId = searchParams?.get('paymentId')
  const returnProvider = getWebBillingProvider(searchParams?.get('payment'))?.id
  const paymentReturnId = returnProvider && /^[a-f\d]{24}$/i.test(returnId || '')
    ? returnId
    : null
  const paymentReturn = useQuery({
    queryKey: ['billing-return', loggedUser?.tenantId, loggedUser?._id, returnProvider, paymentReturnId],
    queryFn: () => apiJson(`/api/billing/${returnProvider}/sync`, {
      method: 'POST',
      body: JSON.stringify({ paymentId: paymentReturnId }),
    }),
    enabled: Boolean(loggedUser?._id && paymentReturnId),
    retry: false,
    refetchOnWindowFocus: false,
  })
  const returnedStatus = paymentReturn.data?.data?.status
  const returnWarning = paymentReturn.data?.data?.warning
  const preferences = usePersonalTariffs(undefined, `${revision}:${returnedStatus === 'succeeded' ? paymentReturnId : ''}`)
  const tariffs = preferences.data?.tariffs ?? initialTariffs
  const tariffUser = preferences.data ?? loggedUser
  const subscription = preferences.data?.subscription
  const paid = Boolean(subscription?.activeUntil)
  const balance = preferences.data?.balance ?? loggedUser?.balance ?? 0
  const busy = isSaving || preferences.busy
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

  const selectablePeriods = TARIFF_MONTHS.filter((period) =>
    publicTariffs.some((tariff) => {
      if (!(tariff.price > 0) || (paid && tariffUser.tariffId !== tariff._id)) return false
      const available = allowedTariffMonths(tariff)
      return available.includes(period) && !(paid && period === 1 && available.length === TARIFF_MONTHS.length)
    })
  )
  const selectedMonths = selectablePeriods.includes(months) ? months : selectablePeriods[0]

  const handleSelectConfirmed = async (purchase) => {
    if (!loggedUser?._id || paymentRequestRef.current) return
    paymentRequestRef.current = purchase
    setIsSaving(true)
    try {
      const updated = await itemsFunc.user.set({ _id: loggedUser._id, ...purchase }, false, true)
      if (!updated?._id) throw new Error()
      setLoggedUser(updated)
      refreshQuotes()
      void queryClient.invalidateQueries({ queryKey: ['paymentHistory'] })
      snackbar.success('Тариф подключён')
      router.push('/cabinet/eventsUpcoming')
    } catch {
      refreshQuotes()
      snackbar.error('Не удалось подключить тариф. Проверьте обновлённый расчёт')
    } finally {
      paymentRequestRef.current = null
      setIsSaving(false)
    }
  }

  const handleTariffPayment = async ({ amount, provider, ...purchase }) => {
    if (!purchase.tariffId || paymentRequestRef.current) return
    const fingerprint = JSON.stringify([provider, 'tariff', purchase, amount])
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
            ...purchase,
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
        if (response.status === 409) refreshQuotes()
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

  const handleSelect = (tariff, quote) => {
    if (!loggedUser?._id || !quote?.quoteKey || quote.blockedReason || busy) return
    const term = quote.upgrade ? { upgrade: true } : { months: quote.months }
    const purchase = { tariffId: tariff._id, ...term, quoteKey: quote.quoteKey }
    const needsPayment = quote.missingAmount > 0
    if (quote.chargeAmount > 0) {
      reachGoal('payment_intent', {
        tariffId: tariff._id,
        price: quote.upgrade ? upgradeCost(quote) : quote.chargeAmount,
        ...term,
        balance,
      })
    }
    if (needsPayment && !paymentProvider) {
      snackbar.error(configQuery.isPending ? 'Загружаем настройки оплаты' : 'Оплата пока недоступна')
      void configQuery.refetch()
      return
    }
    const action = quote.upgrade ? 'Перейти на' : quote.current ? 'Продлить' : 'Подключить'
    modalsFunc.add({
      title: `${action} «${tariff.title || 'Тариф'}»?`,
      text: (
        <PurchaseSummary
          quote={quote}
          monthly={hasMonthlyTariff(tariff)}
          autoRenew={subscription?.autoRenew}
          activeUntil={hasRemainingTariffPeriod(tariffUser) ? tariffUser.tariffActiveUntil : null}
          pending={tariffUser.pendingTariffChange}
        />
      ),
      confirmButtonName: needsPayment ? paymentProvider.paymentButtonLabel : quote.upgrade ? 'Повысить тариф' : action,
      showDecline: true,
      waitForConfirm: true,
      onConfirm: () => needsPayment
        ? handleTariffPayment({
            ...purchase,
            amount: quote.paymentAmount,
            provider: paymentProvider.id,
          })
        : handleSelectConfirmed(purchase),
    })
  }

  const changeSubscription = async (body) => {
    const result = await preferences.mutate(body)
    if (body.action !== 'terminate') return
    if (result) {
      const update = (user) => {
        if (!user || user._id !== loggedUser?._id || user.tenantId !== loggedUser.tenantId) return user
        return {
          ...user,
          tariffId: result.tariffId ?? null,
          tariffActiveUntil: result.tariffActiveUntil ?? null,
          nextChargeAt: null,
          pendingTariffChange: null,
          tariffAutoRenew: false,
          balance: result.balance,
          bonusBalance: result.subscription?.bonusBalance,
        }
      }
      setLoggedUser(update)
      queryClient.setQueryData(queryKeys.loggedUser, update)
    } else {
      // The response can be lost after access was revoked. Re-read before any retry.
      void queryClient.invalidateQueries({ queryKey: queryKeys.loggedUser })
    }
    void queryClient.invalidateQueries({ queryKey: ['paymentHistory'] })
    void queryClient.invalidateQueries({ queryKey: ['tariffs'] })
    void queryClient.invalidateQueries({ queryKey: ['tariff'] })
    router.refresh()
  }

  const isAdmin = loggedUserActiveRole?.dev || loggedUserActiveRole?.users?.setRole

  const plans = publicTariffs.map(tariff => {
    const current = tariffUser?.tariffId === tariff._id
    const switching = paid && !current
    const available = allowedTariffMonths(tariff)
    const monthly = available.includes(1)
    const restricted = tariff.price > 0 && available.length < TARIFF_MONTHS.length
    const period = !switching && available.includes(selectedMonths) ? selectedMonths : available[0]
    const quote = tariff.upgrade ?? tariff.quotes?.[period]
    const canBuy = period && (switching ? Boolean(tariff.upgrade) : !current || period > 1 || restricted)
    const price = quote?.upgrade ? tariff.price : quote?.chargeAmount ?? (period === 1 ? tariff.price : null)
    return { tariff, current, switching, available, monthly, restricted, period, quote, canBuy, price }
  })
  const highlighted = plans.find(plan => plan.tariff._id === selectedPlanId) || plans.find(plan => plan.current) || plans[0]
  const orderedPlans = highlighted ? [highlighted, ...plans.filter(plan => plan !== highlighted)] : []
  const reveal = id => {
    setSelectedPlanId(id)
    requestAnimationFrame(() => {
      const first = planDetail.current?.querySelector('article')
      first?.scrollIntoView({ block: 'start' })
      first?.focus({ preventScroll: true })
    })
  }
  return (
    <div className={styles.tariffs}>
      <div className={styles.scroll}>
        <div className={styles.menu}>
          <ServiceRow icon="wallet" title="Баланс Ведело" caption="История операций" value={formatRubles(balance)}
            tone="gold" onClick={() => router.push('/cabinet/billing-history')} />
        </div>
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
        {preferences.error ? (
          <Notice tone="error" role="alert" className="mb-3">
            <div className="flex flex-wrap items-center gap-2">
              {preferences.error}
              <AppButton variant="secondary" disabled={busy} onClick={refreshQuotes}>
                Обновить расчёт
              </AppButton>
            </div>
          </Notice>
        ) : !preferences.data ? <p role="status">Загружаем тарифы…</p> : null}
        <SubscriptionSummary
          subscription={subscription}
          pending={preferences.data?.pendingTariffChange}
          disabled={busy || Boolean(preferences.error)}
          openModal={modalsFunc.add}
          onChange={changeSubscription}
        />
        <PendingTariffNotice pending={preferences.data?.pendingTariffChange} busy={busy}
          onCancel={() => preferences.mutate({ action: 'cancel' })} />
        {selectablePeriods.length > 1 && (
          <div className="@container mb-5 space-y-2">
            <h2 className="font-semibold">{paid ? 'Продление текущего тарифа' : 'Срок подписки'}</h2>
            <div className={selectablePeriods.length === 4 ? 'grid grid-cols-2 gap-2 @xl:grid-cols-4'
              : selectablePeriods.length === 2 ? 'grid max-w-sm grid-cols-2 gap-2' : 'grid max-w-lg grid-cols-3 gap-2'}
              role="group" aria-label={paid ? 'Срок продления' : 'Срок подписки'}>
              {selectablePeriods.map((period) => {
                const discount = preferences.data?.tariffDiscounts?.[period]
                return (
                  <AppButton
                    key={period}
                    className="min-h-11 flex-col gap-0.5 px-1! @2xl:flex-row @2xl:gap-2"
                    variant={selectedMonths === period ? 'primary' : 'secondary'}
                    aria-pressed={selectedMonths === period}
                    disabled={busy || !preferences.data}
                    onClick={() => setMonths(period)}
                  >
                    {tariffMonthsLabel(period)}
                    {discount > 0 && <span className="text-xs">−{discount}%</span>}
                  </AppButton>
                )
              })}
            </div>
            {selectedMonths > 1 && (
              <p className="text-sm text-gray-700">
                Для выбранного срока оплата сразу за {tariffMonthsLabel(selectedMonths)}.
                {paid && ' При повышении тарифа срок не меняется. Продлить новый тариф можно отдельно.'}
              </p>
            )}
          </div>
        )}
        {plans.length > 0 && <>
          <h2 className={styles.heading}>Доступные тарифы</h2>
          <div ref={planList} className={styles.menu}>
            {plans.map(({ tariff, current, price, period, quote }) => {
              const pending = preferences.data?.pendingTariffChange?.tariffId === tariff._id
              const hint = current ? 'Текущий тариф' : pending ? 'Переход запланирован' : formatEventsLimit(tariff.eventsPerMonth, terms)
              const duration = quote?.upgrade ? 1 : period
              return <ServiceRow key={tariff._id} title={tariff.title || 'Тариф'}
                caption={[hint, tariff.price > 0 && duration && 'на ' + tariffMonthsLabel(duration)].filter(Boolean).join(' · ')}
                value={tariff.price > 0 ? price == null ? '—' : formatRubles(price) : 'Бесплатно'}
                tone={highlighted?.tariff._id === tariff._id ? 'gold' : 'normal'}
                selected={highlighted?.tariff._id === tariff._id} onClick={() => reveal(tariff._id)} />
            })}
          </div>
          <TariffConditions tariffs={publicTariffs} className="mb-4" />
        </>}
      </div>
      <div className={styles.scroll} ref={planDetail}>
        {publicTariffs.length > 0 ? (
          <div className={styles.stack}>
            {orderedPlans.map(({ tariff, current, switching, available, monthly, restricted, period, quote, canBuy, price }) => {
              return (
              <SectionCard
                as="article"
                tabIndex={-1}
                key={tariff._id}
                className="flex min-w-0 flex-col gap-4 p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 wrap-anywhere">
                    <div className="text-lg font-semibold text-gray-900">
                      {tariff.title || 'Тариф'}
                      {tariff.hidden ? <div className="text-sm font-normal">Персональное предложение</div> : null}
                    </div>
                    <div className="mt-1 text-sm text-gray-600">
                      {formatEventsLimit(tariff.eventsPerMonth, terms)}
                    </div>
                  </div>
                  <div className="tabular-nums" aria-live="polite">
                    <div className="text-lg font-semibold text-gray-900">
                      {tariff.price > 0 ? price == null ? '—' : formatRubles(price) : 'Бесплатно'}
                    </div>
                    {tariff.price > 0 && period && (
                      <div className="text-sm text-gray-600">
                        {quote?.discountPercent > 0 && (
                          <s className="mr-2">{formatRubles(tariff.price * period)}</s>
                        )}
                        за {tariffMonthsLabel(quote?.months ?? period)}
                        {quote?.discountPercent > 0 && ` · скидка ${quote.discountPercent}%`}
                        {quote?.months > 1 && (
                          <p>
                            {formatRubles(quote.chargeAmount / period)} в месяц
                            {quote.discountPercent > 0 && ` · экономия ${formatRubles(tariff.price * period - quote.chargeAmount)}`}
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                </div>
                {restricted && (
                  <p className="text-sm font-medium">{tariffMonthsMessage(tariff)}.</p>
                )}
                <div className="grid gap-2 text-sm text-gray-700 sm:grid-cols-2">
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
                    checked={tariff.allowCallCoach === true}
                    label={<TariffFeatureLabel label="Помощник разговора" helpKey="allowCallCoach" tariff={tariff} />}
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
                <div className="mt-auto flex flex-wrap items-center gap-2">
                  {quote?.upgrade && !quote.blockedReason && (
                    <p className="w-full text-sm font-semibold">
                      Доплата до {formatDate(quote.activeUntil)} — {formatRubles(upgradeCost(quote))}
                    </p>
                  )}
                  {current && (
                    <span className="text-sm font-semibold text-gray-700">
                      Текущий тариф{hasRemainingTariffPeriod(tariffUser) ? ` до ${new Date(tariffUser.tariffActiveUntil).toLocaleDateString('ru-RU')}` : ''}
                    </span>
                  )}
                  {switching && !monthly && period ? (
                    <p className="text-sm text-gray-700">
                      Купить этот тариф можно после окончания текущей подписки {formatDate(subscription.activeUntil)}.
                    </p>
                  ) : (canBuy || switching) && quote?.blockedReason ? (
                    <p className="text-sm text-gray-700">{quote.blockedReason}</p>
                  ) : canBuy && (
                    <AppButton
                      disabled={busy || !quote?.quoteKey || Boolean(preferences.error)}
                      aria-busy={isSaving}
                      onClick={() => handleSelect(tariff, quote)}
                    >
                      {quote?.upgrade ? 'Повысить тариф' : current ? `Продлить на ${tariffMonthsLabel(period)}`
                        : restricted ? `Подключить на ${tariffMonthsLabel(period)}` : 'Выбрать тариф'}
                    </AppButton>
                  )}
                  {monthly && !current && hasRemainingTariffPeriod(tariffUser) ? (
                    <AppButton variant="secondary" disabled={busy || !preferences.data || preferences.data?.pendingTariffChange?.tariffId === tariff._id}
                      onClick={() => modalsFunc.add({
                        title: 'Переход после окончания периода',
                        text: `Текущий тариф действует до ${new Date(tariffUser.tariffActiveUntil).toLocaleString('ru-RU')}. Затем подключится «${tariff.title}» с ежемесячной оплатой по цене на день перехода (сейчас ${formatRubles(tariff.price)} в месяц). Если денег не хватит, переход отложится до пополнения баланса. Прежний тариф не продлится.${subscription?.autoRenew === false ? ' Автопродление включится.' : ''}`,
                        confirmButtonName: 'Запланировать', showDecline: true,
                        onConfirm: () => preferences.mutate({ action: 'schedule', tariffId: tariff._id }),
                      })}>Перейти после окончания срока</AppButton>
                  ) : null}
                </div>
              </SectionCard>
              )
            })}
          </div>
        ) : preferences.data ? (
          <EmptyState bordered={false}>
            <div className="flex flex-col items-center gap-3">
              <div>Нет доступных тарифов.</div>
              {isAdmin && (
                <AppButton onClick={() => router.push('/cabinet/tariffs')}>Настроить тарифы</AppButton>
              )}
            </div>
          </EmptyState>
        ) : null}
      </div>
    </div>
  )
}

export default TariffSelectContent
