import { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, Text, View } from 'react-native'
import { router, useLocalSearchParams } from 'expo-router'
import { useAuth } from '../../shared/auth/AuthProvider'
import type { Client } from '../../shared/domain/types'
import {
  deviceZone, personalDateInput, personalDateIso, personalDateLabel, personalLabel, shiftedTime,
  type PersonalItem, type PersonalValues,
} from '../../shared/domain/personalItems'
import { useCachedEntities } from '../../shared/hooks/useCachedEntities'
import { Button, EmptyState, Field, Notice, PageHeader, Screen, SectionTitle, Surface } from '../../shared/ui/components'
import { useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { SingleDateCalendar } from '../../shared/ui/SingleDateCalendar'
import { CompactAction } from '../attention/AttentionPresentation'
import { ClientPickerField, EventClientPicker } from '../events/ClientPickerField'
import { checkAiDraft, unavailableAiDraft, useAiRecordDraft } from '../events/aiRecordDraft'
import { usePersonalItems, usePersonalMutation } from './usePersonalItems'

const reminders = [[0, 'В срок'], [15, 'За 15 минут'], [60, 'За час'], [1440, 'За день']] as const
const back = () => router.canGoBack() ? router.back() : router.replace('/(tabs)/tasks')

export default function PersonalEditor() {
  const { id, kind, aiRecord } = useLocalSearchParams<{ id: string; kind?: string; aiRecord?: string }>()
  const { user } = useAuth()
  const items = usePersonalItems()
  const [checking, setChecking] = useState(false)
  const checked = useRef('')
  const item = items.data.find(row => row._id === id || 'local-' + row.requestId === id)
  const refresh = async () => {
    setChecking(true)
    try { await items.refresh() } catch { /* Missing records expose no data, including after a failed push lookup. */ }
    finally { setChecking(false) }
  }
  useEffect(() => {
    if (id !== 'new' && !item && !items.isPending && checked.current !== id && user) {
      checked.current = id
      void refresh()
    }
  }, [id, item, items.isPending, user?._id, user?.tenantId])
  if (!user || (id !== 'new' && !item)) return <Screen>
    {items.isPending || checking ? <ActivityIndicator accessibilityLabel="Загрузка записи" />
      : <EmptyState title="Запись недоступна" description="Проверьте подключение и аккаунт. Возможно, запись удалена."
        action={{ title: 'Проверить ещё раз', onPress: () => void refresh() }} />}
    <Button title="Назад" variant="secondary" onPress={back} />
  </Screen>
  return <EditorForm key={user.tenantId + ':' + user._id + ':' + id}
    initial={item} aiRecord={id === 'new' ? aiRecord : undefined} fallbackKind={kind === 'event' ? 'event' : 'task'} />
}

function EditorForm({ initial, aiRecord, fallbackKind }: { initial?: PersonalItem; aiRecord?: string; fallbackKind: PersonalValues['kind'] }) {
  // Retain the snapshot that initialized these fields. A pull during editing
  // must not silently change the version against which the user saves.
  const [base] = useState(initial)
  const record = useAiRecordDraft(aiRecord, 'personalItem')
  const source = base ?? record.fields
  const kind = source?.kind ?? fallbackKind
  const [title, setTitle] = useState(source?.title || '')
  const [description, setDescription] = useState(source?.description || '')
  const [clientId, setClient] = useState(base?.clientId || '')
  const [picker, setPicker] = useState(false)
  const [zone] = useState(() => base?.timeZone || deviceZone())
  const [start, setStart] = useState(() => personalDateInput(source?.startAt || null, zone))
  const [end, setEnd] = useState(() => personalDateInput(source?.endAt || null, zone))
  const [reminder, setReminder] = useState(() => personalDateInput(source?.remindAt || null, zone))
  const [mode, setMode] = useState<number | 'none' | 'fixed'>(() => {
    if (!source?.remindAt) return 'none'
    const minutes = source.startAt ? (Date.parse(source.startAt) - Date.parse(source.remindAt)) / 60000 : -1
    return reminders.some(([offset]) => offset === minutes) ? minutes : 'fixed'
  })
  const [done, setDone] = useState(base?.status === 'completed')
  const clients = useCachedEntities<Client>('clients')
  const styles = useThemeStyles(createStyles)
  const { commit, busy, error } = usePersonalMutation()
  const conflict = base?.conflict
  const remote = conflict?.remote
  const disabled = busy || !!remote?.deletedAt
  const save = async (action?: 'delete' | 'useServer') => {
    const saved = await commit(base, () => {
      if (!record.current()) throw new Error(unavailableAiDraft)
      if (action) return action
      const startAt = personalDateIso(start, zone, source?.startAt)
      const endAt = personalDateIso(end, zone, source?.endAt)
      const remindAt = mode === 'none' ? null : mode === 'fixed' ? personalDateIso(reminder, zone, source?.remindAt)
        : shiftedTime(startAt, -mode * 60000)
      if (mode !== 'none' && !remindAt) throw new Error('Укажите время напоминания.')
      return { title, description, kind, startAt, endAt, remindAt, timeZone: zone, clientId: clientId || null,
        status: done ? 'completed' : 'open' }
    })
    if (!saved) return
    if (!base) router.replace('/(tabs)/tasks')
    else back()
  }
  const remove = () => Alert.alert('Удалить запись?', title, [
    { text: 'Отмена', style: 'cancel' },
    { text: 'Удалить', style: 'destructive', onPress: () => void save('delete') },
  ])
  const option = (value: typeof mode, label: string) =>
    <Button key={value} title={label} disabled={disabled} accessibilityState={{ selected: mode === value }}
      variant={mode === value ? 'primary' : 'secondary'} onPress={() => setMode(value)} />
  if (!record.current()) return <Screen><Notice tone="danger" message={unavailableAiDraft} /><Button title="Назад" onPress={back} /></Screen>
  return <Screen keyboardShouldPersistTaps="handled">
    <PageHeader title={personalLabel(kind)} subtitle="Видно только вам"
      action={<CompactAction title="Отмена" disabled={busy} onPress={back} />} />
    {record.fields ? <Notice message={checkAiDraft} /> : null}
    {conflict ? <Surface>
      <Notice tone="warning" message={remote?.deletedAt ? 'Запись удалена на сервере.' : conflict.message} />
      {remote && !remote.deletedAt ? <>
        <SectionTitle>Версия на сервере</SectionTitle>
        <Text style={styles.info}>{remote.title} · {personalDateLabel(remote)} · {remote.status === 'completed' ? 'Выполнено' : 'Открыто'}</Text>
        {remote.description ? <Text style={styles.info}>{remote.description}</Text> : null}
      </> : null}
      {remote || base?._id.startsWith('local-') ? <Button title={remote && !remote.deletedAt ? 'Принять версию сервера' : 'Убрать местную копию'}
        disabled={busy} variant="secondary" onPress={() => void save('useServer')} /> : null}
    </Surface> : null}
    <Surface>
      <Field label="Название" testID="personal-title" maxLength={200} value={title} editable={!disabled} onChangeText={setTitle} />
      <Field label="Описание" multiline value={description} editable={!disabled} onChangeText={setDescription} maxLength={5000} />
      <SectionTitle>Клиент по желанию</SectionTitle>
      <ClientPickerField testID="personal-client" value={clientId} client={clients.data?.find(client => client._id === clientId)}
        onSelect={() => !disabled && setPicker(true)} onClear={!disabled ? () => setClient('') : undefined} />
      {picker ? <EventClientPicker clients={clients.data || []} excludedIds={new Set()} value={clientId}
        onSelect={value => { setClient(value); setPicker(false) }} onClose={() => setPicker(false)} testID="personal-client-picker" /> : null}
    </Surface>
    <Surface>
      <SectionTitle>{kind === 'task' ? 'Срок' : 'Время события'}</SectionTitle>
      <Text style={styles.info}>Часовой пояс · {zone}</Text>
      <DateField label={kind === 'event' ? 'Начало' : 'Дата и время по желанию'} value={start} zone={zone}
        disabled={disabled} onChange={value => {
          setStart(value)
          if (!value.trim() && typeof mode === 'number') setMode('none')
        }} />
      {kind === 'event' ? <DateField label="Окончание по желанию" value={end} zone={zone} disabled={disabled} onChange={setEnd} /> : null}
      <SectionTitle>Напоминание</SectionTitle>
      <View style={styles.options}>
        {option('none', 'Без напоминания')}
        {start.trim() ? reminders.map(([minutes, label]) => option(minutes, label)) : null}
        {option('fixed', 'Указать время')}
      </View>
      {mode === 'fixed' ? <DateField label="Когда напомнить" value={reminder} zone={zone} disabled={disabled} onChange={setReminder} /> : null}
      {mode !== 'none' ? <Text style={styles.info}>{done ? 'У выполненной записи напоминание отключено.' : 'Уведомление станет доступно после синхронизации.'}</Text> : null}
      {base ? <Button title={done ? '✓ Выполнено' : 'Отметить выполненным'} accessibilityState={{ selected: done }}
        variant="secondary" disabled={disabled} onPress={() => setDone(!done)} /> : null}
    </Surface>
    {error ? <Notice tone="danger" message={error} /> : null}
    {!remote?.deletedAt ? <Button title={remote ? 'Сохранить мою версию' : 'Сохранить'} testID="save-personal"
      loading={busy} onPress={() => void save()} /> : null}
    {base && !remote?.deletedAt ? <Button title="Удалить" variant="danger" disabled={disabled} onPress={remove} /> : null}
  </Screen>
}

function DateField({ label, value, zone, disabled, onChange }: {
  label: string; value: string; zone: string; disabled: boolean; onChange: (value: string) => void
}) {
  const [open, setOpen] = useState(false)
  const styles = useThemeStyles(createStyles)
  const now = personalDateInput(new Date().toISOString(), zone)
  const day = /^\d{4}-\d\d-\d\d/.test(value) ? value.slice(0, 10) : now.slice(0, 10)
  const clock = /\d\d:\d\d$/.test(value) ? value.slice(-5) : '10:00'
  return <>
    <Field label={label} value={value} editable={!disabled} onChangeText={onChange} placeholder="ГГГГ-ММ-ДД ЧЧ:ММ" />
    <View style={styles.options}>
      <CompactAction title={open ? 'Скрыть календарь' : 'Выбрать дату'} disabled={disabled} onPress={() => setOpen(!open)} />
      {value ? <CompactAction title="Очистить" disabled={disabled} onPress={() => onChange('')} /> : null}
    </View>
    {open ? <>
      <SingleDateCalendar value={day} disabled={disabled} onChange={next => onChange(next + ' ' + clock)} />
      <View style={styles.options}>
        {['09:00', '12:00', '15:00', '18:00'].map(time =>
          <CompactAction key={time} title={time} disabled={disabled} onPress={() => onChange(day + ' ' + time)} />)}
      </View>
    </> : null}
  </>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  info: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 13, lineHeight: 18 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
})
