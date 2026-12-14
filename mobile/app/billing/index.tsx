import { typography } from '../../src/shared/ui/theme'
import { ApiError } from '../../src/shared/api/errors'
import { getAuthSession } from '../../src/shared/auth/tokenStore'
import type { MobileUser } from '../../src/shared/auth/types'
import { CompactField } from '../../src/shared/ui/CompactField'
import { PaymentHistory } from '../../src/features/billing/PaymentHistory'
import { getFieldHelp } from '../../src/shared/domain/fieldHelp'
import { FieldHelp } from '../../src/shared/ui/FieldHelp'
import { safeHttps } from '../../src/features/billing/history'
import { useScreenLifetime } from '../../src/features/profile/useScreenLifetime'
import { useWorkItemTerminology } from '../../src/shared/hooks/useWorkItemTerminology'
import { useTheme, useThemeStyles } from '../../src/shared/ui/ThemeProvider'
import { Notice } from '../../src/shared/ui/Notice'
import { useCallback, useRef, useState } from 'react'
import {
  ActivityIndicator,
  Alert,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native'
import { useFocusEffect } from 'expo-router'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import * as WebBrowser from 'expo-web-browser'
import { randomUUID } from 'expo-crypto'
import { api } from '../../src/shared/api/client'
import { useAuth } from '../../src/shared/auth/AuthProvider'
import {
  formatBalanceRunway,
  formatBillingDate,
  formatRubles,
  tariffPriceLabel,
} from '../../src/features/billing/format'
import type {
  MobileBilling,
  MobileTariff,
  PurchaseQuote,
  SubscriptionChange,
} from '../../src/features/billing/types'
import {
  Button,
  ErrorNotice,
  PageHeader,
  SectionTitle,
  StatusChip,
  Surface,
  Screen,
} from '../../src/shared/ui/components'
import { radius, spacing, type Palette } from '../../src/shared/ui/theme'

import { TariffFeatures } from '../../src/features/billing/TariffFeatures'
import { TariffPurchase } from '../../src/features/billing/TariffPurchase'
import { SubscriptionSummary } from '../../src/features/billing/SubscriptionSummary'

const quickAmounts = [500, 1000, 3000]
const paymentProviderNames = { tochka: 'Точки', yookassa: 'ЮKassa', 'ozon-pay': 'Ozon Pay' }

export default function BillingScreen() {
 const { user } = useAuth()
 return user ? <UserBillingScreen key={`${user.tenantId}:${user._id}`} /> : <Screen><PageHeader title="Баланс и платежи" /><Notice message="Войдите в пользовательский аккаунт" /></Screen>
}

function UserBillingScreen() {
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const { user, completeSignIn } = useAuth()
  const terms = useWorkItemTerminology()
  const capture = useScreenLifetime()
  const lock = useRef(false)
  const ozonAttempt = useRef<{ amount: number; key: string } | null>(null)
  const loadRevision = useRef(0)
  const [uncertain, setUncertain] = useState(false)
  const [billing, setBilling] = useState<MobileBilling | null>(null)
  const [amount, setAmount] = useState('1000')
  const [pendingPaymentId, setPendingPaymentId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [feedbackTariffId, setFeedbackTariffId] = useState('')

  const load = useCallback(async () => {
    const current = capture()
    const revision = ++loadRevision.current
    setLoading(true)
    setError('')
    try {
      const response = await api.get<{ success: true; data: MobileBilling }>(
        '/mobile/v1/billing'
      )
      if (current() && revision === loadRevision.current) setBilling(response.data)
    } catch (reason) {
      if (current() && revision === loadRevision.current) setError(
        reason instanceof Error
          ? reason.message
          : 'Не удалось загрузить тариф и баланс'
      )
    } finally {
      if (current() && revision === loadRevision.current) setLoading(false)
    }
  }, [capture])

  useFocusEffect(
    useCallback(() => {
      void load()
      return () => { loadRevision.current++ }
    }, [load])
  )

  const run = async (task: (current: () => boolean) => Promise<void>, tariffId = '') => {
    if (lock.current) return
    lock.current = true; loadRevision.current++
    const current = capture()
    if (!current()) { lock.current = false; return }
    setFeedbackTariffId(tariffId)
    setBusy(true); setLoading(false); setError(''); setMessage('')
    try { await task(current) }
    catch (reason) { if (current()) { if (reason instanceof ApiError && reason.status < 500 && reason.status !== 408) setUncertain(false); setError(reason instanceof ApiError && reason.status < 500 ? reason.message : 'Результат не подтверждён. Проверьте баланс и историю операций перед повтором.') } }
    finally { lock.current = false; if (capture()()) setBusy(false) }
  }
  const readBilling = async (current: () => boolean) => {
    const response = await api.get<{ success: true; data: MobileBilling }>('/mobile/v1/billing')
    if (!response.success || !response.data?.account) throw new Error('Unconfirmed')
    if (current()) setBilling(response.data)
    return response.data
  }
  const updateUser = async (current: () => boolean) => {
    try {
      const response = await api.get<{ success: true; data: MobileUser }>('/mobile/v1/auth/me')
      if (!current()) return
      const session = await getAuthSession()
      if (!current() || !response.success || response.data?._id !== user?._id || response.data?.tenantId !== user?.tenantId || session?.user._id !== user?._id || session?.user.tenantId !== user?.tenantId) return
      await completeSignIn({ ...session, user: response.data })
    } catch { if (current()) setError('Баланс проверен, но не удалось обновить профиль. Обновите экран позже.') }
  }
  const syncPayment = (paymentId = pendingPaymentId, tariffId = '') => run(async (current) => {
    if (!paymentId) return
    const response = await api.post<{ success: true; data: { billing: MobileBilling; paymentStatus: string } }>(`/mobile/v1/billing/topup/${encodeURIComponent(paymentId)}/sync`, undefined, { skipRefresh: true })
    if (!current()) return
    await readBilling(current)
    if (!current()) return
    if (response.data.paymentStatus === 'succeeded') { setPendingPaymentId(''); setUncertain(false); setMessage('Платёж подтверждён') }
    else if (['failed', 'canceled'].includes(response.data.paymentStatus)) {
      setPendingPaymentId(''); setUncertain(false)
      setMessage(response.data.paymentStatus === 'failed' ? 'Не удалось провести платёж' : 'Платёж отменён')
    }
    else setMessage('Платёж не подтверждён. Проверьте его немного позже.')
    await updateUser(current)
  }, tariffId)
  const canRetryOzon = uncertain && !pendingPaymentId && billing?.paymentProvider === 'ozon-pay' && Boolean(ozonAttempt.current)
  const topUp = ({ retryOzon, suggestedAmount, tariffId }: {
    retryOzon?: boolean; suggestedAmount?: number; tariffId?: string
  } = {}) => run(async (current) => {
    if ((uncertain && !(retryOzon && canRetryOzon)) || billing?.paymentProviderConfigured === false) return
    const normalizedAmount = retryOzon && ozonAttempt.current
      ? ozonAttempt.current.amount
      : suggestedAmount ?? Number(String(amount).replace(',', '.'))
    if (!Number.isFinite(normalizedAmount) || normalizedAmount < 100) { setError('Минимальная сумма пополнения — 100 ₽'); return }
    if (suggestedAmount) setAmount(String(suggestedAmount))
    const isOzon = billing?.paymentProvider === 'ozon-pay'
    if (isOzon && ozonAttempt.current?.amount !== normalizedAmount) {
      ozonAttempt.current = { amount: normalizedAmount, key: randomUUID() }
    }
    const body = isOzon && ozonAttempt.current
      ? { amount: normalizedAmount, idempotenceKey: ozonAttempt.current.key, expectedPaymentProvider: 'ozon-pay' }
      : { amount: normalizedAmount }
    setUncertain(true)
    let response: { success: true; data: { paymentId: string; confirmationUrl: string } }
    try {
      response = await api.post('/mobile/v1/billing/topup', body, { skipRefresh: true })
    } catch (reason) {
      if (isOzon && reason instanceof ApiError && [409, 429].includes(reason.status)) {
        if (reason.code === 'PAYMENT_PROVIDER_CHANGED') await readBilling(current)
        if (current()) setError(reason.message)
        return
      }
      if (isOzon && reason instanceof ApiError && reason.status < 500 && reason.status !== 408) ozonAttempt.current = null
      throw reason
    }
    if (!current()) return
    const url = safeHttps(response.data?.confirmationUrl)
    if (!response.success || !response.data?.paymentId || !url) throw new Error('Unconfirmed')
    ozonAttempt.current = null
    setPendingPaymentId(response.data.paymentId)
    await WebBrowser.openBrowserAsync(url)
    if (current()) setMessage('Проверьте статус платежа после оплаты')
  }, tariffId)

  const changeSchedule = (tariff?: MobileTariff) => {
    Alert.alert(tariff ? `Запланировать «${tariff.title}»?` : 'Отменить переход?', tariff
      ? `Текущий тариф действует до ${formatBillingDate(billing?.account.tariffActiveUntil)}. Затем подключится ${tariff.price ? `тариф на один месяц по цене на день перехода (сейчас ${formatRubles(tariff.price)}/мес)` : 'бесплатный тариф'}. При недостатке средств переход будет ожидать пополнения, прежний тариф не продлится.${billing?.subscription?.autoRenew === false ? ' Автопродление включится.' : ''}`
      : billing?.subscription?.autoRenewAvailable === false
        ? 'Текущий тариф сохранится до конца оплаченного срока. Продлить его можно вручную.'
        : 'Текущий тариф сохранится и будет продлеваться по обычным условиям.', [
      { text: 'Назад', style: 'cancel' },
      { text: tariff ? 'Запланировать' : 'Отменить переход', onPress: () => void run(async (current) => {
        await api.post('/billing/preferences', tariff ? { action: 'schedule', tariffId: tariff._id } : { action: 'cancel' }, { skipRefresh: true })
        await readBilling(current)
        if (current()) setMessage(tariff ? 'Переход запланирован' : 'Переход отменён')
      }) },
    ])
  }

  const changeSubscription = (body: SubscriptionChange) => run(async (current) => {
    let postFailed = false
    try {
      await api.post('/billing/preferences', body, { skipRefresh: true })
    } catch (reason) {
      if (!current()) return
      if (reason instanceof ApiError && reason.status < 500 && reason.status !== 408) {
        await readBilling(current)
        if (current()) setError(reason.status === 409
          ? 'Условия изменились. Проверьте обновлённый расчёт перед повтором.'
          : reason.message)
        return
      }
      postFailed = true
    }
    if (!current()) return
    const updated = await readBilling(current)
    if (!current()) return
    if (body.action === 'autoRenew') {
      if (updated.subscription?.autoRenew !== body.enabled) throw new Error('Unconfirmed')
      return
    }
    await updateUser(current)
    if (!updated.subscription || updated.subscription.activeUntil || (postFailed && !updated.subscription.lastCancellation)) {
      throw new Error('Unconfirmed')
    }
    if (current()) setMessage('Платная подписка завершена')
  })

  const selectTariff = (tariff: MobileTariff, quote?: PurchaseQuote) => run(async (current) => {
    const renew = billing?.currentTariff?._id === tariff._id
    const previousEnd = new Date(billing?.account.tariffActiveUntil || 0).getTime()
    const upgrade = quote && 'upgrade' in quote
    const body = {
      tariffId: tariff._id,
      ...(upgrade ? { upgrade: true, quoteKey: quote.quoteKey }
        : quote ? { months: quote.months, quoteKey: quote.quoteKey } : {}),
    }
    let postFailed = false
    try {
      await api.post('/mobile/v1/billing', body, { skipRefresh: true })
    } catch (reason) {
      if (!current()) return
      if (reason instanceof ApiError && reason.status < 500 && reason.status !== 408) {
        await readBilling(current)
        if (current()) setError(reason.code === 'TARIFF_QUOTE_CHANGED'
          ? 'Условия оплаты изменились. Проверьте обновлённый расчёт и подтвердите покупку ещё раз.'
          : reason.message)
        return
      }
      postFailed = true
    }
    if (!current()) return
    const read = await readBilling(current)
    const newEnd = new Date(read.account.tariffActiveUntil || 0).getTime()
    if (read.currentTariff?._id !== tariff._id || (renew && !(newEnd > previousEnd)) ||
        (upgrade && newEnd !== new Date(quote.activeUntil).getTime())) {
      throw new Error('Unconfirmed')
    }
    const result = upgrade ? `подключён до ${formatBillingDate(quote.activeUntil)}`
      : renew ? `продлён до ${formatBillingDate(read.account.tariffActiveUntil)}` : 'подключён'
    if (current()) setMessage(`Тариф «${tariff.title}» ${result}${postFailed ? ' (подтверждено повторным чтением)' : ''}`)
    if (current()) await updateUser(current)
  }, tariff._id)

  const showFeedbackInCard = billing?.tariffs.some((item) => item._id === feedbackTariffId)
  const feedback = <>
    {error ? <ErrorNotice message={error} /> : null}
    {message ? <Notice message={message} /> : null}
    {error ? <Button title="Обновить тариф и баланс" variant="secondary" onPress={load} disabled={busy || loading} /> : null}
  </>

  return (
    <Screen>
      <PageHeader
        title="Баланс и платежи"
        subtitle="Пополнение, прогноз и доступные тарифы"
      />
      {!showFeedbackInCard ? feedback : null}
      {canRetryOzon ? <>
        <Notice tone="warning" message="Банк мог получить платёжный запрос. Можно повторить запрос для той же операции." />
        <Button title="Повторить запрос" variant="secondary" onPress={() => topUp({ retryOzon: true })} disabled={busy || loading || billing?.paymentProviderConfigured === false} />
      </> : uncertain && !pendingPaymentId ? <><Notice tone="warning" message="Платёж мог быть создан. Проверьте историю операций перед новым пополнением; автоматического повтора нет." /><Button title="Разрешить повтор после проверки" variant="secondary" onPress={() => Alert.alert('Создать новый платёж?', 'Проверьте историю операций. Первый платёж мог быть создан; повтор создаст новый платёж.', [{ text: 'Отмена', style: 'cancel' }, { text: 'Разрешить повтор', onPress: () => { if (capture()()) { ozonAttempt.current = null; setUncertain(false) } } }])} /></> : null}
      {loading && !billing ? (
        <ActivityIndicator size="large" color={palette.primary} />
      ) : billing ? (
        <>
          <Surface style={styles.balanceCard}>
            <View style={styles.titleRow}>
              <View>
                <Text style={[styles.eyebrow, styles.balanceMeta]}>ТЕКУЩИЙ БАЛАНС</Text>
                <Text style={styles.balance}>{formatRubles(billing.account.balance)}</Text>
              </View>
              <View style={styles.balanceIcon}><MaterialCommunityIcons name="wallet-outline" size={25} color={palette.primary} /></View>
            </View>
            {billing.subscription?.autoRenew !== false && billing.subscription?.autoRenewAvailable !== false && !billing.pendingTariffChange
              ? <Text style={styles.runway}>{formatBalanceRunway(billing)}</Text> : null}
            {billing.account.tariffActiveUntil ? <Text style={[styles.muted, styles.balanceMeta]}>Текущий период оплачен до {formatBillingDate(billing.account.tariffActiveUntil)}</Text> : null}
            <SubscriptionSummary billing={billing} disabled={busy || loading} onChange={changeSubscription} />
          </Surface>

          <Surface>
            <SectionTitle>Пополнить баланс</SectionTitle>
            <View style={styles.quickAmounts}>
              {quickAmounts.map((value) => <Pressable key={value} style={[styles.quickAmount, amount === String(value) && styles.quickAmountActive]} accessibilityRole="button" accessibilityLabel={formatRubles(value)} accessibilityState={{ selected: amount === String(value), disabled: busy || canRetryOzon }} disabled={busy || canRetryOzon} onPress={() => setAmount(String(value))}><Text style={[styles.quickAmountText, amount === String(value) && styles.quickAmountTextActive]}>{formatRubles(value)}</Text></Pressable>)}
            </View>
            <CompactField editable={!loading && !busy && !canRetryOzon} label="Сумма, ₽" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" />
            <Button title="Перейти к оплате" onPress={() => topUp()} loading={busy} disabled={uncertain || loading || billing.paymentProviderConfigured === false} />
            {pendingPaymentId ? <Button title="Проверить последний платёж" variant="secondary" onPress={() => syncPayment()} loading={busy} /> : null}
            {billing.paymentProviderConfigured === false ? (
              <Notice tone="warning" message="Пополнение пока недоступно" />
            ) : (
              <Text style={styles.muted}>
                {billing.paymentProvider ? `Для оплаты откроется страница ${paymentProviderNames[billing.paymentProvider]}. ` : ''}
                После оплаты вернитесь в приложение.
              </Text>
            )}
          </Surface>

          <Surface>
            <View style={styles.titleRow}>
              <View style={styles.grow}>
                <Text style={styles.eyebrow}>ТЕКУЩИЙ ТАРИФ</Text>
                <Text style={styles.currentTariff}>{billing.currentTariff?.title || 'Не выбран'}</Text>
              </View>
              {billing.currentTariff ? <StatusChip label="Выбран" tone="neutral" /> : null}
            </View>
            {billing.currentTariff ? <Text style={styles.muted}>{tariffPriceLabel(billing.currentTariff, true)}{billing.currentTariff.eventsPerMonth > 0 ? ` · до ${billing.currentTariff.eventsPerMonth} ${terms.pluralGenitive}` : ` · без ограничений по ${terms.pluralDative}`}</Text> : null}
            {billing.currentTariff ? <TariffFeatures tariff={billing.currentTariff} rates={billing.aiIncludedRates} context="current" /> : null}
          </Surface>

          {billing.pendingTariffChange ? <Surface>
            <Notice message={`Переход на «${billing.pendingTariffChange.title}» после ${formatBillingDate(billing.pendingTariffChange.startsAt)}. Если срок уже наступил, пополните баланс и дождитесь следующей проверки продления.`} />
            <Button title="Отменить переход" variant="secondary" disabled={busy || loading} onPress={() => changeSchedule()} />
          </Surface> : null}
          <View style={styles.tariffsSection}>
            <SectionTitle>Тарифы и срок оплаты</SectionTitle>
            {billing.tariffs.map((tariff) => {
              const isCurrent = tariff._id === billing.currentTariff?._id
              return (
                <Surface key={tariff._id} style={isCurrent ? styles.currentCard : undefined}>
                  <View style={styles.titleRow}><View style={styles.grow}><Text style={styles.tariffTitle}>{tariff.title}</Text><Text style={styles.tariffPrice}>{tariffPriceLabel(tariff)}</Text></View>{isCurrent ? <StatusChip label="Текущий" tone="success" /> : null}</View>
                  <Text style={styles.muted}>{tariff.eventsPerMonth > 0 ? `До ${tariff.eventsPerMonth} ${terms.pluralGenitive} в месяц` : `Без ограничений по ${terms.pluralDative}`}</Text>
                  {tariff.personalOffer ? <Text style={styles.muted}>Персональное предложение</Text> : null}
                  <TariffFeatures tariff={tariff} rates={billing.aiIncludedRates} />
                  <TariffPurchase key={billing.account.tariffActiveUntil} tariff={tariff} billing={billing} disabled={busy || loading}
                    topUpDisabled={uncertain || billing.paymentProviderConfigured === false}
                    onTopUp={(suggestedAmount) => void topUp({ suggestedAmount, tariffId: tariff._id })}
                    onPurchase={(quote) => void selectTariff(tariff, quote)}
                    onSchedule={() => changeSchedule(tariff)} />
                  {feedbackTariffId === tariff._id ? <>
                    {feedback}
                    {pendingPaymentId ? <Button title="Проверить пополнение" variant="secondary"
                      onPress={() => syncPayment(pendingPaymentId, tariff._id)} loading={busy} /> : null}
                  </> : null}
                </Surface>
              )
            })}
          </View>
        </>
      ) : null}
      <FieldHelp label="История операций по балансу" text={getFieldHelp('billing.history')} />
      <PaymentHistory key={billing?.subscription?.lastCancellation?.status} />
    </Screen>
  )
}

const createStyles = (palette: Palette) => StyleSheet.create({
  grow: { flex: 1 },
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: spacing.md },
  eyebrow: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 11, fontWeight: '800', letterSpacing: 0.8 },
  balanceCard: { backgroundColor: palette.rowSelected },
  balanceMeta: { color: palette.cardMeta },
  balance: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 32, fontWeight: '800', marginTop: spacing.xs },
  balanceIcon: { width: 48, height: 48, borderRadius: 24, backgroundColor: palette.surface, alignItems: 'center', justifyContent: 'center' },
  runway: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 14, fontWeight: '700' },
  muted: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 13, lineHeight: 19 },
  message: { backgroundColor: palette.notice.success.background },
  messageText: { fontFamily: typography.fontFamily, color: palette.notice.success.text, fontSize: 13, fontWeight: '700' },
  quickAmounts: { flexDirection: 'row', gap: spacing.sm },
  quickAmount: { flex: 1, minHeight: 40, borderRadius: radius.md, borderWidth: 1, borderColor: palette.border, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.rowPressed },
  quickAmountActive: { borderColor: palette.primary, backgroundColor: palette.rowSelected },
  quickAmountText: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 13, fontWeight: '700' },
  quickAmountTextActive: { color: palette.selectionText },
  currentTariff: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 22, fontWeight: '800', marginTop: spacing.xs },
  tariffsSection: { gap: spacing.md },
  currentCard: { borderColor: palette.notice.success.text },
  tariffTitle: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 18, fontWeight: '800' },
  tariffPrice: { fontFamily: typography.fontFamily, color: palette.primary, fontSize: 16, fontWeight: '700', marginTop: spacing.xs },
  features: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 13, lineHeight: 20 },
})
