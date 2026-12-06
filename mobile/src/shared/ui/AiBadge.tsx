import { StyleSheet, Text, View } from 'react-native'
import { useThemeStyles } from './ThemeProvider'
import { typography, type Palette } from './theme'

export const aiActionAccessibilityHint = 'Использует искусственный интеллект'

/** The action announces AI use. The badge itself does not add a focus target. */
export function AiBadge() {
  const styles = useThemeStyles(createStyles)
  return (
    <View testID="ai-badge" style={styles.badge} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Text style={styles.label}>ИИ</Text>
    </View>
  )
}

const createStyles = (palette: Palette) => StyleSheet.create({
  badge: {
    flexShrink: 0, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 6, paddingVertical: 2,
    borderWidth: 1, borderRadius: 6, borderColor: palette.aiBadge.border, backgroundColor: palette.aiBadge.background,
  },
  label: { fontFamily: typography.fontFamily, fontSize: 10, lineHeight: 12, fontWeight: '800', letterSpacing: 0.35, color: palette.aiBadge.text },
})
