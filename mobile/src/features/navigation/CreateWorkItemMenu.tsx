import { useWorkItemTerminology } from '../../shared/hooks/useWorkItemTerminology'
import { Text, StyleSheet } from 'react-native'
import { useAiDraftAccess } from '../events/useAiDraftAccess'
import type { CreateWorkItemChoice } from '../events/createOptions'
import { useThemeStyles } from '../../shared/ui/ThemeProvider'
import type { Palette } from '../../shared/ui/theme'
import { MenuRow } from './MenuRow'

export function CreateWorkItemMenu({ onSelect }: { onSelect: (choice: CreateWorkItemChoice) => void }) {
  const terms = useWorkItemTerminology()
  const access = useAiDraftAccess()
  const styles = useThemeStyles(createStyles)
  return <>
    <Text accessibilityRole="header" style={styles.heading}>Создать / редактировать {terms.accusative}</Text>
    <MenuRow title="Форма" icon="file-document-edit-outline" onPress={() => onSelect('draft')} />
    {access.allowAi ? <>
      <MenuRow title="Создать/Ред. голосом" icon="microphone-outline" usesAi disabled={!access.online} onPress={() => onSelect('voice')} />
      <MenuRow title="Из фотографии" icon="camera-outline" usesAi disabled={!access.online} onPress={() => onSelect('photo')} />
      <MenuRow title="Создать/Ред. свободным текстом" icon="text-box-edit-outline" usesAi disabled={!access.online} onPress={() => onSelect('text')} />
      {!access.online ? <Text style={styles.hint}>Для ИИ нужен интернет. Ручное создание доступно.</Text> : null}
    </> : null}
    {access.loading ? <Text style={styles.hint}>Проверяем доступ к ИИ…</Text> : null}
    {access.error ? <Text style={styles.hint}>{access.error}</Text> : null}
  </>
}
const createStyles = (palette: Palette) => StyleSheet.create({
  heading: { color: palette.cardTitle, fontSize: 14, fontWeight: '600', padding: 12 },
  hint: { color: palette.cardMuted, fontSize: 12, lineHeight: 18, padding: 12 },
})
