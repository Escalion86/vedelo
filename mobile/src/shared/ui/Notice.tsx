import { radius, spacing, surfaceElevation, surfaceShadow, typography } from './theme'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { Pressable, StyleSheet, Text, View, type ViewProps } from 'react-native'
import { useTheme, useThemeStyles } from './ThemeProvider'
import type { NoticeTone, Palette } from './theme'

const icons = {
  success: 'check', warning: 'alert-outline', danger: 'exclamation-thick',
  info: 'information-variant', neutral: 'information-variant',
} as const
const labels = { success: 'Успешно', warning: 'Предупреждение', danger: 'Ошибка', info: 'Информация', neutral: 'Примечание' }

export const Notice = ({ tone = 'info', message, style, onDismiss, ...props }: ViewProps & {
  tone?: NoticeTone
  message: string
  onDismiss?: () => void
}) => {
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const role = palette.notice[tone]
  const content = (
    <View
      accessible
      accessibilityRole={tone === 'danger' || tone === 'warning' ? 'alert' : 'text'}
      accessibilityLiveRegion="polite"
      accessibilityLabel={`${labels[tone]}: ${message}`}
      {...props}
      style={[styles.container, onDismiss ? styles.dismissible : { backgroundColor: role.background, borderColor: role.border }, style]}
    >
      <View style={[styles.icon, { backgroundColor: onDismiss ? role.background : role.text }, onDismiss && styles.toastIcon]}
        accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <MaterialCommunityIcons name={icons[tone]} size={onDismiss ? 19 : 16} color={onDismiss ? role.text : role.background} />
      </View>
      <Text style={[styles.text, onDismiss ? styles.toastText : { color: role.text }]}>{message}</Text>
    </View>
  )
  if (!onDismiss) return content
  // Keep the close button outside the TalkBack group announcing the result.
  return <View style={styles.row}>
    {content}
    <Pressable accessibilityRole="button" accessibilityLabel="Закрыть уведомление" onPress={onDismiss}
      style={({ pressed }) => [styles.close, pressed && styles.pressed]}>
      <MaterialCommunityIcons name="close" size={20} color={palette.cardMuted} />
    </Pressable>
  </View>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: radius.lg, borderWidth: 1, borderColor: palette.border,
    backgroundColor: palette.surface, ...surfaceShadow[palette.mode], elevation: surfaceElevation[palette.mode] },
  container: { flexDirection: 'row', alignItems: 'center', minHeight: 48, borderWidth: 1, borderRadius: radius.card,
    paddingVertical: spacing.sm, paddingHorizontal: spacing.md, gap: spacing.sm },
  dismissible: { flex: 1, borderWidth: 0, backgroundColor: palette.surface, paddingRight: 0, borderRadius: radius.lg },
  icon: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center', borderRadius: radius.pill },
  text: { fontFamily: typography.fontFamily, flex: 1, fontSize: 15, lineHeight: 21 },
  toastIcon: { width: 32, height: 32 },
  toastText: { color: palette.text, fontWeight: '500' },
  close: { width: 48, height: 48, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: palette.rowPressed },
})
