import { useRef, type ReactNode } from 'react'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import {
  AccessibilityInfo, findNodeHandle, Modal, Pressable, ScrollView, StyleSheet, Text,
  useWindowDimensions, View,
} from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Button, Notice, SectionTitle } from '../../shared/ui/components'
import { radius, spacing, typography, type Palette } from '../../shared/ui/theme'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import type { AppRelease } from './appUpdate'

type Props = {
  release: AppRelease
  actionLabel: string
  busy: boolean
  status?: ReactNode
  onUpdate: () => void
  onLater: () => void
  onRefresh?: () => void
}

const megabytes = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })

export const AppUpdateSheet = ({
  release, actionLabel, busy, status, onUpdate, onLater, onRefresh,
}: Props) => {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const { height, fontScale } = useWindowDimensions()
  const insets = useSafeAreaInsets()
  const heading = useRef<Text>(null)
  const mandatory = release.mandatory === true
  const notes = release.releaseNotes?.trim()
  const maxHeight = height - insets.top - spacing.lg
  // На низком экране или с крупным шрифтом прокручиваются и кнопки.
  const scrollActions = maxHeight - insets.bottom < 500 * fontScale
  const dismiss = () => {
    if (!mandatory) onLater()
  }
  const focusHeading = () => {
    if (!heading.current) return
    const handle = findNodeHandle(heading.current)
    if (handle != null) AccessibilityInfo.setAccessibilityFocus(handle)
  }
  const actions = (
    <View style={[styles.actions, { paddingBottom: spacing.lg + insets.bottom }]}>
      {status}
      <Button title={actionLabel} loading={busy} onPress={onUpdate} />
      {mandatory ? (
        onRefresh ? <Button title="Проверить ещё раз" variant="secondary" disabled={busy} onPress={onRefresh} /> : null
      ) : <Button title="Напомнить позже" variant="secondary" onPress={onLater} />}
    </View>
  )

  return (
    <Modal visible transparent statusBarTranslucent navigationBarTranslucent animationType="fade"
      testID="app-update-modal" onRequestClose={dismiss} onShow={focusHeading}>
      <View style={[styles.overlay, { paddingLeft: insets.left, paddingRight: insets.right }]}>
        <Pressable testID="app-update-backdrop" accessible={false} importantForAccessibility="no"
          style={StyleSheet.absoluteFill} onPress={dismiss} />
        <View accessibilityViewIsModal testID="app-update-sheet" style={[styles.sheet, { maxHeight }]}>
          <ScrollView style={styles.scroll} keyboardShouldPersistTaps="handled">
            <View style={styles.content}>
              <View style={styles.header}>
                <MaterialCommunityIcons name="update" color={palette.generalText} size={32}
                  accessible={false} importantForAccessibility="no" />
                <View style={styles.heading}>
                  <Text ref={heading} accessibilityRole="header" style={styles.title}>
                    {mandatory ? 'Требуется обновление Ведело' : 'Доступно обновление Ведело'}
                  </Text>
                  <Text style={styles.version}>
                    Версия {release.versionName}{release.sizeBytes ? ` · ${megabytes.format(release.sizeBytes / 1_000_000)} МБ` : ''}
                  </Text>
                </View>
              </View>
              {mandatory ? <Notice tone="warning" message="Чтобы продолжить работу, установите новую версию." /> : null}
              {notes ? (
                <View style={styles.changes}>
                  <SectionTitle>Что нового</SectionTitle>
                  <Text style={styles.notes}>{notes}</Text>
                </View>
              ) : null}
            </View>
            {scrollActions ? actions : null}
          </ScrollView>
          {scrollActions ? null : actions}
        </View>
      </View>
    </Modal>
  )
}

const createStyles = (palette: Palette) => StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end', alignItems: 'center', backgroundColor: palette.overlayBackdrop },
  sheet: { width: '100%', maxWidth: 520, backgroundColor: palette.surface,
    borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, overflow: 'hidden' },
  scroll: { flexShrink: 1 },
  content: { padding: spacing.lg, paddingTop: spacing.xl, gap: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  heading: { flex: 1, gap: spacing.xs },
  title: { fontFamily: typography.fontFamily, fontSize: 20, fontWeight: '700', color: palette.text },
  version: { fontFamily: typography.fontFamily, fontSize: 14, color: palette.generalText },
  changes: { gap: spacing.sm },
  notes: { fontFamily: typography.fontFamily, fontSize: 16, lineHeight: 23, color: palette.text },
  actions: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm, gap: spacing.sm },
})
