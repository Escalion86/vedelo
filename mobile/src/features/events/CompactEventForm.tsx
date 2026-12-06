import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { SafeAreaView } from 'react-native-safe-area-context'
import { Button, CompactField as Field, Screen, SectionTitle, Surface } from '../../shared/ui/components'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { radius, spacing, typography, type Palette } from '../../shared/ui/theme'
import { getFieldHelp } from '../../shared/domain/fieldHelp'
import type { Client, Service } from '../../shared/domain/types'
import type { EventDraft } from '../../shared/domain/eventForm'
import { EventGeneralSection, GeneralChoice } from './EventGeneralSection'
import { EventContactsSection, type EventContactsSectionProps } from './EventContactsSection'
import { EventFinanceSection, type EventFinanceSectionProps } from './EventFinanceSection'
import { CompactEventSection } from './CompactEventSection'
import { EventAiHighlight } from './EventAiHighlight'
import { clientSummary, compactFieldGroups, datesSummary, financeSummary, tasksSummary, transferSummary, type CompactSectionId } from './compactEventFormHelpers'
import { formatEventAddress } from './navigation'

export type CompactEventFormProps = {
  draft: EventDraft; onChange: (draft: EventDraft) => void; clients: Client[]; services: Service[]
  eventTypes: string[]; towns: string[]; showTransfer: boolean; genitive: string
  aiFields: ReadonlySet<string>; onManualEdit: (keys: string[]) => void
  openSections: ReadonlySet<CompactSectionId>; onToggle: (id: CompactSectionId) => void
  invalid?: { section: CompactSectionId; message: string }
  onRevealInvalid?: (section: View) => void
  contacts: Pick<EventContactsSectionProps, 'onCreateClient' | 'onOpenClient'>
  finance: Omit<EventFinanceSectionProps, 'draft' | 'onChange' | 'group' | 'aiFields' | 'onManualEdit'>
  /** Будущие модули включаются родителем только после появления реального файла и проверки доступа. */
  proposalsSection?: ReactNode; clientReviewSection?: ReactNode
}
export function CompactEventForm(props: CompactEventFormProps) {
  const { draft, clients, services, aiFields, onManualEdit } = props
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const invalidRef = useRef<View>(null)
  const { invalid, onRevealInvalid } = props
  useEffect(() => {
    if (!invalid || !onRevealInvalid) return
    const frame = requestAnimationFrame(() => {
      if (invalidRef.current) onRevealInvalid(invalidRef.current)
    })
    return () => cancelAnimationFrame(frame)
  }, [invalid, onRevealInvalid])
  const [serviceSelection, setServiceSelection] = useState<EventDraft | null>(null)
  const [selectionEdits, setSelectionEdits] = useState<Set<string>>(() => new Set())
  const common = { draft, onChange: props.onChange, aiFields, onManualEdit }
  const general = { ...common, services, clients, eventTypes: props.eventTypes, towns: props.towns, showTransfer: props.showTransfer, genitive: props.genitive }
  const v = draft.values
  const section = (id: CompactSectionId, icon: ComponentProps<typeof CompactEventSection>['icon'], title: string, summary: string, body: ReactNode, help?: string) => {
    const error = invalid?.section === id ? invalid.message : undefined
    return <CompactEventSection
      key={id} id={id} icon={icon} title={title} summary={summary} help={help} open={props.openSections.has(id)} onToggle={() => props.onToggle(id)}
      sectionRef={error ? invalidRef : undefined} error={error} last={id === 'status'}
      ai={compactFieldGroups[id].some(key => aiFields.has(key))}>{body}</CompactEventSection>
  }
  const selectedServices = draft.serviceIds.map(id => ({ id, title: services.find(service => service._id === id)?.title || 'Услуга' }))
  const statusLabel = { draft: 'Заявка', active: 'Подтверждено', closed: 'Закрыто', canceled: 'Отменено' }[v.status]
  const address = formatEventAddress({ town: v.town, street: v.street, house: v.house, entrance: v.entrance, floor: v.floor, flat: v.flat, comment: v.addressComment })
  return <Surface style={styles.form}>
    {section('client', 'account-outline', 'Клиент и прочие контакты', clientSummary(draft, clients),
      <EventContactsSection {...common} {...props.contacts} clients={clients} group="contacts" description={<EventDescription {...common} />} />)}
    {section('services', 'playlist-plus', `Услуги и тип ${props.genitive}`, [v.eventType, selectedServices.map(service => service.title).join(', ')].filter(Boolean).join(' · ') || 'Не выбрано', <>
      <EventAiHighlight field="servicesIds" active={aiFields.has('servicesIds')}>
        <View style={styles.services}>
          <SectionTitle help={getFieldHelp('event.services')}>Услуги</SectionTitle>
          {selectedServices.length ? <View style={styles.choices}>
            {selectedServices.map(service => <Pressable key={service.id} accessibilityRole="button" accessibilityLabel={`Убрать услугу «${service.title}»`}
              onPress={() => { onManualEdit(['servicesIds']); props.onChange({ ...draft, serviceIds: draft.serviceIds.filter(id => id !== service.id) }) }}
              style={({ pressed }) => [styles.service, pressed && styles.pressed]}>
              <Text style={styles.serviceTitle}>{service.title}</Text>
              <MaterialCommunityIcons name="close" size={16} color={palette.cardMuted} />
            </Pressable>)}
          </View> : null}
          <Button title="Выбрать услуги" variant="secondary" onPress={() => {
            setSelectionEdits(new Set())
            setServiceSelection({ ...draft, values: { ...v }, serviceIds: [...draft.serviceIds] })
          }} />
        </View>
      </EventAiHighlight>
      <EventType {...general} />
      {props.eventTypes.length ? <View style={styles.choices}>{props.eventTypes.map(type => <GeneralChoice key={type}
        label={type} selected={v.eventType === type} onPress={() => {
          onManualEdit(['eventType'])
          props.onChange({ ...draft, values: { ...v, eventType: type } })
        }} />)}</View> : null}
    </>)}
    {section('dates', 'calendar-clock-outline', 'Дата и время', datesSummary(v.eventDate, v.dateEnd), <EventGeneralSection {...general} group="dates" />, getFieldHelp('event.dates'))}
    {section('location', 'map-marker-outline', 'Место проведения', address.replaceAll('\n', ' · ') || 'Не указано', <EventGeneralSection {...general} group="location" />)}
    {section('finance', 'currency-rub', 'Финансы', financeSummary(v, props.finance.transactions, props.finance.transactionsError), <EventFinanceSection {...common} {...props.finance} group="finance" />)}
    {section('tasks', 'bell-outline', 'Задачи/События', tasksSummary(draft.tasks), <EventContactsSection {...common} {...props.contacts} clients={clients} group="tasks" />, getFieldHelp('event.tasks'))}
    {section('documents', 'paperclip', 'Файлы и документы', `Документов: ${props.finance.documentsCount}`, <EventFinanceSection {...common} {...props.finance} group="documents" />, getFieldHelp('documents.event'))}
    {props.proposalsSection}
    {props.clientReviewSection}
    {section('details', 'tune-variant', 'Другие детали', transferSummary(draft, clients) || (props.showTransfer ? 'Дата заявки, передача коллеге' : 'Дата заявки'), <EventGeneralSection {...general} group="details" />)}
    {section('status', 'flag-outline', `Статус: ${statusLabel}`, 'Изменить', <EventGeneralSection {...general} group="status" />, getFieldHelp('event.status'))}
    {serviceSelection ? <Modal visible animationType="none" onRequestClose={() => setServiceSelection(null)}>
      <SafeAreaView testID="event-service-picker" style={styles.modal}><Screen keyboardShouldPersistTaps="handled">
        <SectionTitle>{`Выбор услуг и типа ${props.genitive}`}</SectionTitle>
        <EventGeneralSection {...general} draft={serviceSelection} aiFields={undefined} onManualEdit={keys => setSelectionEdits(current => new Set([...current, ...keys]))} group="services" onChange={setServiceSelection} />
        <Button title="Применить услуги" onPress={() => {
          onManualEdit([...selectionEdits])
          props.onChange({ ...draft, serviceIds: serviceSelection.serviceIds, values: { ...v, eventType: serviceSelection.values.eventType } })
          setServiceSelection(null)
        }} />
        <Button title="Отмена выбора услуг" variant="secondary" onPress={() => setServiceSelection(null)} />
      </Screen></SafeAreaView>
    </Modal> : null}
  </Surface>
}
// Те же контролы и тот же draft в обеих компоновках; описание относится к клиентскому запросу.
function EventType({ draft, onChange, aiFields, onManualEdit, genitive }: Pick<CompactEventFormProps, 'draft' | 'onChange' | 'aiFields' | 'onManualEdit' | 'genitive'>) {
  return <EventAiHighlight active={aiFields.has('eventType')} field="eventType"><Field testID="event-type" label={`Тип ${genitive}`} help={getFieldHelp('event.type')} value={draft.values.eventType} onChangeText={eventType => {
    onManualEdit(['eventType']); onChange({ ...draft, values: { ...draft.values, eventType } })
  }} /></EventAiHighlight>
}
function EventDescription({ draft, onChange, aiFields, onManualEdit }: Pick<CompactEventFormProps, 'draft' | 'onChange' | 'aiFields' | 'onManualEdit'>) {
  return <EventAiHighlight active={aiFields.has('description')} field="description"><Field label="Описание" multiline help={getFieldHelp('event.description')} value={draft.values.description} onChangeText={description => {
    onManualEdit(['description']); onChange({ ...draft, values: { ...draft.values, description } })
  }} /></EventAiHighlight>
}
const createStyles = (p: Palette) => StyleSheet.create({
  form: { paddingVertical: 0, paddingHorizontal: spacing.sm, gap: 0, elevation: 0, shadowOpacity: 0 },
  modal: { flex: 1, backgroundColor: p.canvas },
  services: { gap: spacing.sm },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  service: { maxWidth: '100%', minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md,
    borderRadius: radius.md, borderWidth: 1, borderColor: p.border, backgroundColor: p.toolbarBackground },
  serviceTitle: { flexShrink: 1, fontFamily: typography.fontFamily, color: p.text, fontSize: 14 },
  pressed: { backgroundColor: p.rowPressed },
})
