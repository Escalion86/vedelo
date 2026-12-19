import { useCallback, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import type { Client, Service, Transaction } from '../../src/shared/domain/types'
import { groupTransactionsByEvent } from '../../src/shared/domain/transactionAllocations'
import { useCachedEntities } from '../../src/shared/hooks/useCachedEntities'
import { Button, EmptyState, ErrorNotice, Screen } from '../../src/shared/ui/components'
import { useTheme, useThemeStyles } from '../../src/shared/ui/ThemeProvider'
import { type Palette } from '../../src/shared/ui/theme'
import { EventCalendar } from '../../src/features/events/EventCalendar'
import { PersonalCard } from '../../src/features/tasks/PersonalCard'
import { usePersonalItems } from '../../src/features/tasks/usePersonalItems'
import { personalCalendar } from '../../src/features/tasks/selectors'
import { SearchField } from '../../src/shared/ui/SearchField'
import { clientDisplayName, clientMatchesQuery } from '../../src/features/events/clientSearch'
import { MobileEventCard } from '../../src/features/events/MobileEventCard'
import { useProposalOverview } from '../../src/features/proposals/statusHooks'
import { EventFilters } from '../../src/features/events/EventFilters'
import { applyPastPreset, defaultEventFilters, eventInScope, selectEvents,
  type EventFiltersState, type EventsListScope, type ListEvent } from '../../src/features/events/filters'
import {
  buildEventCalendarOccurrences, buildWidgetCalendarOccurrences, countOccurrencesByDate,
  parseCalendarDateKey, startOfMonth, toDateKey, type EventCalendarOccurrence,
} from '../../src/features/events/calendar'
import { useWorkItemTerminology } from '../../src/shared/hooks/useWorkItemTerminology'
import { useEventsScope } from '../../src/features/navigation/EventsScope'

import { ListHeader } from '../../src/shared/ui/ListHeader'
import { useAuth } from '../../src/shared/auth/AuthProvider'

type ViewMode = 'list' | 'calendar' | 'widgetCalendar'
type EventRow = { key: string; event: ListEvent; occurrence?: EventCalendarOccurrence }
  | ReturnType<typeof personalCalendar>['rows'][number]
export default function EventsScreen() {
  const { calendarDate, scope: routeScope } = useLocalSearchParams<{ calendarDate?: string; scope?: string }>()
  const proposalStatuses = useProposalOverview('statuses')
  const { user } = useAuth()
  const terminology = useWorkItemTerminology()
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const { filter, selection, selectScope, unclosedOnly } = useEventsScope()
  const scope: EventsListScope = filter === 'past' ? 'past' : 'upcoming'
  const [search, setSearch] = useState('')
  const [viewMode, setViewMode] = useState<ViewMode>('list')
  const widgetCalendar = viewMode === 'widgetCalendar'
  const activePane = widgetCalendar ? 'calendar' : viewMode
  const [filters, setFilters] = useState<Record<EventsListScope, EventFiltersState>>(() => ({
    upcoming: defaultEventFilters('upcoming'), past: defaultEventFilters('past'),
  }))
  useEffect(() => {
    if (routeScope !== 'upcoming' || calendarDate !== undefined) return
    setSearch('')
    selectScope('upcoming')
    setViewMode('list')
    setFilters((current) => ({ ...current, upcoming: defaultEventFilters('upcoming') }))
    router.setParams({ scope: undefined })
  }, [calendarDate, routeScope, selectScope])
  useEffect(() => {
    if (selection > 0) {
      setSearch('')
      setViewMode('list')
      setFilters((current) => {
        // The Important shortcut must show the complete count, even after a city filter.
        if (unclosedOnly) return { ...current, past: applyPastPreset(defaultEventFilters('past'), 'unclosed') }
        return current.past.preset === 'unclosed'
          ? { ...current, past: applyPastPreset(current.past, '') } : current
      })
    }
  }, [selection, unclosedOnly])
  const [now, setNow] = useState(() => new Date())
  useFocusEffect(useCallback(() => {
    setNow(new Date())
    const timer = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(timer)
  }, []))
  const [month, setMonth] = useState(() => startOfMonth(new Date()))
  const [selectedDateKey, setSelectedDateKey] = useState(() => toDateKey(new Date()) as string)
  useEffect(() => {
    if (typeof calendarDate !== 'string') return
    const date = parseCalendarDateKey(calendarDate)
    if (!date) return
    setViewMode('widgetCalendar')
    setMonth(startOfMonth(date))
    setSelectedDateKey(calendarDate)
    router.setParams({ calendarDate: undefined })
  }, [calendarDate])
  const query = useCachedEntities<ListEvent>('events')
  const personal = usePersonalItems()
  const clientsQuery = useCachedEntities<Client>('clients')
  const servicesQuery = useCachedEntities<Service>('services')
  const transactionsQuery = useCachedEntities<Transaction>('transactions')
  const currentFilters = filters[scope]
  const matchingScope = useMemo(() => selectEvents(query.data || [], scope, currentFilters, now), [query.data, scope, currentFilters, now])
  const scopeEvents = useMemo(() => (query.data || []).filter((event) => eventInScope(event, scope, now)), [query.data, scope, now])
  const towns = useMemo(() => Array.from(new Set(scopeEvents.map((event) => event.address?.town?.trim()).filter((town): town is string => Boolean(town))))
    .sort((a, b) => a.localeCompare(b, 'ru')), [scopeEvents])
  const clientsById = useMemo(() => new Map((clientsQuery.data || []).map((client) => [client._id, client])), [clientsQuery.data])
  const servicesById = useMemo(() => new Map((servicesQuery.data || []).map((service) => [service._id, service])), [servicesQuery.data])
  const events = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('ru')
    if (!term || widgetCalendar) return matchingScope
    return matchingScope.filter(event => {
      const match = (id?: string | null) => {
        const client = id && clientsById.get(id)
        return !!client && clientMatchesQuery(client, term)
      }
      return match(event.clientId) || event.otherContacts?.some(item => match(item.clientId)) ||
        [event.eventType, event.address?.town, event.address?.street, ...(event.servicesIds || []).map(id => servicesById.get(id)?.title)]
          .some(label => label?.toLocaleLowerCase('ru').includes(term))
    })
  }, [search, matchingScope, clientsById, servicesById, widgetCalendar])
  const transactionsByEvent = useMemo(() => groupTransactionsByEvent(transactionsQuery.data || []), [transactionsQuery.data])
  const occurrences = useMemo(() => widgetCalendar
    ? buildWidgetCalendarOccurrences(query.data || [])
    : buildEventCalendarOccurrences(events), [events, query.data, widgetCalendar])
  const personalDays = useMemo(() => personalCalendar(personal.data, month, selectedDateKey), [personal.data, month, selectedDateKey])
  const occurrenceCounts = useMemo(() => {
    const counts = countOccurrencesByDate(occurrences)
    for (const [day, count] of Object.entries(personalDays.counts)) counts[day] = (counts[day] || 0) + count
    return counts
  }, [occurrences, personalDays])
  const listRows = useMemo<EventRow[]>(() => events.map((event) => ({ key: `event:${event._id}`, event })), [events])
  const calendarRows = useMemo<EventRow[]>(() => {
    const rows: EventRow[] = occurrences.filter((item) => item.dateKey === selectedDateKey)
      .map((occurrence) => ({ key: occurrence.key, event: occurrence.event, occurrence }))
    const time = (row: EventRow) => Date.parse(('item' in row ? row.item.startAt : row.occurrence?.date) || '')
    return [...rows, ...personalDays.rows].sort((a, b) => time(a) - time(b))
  }, [occurrences, selectedDateKey, personalDays])
  const selectedDate = useMemo(() => {
    const [year, monthValue, day] = selectedDateKey.split('-').map(Number)
    return new Date(year, monthValue - 1, day)
  }, [selectedDateKey])
  const reset = () => { setSearch(''); setFilters((current) => ({ ...current, [scope]: defaultEventFilters(scope) })) }
  const relatedError = clientsQuery.isError || servicesQuery.isError || transactionsQuery.isError || personal.isError
  const retryRelated = () => void Promise.all([clientsQuery.refetch(), servicesQuery.refetch(), transactionsQuery.refetch(), personal.refetch()])
  const refresh = async () => {
    await query.refresh()
    await Promise.all([clientsQuery.refetch(), servicesQuery.refetch(), transactionsQuery.refetch(), personal.refetch()])
  }
  const showList = () => setViewMode('list')
  const empty = (calendar: boolean) => {
    if (query.isError) return null
    if (query.isPending) return <ActivityIndicator accessibilityLabel="Загрузка работ" color={palette.primary} />
    if (calendar && widgetCalendar) return <EmptyState title="На эту дату записей нет" description="Выберите другой день или вернитесь к списку."
      action={{ title: 'Показать список', onPress: showList }} />
    if (!events.length && currentFilters.preset === 'unclosed') return <EmptyState title="Незакрытых работ не найдено"
      description="Сбросьте фильтр, чтобы увидеть остальные прошедшие записи." action={{ title: 'Сбросить фильтр', onPress: reset }} />
    if (scopeEvents.length && !events.length) return <EmptyState title="Ничего не найдено"
      description="Измените фильтры, чтобы увидеть остальные записи." action={{ title: 'Сбросить фильтры', onPress: reset }} />
    if (calendar && (events.length || personal.data.length)) return <EmptyState title="На эту дату записей нет" description="Выберите другой день или вернитесь к списку, включая записи без даты."
      action={{ title: 'Показать список', onPress: () => setViewMode('list') }} />
    return <EmptyState title={scope === 'past' ? 'Прошедших пока нет' : 'Здесь пока пусто'}
      description={scope === 'past' ? 'Здесь появятся записи после даты окончания.' : 'Создайте заявку — изменения сохранятся даже без сети.'}
      action={scope === 'past' ? undefined : { title: 'Создать заявку', onPress: () => router.push('/events/edit/new' as never) }} />
  }
  const renderRow = ({ item }: { item: EventRow }) => {
    if ('item' in item) {
      const client = clientsById.get(item.item.clientId || '')
      return <PersonalCard item={item.item} client={client && clientDisplayName(client)} />
    }
    return <MobileEventCard event={item.event} defaultTown={terminology.settings?.defaultTown}
    proposalStatus={proposalStatuses.data?.[item.event._id]}
    client={item.event.clientId ? clientsById.get(item.event.clientId) : undefined} clientsById={clientsById}
    services={(item.event.servicesIds || []).map((id) => servicesById.get(id)).filter((service): service is Service => Boolean(service))}
    transactions={transactionsByEvent.get(item.event._id) || []} occurrence={item.occurrence}
    loading={clientsQuery.isPending || servicesQuery.isPending || transactionsQuery.isPending}
    testID={`event-row-${item.key}`} onPress={() => router.push(`/events/${item.event._id}` as never)} />
  }
  return (
    <Screen scroll={false} contentStyle={styles.screen}>
      <ListHeader title={widgetCalendar ? 'Календарь' : `${scope === 'past' ? 'Прошедшие' : 'Предстоящие'} ${terminology.plural}`}
      count={activePane === 'calendar' ? calendarRows.length : events.length} user={user} />
      {!widgetCalendar ? <View style={styles.heading}>
        <SearchField label={`Поиск ${terminology.pluralGenitive}`} placeholder="Клиент, телефон или услуга"
          testID="events-search" value={search} onChangeText={setSearch} />
      </View> : null}
      <View style={[styles.toolbar, widgetCalendar && styles.widgetToolbar]}>
        {!widgetCalendar ? <EventFilters scope={scope} value={currentFilters} towns={towns}
          onChange={(value) => setFilters((current) => ({ ...current, [scope]: value }))} /> : null}
        <Pressable testID={`events-view-${activePane === 'list' ? 'calendar' : 'list'}`} accessibilityRole="button"
          accessibilityLabel={activePane === 'list' ? 'Показать календарь' : 'Показать список'}
          style={({ pressed }) => [styles.viewButton, pressed && styles.pressed]}
          onPress={activePane === 'calendar' ? showList : () => setViewMode('calendar')}>
          <MaterialCommunityIcons name={activePane === 'list' ? 'calendar-month-outline' : 'format-list-bulleted'} size={22} color={palette.text} />
        </Pressable>
      </View>
      {query.isError ? <View style={styles.heading}><ErrorNotice message="Не удалось прочитать список работ" /><Button title="Повторить чтение" onPress={() => void query.refetch()} /></View> : null}
      {relatedError ? <View style={styles.heading}><ErrorNotice message="Часть сведений о клиентах, услугах или оплатах недоступна" /><Button title="Повторить загрузку сведений" onPress={retryRelated} /></View> : null}
      <View style={styles.lists}>
        {(['list', 'calendar'] as const).map((mode) => <View key={mode} testID={`events-${mode}-pane`}
          pointerEvents={activePane === mode ? 'auto' : 'none'} accessibilityElementsHidden={activePane !== mode}
          importantForAccessibility={activePane === mode ? 'auto' : 'no-hide-descendants'}
          style={[StyleSheet.absoluteFill, activePane !== mode && styles.hidden]}>
          <FlatList testID={`events-${mode}-rows`} data={mode === 'list' ? listRows : calendarRows}
            keyExtractor={(item) => item.key} renderItem={renderRow} removeClippedSubviews={false}
            refreshing={query.isFetching} onRefresh={refresh} showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.list}
            ListHeaderComponent={mode === 'calendar' ? <View style={styles.calendarHeader}>
              <EventCalendar month={month} selectedDateKey={selectedDateKey} counts={occurrenceCounts}
                undatedCount={widgetCalendar ? 0 : events.filter((event) => !event.eventDate && !event.dateEnd).length} onMonthChange={setMonth}
                onSelectDate={(date) => setSelectedDateKey(toDateKey(date) as string)} />
              <Text style={styles.selectedDate}>{selectedDate.toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' })}</Text>
            </View> : null}
            ListEmptyComponent={empty(mode === 'calendar')} />
        </View>)}
      </View>
    </Screen>
  )
}
const createStyles = (palette: Palette) => StyleSheet.create({
  screen: { paddingHorizontal: 0, paddingTop: 0, paddingBottom: 0, gap: 8 },
  heading: { paddingHorizontal: 16 }, toolbar: { paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  widgetToolbar: { justifyContent: 'flex-end' },
  viewButton: { width: 48, height: 48, borderRadius: 12, borderWidth: 1, borderColor: palette.border, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: palette.rowPressed }, lists: { flex: 1, minHeight: 0 }, hidden: { opacity: 0, zIndex: -1 },
  list: { flexGrow: 1, paddingBottom: 24 }, calendarHeader: { paddingHorizontal: 8, gap: 12, marginBottom: 8 },
  selectedDate: { color: palette.text, fontSize: 16, fontWeight: '700', textTransform: 'capitalize' },
})
