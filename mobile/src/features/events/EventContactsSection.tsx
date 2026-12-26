import { useMemo, useState } from 'react'
import { TaskDatePresets } from './TaskDatePresets'
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import type { Client } from '../../shared/domain/types'
import type { EventDraft, EventTaskDraft, OtherContactDraft } from '../../shared/domain/eventForm'
import { Button, CompactField, Field, HelpLabel, SectionTitle, Surface } from '../../shared/ui/components'
import { QuickActionsSheet, QuickContacts } from '../../shared/ui/QuickContacts'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { getFieldHelp } from '../../shared/domain/fieldHelp'
import { FieldHelp } from '../../shared/ui/FieldHelp'
import { EventAiHighlight } from './EventAiHighlight'
import { ClientPickerField, EventClientPicker } from './ClientPickerField'
import { clientDisplayName } from './clientSearch'

const localKey = (prefix: string) =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

export type EventContactsSectionProps = {
  group?: 'contacts' | 'tasks'
  aiFields?: ReadonlySet<string>
  onManualEdit?: (keys: string[]) => void
  draft: EventDraft
  onChange: (draft: EventDraft) => void
  clients: Client[]
  onCreateClient: (onReturn?: (clientId: string | null) => void) => void
  onOpenClient: (clientId: string) => void
}

type ContactDialog = {
  view: 'menu' | 'picker' | 'editor'
  editing: boolean
  contact: OtherContactDraft
}

/** P: клиент и контакты — только локальный черновик, мутации делает редактор через outbox. */
export const EventContactsSection = ({ draft, onChange, clients, onCreateClient, onOpenClient, group, aiFields, onManualEdit }: EventContactsSectionProps) => {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const [showDone, setShowDone] = useState(false)
  const [mainPicker, setMainPicker] = useState(false)
  const v = draft.values
  const clientsById = useMemo(() => group === 'tasks' ? null : new Map(clients.map((client) => [client._id, client])), [clients, group])
  const selectedClient = clientsById?.get(v.clientId)
  const hasDone = draft.tasks.some((task) => task.kind !== 'event' && task.done)
  const visibleTasks = draft.tasks
    .map((task, index) => ({ task, index }))
    .filter(({ task }) => task.kind === 'event' || showDone || !task.done)

  const replaceTask = (target: EventTaskDraft, patch: Partial<EventTaskDraft>) =>
    onChange({ ...draft, tasks: draft.tasks.map((task) => task.localKey === target.localKey ? { ...task, ...patch } : task) })
  const changeMainClient = (clientId: string) => {
    onManualEdit?.(['clientId'])
    onChange({ ...draft, values: { ...v, clientId } })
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
            onSelect={() => setMainPicker(true)} onEdit={onOpenClient}
            onClear={() => changeMainClient('')} />
          {selectedClient ? <QuickContacts client={selectedClient} maxVisible={8} /> : null}
          {!selectedClient ? <Pressable accessibilityRole="button" accessibilityLabel="Новый клиент" onPress={() => onCreateClient()}
            style={({ pressed }) => [styles.addLink, pressed && styles.pressed]}>
            <MaterialCommunityIcons name="account-plus-outline" size={18} color={palette.primary} />
            <Text style={styles.addText}>Новый клиент</Text>
          </Pressable>
          : null}
        </View>
      </EventAiHighlight>
      {clientsById ? <AdditionalContacts clients={clients} byId={clientsById} mainId={v.clientId}
        contacts={draft.otherContacts} onOpenClient={onOpenClient} onCreateClient={onCreateClient}
        onCommit={otherContacts => { onManualEdit?.(['otherContacts']); onChange({ ...draft, otherContacts }) }} /> : null}
      {mainPicker ? <EventClientPicker clients={clients} value={v.clientId}
        excludedIds={new Set(draft.otherContacts.map(contact => contact.clientId))}
        onSelect={id => { changeMainClient(id); setMainPicker(false) }}
        onClose={() => setMainPicker(false)} testID="event-main-client" /> : null}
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
              {task.kind !== 'event' ? <Pressable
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
              </Pressable> : null}
              <Text style={styles.cardTitle}>{task.kind === 'event' ? 'Событие' : 'Задача'} {index + 1}</Text>
              {task.kind !== 'event' ? <FieldHelp label="Сделано" text={getFieldHelp('event.taskDone')} /> : null}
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

function AdditionalContacts({ contacts, mainId, clients, byId, onOpenClient, onCreateClient, onCommit }:
  Pick<EventContactsSectionProps, 'clients' | 'onOpenClient' | 'onCreateClient'> & {
    contacts: OtherContactDraft[]; mainId: string; byId: ReadonlyMap<string, Client>
    onCommit: (next: OtherContactDraft[]) => void
  }) {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  // Neither the picker nor the role field mutates the event until the user confirms.
  const [dialog, setDialog] = useState<ContactDialog | null>(null)
  const contact = dialog?.contact
  const originalIndex = contacts.findIndex(item => item.localKey === contact?.localKey)
  const original = contacts[originalIndex]
  const current = contact && byId.get(contact.clientId)
  const title = current ? clientDisplayName(current) : contact?.clientId ? 'Клиент недоступен' : 'Дополнительный контакт'
  const excludedIds = new Set([mainId, ...contacts.filter(item => item !== original).map(item => item.clientId)])
  const duplicate = !!contact?.clientId && excludedIds.has(contact.clientId)
  const unavailable = !current && contact?.clientId !== original?.clientId
  const valid = !!contact?.clientId && !duplicate && !unavailable && (!dialog?.editing || !!original)
  const close = () => setDialog(null)
  const confirm = () => {
    if (!dialog || !valid) return
    const saved = { ...dialog.contact, comment: dialog.contact.comment.trim() }
    onCommit(dialog.editing ? contacts.map(item => item === original ? saved : item) : [...contacts, saved])
    close()
  }
  const testID = dialog?.editing ? `event-other-contact-${originalIndex}` : 'event-new-contact'
  return <View style={styles.otherContacts}>
    <HelpLabel label="Прочие контакты" help={getFieldHelp('event.otherContacts')} style={styles.fieldLabel} />
    {contacts.map((item, index) => {
      const client = byId.get(item.clientId)
      const name = client ? clientDisplayName(client) : item.clientId ? 'Клиент недоступен' : 'Контакт не выбран'
      const edit = (view: 'editor' | 'menu') => setDialog({ contact: item, editing: true, view })
      return <View key={item.localKey} testID={`event-other-contact-${index}`} style={styles.contact}>
        <Pressable accessibilityRole="button" accessibilityHint={client ? 'Открыть клиента' : 'Изменить контакт'}
          onPress={() => client ? onOpenClient(client._id) : edit('editor')}
          style={({ pressed }) => [styles.contactDetails, pressed && styles.pressed]}>
          <Text style={styles.contactName} numberOfLines={1}>{name}</Text>
          {item.comment.trim() ? <Text style={styles.contactRole} numberOfLines={1}>{item.comment.trim()}</Text> : null}
        </Pressable>
        <Pressable testID={`event-other-contact-${index}-menu`} accessibilityRole="button"
          accessibilityLabel={`Действия с контактом: ${name}`} onPress={() => edit('menu')}
          style={({ pressed }) => [styles.iconButton, pressed && styles.pressed]}>
          <MaterialCommunityIcons name="dots-vertical" size={22} color={palette.cardMuted} />
        </Pressable>
      </View>
    })}
    <Pressable accessibilityRole="button" accessibilityLabel="Дополнительный контакт"
      onPress={() => setDialog({ view: 'picker', editing: false, contact: { localKey: localKey('contact'), clientId: '', comment: '' } })}
      style={({ pressed }) => [styles.addLink, pressed && styles.pressed]}>
      <MaterialCommunityIcons name="plus" size={18} color={palette.notice.success.text} />
      <Text style={[styles.addText, styles.addContactText]}>Дополнительный контакт</Text>
    </Pressable>
    {dialog?.view === 'picker' ? <EventClientPicker clients={clients} excludedIds={excludedIds}
      value={dialog.contact.clientId} testID={testID}
      onClose={() => setDialog(dialog.editing ? { ...dialog, view: 'editor' } : null)}
      onSelect={clientId => setDialog({ ...dialog, view: 'editor', contact: { ...dialog.contact, clientId } })}
      onCreate={() => {
        close()
        onCreateClient(clientId => setDialog(clientId
          ? { ...dialog, view: 'editor', contact: { ...dialog.contact, clientId } }
          : dialog))
      }} /> : null}
    {dialog?.view === 'menu' ? <QuickActionsSheet visible title={title} onClose={close}>
      <View style={styles.dialog}>
        <Button title="Редактировать" variant="secondary" onPress={() => setDialog({ ...dialog, view: 'editor' })} />
        <Button title="Удалить" variant="danger" testID={`${testID}-remove`}
          onPress={() => { onCommit(contacts.filter(item => item !== original)); close() }} />
      </View>
    </QuickActionsSheet> : null}
    {dialog?.view === 'editor' ? <QuickActionsSheet visible title={dialog.editing ? 'Дополнительный контакт' : title} onClose={close}>
      <View style={styles.dialog}>
        {dialog.editing ? <View style={styles.clientGroup}>
          <Text style={styles.fieldLabel}>Контакт</Text>
          <ClientPickerField testID={testID} client={current} value={dialog.contact.clientId}
            onSelect={() => setDialog({ ...dialog, view: 'picker' })} />
        </View> : null}
        {duplicate || unavailable ? <Text accessibilityRole="alert" style={styles.muted}>
          {duplicate ? 'Этот клиент уже выбран.' : 'Клиент недоступен. Выберите другого.'}
        </Text> : null}
        <CompactField label="Кем является" help={getFieldHelp('event.contactRole')}
          testID={`${testID}-comment`} value={dialog.contact.comment} placeholder="Необязательно, например организатор"
          onChangeText={comment => setDialog({ ...dialog, contact: { ...dialog.contact, comment } })} />
        <View style={styles.dialogActions}>
          <Button title="Отмена" variant="secondary" onPress={close} style={styles.dialogAction} />
          <Button title={dialog.editing ? 'Сохранить' : 'Добавить'} disabled={!valid} onPress={confirm}
            testID={`${testID}-confirm`} style={styles.dialogAction} />
        </View>
      </View>
    </QuickActionsSheet> : null}
  </View>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  section: { gap: 12 },
  clientGroup: { gap: spacing.xs },
  fieldLabel: { color: palette.text, fontFamily: typography.fontFamily, fontSize: 13, fontWeight: '600' },
  otherContacts: { gap: spacing.sm },
  contact: { flexDirection: 'row', alignItems: 'center', borderBottomColor: palette.border, borderBottomWidth: StyleSheet.hairlineWidth, gap: spacing.sm },
  contactDetails: { flex: 1, minWidth: 0, minHeight: 48, justifyContent: 'center', paddingVertical: spacing.xs, gap: 2 },
  contactName: { fontFamily: typography.fontFamily, fontSize: 15, fontWeight: '600', color: palette.text },
  contactRole: { fontFamily: typography.fontFamily, fontSize: 13, color: palette.selectionText },
  dialog: { gap: spacing.md, paddingBottom: spacing.sm },
  dialogActions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  dialogAction: { flexGrow: 1, flexBasis: 118 },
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
