import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { router } from 'expo-router'
import { Button, SectionTitle, Surface } from '../../shared/ui/components'
import { QuickActionsSheet } from '../../shared/ui/QuickContacts'
import { HelpLabel } from '../../shared/ui/FieldHelp'
import { getFieldHelp } from '../../shared/domain/fieldHelp'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { typography, type Palette } from '../../shared/ui/theme'
import { money, type StatisticsPayload } from './statistics'
import type { MonthStat } from './monthlyStatistics'
import { getStatisticsMonthDetails } from './monthDetails.generated'

type Finance = Map<string, { income: number; expense: number }>
type MonthInput = { monthKey: string; filteredEvents: StatisticsPayload['events']; filteredTransactions: StatisticsPayload['transactions']; eventFinanceMap: Finance }
type MonthDetails = Pick<StatisticsPayload, 'events' | 'transactions'> & { summary: {
  promisedIncome: number; plannedExpense: number; forecast: number;
  totalIncome: number; totalExpense: number; profit: number; paymentLeft: number; hasUnderpaidEvents: boolean;
  eventStatusCounts: Record<string, number>; transferredEventStatusCounts: Record<string, number>;
} }
const monthDetails = getStatisticsMonthDetails as unknown as (input: MonthInput) => MonthDetails

export function MonthlyProfitChart({ months, data, finance }: { months: MonthStat[]; data?: StatisticsPayload; finance?: Finance }) {
  const styles = useThemeStyles(createStyles), { palette } = useTheme()
  const preferred = (range: MonthStat[]) => range.find(item => item.isOpenMonth) ?? range.find(item => item.eventCount || item.profit || item.paymentLeft) ?? range[0]
  const [half, chooseHalf] = useState(() => Number(preferred(months)?.monthKey.slice(5)) > 6 ? 1 : 0)
  const [selectedKey, select] = useState<string | null>(null)
  const [payments, setPayments] = useState(false)
  const [open, setOpen] = useState(false)
  const year = months[0]?.monthKey.slice(0, 4)
  // The shared aggregation omits months outside the data range. Keep their calendar positions.
  const columns = Array.from({ length: 6 }, (_, index) => {
    const number = half * 6 + index + 1
    const key = `${year}-${String(number).padStart(2, '0')}`
    return { key, number, item: months.find(month => month.monthKey === key) }
  })
  const range = months.filter(month => Math.floor((Number(month.monthKey.slice(5)) - 1) / 6) === half)
  const selected = range.find(item => item.monthKey === selectedKey) ?? preferred(range)
  const details = open && selected && data && finance ? monthDetails({
    monthKey: selected.monthKey, filteredEvents: data.events, filteredTransactions: data.transactions, eventFinanceMap: finance,
  }) : null
  const value = (item: MonthStat) => payments ? item.received : item.profit
  const max = Math.max(1, ...range.map(item => Math.max(value(item), 0) + item.paymentLeft))
  const loss = Math.max(0, ...range.map(item => -value(item)))
  const scale = 136 / (max + loss)
  const bar = (value: number, color: string, month: MonthStat, id: string) => <View testID={`statistics-${id}-${month.monthKey}`}
    style={{ width: 22, height: value * scale, backgroundColor: color, overflow: 'hidden' }}>
    {month.isUnfinished && value > 0 ? Array.from({ length: Math.ceil(value * scale / 7) + 2 }, (_, index) =>
      <View key={index} style={[styles.stripe, { top: index * 7 - 7 }]} />) : null}
  </View>
  return <Surface testID="statistics-monthly-chart">
    <SectionTitle help={getFieldHelp('statistics.monthGrouping')}>Прибыль по месяцам</SectionTitle>
    <View style={styles.period}>
      {['Прибыль', 'Оплаты'].map((title, i) => <Pressable key={title} accessibilityRole="tab"
        accessibilityState={{ selected: payments === Boolean(i) }} onPress={() => setPayments(Boolean(i))}
        style={[styles.half, payments === Boolean(i) && styles.selected]}>
        <Text style={styles.periodText}>{title}</Text>
      </Pressable>)}
    </View>
    <View style={styles.legend}><Text style={styles.profit}>{payments ? '● Получено' : '● Текущая прибыль'}</Text><Text style={styles.left}>● Недооплачено</Text></View>


    {months.length ? <>
      <View style={styles.period}>
        {['Январь–июнь', 'Июль–декабрь'].map((label, index) => <Pressable key={label} accessibilityRole="tab"
          accessibilityState={{ selected: half === index }} style={[styles.half, half === index && styles.selected]} onPress={() => chooseHalf(index)}>
          <Text style={styles.periodText}>{label}</Text>
        </Pressable>)}
      </View>
      <Text style={styles.meta}>{year} · Штриховка — текущий и будущие месяцы</Text>
      <View style={styles.plot}>
        {columns.map(({ item: month, key, number }) => month ? <Pressable key={key} testID={`statistics-month-${key}`} accessibilityRole="button"
          accessibilityLabel={`${month.month}: ${payments ? 'получено' : 'текущая прибыль'} ${money(value(month))}, недооплачено ${money(month.paymentLeft)}, ожидаемая прибыль ${money(month.forecast)}`}
          accessibilityState={{ selected: selected === month }} onPress={() => select(key)} style={[styles.column, selected === month && styles.selected]}>
          <View style={[styles.positive, { height: max * scale }]}>
            {bar(month.paymentLeft, palette.primary, month, 'left')}
            {bar(Math.max(value(month), 0), palette.notice.success.text, month, payments ? 'received' : 'profit')}
          </View>
          <View style={styles.zero} />
          <View style={{ height: loss * scale }}>{bar(Math.max(-value(month), 0), palette.notice.danger.text, month, 'loss')}</View>
          <Text style={styles.meta} numberOfLines={1} adjustsFontSizeToFit>{month.month.slice(0, 3)}</Text>
        </Pressable> : <View key={key} style={[styles.column, styles.blank]}>
          <Text style={styles.meta}>—</Text>
          <Text style={styles.meta}>{new Date(Number(year), number - 1, 1).toLocaleString('ru-RU', { month: 'long' }).slice(0, 3)}</Text>
        </View>)}
      </View>
    </> : <Text style={styles.meta}>Нет месячных данных. Для графика выберите год.</Text>}
    {selected ? <View testID="statistics-month-details" style={styles.details}><Text style={styles.text}>{selected.month}</Text><Text testID="statistics-month-received" style={styles.text}>Получено: {money(selected.received)}</Text>
      <Text style={styles.text}>Текущая прибыль: {money(selected.profit)}</Text><Text style={styles.text}>Недооплачено: {money(selected.paymentLeft)}</Text>
      {selected.plannedExpense ? <Text style={styles.text}>Плановые расходы: {money(selected.plannedExpense)}</Text> : null}
      <Text style={styles.expected}>Ожидаемая прибыль: {money(selected.forecast)}</Text><Text style={styles.meta}>Работ: {selected.eventCount}</Text>
      {data && finance ? <Button title="Открыть статистику за месяц" variant="secondary" onPress={() => setOpen(true)} /> : null}
    </View> : null}
    <HelpLabel label="Ожидаемая прибыль" help={getFieldHelp('statistics.expectedProfit')} style={styles.text} />
    <Text testID="statistics-expected-caption" style={styles.meta}>Прогноз = текущая прибыль + остаток договоров − запланированные расходы.</Text>
    {details && selected ? <QuickActionsSheet title={`Статистика за ${selected.month} ${selected.monthKey.slice(0, 4)}`} visible onClose={() => setOpen(false)}>
      <View style={styles.details}>
        <Text style={styles.text}>Выручка: {money(details.summary.totalIncome)}</Text>
        <Text style={styles.text}>Расход: {money(details.summary.totalExpense)}</Text>
        <Text style={styles.text}>Текущая прибыль: {money(details.summary.profit)}</Text>
        {details.summary.promisedIncome || details.summary.plannedExpense ? <Text style={styles.meta}>Обязательства · получить {money(details.summary.promisedIncome)} · выплатить {money(details.summary.plannedExpense)}</Text> : null}
        {details.summary.hasUnderpaidEvents || details.summary.plannedExpense ? <>
          <Text style={styles.text}>Недооплачено: {money(details.summary.paymentLeft)}</Text>
          <Text style={styles.text}>Ожидаемая прибыль: {money(details.summary.forecast)}</Text>
        </> : null}
        {([['Работы', details.summary.eventStatusCounts], ['Переданные работы', details.summary.transferredEventStatusCounts]] as const).map(([title, counts]) =>
          <Text key={title} style={styles.meta}>{title} · {selected.isFuture || selected.isOpenMonth ? 'заявки' : 'требуют решения'} {counts.draft} · подтверждённые {counts.confirmed} · прошедшие {counts.finished} · отменённые {counts.canceled}</Text>)}
        <SectionTitle>Работы месяца</SectionTitle>
        {details.events.map(item => <Button key={item._id} title={`${item.eventType || 'Работа'} · ${item.eventDate ? new Date(item.eventDate).toLocaleDateString('ru-RU') : ''}`} variant="secondary" onPress={() => {
          setOpen(false); router.push(`/events/${encodeURIComponent(item._id)}` as never)
        }} />)}
        {!details.events.length ? <Text style={styles.meta}>Нет работ за этот месяц.</Text> : null}
        <SectionTitle>Транзакции месяца</SectionTitle>
        {details.transactions.map(item => <Button key={`${item._id}:${item.eventId || ''}`} title={`${item.paymentMethod === 'obligation' ? (item.type === 'income' ? 'К получению' : 'К выплате') : item.type === 'income' ? 'Доход' : 'Расход'} · ${money(item.amount)}${item.date ? ` · ${new Date(item.date).toLocaleDateString('ru-RU')}` : ''}`} variant="secondary" onPress={() => {
          setOpen(false); router.push(`/finance/edit/${encodeURIComponent(item._id)}` as never)
        }} />)}
        {!details.transactions.length ? <Text style={styles.meta}>Нет транзакций за этот месяц.</Text> : null}
      </View>
    </QuickActionsSheet> : null}
  </Surface>
}
const createStyles = (p: Palette) => StyleSheet.create({
  legend: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  profit: { fontFamily: typography.fontFamily, color: p.notice.success.text, fontSize: 12 },
  left: { fontFamily: typography.fontFamily, color: p.generalText, fontSize: 12 },
  text: { fontFamily: typography.fontFamily, color: p.text, fontSize: 14 },
  meta: { fontFamily: typography.fontFamily, color: p.cardMuted, fontSize: 12 },
  period: { flexDirection: 'row', gap: 4 },
  periodText: { fontFamily: typography.fontFamily, fontSize: 14, fontWeight: '600', color: p.cardTitle, textAlign: 'center' },
  half: { flex: 1, minHeight: 48, borderRadius: 12, borderWidth: 1, borderColor: p.border, justifyContent: 'center' },
  expected: { fontFamily: typography.fontFamily, fontSize: 17, fontWeight: '600', color: p.generalText },
  plot: { flexDirection: 'row' },
  stripe: { position: 'absolute', width: 36, height: 2, left: -7, transform: [{ rotate: '-35deg' }], backgroundColor: p.surface, opacity: 0.6 },
  column: { flex: 1, minWidth: 0, alignItems: 'center', paddingVertical: 6, borderWidth: 1, borderColor: 'transparent', borderRadius: 8 },
  blank: { justifyContent: 'flex-end' },
  positive: { justifyContent: 'flex-end' }, zero: { width: '100%', height: 1, backgroundColor: p.border },
  selected: { borderColor: p.primary, backgroundColor: p.rowSelected }, details: { gap: 8 },
})
