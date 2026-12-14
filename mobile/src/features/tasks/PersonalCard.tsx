import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { router } from 'expo-router'
import {
  movePersonalItem, personalDateInput, personalDateLabel, personalLabel, personalValues, type PersonalItem,
} from '../../shared/domain/personalItems'
import { Notice } from '../../shared/ui/components'
import { QuickActionsSheet } from '../../shared/ui/QuickContacts'
import { SingleDateCalendar } from '../../shared/ui/SingleDateCalendar'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { CompactAction } from '../attention/AttentionPresentation'
import { usePersonalMutation } from './usePersonalItems'

export const PersonalCard = ({ item, client }: { item: PersonalItem; client?: string }) => {
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const { commit, busy, error } = usePersonalMutation()
  const [day, setDay] = useState('')
  const done = item.status === 'completed'
  const at = item.startAt || item.remindAt
  const canEdit = !busy && !item.conflict
  const open = () => router.push({ pathname: '/tasks/[id]', params: { id: item._id } })
  return <View style={[styles.card, done && styles.done]} testID={'personal-card-' + item._id}>
    <View style={styles.row}>
      <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: done, disabled: !canEdit }}
        accessibilityLabel={(done ? 'Вернуть в работу ' : 'Выполнить ') + item.title}
        disabled={!canEdit} style={styles.target} onPress={() => void commit(item,
          () => ({ ...personalValues(item), status: done ? 'open' : 'completed' }))}>
        <MaterialCommunityIcons name={done ? 'check-circle' : 'circle-outline'} size={24}
          color={done ? palette.notice.success.text : palette.primary} />
      </Pressable>
      <Pressable style={styles.details} accessibilityRole="button" onPress={open}>
        <Text style={styles.label}>{personalLabel(item.kind)}{done ? ' · Выполнено' : ''}</Text>
        <Text style={styles.title}>{item.title}</Text>
        <Text style={styles.meta}>{personalDateLabel(item)}</Text>
        {item.remindAt && !done ? <Text style={styles.meta}>Напоминание · {personalDateInput(item.remindAt, item.timeZone)}</Text> : null}
        {client ? <Text style={styles.meta}>{client}</Text> : null}
        {item.description ? <Text numberOfLines={2} style={styles.meta}>{item.description}</Text> : null}
        {item.syncStatus === 'pending' ? <Text style={styles.meta}>Ожидает отправки</Text> : null}
        {item.conflict ? <Text style={styles.issue}>Откройте запись для сверки изменений</Text> : null}
      </Pressable>
      {!done && at && canEdit ? <Pressable accessibilityRole="button" accessibilityLabel={'Перенести ' + item.title}
        style={styles.target} onPress={() => setDay(personalDateInput(at, item.timeZone).slice(0, 10))}>
        <MaterialCommunityIcons name="calendar-arrow-right" size={22} color={palette.primary} />
      </Pressable> : null}
    </View>
    {error && !day ? <Notice tone="danger" message={error} /> : null}
    {day ? <QuickActionsSheet title="Перенести на другую дату" visible onClose={() => !busy && setDay('')}>
      <View style={styles.details}>
        <SingleDateCalendar value={day} onChange={setDay} disabled={busy} />
        <Text style={styles.meta}>Время сохранится. Напоминание сдвинется вместе с записью.</Text>
        {error ? <Notice tone="danger" message={error} /> : null}
        <CompactAction title="Перенести" variant="primary" loading={busy} onPress={async () => {
          if (await commit(item, () => movePersonalItem(item, day))) setDay('')
        }} />
        <CompactAction title="Отмена" disabled={busy} onPress={() => setDay('')} />
      </View>
    </QuickActionsSheet> : null}
  </View>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  card: { borderWidth: 1, borderColor: palette.border, backgroundColor: palette.attentionSurface.card, padding: spacing.sm, borderRadius: 12 },
  done: { borderColor: palette.notice.success.border, backgroundColor: palette.notice.success.background },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 4 },
  target: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  details: { flexGrow: 1, flexShrink: 1, minWidth: 0, gap: 5, paddingVertical: 4 },
  title: { fontFamily: typography.fontFamily, color: palette.cardTitle, fontSize: 15, fontWeight: '600' },
  label: { fontFamily: typography.fontFamily, color: palette.primary, fontSize: 12, fontWeight: '600' },
  meta: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 13 },
  issue: { fontFamily: typography.fontFamily, color: palette.notice.danger.text, fontSize: 13 },
})
