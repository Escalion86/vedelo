import { typography } from '../../shared/ui/theme'
import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { useAuth } from '../../shared/auth/AuthProvider'
import { withStatisticsMethods } from './statisticsMethods'
import { api } from '../../shared/api/client'
import { Button, CompactField, EmptyState, FilterControl, Notice, SectionTitle, Surface } from '../../shared/ui/components'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import type { Palette } from '../../shared/ui/theme'
import { getFieldHelp } from '../../shared/domain/fieldHelp'
import { HelpLabel } from '../../shared/ui/FieldHelp'
import { useWorkItemTerminology } from '../../shared/hooks/useWorkItemTerminology'
import { calculateStatistics, categoryLabel, money, readStatistics, statisticsCsv, statisticsPath } from './statistics'
import { useSectionData } from './useSectionData'
import { MonthlyProfitChart } from './MonthlyProfitChart'
import { shareStatisticsCsv } from './exportCsv'
import { selectStatistics, statisticsYears } from './statisticsSelection'

const allFilters = { year: null, town: '', status: 'all' as const }
export function StatisticsSection() {
  const terms = useWorkItemTerminology()
  const { palette } = useTheme(); const styles = useThemeStyles(createStyles)
  const currentYear = new Date().getFullYear()
  const [chosenYear, setYear] = useState<number | null | undefined>(undefined)
  const [includeRequests, setIncludeRequests] = useState(false)
  const [town, setTown] = useState(''); const [townDraft, setTownDraft] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const query = JSON.stringify([chosenYear === undefined ? 'default' : chosenYear, town, includeRequests])
  const tenantId = useAuth().user?.tenantId
  const read = useCallback(async (signal: AbortSignal) => {
    const data = readStatistics(await api.get(statisticsPath(allFilters), { signal }), allFilters)
    return withStatisticsMethods(data, tenantId, () => api.get('/mobile/v1/transactions', { signal }))
  }, [tenantId])
  const session = useSectionData(query, read)
  const years = useMemo(() => session.data ? statisticsYears(session.data) : [], [session.data])
  const year = chosenYear === undefined ? (years.includes(currentYear) ? currentYear : years[0] ?? null) : chosenYear
  const selection = useMemo(() => session.data ? selectStatistics(session.data, { year, town, includeRequests }) : null, [session.data, year, town, includeRequests])
  const exportLock = useRef(false)
  const [exporting, setExporting] = useState(false)
  const [notice, setNotice] = useState<{ key: string; message: string } | null>(null)
  useFocusEffect(useCallback(() => { setExporting(exportLock.current); setNotice(null) }, [session.key]))
  const data = selection?.data
  const analytics = useMemo(() => data ? calculateStatistics(data, undefined, selection?.chartCountEvents) : null, [data, selection])
  const exportCsv = async () => {
    const epoch = session.token()
    if (!data || session.loading || session.error || exportLock.current || !session.current(epoch)) return
    exportLock.current = true; setExporting(true); setNotice(null)
    try { await shareStatisticsCsv(statisticsCsv(data, terms.labelCapitalized), () => session.current(epoch)) }
    catch { if (session.current(epoch)) setNotice({ key: session.key, message: 'Не удалось экспортировать CSV. Повторите попытку.' }) }
    finally { exportLock.current = false; if (session.current(session.token())) setExporting(false) }
  }
  // The native promise may outlive focus; the ref still blocks a second share.
  const busy = exporting && exportLock.current
  return <>
    <Surface variant="toolbar">
      <FilterControl title={`Фильтры: ${year || 'все годы'} · ${includeRequests ? 'с заявками' : 'без заявок'}${town ? ` · ${town}` : ''}`} expanded={filtersOpen} onPress={() => setFiltersOpen(!filtersOpen)} />
      {filtersOpen ? <>
        <Text style={styles.meta}>Период</Text><View style={styles.wrap}>{Array.from(new Set([currentYear, ...years])).map((value) => <FilterControl key={value} title={String(value)} selected={year === value} onPress={() => setYear(value)} />)}<FilterControl title="Все годы" selected={year === null} onPress={() => setYear(null)} /></View>
        <HelpLabel style={styles.meta} label="Заявки в статистике" help={getFieldHelp('statistics.includeRequests')} />
        <FilterControl title="Учитывать заявки" selected={includeRequests} onPress={() => setIncludeRequests(value => !value)} />
        <CompactField label="Город" value={townDraft} onChangeText={setTownDraft} placeholder="Все города" />
        <Button title="Применить город" variant="secondary" onPress={() => setTown(townDraft.trim())} />
        {town ? <Button title="Сбросить город" variant="secondary" onPress={() => { setTown(''); setTownDraft('') }} /> : null}
      </> : null}
    </Surface>
    {session.loading ? <ActivityIndicator accessibilityLabel="Загрузка статистики" color={palette.primary} /> : null}
    {session.error ? <Notice tone="danger" message={session.error} /> : null}
    {data && analytics ? <>
      {!data.events.length && !data.transactions.length ? <EmptyState title="За выбранный период данных нет" description="Выберите другой год, статус или город." /> : null}
      <Surface variant="kpi">
        <View style={styles.wrap}>
          <View style={styles.flex}>
            <Text style={styles.meta}>Финансовый результат</Text>
            <Text testID="statistics-net" style={styles.total}>{money(analytics.net)}</Text>
          </View>
          <HelpLabel style={styles.margin} label={`Маржа: ${analytics.margin.toFixed(1)}%`} help={getFieldHelp('statistics.profitMargin')} />
        </View>
        <Text style={styles.forecast}>Прогноз прибыли: {money(analytics.forecast)}</Text>
        <View style={styles.wrap}>
          <Text style={styles.income}>Доходы: {money(analytics.income)}</Text>
          <Text style={styles.expense}>Расходы: {money(analytics.expense)}</Text>
        </View>
      </Surface>

      <MonthlyProfitChart key={year ?? 'all'} months={analytics.months} data={data} finance={analytics.eventFinance} />
      <Surface variant="kpi">
        <Text style={styles.meta}>{terms.pluralCapitalized}: {data.events.length} · Транзакции: {analytics.transactionCount}</Text>
        <Text style={styles.text}>Остатки к оплате: {money(analytics.paymentLeft)}</Text>
        <Text style={styles.meta}>Налоги: {money(analytics.taxes)} · Комиссии: {money(analytics.commissions)}</Text>
        <Text style={styles.meta}>Получено по предстоящим {terms.pluralDative || terms.plural}</Text>
        <Text testID="statistics-received-upcoming" style={styles.income}>{money(analytics.depositPaid)}</Text>
        <Text style={styles.meta}>Оплата по договорам за вычетом возвратов. Чаевые, вознаграждения и обещанные платежи сюда не входят.</Text>
      </Surface>
      {analytics.topExpenses.length ? <Surface><SectionTitle>Основные расходы</SectionTitle>{analytics.topExpenses.map((item) => <View key={item.category} style={styles.row}><Text style={styles.grow}>{categoryLabel(item.category)}</Text><Text style={styles.text}>{money(item.amount)}</Text></View>)}</Surface> : null}
      {analytics.topEvents.length ? <Surface><SectionTitle>Самые прибыльные {terms.plural}</SectionTitle>{analytics.topEvents.map(({ event, profit }) => <Pressable key={event._id} accessibilityRole="button" accessibilityLabel={`Открыть: ${event.description || event.eventType || terms.label}`} style={styles.row} onPress={() => { if (/^[a-f\d]{24}$/i.test(event._id)) router.push(`/events/${event._id}` as never) }}><View style={styles.flex}><Text style={styles.text}>{event.description || event.eventType || terms.labelCapitalized}</Text><Text style={styles.meta}>{event.eventDate ? new Date(event.eventDate).toLocaleDateString('ru-RU') : 'Дата не указана'}</Text></View><Text style={profit >= 0 ? styles.income : styles.expense}>{money(profit)}</Text></Pressable>)}</Surface> : null}
      <Notice testID="statistics-obligations" tone="info" message={`Обязательства · получить ${money(analytics.promisedIncome)} · выплатить ${money(analytics.plannedExpense)}. В факт не входят. Обещанный платёж по договору уже учтён в остатке. Прогноз вычитает запланированные расходы.`} />
    </> : null}
    {notice?.key === session.key ? <Notice tone="danger" message={notice.message} /> : null}
    <Button title="Экспортировать CSV" onPress={exportCsv} loading={busy} disabled={!data || session.loading || Boolean(session.error)} />
    <Button title={session.error ? 'Повторить загрузку' : 'Обновить'} variant="secondary" onPress={session.load} loading={session.loading} disabled={busy} />
  </>
}
const createStyles = (p: Palette) => StyleSheet.create({
  margin: { fontFamily: typography.fontFamily, color: p.cardMuted, fontSize: 14, fontWeight: '600' },
  forecast: { fontFamily: typography.fontFamily, color: p.generalText, fontSize: 16, fontWeight: '600' },
  wrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, minHeight: 48, paddingVertical: 8, borderTopWidth: StyleSheet.hairlineWidth, borderColor: p.border }, flex: { flex: 1, minWidth: 100 }, grow: { fontFamily: typography.fontFamily, flex: 1, color: p.text, fontSize: 14 }, text: { fontFamily: typography.fontFamily, color: p.text, fontSize: 14, lineHeight: 20 }, meta: { fontFamily: typography.fontFamily, color: p.cardMuted, fontSize: 12, lineHeight: 18 }, total: { fontFamily: typography.fontFamily, color: p.text, fontSize: 28, fontWeight: '700' }, income: { fontFamily: typography.fontFamily, color: p.notice.success.text, fontSize: 14, fontWeight: '600' }, expense: { fontFamily: typography.fontFamily, color: p.notice.danger.text, fontSize: 14, fontWeight: '600' } })
