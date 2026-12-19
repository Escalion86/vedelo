import { useState } from 'react'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { Button, Notice } from '../../shared/ui/components'
import { useThemeStyles } from '../../shared/ui/ThemeProvider'
import { radius, spacing, typography, type Palette } from '../../shared/ui/theme'
import { allowedTariffMonths, formatBillingDate, formatRubles, formatTariffPeriod, tariffTerms } from './format'
import type { MobileBilling, MobileTariff, TariffMonths, PurchaseQuote, TariffPeriodQuote } from './types'

const cost = (months: TariffMonths, charge: number, discount?: number) =>
  `За ${formatTariffPeriod(months)}${discount ? ` со скидкой ${discount}%` : ''} — ${formatRubles(charge)}`

type Props = {
  tariff: MobileTariff
  billing: MobileBilling
  disabled: boolean
  topUpDisabled: boolean
  onTopUp: (amount: number) => void
  onPurchase: (quote?: PurchaseQuote) => void
  onSchedule: () => void
}

export function TariffPurchase({ tariff, billing, disabled, topUpDisabled, onTopUp, onPurchase, onSchedule }: Props) {
  const styles = useThemeStyles(createStyles)
  const [selected, setSelected] = useState<TariffMonths>(1)
  const current = billing.currentTariff?._id === tariff._id
  const paid = Boolean(billing.subscription?.activeUntil)
  const switching = paid && !current
  const allowed = allowedTariffMonths(tariff)
  const restricted = tariff.price > 0 && allowed.length < tariffTerms.length
  const monthly = allowed.includes(1)
  const upgrade = monthly ? tariff.upgrade : null
  // Previous servers also disallow early monthly renewal for [1, 6, 12].
  const blockedMonthlyRenewal = current && allowed.length > 1 && tariff.quotes?.[1]?.blockedReason
  const choices = allowed.filter((months) => !paid || months > 1 || (restricted && !blockedMonthlyRenewal))
    .map((months) => {
      const option = tariff.quotes?.[months]
      return option?.months === months && option.quoteKey ? option : undefined
    })
    .filter((option): option is TariffPeriodQuote => Boolean(option))
  const offer = switching || upgrade ? undefined : choices.find((q) => q.months === selected) ?? choices[0]
  const months = offer?.months ?? 1
  // Old servers return just a monthly change. Never fall back to that request
  // when the server also declares restrictions or requires a fresh quote.
  const legacy = tariff.allowedMonths === undefined && !tariff.quotes
  const quote = upgrade ?? offer ?? (legacy ? tariff.change : undefined)
  const renew = current && tariff.price > 0 && (months > 1 || (restricted && Boolean(offer)))
  const active = Boolean(billing.account.tariffActiveUntil && new Date(billing.account.tariffActiveUntil) > new Date())
  const deferredOnly = switching && !upgrade
  const blocked = deferredOnly || !quote || Boolean(quote.blockedReason) || (current && !renew) ||
    Boolean(upgrade && !upgrade.quoteKey)
  const missing = quote?.missingAmount ?? 0
  const topUp = Math.min(300000, Math.max(Math.ceil(missing), 100))
  const price = upgrade
    ? `Доплата до ${formatBillingDate(upgrade.activeUntil)} — ${formatRubles(Math.round((upgrade.chargeAmount - upgrade.creditAmount) * 100) / 100)}`
    : quote && tariff.price > 0
    ? cost(months, quote.chargeAmount, offer?.discountPercent)
    : 'Переход бесплатный'
  const credit = quote?.creditAmount
    ? upgrade
      ? `Зачтём по цене покупки ${formatRubles(quote.creditAmount)}`
      : `Компенсация за текущий тариф: ${formatRubles(quote.creditAmount)}`
    : ''
  const balance = missing > 0
    ? `Не хватает ${formatRubles(missing)}`
    : `После оплаты на балансе останется ${formatRubles(quote?.balanceAfter ?? 0)}`
  const renewal = !monthly ? 'Продлить тариф можно только вручную. Автоматического списания не будет.'
    : months > 1 ? 'Затем тариф продлевается ежемесячно по цене на день продления.' : ''
  const upgradeDetails = 'Дата окончания подписки, скидки каждого периода и настройка автопродления сохранятся. Продлить новый тариф можно отдельно.'
  const buttonTitle = current && !renew ? 'Текущий тариф'
    : missing > 0 && !blocked ? `Пополнить на ${formatRubles(topUp)}`
    : upgrade ? 'Повысить тариф' : renew ? `Продлить на ${formatTariffPeriod(months)}` : 'Выбрать тариф'

  const confirm = () => {
    if (disabled || blocked || (missing > 0 && topUpDisabled)) return
    const details = upgrade
      ? [`Стоимость нового тарифа за остаток срока — ${formatRubles(upgrade.chargeAmount)}`, credit, price, balance, upgradeDetails]
      : [price, credit, balance]
    if (missing > 0) {
      if (missing < 100) details.push('Минимальное пополнение — 100 ₽. Остаток сохранится на балансе.')
      if (missing > 300000) details.push('За один платёж можно внести до 300 000 ₽.')
      details.push('После пополнения проверьте платёж и отдельно подтвердите покупку тарифа.')
    } else {
      if (renew && active) details.push('Новый срок добавится к текущему.')
      if (!upgrade && monthly && tariff.price > 0 && billing.subscription?.autoRenew === false) details.push('При оплате включится автопродление.')
      if (!upgrade && credit) details.push('Остаток рассчитан по цене покупки. Новый срок начнётся сразу.')
      if (billing.pendingTariffChange) details.push(`Запланированный переход на «${billing.pendingTariffChange.title}» ${upgrade ? 'сохранится' : 'отменится'}.`)
      details.push(renewal)
    }
    Alert.alert(
      missing > 0 ? `Пополнить баланс на ${formatRubles(topUp)}?`
        : `${renew ? 'Продлить' : 'Перейти на'} «${tariff.title}»?`,
      details.filter(Boolean).join('\n'),
      [
        { text: 'Отмена', style: 'cancel' },
        { text: missing > 0 ? 'Пополнить' : renew ? 'Продлить' : 'Сменить тариф',
          onPress: () => missing > 0 ? onTopUp(topUp) : onPurchase(upgrade ?? offer) },
      ]
    )
  }

  return <>
    {!switching && !upgrade && tariff.price > 0 && choices.length > 1 ? (
      <View style={styles.terms} accessibilityRole="radiogroup" accessibilityLabel={`Срок оплаты тарифа «${tariff.title}»`}>
        {choices.map((option) => {
          const value = option.months
          const checked = value === months
          return (
            <Pressable key={value} accessibilityRole="radio"
              accessibilityLabel={`${formatTariffPeriod(value)}${option.discountPercent ? `, скидка ${option.discountPercent}%` : ''}`}
              accessibilityState={{ checked, disabled }} disabled={disabled}
              style={[styles.term, choices.length === 4 && styles.halfRow, checked && styles.selected, disabled && styles.disabled]}
              onPress={() => setSelected(value)}>
              <Text style={[styles.label, checked && styles.selectedText]}>{checked ? '✓ ' : ''}{value} мес.</Text>
              {option.discountPercent ? <Text style={styles.saving}>−{option.discountPercent}%</Text> : null}
            </Pressable>
          )
        })}
      </View>
    ) : null}
    {!blocked && (upgrade || offer) && tariff.price > 0 ? <Text style={styles.label}>{price}</Text> : null}
    {!blocked && offer && months > 1 ? (
      <Text style={styles.meta}>
        {formatRubles(Math.round(offer.chargeAmount * 100 / months) / 100)} в месяц
        {offer.discountPercent > 0 ? ` · экономия ${formatRubles(tariff.price * months - offer.chargeAmount)}` : ''}
      </Text>
    ) : null}
    {!blocked && upgrade ? <Text style={styles.meta}>{upgradeDetails}</Text> : null}
    {!blocked && credit ? <Text style={styles.saving}>{credit}</Text> : null}
    {!blocked && tariff.price > 0 ? <Text style={styles.meta}>{balance}</Text> : null}
    {!blocked && renewal ? <Text style={styles.meta}>{renewal}</Text> : null}
    {restricted && deferredOnly ? <>
      {choices.map((q) => <Text style={styles.label} key={q.months}>{cost(q.months, q.chargeAmount, q.discountPercent)}</Text>)}
      <Text style={styles.meta}>{monthly
        ? 'Сменить тариф можно по окончании оплаченного срока.'
        : 'Купить этот тариф можно после окончания текущей подписки.'}</Text>
    </> : null}
    {!deferredOnly && !quote && !legacy ? <Notice tone="warning" message="Расчёт недоступен. Обновите список тарифов." /> : null}
    {quote?.blockedReason && (!current || renew) ? <Notice tone="warning" message={quote.blockedReason} /> : null}
    {!deferredOnly && (quote || legacy) ? <Button title={buttonTitle} variant={blocked ? 'secondary' : 'primary'}
      disabled={disabled || blocked || (missing > 0 && topUpDisabled)} onPress={confirm} /> : null}
    {!current && active && monthly ? <Button
      title="Перейти после окончания текущего тарифа" variant="secondary"
      disabled={disabled || billing.pendingTariffChange?.tariffId === tariff._id} onPress={onSchedule} /> : null}
  </>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  terms: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  halfRow: { flexBasis: '45%' },
  term: { flexGrow: 1, flexBasis: 76, minHeight: 52, borderRadius: radius.md, borderWidth: 1,
    borderColor: palette.border, justifyContent: 'center', alignItems: 'center', padding: spacing.xs },
  selected: { borderColor: palette.primary, backgroundColor: palette.rowSelected },
  disabled: { opacity: 0.6 },
  label: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 14, fontWeight: '700' },
  selectedText: { color: palette.selectionText },
  saving: { fontFamily: typography.fontFamily, color: palette.notice.success.text, fontSize: 13, fontWeight: '700' },
  meta: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 13, lineHeight: 19 },
})
