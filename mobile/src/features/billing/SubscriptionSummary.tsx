import { Alert, StyleSheet, Text, View } from 'react-native'
import { Button, Notice } from '../../shared/ui/components'
import { useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { formatBillingDate, formatRubles } from './format'
import type { MobileBilling, Subscription, SubscriptionChange } from './types'

const statuses = {
  requested: 'Заявка на возврат принята',
  pending: 'Возврат обрабатывается',
  succeeded: 'Возврат проведён',
  review: 'Возврат на ручной проверке',
}

const refundText = (amounts: NonNullable<Subscription['cancellation'] | Subscription['lastCancellation']>) => [
  amounts.refundAmount > 0 && `На исходные способы оплаты — ${formatRubles(amounts.refundAmount)}`,
  amounts.bonusAmount > 0 && `Бонусами на баланс — ${formatRubles(amounts.bonusAmount)}`,
  amounts.manualAmount > 0 && `Сумма для ручной проверки — ${formatRubles(amounts.manualAmount)}`,
].filter(Boolean).join('\n')

type Props = {
  billing: MobileBilling
  disabled: boolean
  onChange: (body: SubscriptionChange) => void
}

export function SubscriptionSummary({ billing, disabled, onChange }: Props) {
  const styles = useThemeStyles(createStyles)
  const { subscription, pendingTariffChange: pending } = billing
  if (!subscription) return null
  const {
    ownBalance, bonusBalance, untrackedBalance, prepaidAmount,
    activeUntil, autoRenew, autoRenewAvailable, cancellation, lastCancellation,
  } = subscription
  const end = formatBillingDate(activeUntil)
  const allowTermination = cancellation?.quoteKey && (!lastCancellation || lastCancellation.status === 'succeeded')
  const toggleLabel = autoRenew ? 'Отключить автопродление' : 'Включить автопродление'
  const toggleRenewal = () => Alert.alert(
    `${toggleLabel}?`,
    autoRenew
      ? `Платные функции останутся доступны до ${end}. Затем подключится бесплатный тариф. С баланса ничего не спишется.`
      : `После ${end} тариф будет продлеваться каждый месяц по действующей цене, если на балансе хватит средств.`,
    [
      { text: 'Отмена', style: 'cancel' },
      { text: autoRenew ? 'Отключить' : 'Включить', onPress: () => onChange({ action: 'autoRenew', enabled: !autoRenew }) },
    ],
  )
  const terminate = () => {
    if (!cancellation || !allowTermination) return
    Alert.alert(
      'Завершить подписку сейчас?',
      [
        'Платные функции отключатся сразу. Отменить это действие нельзя.',
        pending && `Запланированный переход на «${pending.title}» отменится.`,
        'Суммы за неиспользованное время рассчитаны по цене покупки с учётом скидок.',
        refundText(cancellation),
        (cancellation.refundAmount > 0 || cancellation.manualAmount > 0) && 'Заявку на возврат денег проверит поддержка.',
        cancellation.bonusAmount > 0 && 'Бонусы можно использовать только в Ведело.',
      ].filter(Boolean).join('\n\n'),
      [
        { text: 'Отмена', style: 'cancel' },
        { text: 'Завершить подписку', style: 'destructive', onPress: () => onChange({ action: 'terminate', quoteKey: cancellation.quoteKey }) },
      ],
    )
  }
  const lines: [string, number][] = [['Собственные средства', ownBalance], ['Бонусы', bonusBalance]]
  if (untrackedBalance > 0) lines.push(['Без подтверждённого источника', untrackedBalance])
  if (end) lines.push(['Остаток предоплаты', prepaidAmount])
  return <>
    <View style={styles.lines}>
      {lines.map(([label, amount]) => (
        <View key={label} style={styles.line}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value}>{formatRubles(amount)}</Text>
        </View>
      ))}
    </View>
    {end ? <>
      {autoRenewAvailable === false ? (
        <Text style={styles.label}>{pending
          ? 'После оплаченного срока запланирован переход на другой тариф.'
          : 'Продление вручную. Если не продлить подписку, платный доступ завершится в указанную дату.'}</Text>
      ) : <>
        <Text style={styles.label}>{pending
          ? 'Чтобы изменить автопродление, сначала отмените запланированный переход.'
          : autoRenew ? 'Автопродление включено.' : 'Автопродление отключено.'}</Text>
        {!pending ? <Button title={toggleLabel} variant="secondary" disabled={disabled} onPress={toggleRenewal} /> : null}
      </>}
      {allowTermination ? <Button title="Завершить подписку досрочно" variant="secondary" disabled={disabled} onPress={terminate} /> : null}
    </> : null}
    {lastCancellation ? <Notice tone={lastCancellation.status === 'review' ? 'warning' : 'info'}
      message={`${statuses[lastCancellation.status]}\n${refundText(lastCancellation)}`} /> : null}
  </>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  lines: { gap: spacing.xs },
  line: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.sm },
  label: { fontFamily: typography.fontFamily, color: palette.cardMeta, fontSize: 13, lineHeight: 19 },
  value: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 14, fontWeight: '700' },
})
