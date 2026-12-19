import { useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { SearchField } from '../../shared/ui/SearchField'
import { QuickActionsSheet } from '../../shared/ui/QuickContacts'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import type { Palette } from '../../shared/ui/theme'
import { HelpLabel } from '../../shared/ui/FieldHelp'
export type PickerOption = { id: string; group?: string; title: string; meta?: string; search?: string }
export function FinanceRelationPicker({ label, help, value, options, onChange, disabled = false, testID }: { label: string; help?: string; value: string; options: PickerOption[]; onChange: (id: string) => void; disabled?: boolean; testID: string }) {
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const [visible, setVisible] = useState(false)
  const [limit, setLimit] = useState(40)
  const [search, setSearch] = useState('')
  const selected = options.find((item) => item.id === value)
  const matches = useMemo(() => {
    const query = search.trim().toLowerCase(), digits = query.replace(/\D/g, '')
    return options.filter((item) => !query || `${item.title} ${item.meta || ''} ${item.search || ''}`.toLowerCase().includes(query) || Boolean(digits && item.search?.replace(/\D/g, '').includes(digits)))
  }, [options, search])
  const choose = (id: string) => { onChange(id); setVisible(false) }
  return <View>
    <HelpLabel label={label} help={help} style={styles.label} />
    <View style={styles.row}>
      <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={`Выбрать: ${label}`} accessibilityState={{ disabled, expanded: visible }} disabled={disabled} style={[styles.field, disabled && styles.disabled]} onPress={() => { setSearch(''); setLimit(40); setVisible(true) }}>
        <View style={styles.grow}><Text style={styles.text}>{selected?.title || (value ? 'Связанная запись недоступна' : 'Не выбран')}</Text>{selected?.meta ? <Text style={styles.meta}>{selected.meta}</Text> : null}</View>
        <MaterialCommunityIcons name="chevron-down" size={20} color={palette.cardMuted} />
      </Pressable>
      {value ? <Pressable accessibilityRole="button" accessibilityLabel={`Очистить: ${label}`} disabled={disabled} style={styles.clear} onPress={() => choose('')}><MaterialCommunityIcons name="close" size={20} color={palette.cardMuted} /></Pressable> : null}
    </View>
    <QuickActionsSheet title={label} visible={visible && !disabled} onClose={() => setVisible(false)}>
      <SearchField testID={`${testID}-search`} label={`Поиск: ${label}`} placeholder="Поиск" value={search} onChangeText={text => { setSearch(text); setLimit(40) }} />
      <Pressable accessibilityRole="button" style={styles.option} onPress={() => choose('')}><Text style={styles.text}>Не выбран</Text></Pressable>
      {matches.slice(0, limit).map((item, index) => <View key={item.id}>
        {item.group && matches[index - 1]?.group !== item.group ? <Text style={styles.group} accessibilityRole="header">{item.group}</Text> : null}
        <Pressable testID={`${testID}-option-${item.id}`} accessibilityRole="button" accessibilityState={{ selected: item.id === value }} style={[styles.option, item.id === value && styles.selected]} onPress={() => choose(item.id)}><Text style={styles.text}>{item.title}</Text>{item.meta ? <Text style={styles.meta}>{item.meta}</Text> : null}</Pressable>
      </View>)}
      {!matches.length ? <Text style={styles.meta}>Ничего не найдено</Text> : null}
      {matches.length > limit ? <Pressable accessibilityRole="button" onPress={() => setLimit(limit + 40)} style={styles.option}>
        <Text style={styles.group}>Показать ещё ({matches.length - limit})</Text>
      </Pressable> : null}
    </QuickActionsSheet>
  </View>
}
const createStyles = (palette: Palette) => StyleSheet.create({
  label: { color: palette.cardMeta, fontSize: 13, marginBottom: 6 }, row: { flexDirection: 'row', gap: 8 }, grow: { flex: 1, minWidth: 0 },
  group: { color: palette.selectionText, fontSize: 14, fontWeight: '600', paddingVertical: 8 },
  selected: { backgroundColor: palette.rowSelected },
  field: { flex: 1, minHeight: 48, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderRadius: 12, borderColor: palette.border, paddingHorizontal: 12, gap: 8, backgroundColor: palette.surface },
  text: { color: palette.text, fontSize: 14 }, meta: { color: palette.cardMuted, fontSize: 12 }, option: { minHeight: 48, padding: 10, gap: 4, borderBottomWidth: 1, borderColor: palette.border }, clear: { width: 40, justifyContent: 'center', alignItems: 'center' }, disabled: { opacity: 0.65 },
})
