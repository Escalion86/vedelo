import { useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { importantNoteText, IMPORTANT_NOTE_LIMIT } from '../../shared/domain/eventForm'
import { CompactField } from '../../shared/ui/components'
import { protectCardControl } from '../../shared/ui/SwipeCard'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { typography, type Palette } from '../../shared/ui/theme'

export function EventImportantNote({ value, onShow }: { value?: string; onShow?: () => void }) {
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const text = importantNoteText(value)
  if (!text) return null
  const pin = <MaterialCommunityIcons name="pin-outline" size={18} color={palette.selectionText} accessible={false} />
  if (onShow) {
    return <Pressable testID="event-important-preview" accessibilityRole="button"
      accessibilityLabel={`Важно: ${text}`} accessibilityHint="Открыть текст целиком"
      onTouchStart={protectCardControl} onPress={event => { event.stopPropagation(); onShow() }}
      style={({ pressed }) => [styles.accent, styles.preview, pressed && styles.pressed]}>
      {pin}
      <Text style={styles.previewText} numberOfLines={2} ellipsizeMode="tail">{text}</Text>
      <MaterialCommunityIcons name="chevron-right" size={18} color={palette.selectionText} accessible={false} />
    </Pressable>
  }
  return <View style={[styles.accent, styles.detail]} testID="event-important">
    <View style={styles.row}>{pin}<Text style={styles.title} accessibilityRole="header">Важно</Text></View>
    <Text selectable style={styles.body}>{text}</Text>
  </View>
}

export function ImportantNoteEditor({ value = '', onChange }: { value?: string; onChange: (value: string) => void }) {
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const [opened, setOpened] = useState(false)
  const pin = <MaterialCommunityIcons name="pin-outline" size={18} color={palette.selectionText} accessible={false} />
  if (!opened && !value) {
    return <Pressable accessibilityRole="button" accessibilityLabel="Добавить важное" onPress={() => setOpened(true)}
      style={({ pressed }) => [styles.add, styles.row, pressed && styles.pressed]}>
      {pin}<Text style={styles.title}>Добавить важное</Text>
    </Pressable>
  }
  return <View style={[styles.accent, styles.editor]}>
    <CompactField label="Важно" testID="event-important-input" value={value}
      onFocus={() => setOpened(true)} onChangeText={onChange} autoFocus={opened} multiline textAlignVertical="top"
      maxLength={IMPORTANT_NOTE_LIMIT} style={styles.field} />
    <View style={styles.row}>
      {pin}<Text style={styles.counter}>{value.length} / {IMPORTANT_NOTE_LIMIT}</Text>
      <Pressable accessibilityRole="button" accessibilityLabel={value ? 'Очистить важное' : 'Скрыть поле важного'}
        onPress={() => { if (value) onChange(''); setOpened(false) }}
        style={({ pressed }) => [styles.clear, pressed && styles.pressed]}>
        <Text style={styles.title}>{value ? 'Очистить' : 'Скрыть'}</Text>
      </Pressable>
    </View>
  </View>
}

const createStyles = (p: Palette) => StyleSheet.create({
  accent: { backgroundColor: p.rowSelected, borderRadius: 12, paddingHorizontal: 10 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  detail: { gap: 4, paddingVertical: 10 },
  preview: { minHeight: 44, marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6 },
  previewText: { flex: 1, fontFamily: typography.fontFamily, fontSize: 14, lineHeight: 19, color: p.text },
  body: { fontFamily: typography.fontFamily, fontSize: 16, lineHeight: 22, color: p.text },
  title: { fontFamily: typography.fontFamily, fontSize: 14, color: p.selectionText, fontWeight: '600' },
  add: { alignSelf: 'flex-start', paddingHorizontal: 10, minHeight: 44, borderRadius: 10 },
  editor: { paddingTop: 10, marginTop: 8 },
  field: { minHeight: 76, maxHeight: 168, paddingVertical: 8 },
  counter: { flex: 1, fontFamily: typography.fontFamily, fontSize: 13, color: p.selectionText },
  clear: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8, borderRadius: 10 },
  pressed: { backgroundColor: p.rowPressed },
})
