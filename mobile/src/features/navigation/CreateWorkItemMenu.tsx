import { useWorkItemTerminology } from '../../shared/hooks/useWorkItemTerminology'
import { Text, StyleSheet, View } from 'react-native'
import { useAiDraftAccess } from '../events/useAiDraftAccess'
import type { CreateWorkItemChoice } from '../events/createOptions'
import { useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { MenuRow } from './MenuRow'

export function CreateWorkItemMenu({ onSelect }: { onSelect: (choice: CreateWorkItemChoice) => void }) {
  const terms = useWorkItemTerminology()
  const access = useAiDraftAccess()
  const styles = useThemeStyles(createStyles)
  return <>
    <View testID="create-work-group">
      <Text accessibilityRole="header" style={styles.heading}>Заявка или {terms.label}</Text>
      <MenuRow title="Форма" icon="file-document-edit-outline" onPress={() => onSelect('draft')} />
      {access.allowAi ? <>
        <MenuRow title="Создать/Ред. голосом" icon="microphone-outline" usesAi disabled={!access.online} onPress={() => onSelect('voice')} />
        <MenuRow title="Из фотографии" icon="camera-outline" usesAi disabled={!access.online} onPress={() => onSelect('photo')} />
        <MenuRow title="Создать/Ред. свободным текстом" icon="text-box-edit-outline" usesAi disabled={!access.online} onPress={() => onSelect('text')} />
        {!access.online ? <Text style={styles.hint}>Для ИИ нужен интернет. Ручное создание доступно.</Text> : null}
      </> : null}
      {access.loading ? <Text style={styles.hint}>Проверяем доступ к ИИ…</Text> : null}
      {access.error ? <Text style={styles.hint}>{access.error}</Text> : null}
    </View>
    <View testID="create-personal-group" style={styles.personal}>
      <Text accessibilityRole="header" style={styles.heading}>Задачи и события</Text>
      <MenuRow title="Задачи" icon="checkbox-marked-circle-outline" onPress={() => onSelect('task')} />
      <MenuRow title="События" icon="calendar-plus" onPress={() => onSelect('event')} />
    </View>
  </>
}
const createStyles = (palette: Palette) => StyleSheet.create({
  personal: { marginTop: spacing.sm, paddingTop: spacing.xs, borderTopWidth: 1, borderTopColor: palette.border },
  heading: {
    fontFamily: typography.fontFamily, color: palette.cardTitle, fontSize: 14, fontWeight: typography.nativePageTitleWeight,
    paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.xs,
  },
  hint: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 12, lineHeight: 18, paddingHorizontal: spacing.md, paddingVertical: spacing.xs },
})
