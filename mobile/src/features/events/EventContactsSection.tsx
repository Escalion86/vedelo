import { useMemo, useState, type ReactNode } from 'react'
import { TaskDatePresets } from './TaskDatePresets'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import type { Client } from '../../shared/domain/types'
import type { EventDraft, EventTaskDraft, OtherContactDraft } from '../../shared/domain/eventForm'
import { CompactField, Field, HelpLabel, SectionTitle, Surface } from '../../shared/ui/components'
import { QuickContacts } from '../../shared/ui/QuickContacts'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { getFieldHelp } from '../../shared/domain/fieldHelp'
import { FieldHelp } from '../../shared/ui/FieldHelp'
import { EventAiHighlight } from './EventAiHighlight'
import { ClientPickerField, EventClientPicker } from './ClientPickerField'

const localKey = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export type EventContactsSectionProps = {
  group?: 'contacts' | 'tasks'
  aiFields?: ReadonlySet<string>
  onManualEdit?: (keys: string[]) => void
  draft: EventDraft
  onChange: (draft: EventDraft) => void
  clients: Client[]
  onCreateClient: () => void
  onOpenClient: (clientId: string) => void
  description?: ReactNode
}

type ClientSelection = { field: 'main' | 'new' } | { field: 'contact'; localKey: string }

/** P: клиент и контакты — только локальный черновик, мутации делает редактор через outbox. */
export const EventContactsSection = ({ draft, onChange, clients, onCreateClient, onOpenClient, group, aiFields, onManualEdit, description }: EventContactsSectionProps) => {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const [showDone, setShowDone] = useState(false)
  const [clientSelection, setClientSelection] = useState<ClientSelection | null>(null)
  const v = draft.values
  const clientsById = useMemo(() => group === 'tasks' ? null : new Map(clients.map((client) => [client._id, client])), [clients, group])
  const selectedClient = clientsById?.get(v.clientId)
  const selectedContactIndex = clientSelection?.field === 'contact'
    ? draft.otherContacts.findIndex((contact) => contact.localKey === clientSelection.localKey) : -1
  const selectedContact = draft.otherContacts[selectedContactIndex]
  const hasDone = draft.tasks.some((task) => task.done)
  const visibleTasks = draft.tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => showDone || !task.done)

  const replaceTask = (target: EventTaskDraft, patch: Partial<EventTaskDraft>) =>
    onChange({ ...draft, tasks: draft.tasks.map((task) => task.localKey === target.localKey ? { ...task, ...patch } : task) })
  const replaceContact = (target: OtherContactDraft, patch: Partial<OtherContactDraft>) =>
    onChange({
      ...draft,
      otherContacts: draft.otherContacts.map((contact) => contact.localKey === target.localKey ? { ...contact, ...patch } : contact),
    })
  const changeMainClient = (clientId: string) => {
    onManualEdit?.(['clientId'])
    onChange({ ...draft, values: { ...v, clientId } })
  }
  const pickClient = (clientId: string) => {
    if (clientSelection?.field === 'main') changeMainClient(clientId)
    if (clientSelection?.field === 'contact' && selectedContact) replaceContact(selectedContact, { clientId })
    if (clientSelection?.field === 'new') onChange({
      ...draft, otherContacts: [...draft.otherContacts, { localKey: localKey('contact'), clientId, comment: '' }],
    })
    setClientSelection(null)
  }

  const removeTask = (target: EventTaskDraft) => {
    const remove = () => onChange({ ...draft, tasks: draft.tasks.filter((task) => task.localKey !== target.localKey) })
    if (!target._id) {
      remove()
      return
    }
    Alert.alert('Удалить задачу?', 'Сохранённая задача будет удалена вместе со следующим сохранением работы.', [
      { text: 'Отмена', style: 'cancel' },
      { text: 'Удалить', style: 'destructive', onPress: remove },
    ])
  }

  const contactsContent = group !== 'tasks' ? <>
      <EventAiHighlight field="clientId" active={aiFields?.has('clientId')}>
        <View style={styles.clientGroup}>
          <HelpLabel label="Клиент" help={getFieldHelp('event.client')} style={styles.fieldLabel} />
          <ClientPickerField client={selectedClient} value={v.clientId} testID="event-main-client"
            onSelect={() => setClientSelection({ field: 'main' })} onEdit={onOpenClient}
            onClear={() => changeMainClient('')} />
          {selectedClient ? <QuickContacts client={selectedClient} maxVisible={8} /> : null}
          {!selectedClient ? <Pressable accessibilityRole="button" accessibilityLabel="Новый клиент" onPress={onCreateClient}
            style={({ pressed }) => [styles.addLink, pressed && styles.pressed]}>
            <MaterialCommunityIcons name="account-plus-outline" size={18} color={palette.primary} />
            <Text style={styles.addText}>Новый клиент</Text>
          </Pressable>
          : null}
        </View>
      </EventAiHighlight>
      {description}
      <View style={styles.otherContacts}>
        <HelpLabel label="Прочие контакты" help={getFieldHelp('event.otherContacts')} style={styles.fieldLabel} />
        {draft.otherContacts.map((contact, index) => (
            <View key={contact.localKey} style={styles.contact}>
              <ClientPickerField client={clientsById?.get(contact.clientId)}
                onSelect={() => setClientSelection({ field: 'contact', localKey: contact.localKey })}
                onEdit={onOpenClient}
                onRemove={() => onChange({ ...draft, otherContacts: draft.otherContacts.filter((item) => item.localKey !== contact.localKey) })}
                testID={`event-other-contact-${index}`}
                value={contact.clientId}
              />
              <CompactField
                label="Кем является"
                help={getFieldHelp('event.contactRole')}
                onChangeText={(comment) => replaceContact(contact, { comment })}
                placeholder="Организатор, бухгалтер…"
                testID={`event-other-contact-${index}-comment`}
                value={contact.comment}
              />
            </View>
          ))}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Добавить контакт"
          onPress={() => setClientSelection({ field: 'new' })}
          style={({ pressed }) => [styles.addLink, pressed && styles.pressed]}
        >
          <MaterialCommunityIcons name="plus" size={18} color={palette.notice.success.text} />
          <Text style={[styles.addText, styles.addContactText]}>Добавить контакт</Text>
        </Pressable>
      </View>
      {clientSelection ? <EventClientPicker clients={clients}
        excludedIds={new Set([
          ...draft.otherContacts.filter((contact) => contact !== selectedContact).map((contact) => contact.clientId),
          ...(clientSelection.field === 'main' ? [] : [v.clientId]),
        ])}
        value={clientSelection.field === 'main' ? v.clientId : selectedContact?.clientId || ''}
        onSelect={pickClient} onClose={() => setClientSelection(null)}
        testID={clientSelection.field === 'main' ? 'event-main-client'
          : clientSelection.field === 'new' ? 'event-new-contact' : `event-other-contact-${selectedContactIndex}`} /> : null}
    </> : null

  const TaskPanel = group === 'tasks' ? View : Surface
  return (
    <View style={styles.section}>
      {group === 'contacts' ? contactsContent : contactsContent ? <Surface>{contactsContent}</Surface> : null}
      {group !== 'contacts' ? <TaskPanel style={group && styles.section}>
        {!group ? <SectionTitle help={getFieldHelp('event.tasks')}>Задачи/События</SectionTitle> : null}
        {hasDone ? (
          <Pressable
            accessibilityRole="checkbox"
            accessibilityState={{ checked: showDone }}
            onPress={() => setShowDone((current) => !current)}
            style={styles.toggle}
          >
            <MaterialCommunityIcons name={showDone ? 'checkbox-marked' : 'checkbox-blank-outline'}
              size={20} color={showDone ? palette.primary : palette.cardMuted} />
            <Text style={styles.toggleText}>Показывать выполненные</Text>
          </Pressable>
        ) : null}
        {draft.tasks.length > 0 && visibleTasks.length === 0 ? (
          <Text style={styles.muted}>Нет событий для выбранного фильтра</Text>
        ) : null}
        {visibleTasks.map(({ task, index }) => (
          <View key={task.localKey} style={styles.card} testID={`event-task-${index}`}>
            <View style={styles.cardHeader}>
              <Pressable
                accessibilityLabel={task.done ? 'Отметить как не выполнено' : 'Отметить как выполнено'}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: Boolean(task.done) }}
                onPress={() => replaceTask(task, { done: !task.done, doneAt: task.done ? null : new Date().toISOString() })}
                style={styles.iconButton}
                testID={`event-task-${index}-done`}
              >
                <MaterialCommunityIcons
                  name={task.done ? 'check-circle' : 'circle-outline'} size={24}
                  color={task.done ? palette.notice.success.text : palette.cardMuted}
                />
              </Pressable>
              <Text style={styles.cardTitle}>Задача {index + 1}</Text>
              <FieldHelp label="Сделано" text={getFieldHelp('event.taskDone')} />
              <Pressable
                accessibilityLabel="Удалить задачу"
                accessibilityRole="button"
                onPress={() => removeTask(task)}
                style={styles.removeIcon}
                testID={`event-task-${index}-remove`}
              >
                <MaterialCommunityIcons name="trash-can-outline" size={20} color={palette.notice.danger.text} />
              </Pressable>
            </View>
            <Field
              label="Что сделать" onChangeText={(title) => replaceTask(task, { title })}
              placeholder="Перезвонить клиенту" testID={`event-task-${index}-title`} value={task.title || ''}
            />
            <Field
              label="Когда" onChangeText={(dateInput) => replaceTask(task, { dateInput })}
              placeholder="2026-07-20 10:00" testID={`event-task-${index}-date`} value={task.dateInput}
            />
            <TaskDatePresets value={task.dateInput} onChange={(dateInput) => replaceTask(task, { dateInput })} />
            <Field
              label="Комментарий" multiline onChangeText={(description) => replaceTask(task, { description })}
              testID={`event-task-${index}-comment`} value={task.description || ''}
            />
          </View>
        ))}
        <Pressable
          accessibilityRole="button"
          onPress={() => onChange({
            ...draft,
            tasks: [...draft.tasks, {
              localKey: localKey('task'), title: '', description: '', dateInput: '', done: false, doneAt: null,
            }],
          })}
          style={styles.addLink}
        >
          <MaterialCommunityIcons name="plus" size={18} color={palette.primary} />
          <Text style={styles.addText}>Добавить задачу/событие</Text>
        </Pressable>
      </TaskPanel> : null}
    </View>
  )
}

const createStyles = (palette: Palette) => StyleSheet.create({
  section: { gap: 12 },
  clientGroup: { gap: spacing.xs },
  fieldLabel: { color: palette.text, fontFamily: typography.fontFamily, fontSize: 13, fontWeight: '600' },
  otherContacts: { gap: spacing.sm },
  contact: { borderBottomColor: palette.border, borderBottomWidth: StyleSheet.hairlineWidth, gap: spacing.sm, paddingBottom: spacing.md },
  pressed: { backgroundColor: palette.rowPressed },
  card: { borderColor: palette.border, borderRadius: 8, borderWidth: 1, gap: 10, padding: 12 },
  cardHeader: { alignItems: 'center', flexDirection: 'row', gap: 8 },
  cardTitle: { color: palette.text, flex: 1, fontSize: 14, fontWeight: '700' },
  toggle: { alignItems: 'center', flexDirection: 'row', gap: 8, minHeight: 40 },
  toggleText: { color: palette.text, fontSize: 14, fontWeight: '600' },
  muted: { color: palette.cardMuted, fontSize: 14 },
  iconButton: { alignItems: 'center', justifyContent: 'center', minHeight: 40, minWidth: 40 },
  removeIcon: { alignItems: 'center', justifyContent: 'center', minHeight: 40, minWidth: 40 },
  addLink: { alignItems: 'center', alignSelf: 'flex-start', flexDirection: 'row', gap: spacing.sm, minHeight: 48 },
  addText: { color: palette.primary, flexShrink: 1, fontFamily: typography.fontFamily, fontSize: 14, fontWeight: '600' },
  addContactText: { color: palette.notice.success.text },
})
