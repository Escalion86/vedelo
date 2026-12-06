import type { PropsWithChildren, Ref } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { FieldHelp } from '../../shared/ui/FieldHelp'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'

export function CompactEventSection({ id, title, icon, summary, help, open, onToggle, ai, error, last, sectionRef, children }: PropsWithChildren<{
  id: string; title: string; icon: keyof typeof MaterialCommunityIcons.glyphMap; summary: string
  help?: string; open: boolean; onToggle: () => void; ai?: boolean; error?: string; last?: boolean
  sectionRef?: Ref<View>
}>) {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  return <View ref={sectionRef} collapsable={false} testID={`event-compact-${id}`} style={!last && styles.divider}>
    <View style={[styles.header, ai && styles.ai]}>
      <Pressable testID={`event-compact-${id}-toggle`} accessibilityRole="button" accessibilityLabel={title}
        accessibilityHint={[summary, ai ? 'Заполнено ИИ — проверьте' : ''].filter(Boolean).join('. ')}
        accessibilityState={{ expanded: open }} onPress={onToggle}
        style={({ pressed }) => [styles.toggle, pressed && styles.pressed]}>
        <MaterialCommunityIcons name={icon} color={palette.cardMuted} size={20} />
        <View style={[styles.labels, help && styles.labelsWithHelp]}>
          <Text style={styles.title}>{title}</Text>
          <Text style={styles.summary}>{summary}</Text>
          {ai ? <Text testID={`event-compact-${id}-ai`} style={styles.summary}>Заполнено ИИ — проверьте</Text> : null}
        </View>
        <MaterialCommunityIcons name={open ? 'chevron-down' : 'chevron-right'} color={palette.cardMuted} size={20} />
      </Pressable>
      {help ? <View pointerEvents="box-none" style={styles.help}><FieldHelp label={title} text={help} /></View> : null}
    </View>
    {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    {open ? <View style={styles.body}>{children}</View> : null}
  </View>
}
const createStyles = (p: Palette) => StyleSheet.create({
  divider: { borderBottomWidth: 1, borderBottomColor: p.border },
  header: { flexDirection: 'row', alignItems: 'center' },
  ai: { backgroundColor: p.rowSelected },
  toggle: { flex: 1, minWidth: 0, minHeight: 64, paddingHorizontal: spacing.sm, paddingVertical: spacing.md, gap: spacing.md, flexDirection: 'row', alignItems: 'center' },
  pressed: { backgroundColor: p.rowPressed },
  labels: { flex: 1, minWidth: 0, gap: spacing.xs },
  labelsWithHelp: { marginRight: 44 },
  help: { position: 'absolute', right: spacing.sm + 20, top: 0, bottom: 0, justifyContent: 'center' },
  title: { fontFamily: typography.fontFamily, color: p.text, fontSize: 15, fontWeight: '600' },
  summary: { fontFamily: typography.fontFamily, color: p.cardMuted, fontSize: 13 },
  body: { gap: spacing.md, paddingHorizontal: spacing.sm, paddingBottom: spacing.lg },
  error: { fontFamily: typography.fontFamily, color: p.notice.danger.text, fontSize: 14, paddingHorizontal: spacing.sm, marginBottom: spacing.sm },
})
