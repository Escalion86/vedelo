import { useCallback, useMemo, useRef, useState } from 'react'
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native'
import { router, useFocusEffect } from 'expo-router'
import { useQueryClient } from '@tanstack/react-query'
import type { Client, Event } from '../../shared/domain/types'
import type { TaskChange } from '../../shared/domain/taskActions'
import { useCachedEntities } from '../../shared/hooks/useCachedEntities'
import { useWorkItemTerminology } from '../../shared/hooks/useWorkItemTerminology'
import { Button, EmptyState, Notice, PageHeader, Screen } from '../../shared/ui/components'
import { useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { CompactAction } from '../attention/AttentionPresentation'
import { TaskCard } from '../attention/TaskCard'
import { performAttentionAction } from '../attention/actions'
import { getTaskSegment, type AttentionItem } from '../attention/selectors'
import { clientDisplayName } from '../events/clientSearch'
import { createWorkItemRoute } from '../events/createOptions'
import { PersonalCard } from './PersonalCard'
import { taskRows, type Origin, type TaskStatus, type TaskRow } from './selectors'
import { usePersonalItems } from './usePersonalItems'

export default function TasksScreen() {
  const personal = usePersonalItems()
  const events = useCachedEntities<Event>('events')
  const clients = useCachedEntities<Client>('clients')
  const terms = useWorkItemTerminology()
  const query = useQueryClient()
  const styles = useThemeStyles(createStyles)
  const [origin, setOrigin] = useState<Origin>('all')
  const [status, setStatus] = useState<TaskStatus>('all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const lock = useRef(false)
  useFocusEffect(useCallback(() => {
    void query.invalidateQueries({ queryKey: ['cached-entities'] })
  }, [query]))
  const rows = useMemo(() => taskRows(events.data || [], personal.data, origin, status), [events.data, personal.data, origin, status])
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
  const render = ({ item }: { item: TaskRow }) => {
    if (item.kind === 'personal') {
      const client = clientsById.get(item.item.clientId || '')
      return <PersonalCard item={item.item} client={client && clientDisplayName(client)} />
    }
    const closed = item.event.status === 'closed' || item.event.status === 'canceled'
    if (closed) return <Button title={'✓ ' + (item.task.title || 'Задача') + ' · ' + (item.event.eventType || terms.labelCapitalized)}
      variant="secondary" onPress={() => router.push(('/events/' + item.event._id) as never)} />
    return <TaskCard item={item} busy={busy} onAction={action} segment={getTaskSegment(item.task.date, new Date()) || 'today'} />
  }
  const refresh = async () => {
    setError('')
    try { await personal.refresh(); await Promise.all([events.refetch(), clients.refetch()]) }
    catch { setError('Не удалось обновить список. Показаны данные с телефона.') }
  }
  return <Screen scroll={false} contentStyle={styles.screen}>
    <PageHeader title="Задачи и события" count={rows.length} />
    {error ? <Notice tone="danger" message={error} /> : null}
    {events.isError || personal.isError ? <Notice tone="danger" message="Не удалось прочитать все записи. Потяните список вниз для обновления." /> : null}
    <FlatList data={rows} keyExtractor={row => row.key} renderItem={render} keyboardShouldPersistTaps="handled"
      refreshing={personal.isFetching || events.isFetching} onRefresh={() => void refresh()} contentContainerStyle={styles.content}
      ListHeaderComponent={<View style={styles.filters}>
        <View style={styles.row}>
          <CompactAction title="+ Задача" variant="primary" onPress={() => router.push(createWorkItemRoute('task'))} />
          <CompactAction title="+ Событие" onPress={() => router.push(createWorkItemRoute('event'))} />
        </View>
        <View style={styles.row}>
          {([['all', 'Все'], ['personal', 'Без привязки'], ['linked', 'По ' + terms.pluralDative]] as const).map(([id, title]) =>
            <Button key={id} title={title} variant={origin === id ? 'primary' : 'secondary'}
              accessibilityState={{ selected: origin === id }} onPress={() => setOrigin(id)} />)}
        </View>
        <View style={styles.row}>
          {([['all', 'Все статусы'], ['open', 'Открытые'], ['completed', 'Выполненные']] as const).map(([id, title]) =>
            <CompactAction key={id} title={title} variant={status === id ? 'primary' : 'secondary'} onPress={() => setStatus(id)} />)}
        </View>
        {personal.data.some(item => item.conflict) ? <Text style={styles.issue}>Есть изменения, которые нужно сверить. Откройте записи без привязки.</Text> : null}
      </View>}
      ListEmptyComponent={events.isPending || personal.isPending ? <ActivityIndicator /> :
        <EmptyState title="Задач и событий нет" description="Измените фильтры или добавьте запись." />} />
  </Screen>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  screen: { flex: 1, padding: 0, paddingBottom: 0, gap: 0 },
  content: { padding: spacing.md, gap: spacing.sm },
  filters: { gap: spacing.sm },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  issue: { fontFamily: typography.fontFamily, fontSize: 13, color: palette.notice.danger.text },
})
