import { StyleSheet } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import type { Event } from '../../shared/domain/types'
import type { resolveMobileWorkItemTerminology } from '../../shared/domain/workItemTerminology'
import { Notice } from '../../shared/ui/Notice'
import { spacing } from '../../shared/ui/theme'
import type { useEventSaveFeedback } from './eventSaveFeedback'

export const eventSyncMessages = ({ event, feedback, online, terms }: {
  event: Event
  feedback: ReturnType<typeof useEventSaveFeedback>
  online: boolean
  terms: ReturnType<typeof resolveMobileWorkItemTerminology>
}) => {
  const states = [event.syncStatus, feedback.status]
  if (states.includes('conflict')) return { notice: <Notice tone="warning" message="Есть конфликт изменений. Откройте синхронизацию в меню." /> }
  if (states.includes('failed')) return { notice: <Notice tone="warning" message="Ошибка синхронизации. Проверьте очередь в меню." /> }

  const local = event._id.startsWith('local-')
  if (feedback.visible) {
    const synced = !local && feedback.status === 'synced' && !states.includes('pending') && !states.includes('syncing')
    const saved = terms.mode === 'orders' ? 'сохранён' : 'сохранено'
    const result = synced ? (terms.mode === 'orders' ? 'и синхронизирован' : 'и синхронизировано') : 'на телефоне'
    return { toast: <SafeAreaView edges={['bottom', 'left', 'right']} pointerEvents="box-none" style={styles.toast}>
      <Notice testID="event-save-feedback" tone={synced ? 'success' : 'info'}
        message={`${terms.labelCapitalized} ${saved} ${result}`} onDismiss={feedback.dismiss} />
    </SafeAreaView> }
  }
  if (!online) return { notice: <Notice message="Без сети показаны сохранённые данные. Изменения отправятся при подключении." /> }
  const status = feedback.status ?? event.syncStatus
  return { notice: local || (status && status !== 'synced') ? <Notice message="Ожидает синхронизации" /> : null }
}

const styles = StyleSheet.create({
  toast: { position: 'absolute', left: 0, right: 0, bottom: 0, padding: spacing.md, maxWidth: 520, alignSelf: 'center' },
})
