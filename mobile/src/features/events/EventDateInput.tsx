import { useState } from 'react'
import { Keyboard, Pressable, StyleSheet, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { Button, CompactField } from '../../shared/ui/components'
import { QuickActionsSheet } from '../../shared/ui/QuickContacts'
import { SingleDateCalendar } from '../../shared/ui/SingleDateCalendar'
import { localDay, parsePeriodDay } from '../../shared/ui/periodPickerDates'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { radius, spacing, type Palette } from '../../shared/ui/theme'

export function EventDateInput({ kind, value, referenceDate, onChange }: {
  kind: 'start' | 'end'; value: string; referenceDate?: string; onChange: (value: string) => void
}) {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const label = kind === 'start' ? 'Начало' : 'Окончание'
  const dateLabel = kind === 'start' ? 'начала' : 'окончания'
  const close = () => setSelectedDay(null)
  const open = () => {
    Keyboard.dismiss()
    const existingDay = parsePeriodDay(value.trim().slice(0, 10))
    const fallbackDay = parsePeriodDay(referenceDate?.trim().slice(0, 10) || '')
    setSelectedDay(localDay(existingDay || fallbackDay || new Date()))
  }
  const apply = () => {
    if (!selectedDay) return
    const time = value.trim().match(/^\d{4}-\d{2}-\d{2}[ T](.+)$/)?.[1]
    onChange(time ? `${selectedDay} ${time}` : selectedDay)
    close()
  }

  return <View style={styles.row}>
    <View style={styles.input}>
      <CompactField label={label} value={value} onChangeText={onChange} placeholder="ГГГГ-ММ-ДД ЧЧ:ММ" autoCorrect={false} />
    </View>
    <Pressable accessibilityRole="button" accessibilityLabel={`Выбрать дату ${dateLabel}`}
      accessibilityState={{ expanded: selectedDay !== null }} style={({ pressed }) => [styles.calendar, pressed && styles.pressed]} onPress={open}>
      <MaterialCommunityIcons name="calendar-month-outline" size={22} color={palette.text} />
    </Pressable>
    <QuickActionsSheet title={`Дата ${dateLabel}`} visible={selectedDay !== null} onClose={close}>
      {selectedDay ? <View style={styles.picker}>
        <SingleDateCalendar value={selectedDay} onChange={setSelectedDay} />
        <Button title="Выбрать дату" onPress={apply} />
      </View> : null}
    </QuickActionsSheet>
  </View>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm },
  input: { flex: 1, minWidth: 0 },
  calendar: { width: 44, height: 44, borderRadius: radius.md, borderWidth: 1, borderColor: palette.border,
    alignItems: 'center', justifyContent: 'center', backgroundColor: palette.toolbarBackground },
  pressed: { backgroundColor: palette.rowPressed },
  picker: { gap: spacing.md },
})
