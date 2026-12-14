import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, AppState, FlatList, StyleSheet, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import type { Client, Event } from '../../shared/domain/types'
import type { TaskChange } from '../../shared/domain/taskActions'
import { useCachedEntities } from '../../shared/hooks/useCachedEntities'
import { useWorkItemTerminology } from '../../shared/hooks/useWorkItemTerminology'
import { Button, EmptyState, FilterOverlay, Notice, PageHeader, Screen } from '../../shared/ui/components'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { AttentionSection } from '../attention/AttentionPresentation'
import { TaskCard } from '../attention/TaskCard'
import { performAttentionAction } from '../attention/actions'
import { getTaskSegment, segmentLabels, type AttentionItem } from '../attention/selectors'
import { clientDisplayName } from '../events/clientSearch'
import { PersonalCard } from './PersonalCard'
import { taskListEntries, taskRows, type Origin, type TaskStatus, type TaskRow } from './selectors'
import { usePersonalItems } from './usePersonalItems'

export default function TasksScreen() {
  const personal = usePersonalItems()
  const events = useCachedEntities<Event>('events')
  const clients = useCachedEntities<Client>('clients')
  const terms = useWorkItemTerminology()
  const query = useQueryClient()
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const [now, setNow] = useState(() => new Date())
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [origin, setOrigin] = useState<Origin>('all')
  const [status, setStatus] = useState<TaskStatus>('all')
  const filtered = origin !== 'all' || status !== 'all'
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  useFocusEffect(useCallback(() => {
    const updateTime = () => setNow(new Date())
    updateTime()
    const timer = setInterval(updateTime, 60_000)
    const listener = AppState.addEventListener('change', state => { if (state === 'active') updateTime() })
    void query.invalidateQueries({ queryKey: ['cached-entities'] })
    return () => { clearInterval(timer); listener.remove() }
  }, [query]))
  const rows = useMemo(() => taskRows(events.data || [], personal.data, origin, status), [events.data, personal.data, origin, status])
  const entries = useMemo(() => taskListEntries(rows, now), [rows, now])
  const groupStyles = {
    overdue: { title: segmentLabels.overdue, tone: 'overdue', accent: palette.sectionAccent.overdue },
    today: { title: segmentLabels.today, tone: 'today', accent: palette.sectionAccent.today },
    tomorrow: { title: segmentLabels.tomorrow, tone: 'tomorrow', accent: palette.sectionAccent.tomorrow },
    later: { title: 'Позднее', tone: 'upcoming', accent: palette.primary },
    withoutDate: { title: 'Без даты', tone: 'neutral', accent: palette.status.neutral.border },
    completed: { title: 'Выполненные', tone: 'completed', accent: palette.notice.success.text },
  } as const
  const clientsById = useMemo(() => new Map(clients.data?.map(client => [client._id, client])), [clients.data])
  const action = async (item: AttentionItem, change: TaskChange) => {
    if (lock.current) return false
    lock.current = true
    setBusy(true)
    setError('')
    try {
      await performAttentionAction(item, change)
      await events.refetch()
      return true
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось сохранить задачу.')
      return false
    } finally {
      lock.current = false
      setBusy(false)
    }
  }
  const renderCard = (item: TaskRow) => {
    if (item.kind === 'personal') {
      const client = clientsById.get(item.item.clientId || '')
      return <PersonalCard item={item.item} client={client && clientDisplayName(client)} />
    }
    const closed = item.event.status === 'closed' || item.event.status === 'canceled'
    if (closed) return <Button title={'✓ ' + (item.task.title || 'Задача') + ' · ' + (item.event.eventType || terms.labelCapitalized)}
      variant="secondary" onPress={() => router.push(('/events/' + item.event._id) as never)} />
    return <TaskCard item={item} busy={busy} onAction={action} segment={getTaskSegment(item.task.date, now) || 'today'} />
  }
  const refresh = async () => {
    setError('')
    try { await personal.refresh(); await Promise.all([events.refetch(), clients.refetch()]) }
    catch { setError('Не удалось обновить список. Показаны данные с телефона.') }
  }
  return <Screen scroll={false} contentStyle={styles.screen}>
    <PageHeader title="Задачи и события" count={rows.length} />
    <View style={styles.toolbar}>
      <FilterOverlay testID="tasks-filters" title={filtered ? 'Фильтры · выбраны' : 'Фильтры'}
        visible={filtersOpen} selected={filtered} onOpen={() => setFiltersOpen(true)} onClose={() => setFiltersOpen(false)}
        options={[
          { value: 'reset', label: 'Сбросить фильтры' },
          { value: 'allOrigins', label: 'Все', selected: origin === 'all' },
          { value: 'personal', label: 'Без привязки', selected: origin === 'personal' },
          { value: 'linked', label: 'По ' + terms.pluralDative, selected: origin === 'linked' },
          { value: 'allStatuses', label: 'Все статусы', selected: status === 'all' },
          { value: 'open', label: 'Открытые', selected: status === 'open' },
          { value: 'completed', label: 'Выполненные', selected: status === 'completed' },
        ]}
        onSelect={value => {
          if (value === 'reset' || value === 'allOrigins') setOrigin('all')
          if (value === 'reset' || value === 'allStatuses') setStatus('all')
          if (value === 'personal' || value === 'linked') setOrigin(value)
          if (value === 'open' || value === 'completed') setStatus(value)
        }} />
    </View>
    {error ? <Notice tone="danger" message={error} /> : null}
    {events.isError || personal.isError ? <Notice tone="danger" message="Не удалось прочитать все записи. Потяните список вниз для обновления." /> : null}
    <FlatList data={entries} keyExtractor={item => item.row.key} keyboardShouldPersistTaps="handled"
      renderItem={({ item: { row, group, index, count } }) =>
        <AttentionSection id={group} {...groupStyles[group]} count={count} rowIndex={index}>
          {renderCard(row)}
        </AttentionSection>}
      refreshing={personal.isFetching || events.isFetching} onRefresh={() => void refresh()} contentContainerStyle={styles.content}
      ListHeaderComponent={personal.data.some(item => item.conflict)
        ? <Text style={styles.issue}>Есть изменения, которые нужно сверить. Откройте записи без привязки.</Text> : null}
      ListEmptyComponent={events.isPending || personal.isPending ? <ActivityIndicator /> :
        <EmptyState title="Задач и событий нет" description="Измените фильтры или добавьте запись." />} />
  </Screen>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  screen: { flex: 1, padding: 0, paddingBottom: 0, gap: 0 },
  content: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  toolbar: { paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center' },
  issue: { marginTop: spacing.sm, fontFamily: typography.fontFamily, fontSize: 13, color: palette.notice.danger.text },
})
