import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native'
import type { Client, Service } from '../../shared/domain/types'
import { canOmitEventDate, type EventDraft, type EventFormValues } from '../../shared/domain/eventForm'
import { Button, CompactField as Field, SectionTitle, Surface } from '../../shared/ui/components'
import { useThemeStyles } from '../../shared/ui/ThemeProvider'
import { typography, type Palette } from '../../shared/ui/theme'
import { getFieldHelp } from '../../shared/domain/fieldHelp'
import { FieldHelp } from '../../shared/ui/FieldHelp'
import { EventAiHighlight } from './EventAiHighlight'
import { EventDateInput } from './EventDateInput'
import { getEventCardClientName } from './eventCard'
import { AddressSuggestions } from './AddressSuggestions'

export const EventGeneralSection = ({ draft, onChange, services, clients, eventTypes, towns, showTransfer, genitive, group, aiFields, onManualEdit }: {
  draft: EventDraft; onChange: (draft: EventDraft) => void; services: Service[]; clients: Client[]
  eventTypes: string[]; towns: string[]; showTransfer: boolean; genitive: string
  group?: 'services' | 'dates' | 'location' | 'details' | 'status'; aiFields?: ReadonlySet<string>; onManualEdit?: (keys: string[]) => void
}) => {
  const styles = useThemeStyles(createStyles)
  const v = draft.values
  const latest = useRef({ draft, onChange })
  useLayoutEffect(() => { latest.current = { draft, onChange } }, [draft, onChange])
  const set = <K extends keyof EventFormValues>(key: K, value: EventFormValues[K]) => {
    onManualEdit?.([key]); onChange({ ...draft, ...(['town', 'street', 'house'].includes(key) ? { addressSuggestion: undefined } : {}), values: { ...v, [key]: value } })
  }
  const has = (name: NonNullable<typeof group>) => !group || group === name
  const Panel = group ? View : Surface
  const panelStyle = group ? styles.section : undefined
  const highlight = (key: string, child: ReactNode) => <EventAiHighlight field={key} active={aiFields?.has(key)}>{child}</EventAiHighlight>
  const field = (key: keyof EventFormValues, label: string, placeholder?: string) =>
    highlight(key, <Field label={label} help={key === 'requestCreatedAt' ? getFieldHelp('event.requestDate') : undefined}
      value={String(v[key])} onChangeText={(text) => set(key, text)} placeholder={placeholder} />)
  return <View style={styles.section}>
    {has('services') ? <Panel style={panelStyle}>
      {highlight('eventType', <Field testID="event-type" help={getFieldHelp('event.type')} label={`Тип ${genitive}`} value={v.eventType} onChangeText={(text) => set('eventType', text)} />)}
      <View style={styles.options}>{eventTypes.map((type) => <GeneralChoice key={type} label={type} selected={v.eventType === type} onPress={() => set('eventType', type)} />)}</View>
      <EventAiHighlight field="servicesIds" active={aiFields?.has('servicesIds')}><SectionTitle help={getFieldHelp('event.services')}>Услуги</SectionTitle>
      {services.length ? <View style={styles.options}>{services.map((service) => <GeneralChoice key={service._id}
        label={service.title || 'Услуга'} selected={draft.serviceIds.includes(service._id)}
        onPress={() => { onManualEdit?.(['servicesIds']); onChange({ ...draft, serviceIds: draft.serviceIds.includes(service._id)
          ? draft.serviceIds.filter((id) => id !== service._id) : [...draft.serviceIds, service._id] }) }} />)}</View>
        : <Text style={styles.muted}>Нет доступных услуг. Добавьте их в разделе «Меню».</Text>}</EventAiHighlight>
    </Panel> : null}
    {has('dates') ? <Panel style={panelStyle}>
      {!group ? <SectionTitle help={getFieldHelp('event.dates')}>Дата и время</SectionTitle> : null}
      {highlight('eventDate', <EventDateInput kind="start" value={v.eventDate} onChange={(text) => set('eventDate', text)} />)}
      {highlight('dateEnd', <EventDateInput kind="end" value={v.dateEnd} referenceDate={v.eventDate} onChange={(text) => set('dateEnd', text)} />)}
      <Text style={styles.muted}>Без времени используется 00:00 по времени устройства.</Text>
      {canOmitEventDate(v.status) && (v.eventDate || v.dateEnd) ? (
        <Button title={v.status === 'draft' ? 'Дата пока неизвестна' : 'Убрать даты'} variant="secondary"
          onPress={() => { onManualEdit?.(['eventDate', 'dateEnd']); onChange({ ...draft, values: { ...v, eventDate: '', dateEnd: '' } }) }} />
      ) : null}
    </Panel> : null}
    {has('location') ? <Panel style={panelStyle}>
      {!group ? <SectionTitle>Локация</SectionTitle> : null}
      <AddressSuggestions town={v.town} onPick={(address) => {
        onManualEdit?.(['town', 'street', 'house'])
        onChange({ ...draft, addressSuggestion: address, values: { ...v, town: address.town, street: address.street, house: address.house } })
      }} onRefine={(selected, address) => {
        const { draft: current, onChange: apply } = latest.current
        if (current.addressSuggestion !== selected ||
          current.values.town !== selected.town || current.values.street !== selected.street || current.values.house !== selected.house ||
          selected.town !== address.town || selected.street !== address.street || selected.house !== address.house) return
        apply({ ...current, addressSuggestion: address })
      }} />
      {field('town', 'Город')}
      <View style={styles.options}>{towns.map((town) => <GeneralChoice key={town} label={town} selected={v.town === town} onPress={() => set('town', town)} />)}</View>
      {field('street', 'Улица')}{field('house', 'Дом')}{field('entrance', 'Подъезд')}
      {field('floor', 'Этаж')}{field('flat', 'Офис / квартира')}
      {highlight('addressComment', <Field label="Комментарий к адресу" help={getFieldHelp('address.comment')} value={v.addressComment} multiline onChangeText={(text) => set('addressComment', text)} />)}
    </Panel> : null}
    {has('details') ? <Panel style={panelStyle}>
      {highlight('description', <Field label="Комментарий" help={getFieldHelp('event.description')} value={v.description} multiline onChangeText={(text) => set('description', text)} />)}
      {showTransfer ? <>
        <GeneralChoice label="Передано коллеге" help={getFieldHelp('event.transfer')} selected={v.isTransferred} onPress={() => set('isTransferred', !v.isTransferred)} />
        {v.isTransferred ? <>
          <SectionTitle>Коллега</SectionTitle>
          <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.options}>
            {clients.map((client) => <GeneralChoice key={client._id} label={getEventCardClientName(client)} selected={v.colleagueId === client._id} onPress={() => set('colleagueId', client._id)} />)}
          </ScrollView>
          {!clients.length ? <Text style={styles.muted}>Сначала добавьте коллегу в список клиентов.</Text> : null}
        </> : null}
      </> : null}
      {draft.source?.importedFromFile ? <GeneralChoice label="Импорт из файла проверен" help={getFieldHelp('event.importChecked')} selected={v.fileImportChecked} onPress={() => set('fileImportChecked', !v.fileImportChecked)} />
        : draft.source && !draft.source.calendarImportChecked ? <GeneralChoice label="Проверка импорта завершена" help={getFieldHelp('event.importChecked')} selected={v.calendarImportChecked} onPress={() => set('calendarImportChecked', !v.calendarImportChecked)} /> : null}
      {field('requestCreatedAt', 'Дата заявки', '2026-10-01 12:00')}
    </Panel> : null}
    {has('status') ? <Panel style={panelStyle}>
      {v.status === 'canceled' ? field('cancelReason', 'Причина отмены') : null}
      {v.status === 'canceled' && !v.eventDate && !v.dateEnd ? (
        <Text style={styles.muted}>После сохранения ищите заявку в разделе «Прошедшие» по фильтру «Только отменённые».</Text>
      ) : null}
      {!group ? <SectionTitle help={getFieldHelp('event.status')}>Статус</SectionTitle> : null}
      <View style={styles.options}>{([['draft', 'Заявка'], ['active', 'Подтверждено'], ['closed', 'Закрыто'], ['canceled', 'Отменено']] as const)
        .map(([value, label]) => <GeneralChoice key={value} label={label} selected={v.status === value} onPress={() => set('status', value)} />)}</View>
    </Panel> : null}
  </View>
}
export const GeneralChoice = ({ label, help, selected, onPress }: { label: string; help?: string; selected: boolean; onPress: () => void }) => {
  const styles = useThemeStyles(createStyles)
  const choice = <Pressable accessibilityRole="button" accessibilityState={{ selected }} onPress={onPress}
    style={({ pressed }) => [styles.choice, selected && styles.selected, pressed && styles.pressed]}>
    <Text style={[styles.text, selected && styles.selectedText]}>{label}</Text>
  </Pressable>
  return help ? <View style={styles.options}>{choice}<FieldHelp label={label} text={help} /></View> : choice
}
const createStyles = (p: Palette) => StyleSheet.create({
  section: { gap: 12 },
  options: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { maxWidth: '100%', flexShrink: 1, minHeight: 44, padding: 10, borderRadius: 8, borderWidth: 1, borderColor: p.border, justifyContent: 'center' },
  selected: { backgroundColor: p.primary, borderColor: p.primary }, text: { fontFamily: typography.fontFamily, color: p.text, fontSize: 14, flexShrink: 1 },
  selectedText: { color: p.onPrimary }, pressed: { opacity: 0.82 }, muted: { color: p.cardMuted, fontSize: 13, lineHeight: 19 },
})
