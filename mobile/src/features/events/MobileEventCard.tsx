import { EventServiceLine } from './EventServiceLine'
import { useEventClock } from './useEventClock'
import { EventImportantNote } from './EventImportantNote'
import { eventPlainText, importantNoteText } from '../../shared/domain/eventForm'
import { EventClientReviewStatus } from '../reviews/EventClientReviewStatus'
import { ProposalStatusChip } from '../proposals/ProposalStatus'
import type { ProposalStatus } from '../proposals/api'
import { EventCardClientLookup, EventCardClientState } from './EventCardClient'
import { typography } from '../../shared/ui/theme'
import { SwipeCard, protectCardControl } from '../../shared/ui/SwipeCard'
import { useState } from 'react'
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native'
import { router } from 'expo-router'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import type { Client, Event, Service, Transaction } from '../../shared/domain/types'
import { suggestWorkStatus } from '../../shared/domain/suggestWorkStatus.generated'
import { Surface } from '../../shared/ui/components'
import { QuickActionsSheet, QuickContacts, openContactUrl } from '../../shared/ui/QuickContacts'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import type { Palette } from '../../shared/ui/theme'
import type { EventCalendarOccurrence } from './calendar'
import { buildEventNavigationLinks } from './navigation'
import { eventInScope, eventIncomingSource, isEventImportChecked, type ListEvent } from './filters'
import { CalendarSyncIndicator } from './CalendarSyncIndicator'
import { calendarSyncLabel, needsCalendarSettings, useCalendarSyncInfo, useRetryCalendarSync } from './calendarSync'
import { formatEventCardMoney, getEventCardAddress, getEventCardAttention,
  getEventCardClientName, getEventCardFinance, getEventCardMoneyText, getEventCardTaskPresentation, getEventCardStatus,
  getEventCardStatusKey, getEventCardTitle, getEventCardDateParts, getEventCardRequestDate } from './eventCard'

type Props = {
  event: ListEvent & { isDemo?: boolean }; defaultTown?: string; client?: Client; clientsById?: ReadonlyMap<string, Client>
  services: Service[]; transactions: Transaction[]; occurrence?: EventCalendarOccurrence
  testID: string; onPress: () => void; loading?: boolean; error?: string; proposalStatus?: ProposalStatus
}

const workStatuses = { draft: 'Заявка', active: 'Подтверждено', closed: 'Закрыто', canceled: 'Отменено' }
export const MobileEventCard = ({ event, defaultTown, client, clientsById, services, transactions, occurrence, testID, onPress, loading = false, error, proposalStatus }: Props) => {
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const { width } = useWindowDimensions()
  const [sheet, setSheet] = useState<'actions' | 'contacts' | 'status' | 'services' | 'important' | 'comment' | null>(null)
  const comment = eventPlainText(event.description)
  const importantNote = importantNoteText(event.importantNote)
  const calendar = useCalendarSyncInfo(event)
  const calendarRetry = useRetryCalendarSync(event._id)
  const now = useEventClock(event.additionalEvents)
  const status = getEventCardStatus(event, now)
  const finance = getEventCardFinance(event, transactions)
  const attention = getEventCardAttention(event, transactions, now)
  const address = getEventCardAddress(event, defaultTown)
  const endOnly = !event.eventDate && Boolean(event.dateEnd)
  const date = getEventCardDateParts(endOnly ? event.dateEnd : event.eventDate)
  const requestDate = date ? null : getEventCardRequestDate(event)
  const dateLabel = date
    ? endOnly ? `До ${date.day} ${date.month} ${date.time}` : ''
    : requestDate ? `Без даты, заявка от ${requestDate}` : 'Без даты'
  const source = eventIncomingSource(event)
  const otherContacts = (event.otherContacts || []).filter((contact) => contact.clientId)
  // Reserve room for the client name; extra channels stay available in the contact menu.
  const quickContactsWidth = width - 132 - (otherContacts.length ? 48 : 0)
  const selectedTask = occurrence?.kind === 'contact' ? (event.additionalEvents || []).find((task, index) =>
    occurrence.key === `${event._id}:contact:${task._id || index}`) : null
  const taskInfo = selectedTask ? getEventCardTaskPresentation(selectedTask, now) : attention?.dateLabel ? attention : null
  const attentionTone = taskInfo?.linkedTone ? palette.notice[taskInfo.linkedTone]
    : selectedTask?.done ? palette.status.tomorrow : taskInfo ? palette.status[taskInfo.temporalTone] : palette.status.overdue
  const busy = (loading && !event.clientId) || event.syncStatus === 'syncing'
  const canChangeStatus = !busy && !event.isDemo
  const syncError = error || (event.syncStatus === 'failed' ? 'Не удалось синхронизировать' : event.syncStatus === 'conflict' ? 'Конфликт изменений' : '')
  const pastRequest = event.status === 'draft' && Boolean(event.eventDate) && eventInScope(event, 'past', new Date())
  const profitTone = palette.eventCardProfit[finance.net < 0 ? 'negative' : finance.net > 0 ? 'positive' : 'zero']
  const mapUrl = buildEventNavigationLinks(event.address)[0]?.url
  const indicator = (name: keyof typeof MaterialCommunityIcons.glyphMap, label: string, color: string) =>
    <MaterialCommunityIcons accessible accessibilityLabel={label} name={name} size={15} color={color} />
  const navigate = (path: string) => { setSheet(null); router.push(path as never) }
  const suggestedStatus = suggestWorkStatus(event)
  const chooseStatus = (decision: Event['status']) => {
    setSheet(null)
    if (decision === event.status) return
    router.push({ pathname: '/events/edit/[id]', params: { id: event._id, decision, section: decision === 'closed' ? 'finance' : 'general' } } as never)
  }
  return <View style={styles.outer}>
    <SwipeCard id={testID} action="status"
      edit={!busy && !sheet && !event.isDemo && event.status !== 'closed' ? () => navigate(`/events/edit/${event._id}`) : undefined}
      right={canChangeStatus && !sheet ? () => setSheet('status') : undefined}>
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={[getEventCardTitle(event, services), status.label, dateLabel, calendarSyncLabel(calendar.status)].filter(Boolean).join(', ')}
      accessibilityState={{ busy, disabled: busy }} disabled={busy} onPress={onPress} style={({ pressed }) => pressed && styles.pressed}>
      <Surface style={[styles.shell, width < 420 && styles.compactShell, pastRequest && styles.pastRequestShell]} testID={`${testID}-shell`}>
        <View testID={`${testID}-marker`} style={[styles.marker, { backgroundColor: palette.eventCardMarker[getEventCardStatusKey(event)] }]} />
        <View style={styles.header}>
          {event.isTransferred ? indicator('share-outline', 'Передано коллеге', palette.notice.warning.text) : null}
          {event.isByContract ? indicator('file-document-check-outline', 'По договору', palette.notice.info.text) : null}
          {!isEventImportChecked(event) ? indicator('alert-outline', 'Импорт не проверен', palette.notice.warning.text) : null}
          <CalendarSyncIndicator status={calendar.status} decorative />

          <View style={styles.heading}>
            <Text style={styles.title} numberOfLines={1} ellipsizeMode="tail">{event.eventType?.trim() || 'Событие не указано'}</Text>
            <EventServiceLine services={services} onShow={() => setSheet('services')} />
          </View>
          {comment ? <Pressable onTouchStart={protectCardControl} accessibilityRole="button"
            accessibilityLabel="Открыть комментарий" style={styles.comment}
            onPress={e => { e.stopPropagation(); setSheet('comment') }}>
            <MaterialCommunityIcons name="comment-text-outline" size={18} color={palette.cardMuted} />
          </Pressable> : null}
        </View>
        <Pressable testID={`${testID}-overflow`} onTouchStart={protectCardControl} accessibilityRole="button" accessibilityLabel="Действия с работой" accessibilityState={{ expanded: sheet === 'actions', disabled: busy }}
          disabled={busy} style={styles.overflow} onPress={(e) => { e.stopPropagation(); setSheet('actions') }}>
          <MaterialCommunityIcons name="dots-vertical" size={22} color={palette.cardMuted} />
        </Pressable>
        {importantNote ? <EventImportantNote value={importantNote} onShow={() => setSheet('important')} /> : null}
        <View style={[styles.middle, width < 400 && { gap: 6 }]}>
          <View style={styles.date} testID={`${testID}-date`}>
            {date ? <><View testID={`${testID}-date-heading`} style={styles.dateHeading}><Text style={styles.weekday}>{endOnly ? 'До' : date.weekday}</Text><Text style={[styles.day, width < 420 && styles.compactDay]}>{date.day}</Text></View><Text style={styles.month}>{date.month.toLocaleLowerCase('ru-RU')}</Text><Text style={styles.meta}>{date.time}</Text></>
              : <>
                <Text style={styles.undated}>Без даты</Text>
                {requestDate ? <>
                  <Text style={[styles.requestDate, styles.requestCaption]}>Заявка</Text>
                  <Text style={styles.requestDate}>{requestDate}</Text>
                </> : null}
              </>}
          </View>
          <View style={styles.details}>
            <View style={styles.address}>
              <Text numberOfLines={1} style={[styles.meta, styles.addressText]}>{address || '-'}</Text>
              {mapUrl ? <Pressable testID={`${testID}-map-target-40-android-e`} accessibilityRole="link" accessibilityLabel={`Открыть адрес в 2ГИС: ${address || 'Координаты места'}`}
                style={styles.mapButton} onTouchStart={protectCardControl} onPress={(e) => { e.stopPropagation(); void openContactUrl(mapUrl) }}>
                <MaterialCommunityIcons name="map-marker-outline" size={18} color={palette.primary} />
              </Pressable> : null}
            </View>
            {pastRequest ?
              <View style={styles.pastRequest}><Text style={styles.requestLabel}>Заявка</Text><Text style={styles.muted}>Дата прошла — уточните результат</Text></View> : null}
            {taskInfo || attention ? <View style={styles.attentionRow}>
              <View testID={`${testID}-reminder`} style={[styles.attention, { backgroundColor: attentionTone.background, borderColor: attentionTone.border }]}>
                {taskInfo ? <><Text style={[styles.attentionDate, { color: attentionTone.text }]}>{taskInfo.dateLabel}</Text>
                  <Text numberOfLines={2} style={[styles.attentionText, { color: attentionTone.text }]}>{taskInfo.title}</Text></>
                  : <Text numberOfLines={2} style={[styles.attentionText, { color: attentionTone.text }]}>{attention?.label}</Text>}
              </View>
              {!selectedTask && attention && attention.hiddenCount > 0 ? <Text style={[styles.attentionCount, { color: attentionTone.text, backgroundColor: attentionTone.background, borderColor: attentionTone.border }]}>+{attention.hiddenCount}</Text> : null}
            </View> : null}
          </View>
          <View style={[styles.amount, taskInfo && width < 400 && { maxWidth: '35%' }]}>
            {finance.hasObligations ? <Text style={styles.obligation} numberOfLines={1}>Обязательство</Text> : null}
            {source ? <Text style={styles.source} numberOfLines={1}>{source}</Text> : null}
            {event.status === 'closed' ? <Text accessibilityLabel={`Итог: ${formatEventCardMoney(finance.net)}`} style={[styles.money, styles.profit, { color: profitTone.text, backgroundColor: profitTone.background, borderColor: profitTone.border }]}>{formatEventCardMoney(finance.net)}</Text>
              : <Text style={[styles.money, finance.paid > 0 && (finance.paid === finance.contractSum || finance.contractSum <= 0) && styles.paid]}>{finance.paid > 0 && finance.contractSum > 0 && finance.paid !== finance.contractSum
                ? <><Text style={styles.paid}>{formatEventCardMoney(finance.paid).replace(' ₽', '')}</Text>{` / ${formatEventCardMoney(finance.contractSum)}`}</>
                : getEventCardMoneyText(finance)}</Text>}
          </View>
        </View>
        <View style={styles.footer} onTouchStart={protectCardControl} testID={`${testID}-footer`}>
          {!client && event.clientId ? <EventCardClientLookup key={event.clientId} clientId={event.clientId} availableWidth={quickContactsWidth} />
            : <EventCardClientState client={client} state={client ? 'found' : 'none'} availableWidth={quickContactsWidth} />}
          {otherContacts.length ? <Pressable accessibilityRole="button" accessibilityLabel={`Дополнительные контакты: ${otherContacts.length}`}
            accessibilityState={{ expanded: sheet === 'contacts' }} style={styles.contactsMore}
            onPress={(e) => { e.stopPropagation(); setSheet('contacts') }}><Text style={styles.moreText}>+{otherContacts.length}</Text></Pressable> : null}
        </View>
        {!event._id.startsWith('local-') && !event.isDemo ? <EventClientReviewStatus eventId={event._id} /> : null}
        {!event.isDemo ? <ProposalStatusChip status={proposalStatus} /> : null}
        {event.syncStatus === 'pending' ? <Text style={styles.pending}>Ожидает отправки</Text> : null}
        {busy ? <View testID={`${testID}-loading`} style={styles.loading} pointerEvents="auto"><ActivityIndicator accessibilityLabel="Загрузка" color={palette.primary} /></View> : null}
        {syncError ? <Pressable testID={`${testID}-error`} accessibilityRole="button" accessibilityLabel={`${syncError}. Открыть синхронизацию`}
          style={styles.error} onTouchStart={protectCardControl} onPress={(e) => { e.stopPropagation(); router.push('/sync' as never) }}><Text style={styles.errorText}>{syncError}</Text></Pressable> : null}
      </Surface>
    </Pressable>
    </SwipeCard>
    <QuickActionsSheet title={sheet === 'important' ? 'Важно' : sheet === 'comment' ? 'Комментарий' :
      sheet === 'services' ? 'Услуги' : sheet === 'status' ? 'Изменить статус' : sheet === 'contacts' ? 'Дополнительные контакты' : 'Действия с работой'} visible={sheet !== null} onClose={() => setSheet(null)}>
      {sheet === 'important' || sheet === 'comment' ?
        <Text selectable style={styles.noteText}>{sheet === 'important' ? importantNote : comment}</Text>
      : sheet === 'services' ? services.filter(item => item.title?.trim()).map((service, index) => (
          <View key={service._id + ':' + index} style={styles.contactRow}><Text style={styles.actionText}>{service.title}</Text></View>
        )) : sheet === 'status' ? (Object.keys(workStatuses) as Event['status'][]).map(value =>
        <ButtonRow key={value} title={workStatuses[value] + (value === event.status ? ' · текущий' : value === suggestedStatus ? ' · следующий' : '')}
          onPress={() => chooseStatus(value)} />)
        : sheet === 'contacts' ? otherContacts.map((contact, index) => {
        const other = clientsById?.get(contact.clientId!)
        return <View key={`${contact.clientId}:${index}`} style={styles.contactRow}>
          <Text style={styles.contactName}>{other ? getEventCardClientName(other) : 'Контакт недоступен'}</Text>
          {contact.comment ? <Text style={styles.meta}>{contact.comment}</Text> : null}
          <QuickContacts client={other} />
          {other ? <ButtonRow title="Открыть клиента" onPress={() => navigate(`/clients/${other._id}`)} /> : null}
        </View>
      }) : <>
        <ButtonRow title="Открыть" onPress={() => { setSheet(null); onPress() }} />
        {event.status !== 'closed' ? <ButtonRow title="Редактировать" onPress={() => navigate(`/events/edit/${event._id}`)} /> : null}
        {canChangeStatus ? <ButtonRow title="Изменить статус" onPress={() => setSheet('status')} /> : null}
        <ButtonRow title="Документы" onPress={() => navigate(`/events/${event._id}/documents`)} />
        {event.status === 'active' ? <ButtonRow title="Добавить оплату или расход" onPress={() => {
          setSheet(null); router.push({ pathname: '/finance/edit/new', params: { eventId: event._id, clientId: event.clientId || '' } } as never)
        }} /> : null}
        {client ? <ButtonRow title="Открыть клиента" onPress={() => navigate(`/clients/${client._id}`)} /> : null}
        {calendar.status === 'failed' ? <>
          {needsCalendarSettings(calendar.error) ? <ButtonRow title="Открыть интеграции" onPress={() => navigate('/more/integrations')} /> : null}
          <ButtonRow title="Повторить синхронизацию" disabled={calendarRetry.busy} onPress={() => { setSheet(null); void calendarRetry.retry() }} />
        </> : null}
        {syncError || event.syncStatus === 'pending' ? <ButtonRow title="Синхронизация" onPress={() => navigate('/sync')} /> : null}
      </>}
    </QuickActionsSheet>
  </View>
}
function ButtonRow({ title, onPress, disabled = false }: { title: string; onPress: () => void; disabled?: boolean }) {
  const styles = useThemeStyles(createStyles)
  return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled}
    onPress={onPress} style={({ pressed }) => [styles.action, (pressed || disabled) && styles.pressed]}><Text style={styles.actionText}>{title}</Text></Pressable>
}
const createStyles = (palette: Palette) => StyleSheet.create({
  outer: { paddingHorizontal: 8, paddingVertical: 4 }, pressed: { opacity: 0.82 },
  // Measured rows: minimum shell 184, grows for accessibility font sizes. No fixed getItemLayout.
  shell: { minHeight: 184, paddingVertical: 12, paddingLeft: 20, paddingRight: 16, gap: 0, borderRadius: 14, overflow: 'hidden' }, compactShell: { paddingVertical: 10, paddingLeft: 16, paddingRight: 12 }, pastRequestShell: { minHeight: 248 },
  marker: { position: 'absolute', left: 0, width: 4, top: 12, bottom: 12, borderTopRightRadius: 4, borderBottomRightRadius: 4 },
  header: { paddingBottom: 8, paddingRight: 42, flexDirection: 'row', alignItems: 'center', gap: 4, borderBottomWidth: 1, borderColor: palette.border },
  heading: { flex: 1, minWidth: 0, gap: 2 },
  comment: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  noteText: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 16, lineHeight: 23, paddingVertical: 8 },
  title: { fontFamily: typography.fontFamily, fontSize: 17, color: palette.cardTitle, fontWeight: '600', lineHeight: 21 },
  overflow: { position: 'absolute', top: 0, right: 0, width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  middle: { flexGrow: 1, flexDirection: 'row', gap: 12, paddingRight: 4 },
  date: { width: 58, borderRightWidth: 1, borderColor: palette.border, justifyContent: 'flex-start', alignItems: 'center', paddingVertical: 8 },
  dateHeading: { flexDirection: 'row', alignItems: 'baseline', gap: 3 },
  undated: { fontFamily: typography.fontFamily, fontSize: 12, fontWeight: '600', textAlign: 'center', color: palette.cardTitle },
  requestCaption: { marginTop: 6 },
  requestDate: { fontFamily: typography.fontFamily, fontSize: 12, textAlign: 'center', color: palette.cardMeta },
  weekday: { fontFamily: typography.fontFamily, fontSize: 14, color: palette.cardMeta },
  compactDay: { fontFamily: typography.fontFamily, fontSize: 20 }, day: { fontFamily: typography.fontFamily, fontSize: 24, fontWeight: '600', color: palette.cardTitle },
  month: { fontFamily: typography.fontFamily, fontSize: 16, fontWeight: '500', color: palette.generalText }, meta: { fontFamily: typography.fontFamily, fontSize: 13.12, lineHeight: 17, color: palette.cardMeta },
  muted: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 12, lineHeight: 17 }, details: { flex: 1, minWidth: 0, paddingVertical: 8, gap: 4, justifyContent: 'center' },
  address: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  addressText: { flexShrink: 1 },
  mapButton: { width: 40, minHeight: 40, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  attentionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4, minHeight: 40 },
  attention: { paddingVertical: 4, paddingHorizontal: 8, borderRadius: 8, borderWidth: 1, flexShrink: 1, alignSelf: 'flex-start' },
  attentionDate: { fontFamily: typography.fontFamily, fontSize: 12, fontWeight: '700', lineHeight: 16 }, attentionText: { fontFamily: typography.fontFamily, fontSize: 12, lineHeight: 16 },
  attentionCount: { fontFamily: typography.fontFamily, fontSize: 11, borderWidth: 1, borderRadius: 12, padding: 4 },
  pastRequest: { gap: 4 }, requestLabel: { fontFamily: typography.fontFamily, fontSize: 12, fontWeight: '600', paddingVertical: 2, paddingHorizontal: 8, borderWidth: 1, borderRadius: 999, alignSelf: 'flex-start', color: palette.status.today.text, backgroundColor: palette.status.today.background, borderColor: palette.status.today.border },
  amount: { minWidth: 92, maxWidth: '40%', alignItems: 'flex-end', justifyContent: 'center', paddingVertical: 8, gap: 3 },
  obligation: { fontFamily: typography.fontFamily, color: palette.notice.warning.text, backgroundColor: palette.notice.warning.background, height: 20, fontSize: 11, paddingHorizontal: 8, borderRadius: 999, textAlignVertical: 'center' },
  source: { fontFamily: typography.fontFamily, color: palette.status.neutral.text, backgroundColor: palette.status.neutral.background, borderColor: palette.status.neutral.border, borderWidth: 1, fontSize: 12, lineHeight: 14, fontWeight: '600', paddingVertical: 2, paddingHorizontal: 8, borderRadius: 999 },
  profit: { minWidth: 92, paddingVertical: 6, paddingHorizontal: 12, borderWidth: 1, borderRadius: 999, textAlign: 'center' }, money: { fontFamily: typography.fontFamily, fontSize: 15.2, lineHeight: 18, fontWeight: '600', color: palette.cardTitle, textAlign: 'right' },
  paid: { color: palette.notice.success.text },
  footer: { minHeight: 44, paddingTop: 8, flexDirection: 'row', alignItems: 'center', borderTopWidth: 1, borderColor: palette.border },
  client: { fontFamily: typography.fontFamily, flex: 1, minWidth: 0, color: palette.cardMeta, fontSize: 13.12 }, missing: { color: palette.notice.danger.text },
  contactsMore: { minWidth: 48, minHeight: 48, borderRadius: 8, borderWidth: 1, backgroundColor: palette.contactButton.background, borderColor: palette.contactButton.border, alignItems: 'center', justifyContent: 'center' }, moreText: { fontFamily: typography.fontFamily, color: palette.primary, fontSize: 12, fontWeight: '600' },
  pending: { fontFamily: typography.fontFamily, position: 'absolute', top: 40, right: 4, color: palette.cardMuted, fontSize: 9, backgroundColor: palette.canvas },
  loading: { ...StyleSheet.absoluteFillObject, backgroundColor: palette.secondaryBackground, alignItems: 'center', justifyContent: 'center' },
  error: { position: 'absolute', left: 4, right: 0, top: 40, minHeight: 32, backgroundColor: palette.notice.danger.background, padding: 6 },
  errorText: { fontFamily: typography.fontFamily, color: palette.notice.danger.text, fontSize: 12 }, action: { minHeight: 48, justifyContent: 'center', paddingVertical: 12 }, actionText: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 16 },
  contactRow: { paddingVertical: 8, borderBottomWidth: 1, borderColor: palette.border }, contactName: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 16, fontWeight: '600' },
})
