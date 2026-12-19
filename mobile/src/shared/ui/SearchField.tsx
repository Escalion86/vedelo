import { useState } from 'react'
import { Pressable, StyleSheet, TextInput, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { useTheme } from './ThemeProvider'
import { radius, typography } from './theme'

type Props = { testID: string; label: string; placeholder: string; value: string; onChangeText: (value: string) => void }

export function SearchField({ testID, label, placeholder, value, onChangeText }: Props) {
  const [focused, setFocused] = useState(false)
  const { palette } = useTheme()
  return <View testID={`${testID}-field`} style={[styles.row, {
    backgroundColor: palette.surface, borderColor: focused ? palette.primary : palette.border,
  }]}>
    <MaterialCommunityIcons name="magnify" size={22} color={palette.cardMuted} />
    <TextInput testID={testID} accessibilityRole="search" accessibilityLabel={label} placeholder={placeholder}
      placeholderTextColor={palette.cardMuted} selectionColor={palette.primary}
      autoCorrect={false} returnKeyType="search" keyboardAppearance={palette.mode}
      value={value} onChangeText={onChangeText} underlineColorAndroid="transparent"
      style={[styles.input, { color: palette.text }]} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} />
    {value ? <Pressable accessibilityRole="button" accessibilityLabel="Очистить поиск" onPress={() => onChangeText('')}
      style={({ pressed }) => [styles.clear, pressed && { backgroundColor: palette.rowPressed }]}>
      <MaterialCommunityIcons name="close" size={20} color={palette.cardMuted} />
    </Pressable> : null}
  </View>
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, borderWidth: 2, borderRadius: radius.md, paddingLeft: 12 },
  input: { flex: 1, minWidth: 0, minHeight: 44, padding: 0, fontSize: 16, fontFamily: typography.fontFamily },
  clear: { width: 48, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: radius.md },
})
