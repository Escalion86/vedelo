'use client'

import cn from 'classnames'
import { useAtomValue } from 'jotai'
import { useMemo } from 'react'
import { isEventImportChecked } from '@helpers/fileImport.mjs'
import { suggestWorkStatus } from '@helpers/suggestWorkStatus.mjs'
import { EVENT_STATUSES, EVENT_STATUSES_SIMPLE } from '@helpers/constants'
import formatAddress from '@helpers/formatAddress'
import { modalsFuncAtom } from '@state/atoms'
import servicesAtom from '@state/atoms/servicesAtom'
import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { resolveEventFormVariant } from '@helpers/eventFormVariant.mjs'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faShare,
  faTriangleExclamation,
  faFileContract,
  // faCircleCheck,
  // faBan,
  faUserSlash,
  // faClock,
} from '@fortawesome/free-solid-svg-icons'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import CabinetIcon from '@components/CabinetIcon'
import ImportantNote from '@components/ImportantNote'
import sanitizeHtml from '@helpers/sanitizeHtml'
import CardButtons from '@components/CardButtons'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import CardOverlay from '@components/CardOverlay'
import CardActions from '@components/CardActions'
import CardWrapper from '@components/CardWrapper'
import DropDown from '@components/DropDown'
import StatusChip from '@components/StatusChip'
import { isPastRequest } from '@helpers/pastRequests'
import EventProposalStatus from '@components/EventProposalStatus'
import EventClientReviewStatus from '@components/EventClientReviewStatus'
import EventCalendarSyncIndicator from '@components/EventCalendarSyncIndicator'
import {
  getLinkedEventPhase,
  isAdditionalEventDone,
  isWaitingForDeposit,
} from '@helpers/additionalEvents'
import { useEventClock } from '@helpers/useEventClock'
import getGoogleCalendarLinkFromText from '@helpers/getGoogleCalendarLinkFromText'
import getPersonFullName from '@helpers/getPersonFullName'
import { getEventIncomingSourceLabel } from '@helpers/eventSource'
import { getEventExtraContactDisplays } from '@helpers/eventTransferDisplay'
import styles from './EventCard.module.css'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useEventQuery } from '@helpers/useEventsQuery'
import useEventCalendarSync from '@helpers/useEventCalendarSync'
import { useTransactionsQuery } from '@helpers/useTransactionsQuery'
import { transactionsForEvent } from '@helpers/transactionAllocations.mjs'
import { paymentSummary } from '@helpers/paymentSummary.mjs'
import { resolveWorkItemTerminology } from '@helpers/workItemTerminology.mjs'
import EventCardServices from './EventCardServices'
import CardContacts from './CardContacts'
import card from './RecordCard.module.css'

const shortDate = (value) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date
    .toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'short',
      year:
        date.getFullYear() === new Date().getFullYear() ? undefined : '2-digit',
    })
    .replace('.', '')
    .replace(' г.', '')
}

const getEventCardDateParts = (value) => {
  const date = new Date(value)
  if (!value || Number.isNaN(date.getTime())) return null

  const month = date
    .toLocaleDateString('ru-RU', { month: 'short' })
    .replace('.', '')
  const weekday = date
    .toLocaleDateString('ru-RU', { weekday: 'short' })
    .replace('.', '')

  return {
    day: String(date.getDate()),
    month,
    weekday,
    time: date.toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
    }),
  }
}

const UndatedEventLabel = ({ event }) => {
  const value = event.requestCreatedAt ?? event.createdAt
  const created = value ? new Date(value) : null
  return (
    <div className={cn(card.date, styles.undated)}>
      <span className="card-title text-xs font-semibold">Без даты</span>
      {created && Number.isFinite(created.getTime()) ? (
        <span className="card-meta mt-1 flex flex-col text-[11px] leading-tight">
          Заявка
          <time dateTime={created.toISOString()}>
            {created.toLocaleDateString('ru-RU', {
              day: '2-digit',
              month: '2-digit',
              year: '2-digit',
            })}
          </time>
        </span>
      ) : null}
    </div>
  )
}

const linkedEventTones = { future: 'info', soon: 'today', current: 'success' }

const getAdditionalEventTone = (date, nowDate) => {
  if (date.getTime() < nowDate.getTime()) return 'overdue'

  const isToday =
    date.getFullYear() === nowDate.getFullYear() &&
    date.getMonth() === nowDate.getMonth() &&
    date.getDate() === nowDate.getDate()
  if (isToday) return 'today'

  const tomorrow = new Date(nowDate)
  tomorrow.setDate(tomorrow.getDate() + 1)
  const isTomorrow =
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate()

  return isTomorrow ? 'tomorrow' : 'upcoming'
}

const EventCard = ({
  eventId,
  style,
  event: eventProp,
  transactions: transactionsProp,
  servicesState,
  noHorizontalPadding = false,
  showClient = true,
  inList = false,
  selected = false,
  onView,
}) => {
  const { data: cachedEvent } = useEventQuery(eventId, eventProp)
  const event = eventProp ?? cachedEvent
  const calendarSync = useEventCalendarSync(event)
  const clientsQuery = useClientsQuery()
  const { data: clients = [] } = clientsQuery
  const client = useMemo(
    () => clients.find((item) => item._id === event?.clientId) ?? null,
    [clients, event?.clientId]
  )
  const clientUnspecified = !event?.clientId
  const clientLoading =
    !clientUnspecified &&
    !client &&
    (clientsQuery.isPending ||
      clientsQuery.isFetching ||
      clientsQuery.fetchStatus === 'paused')
  const clientLoadError =
    !clientUnspecified && !client && !clientLoading && clientsQuery.isError
  const clientMissing =
    !clientUnspecified && !client && !clientLoading && !clientLoadError
  const extraContactDisplays = useMemo(
    () => getEventExtraContactDisplays(event, clients),
    [clients, event]
  )
  const { data: cachedTransactions = [] } = useTransactionsQuery(undefined, {
    enabled: false,
  })
  const transactions = transactionsProp ?? cachedTransactions
  const services = useAtomValue(servicesAtom)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const loading = useAtomValue(loadingAtom('event' + eventId))
  const error = useAtomValue(errorAtom('event' + eventId))
  const siteSettings = useAtomValue(siteSettingsAtom)
  const terms = resolveWorkItemTerminology(siteSettings)
  const loggedUser = useAtomValue(loggedUserAtom)
  const useClassicForm =
    resolveEventFormVariant(loggedUser, siteSettings) === 'classic'

  const calendarLink = useMemo(() => {
    return getGoogleCalendarLinkFromText(event?.description)
  }, [event?.description])

  const serviceTitles = useMemo(
    () =>
      (event?.servicesIds ?? [])
        .map((id) =>
          services?.find((service) => service._id === id)?.title?.trim()
        )
        .filter(Boolean),
    [event?.servicesIds, services]
  )

  const { contractSum, paid, net, status, hasObligations } = useMemo(() => {
    if (!event)
      return {
        contractSum: 0,
        paid: 0,
        net: 0,
        status: null,
        hasObligations: false,
      }

    const rows = transactionsForEvent(transactions, event._id)
    const { contractSum, paid, profit, hasObligations } = paymentSummary(
      rows,
      event
    )
    const status =
      EVENT_STATUSES_SIMPLE.find((item) => item.value === event.status) ??
      EVENT_STATUSES.find((item) => item.value === event.status)
    return { contractSum, paid, net: profit, status, hasObligations }
  }, [event, transactions])

  const eventStart = event?.eventDate ? new Date(event.eventDate) : null
  const eventEnd = event?.dateEnd ? new Date(event.dateEnd) : eventStart
  const now = useEventClock(
    Boolean(event?.additionalEvents?.length || event?.depositDueAt || eventEnd), event?.additionalEvents
  )
  const rawStatus = status?.value ?? event?.status
  const needsCheck = !isEventImportChecked(event)
  const isCanceled = rawStatus === 'canceled'
  const isClosed = rawStatus === 'closed'
  const isDraft = rawStatus === 'draft'
  // const isActive = rawStatus === 'active'
  const isFinished =
    !isDraft &&
    !isCanceled &&
    !isClosed &&
    eventEnd &&
    eventEnd.getTime() < now.getTime()
  const isOrder = terms.mode === 'orders'
  const stateLabel = isClosed
    ? isOrder
      ? 'Закрыт'
      : 'Закрыто'
    : isCanceled
      ? isOrder
        ? 'Отменён'
        : 'Отменено'
      : isFinished
        ? isOrder
          ? 'Завершён'
          : 'Завершено'
        : rawStatus === 'active'
          ? 'В работе'
          : status?.name
  const coordsLink =
    event?.address?.latitude && event?.address?.longitude
      ? `dgis://2gis.ru/geo/${event.address.longitude},${event.address.latitude}`
      : null
  const searchAddress = event?.address?.street
    ? [
        event.address.town || siteSettings?.defaultTown,
        event.address.street,
        event.address.house,
      ]
        .filter(Boolean)
        .join(', ')
    : null
  const searchLink = searchAddress
    ? `https://2gis.ru/search/${encodeURIComponent(searchAddress)}`
    : null
  const mapLink = event?.address?.link2Gis || coordsLink || searchLink
  const displayAddress = useMemo(() => {
    const address = event?.address
    if (!address) return address
    const defaultTown = siteSettings?.defaultTown
    if (!defaultTown || !address?.town) return address
    const normalizedTown = String(address.town).trim().toLowerCase()
    const normalizedDefaultTown = String(defaultTown).trim().toLowerCase()
    if (normalizedTown !== normalizedDefaultTown) return address
    return { ...address, town: '' }
  }, [event?.address, siteSettings?.defaultTown])

  const waitingDeposit = isWaitingForDeposit(event, transactions)
  const depositTone = event?.depositDueAt
    ? getAdditionalEventTone(new Date(event.depositDueAt), now)
    : 'neutral'

  const incomingSourceLabel = getEventIncomingSourceLabel(event)

  const nearestAdditionalEventInfo = useMemo(() => {
    const additionalEvents = Array.isArray(event?.additionalEvents)
      ? event.additionalEvents
      : []
    if (additionalEvents.length === 0) return null

    const prepared = additionalEvents
      .map((item) => {
        if (isAdditionalEventDone(item)) return null
        const date = item?.date ? new Date(item.date) : null
        if (!date || Number.isNaN(date.getTime())) return null
        const phase = getLinkedEventPhase(item, now)
        if (phase === 'past') return null
        return {
          title: item?.title || (phase ? 'Событие' : 'Задача'),
          date,
          phase,
          tone: linkedEventTones[phase] ?? getAdditionalEventTone(date, now),
        }
      })
      .filter(Boolean)
      .sort((a, b) => a.date.getTime() - b.date.getTime())
    if (prepared.length === 0) return null

    // Сохраняем приоритет просроченных задач, но не считаем идущее событие просрочкой.
    const overdueItems = prepared.filter((item) => item.tone === 'overdue')
    const upcomingItems = prepared.filter((item) => item.tone !== 'overdue')
    const [nearest, next] = overdueItems.reverse().concat(upcomingItems)

    const day = getAdditionalEventTone(nearest.date, now)
    const timeLabel = nearest.date.toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
    })
    const prefix =
      day === 'today'
        ? 'Сегодня'
        : day === 'tomorrow'
          ? 'Завтра'
          : shortDate(nearest.date)
    return {
      title: nearest.title,
      date: nearest.date,
      dayLabel: prefix,
      timeLabel,
      phase: nearest.phase,
      relative: nearest.phase === 'soon'
        ? `Через ${Math.ceil((nearest.date - now) / 60000)} мин`
        : nearest.phase === 'current' ? 'Сейчас' : null,
      tone: nearest.tone,
      nextTone: next?.tone,
      nextPhase: next?.phase,
      totalCount: prepared.length,
      remainingCount: prepared.length - 1,
    }
  }, [event?.additionalEvents, now])

  const hiddenAdditionalCount = waitingDeposit
    ? (nearestAdditionalEventInfo?.totalCount ?? 0)
    : (nearestAdditionalEventInfo?.remainingCount ?? 0)

  const additionalStatusTone = waitingDeposit
    ? depositTone
    : (nearestAdditionalEventInfo?.tone ?? 'neutral')
  const hiddenAdditionalStatusTone = waitingDeposit
    ? (nearestAdditionalEventInfo?.tone ?? 'overdue')
    : (nearestAdditionalEventInfo?.nextTone ?? additionalStatusTone)
  const hiddenPhase = waitingDeposit
    ? nearestAdditionalEventInfo?.phase
    : nearestAdditionalEventInfo?.nextPhase

  if (!event) return null
  const addressText = formatAddress(displayAddress, '')
  const canPlan = Boolean(
    inList &&
    !loading &&
    isDraft &&
    !event.eventDate &&
    !event.dateEnd &&
    !addressText &&
    !mapLink &&
    !nearestAdditionalEventInfo &&
    !waitingDeposit &&
    modalsFunc.event?.additionalEvents
  )
  const endOnly = !event.eventDate && Boolean(event.dateEnd)
  const eventCardDate = getEventCardDateParts(
    endOnly ? event.dateEnd : event.eventDate
  )
  const eventTitle = event.eventType?.trim() || 'Тип не указан'
  const comment = event.description ?? event.comment
  const hasComment = typeof comment === 'string' &&
    !!comment.replace(/<[^>]*>|&nbsp;|\u200b/gi, '').trim()
  const importantNote = event.importantNote?.trim()
  const dateLabel = eventCardDate
    ? `${endOnly ? 'до ' : ''}${eventCardDate.day} ${eventCardDate.month}, ${eventCardDate.time}`
    : 'Без даты'

  return (
    <CardWrapper
      style={style}
      recordId={event._id}
      role="group"
      outerClassName={cn(
        noHorizontalPadding ? '' : 'px-2',
        'py-1',
        inList && styles.virtualRow
      )}
      onClick={() =>
        !loading &&
        (onView ? onView(event._id) : modalsFunc.event?.view(event._id))
      }
      onSwipeLeft={
        !loading && !isClosed && modalsFunc.event?.edit
          ? () => modalsFunc.event.edit(event._id)
          : null
      }
      onSwipeRight={
        !loading && modalsFunc.event?.statusEdit
          ? () =>
              modalsFunc.event.statusEdit(event._id, {
                initialStatus: suggestWorkStatus(event),
              })
          : null
      }
      rightAction="status"
      className={cn(
        'event-card-shell',
        card.shell,
        styles.work,
        inList && styles.roomy,
        style?.height && styles.sized,
        selected && card.selected,
        isPastRequest(event, now) && 'event-card-shell--past-request'
      )}
      noHorizontalPadding
    >
      <CardOverlay loading={loading} error={error} />
      {!loading && (
        <CardActions className="!top-0 !right-0 flex items-center">
          {hasComment && (
            <button
              type="button"
              className={styles.comment}
              aria-label="Показать комментарий"
              title="Комментарий"
              onClick={() => modalsFunc.custom({
                title: 'Комментарий',
                closeButtonName: 'Закрыть',
                declineButtonShow: false,
                Children: () => (
                  <div
                    className={cn('textarea ql', styles.commentBody)}
                    dangerouslySetInnerHTML={{ __html: sanitizeHtml(comment) }}
                  />
                ),
              })}
            >
              <CabinetIcon name="chat" size={18} />
            </button>
          )}
          <CardButtons
            item={event}
            typeOfItem="event"
            minimalActions
            alwaysCompact
            calendarLink={calendarLink}
            onCalendarSyncRetry={calendarSync.retry}
            onEdit={() => modalsFunc.event?.edit(event._id)}
            onEditClientContacts={
              useClassicForm
                ? () =>
                    modalsFunc.event?.edit(event._id, {
                      initialTab: 'Клиент и Контакты',
                    })
                : undefined
            }
            onEditFinanceDocs={() =>
              modalsFunc.event?.edit(event._id, {
                initialTab: useClassicForm ? 'Финансы и Документы' : 'Финансы',
              })
            }
            editFinanceLabel={
              useClassicForm ? 'Финансы и документы' : 'Финансы'
            }
            showEditButton={!isClosed}
          />
        </CardActions>
      )}
      <div
        className={styles.marker}
        data-state={isFinished ? 'finished' : rawStatus}
        aria-hidden="true"
      />
      <div
        className={styles.grid}
        data-has-contact={!waitingDeposit && nearestAdditionalEventInfo ? true : undefined}
      >
        <div className={cn(styles.heading, hasComment && styles.withComment)}>
          <div className={styles.kind}>
            {event.isTransferred ? (
              <FontAwesomeIcon
                icon={faShare}
                className="h-4 w-4 shrink-0 text-(--cabinet-accent)"
                aria-label="Передано коллеге"
              />
            ) : null}
            {event.isByContract ? (
              <FontAwesomeIcon
                icon={faFileContract}
                className="h-4 w-4 shrink-0 text-(--cabinet-info)"
                aria-label={`${terms.labelCapitalized} по договору`}
              />
            ) : null}
            {needsCheck ? (
              <FontAwesomeIcon
                icon={faTriangleExclamation}
                className="h-4 w-4 shrink-0 text-(--cabinet-accent)"
                aria-label={
                  event.importedFromFile
                    ? 'Импорт из файла не проверен'
                    : `Проверка ${terms.genitive} не завершена`
                }
              />
            ) : null}
            {event.importedFromFile ? (
              <span className={styles.import} title={event.fileImportName}>
                Из файла{needsCheck ? ' · Не проверено' : ''}
              </span>
            ) : null}
            <EventCalendarSyncIndicator {...calendarSync} />
            {clientUnspecified ? (
              <FontAwesomeIcon
                icon={faUserSlash}
                className="h-4 w-4 shrink-0 text-(--cabinet-danger)"
                aria-label="Клиент не указан"
              />
            ) : null}
            <button
              type="button"
              data-card-open
              disabled={loading}
              className={cn('card-title', card.title)}
              aria-label={`${eventTitle} · ${dateLabel}`}
              title={event.eventType}
            >
              {eventTitle}
            </button>
          </div>
          {servicesState && event.servicesIds?.length > 0 && !serviceTitles.length ? (
            <div className={styles.services}>
              {servicesState === 'loading'
                ? 'Загружаем услуги…'
                : servicesState === 'error'
                  ? 'Услуги недоступны'
                  : 'Услуги не найдены'}
            </div>
          ) : (
            <EventCardServices titles={serviceTitles} />
          )}
        </div>

        {eventCardDate ? (
          <div className={card.date}>
            <div className="flex items-baseline gap-x-1">
              <span className="text-sm font-medium whitespace-nowrap">
                {endOnly ? 'До' : eventCardDate.weekday}
              </span>
              <span className="card-title text-2xl leading-none">
                {eventCardDate.day}
              </span>
            </div>
            <span className="text-general text-base font-medium whitespace-nowrap">
              {eventCardDate.month}
            </span>
            <span className="card-meta mt-0.5 text-sm">
              {eventCardDate.time}
            </span>
          </div>
        ) : (
          <UndatedEventLabel event={event} />
        )}

        <div className={styles.center}>
          {canPlan && (
            <button
              type="button"
              className={styles.plan}
              data-prevent-parent-click
              onClick={() => modalsFunc.event.additionalEvents(event._id)}
            >
              <CabinetIcon name="clock" size={16} />
              <span>
                Назначить
                <br />
                контакт
              </span>
            </button>
          )}
          {(addressText || mapLink) && (
            <div className={styles.address}>
              <span className={styles.place} title={addressText}>
                {addressText}
              </span>
              {mapLink ? (
                <a
                  href={mapLink}
                  target="_blank"
                  rel="noreferrer"
                  title="Открыть в 2ГИС"
                  onClick={(clickEvent) => clickEvent.stopPropagation()}
                  className="flex h-7 w-7 shrink-0 items-center justify-center transition-transform hover:scale-110"
                >
                  <CabinetIcon name="pin" size={14} />
                </a>
              ) : null}
            </div>
          )}
          {isCanceled && event.cancelReason && (
            <span className={styles.reason} title={event.cancelReason}>
              {event.cancelReason}
            </span>
          )}

          {isPastRequest(event, now) ? (
            <div className="flex flex-wrap gap-1">
              <StatusChip tone="today">Заявка</StatusChip>
              <span className="text-xs text-(--cabinet-muted)">
                Дата прошла — уточните результат
              </span>
            </div>
          ) : null}
          <div className={styles.next}>
            {waitingDeposit ? (
              <StatusChip
                tone={depositTone}
                className="event-additional-status-chip"
              >
                {event.depositDueAt ? (
                  <span className="event-additional-status-chip__date truncate">
                    {shortDate(event.depositDueAt)}
                  </span>
                ) : null}
                <span className="event-additional-status-chip__title truncate">
                  {depositTone === 'overdue'
                    ? 'Просрочен задаток'
                    : 'Жду задаток'}
                </span>
              </StatusChip>
            ) : nearestAdditionalEventInfo ? (
              <StatusChip
                tone={additionalStatusTone}
                className={cn(
                  'event-additional-status-chip',
                  styles[nearestAdditionalEventInfo.phase]
                )}
              >
                <time
                  className="event-additional-status-chip__date"
                  dateTime={nearestAdditionalEventInfo.date.toISOString()}
                >
                  {nearestAdditionalEventInfo.relative ?? (
                    <>
                      <span>{nearestAdditionalEventInfo.dayLabel}</span>{' '}
                      <span>{nearestAdditionalEventInfo.timeLabel}</span>
                    </>
                  )}
                </time>
                <span className="event-additional-status-chip__title truncate">
                  {nearestAdditionalEventInfo.title}
                </span>
              </StatusChip>
            ) : null}
            {hiddenAdditionalCount > 0 ? (
              <StatusChip
                tone={hiddenAdditionalStatusTone}
                className={cn('shrink-0', styles[hiddenPhase])}
              >
                +{hiddenAdditionalCount}
              </StatusChip>
            ) : null}
          </div>
        </div>

        <div className={styles.amount}>
          <div className={styles.badges}>
            <EventProposalStatus eventId={event._id} />
            <EventClientReviewStatus eventId={event._id} />
            {hasObligations ? (
              <span className="flex h-5 items-center justify-center rounded-full bg-(--cabinet-selected) px-2 text-[11px] font-semibold text-(--cabinet-accent)">
                Обязательство
              </span>
            ) : null}
            {incomingSourceLabel ? (
              <StatusChip tone="neutral" className="max-w-max shrink-0">
                {incomingSourceLabel}
              </StatusChip>
            ) : null}
          </div>
          <span className={styles.state}>{stateLabel}</span>
          {isClosed ? (
            <span
              className={cn('event-profit-badge', styles.profit)}
              aria-label={`${net < 0 ? 'Убыток' : 'Прибыль'} ${Math.abs(net).toLocaleString('ru-RU')} ₽`}
              data-result={net > 0 ? 'gain' : net < 0 ? 'loss' : 'zero'}
              title={`Итог ${terms.genitive}: получено минус потрачено`}
            >
              {net.toLocaleString('ru-RU')} ₽
            </span>
          ) : (
            <span
              className={styles.ratio}
              aria-label={
                contractSum > 0
                  ? `Получено ${paid.toLocaleString('ru-RU')} ₽ из ${contractSum.toLocaleString('ru-RU')} ₽`
                  : undefined
              }
            >
              {paid > 0 || contractSum > 0 ? (
                paid === contractSum ? (
                  <span className={styles.paid}>
                    {paid.toLocaleString('ru-RU')} ₽
                  </span>
                ) : (
                  <>
                    {paid > 0 ? (
                      <span className={styles.paid}>
                        {paid.toLocaleString('ru-RU')}
                      </span>
                    ) : null}
                    {contractSum > 0 ? (
                      <span>
                        {paid > 0 ? ' / ' : ''}
                        {contractSum.toLocaleString('ru-RU')} ₽
                      </span>
                    ) : (
                      ' ₽'
                    )}
                  </>
                )
              ) : (
                '—'
              )}
            </span>
          )}
        </div>

        {importantNote && (
          <ImportantNote
            text={importantNote}
            preview
            className={styles.important}
            onOpen={(e) => {
              e.stopPropagation()
              if (!loading) modalsFunc.event?.view(event._id)
            }}
          />
        )}
        {showClient && (
          <div
            className={cn(
              card.footer,
              styles.customer,
              clientLoadError ? 'flex-wrap' : 'flex-nowrap'
            )}
          >
            {clientLoading ? (
              <span
                role="status"
                aria-busy="true"
                className="min-w-0 text-(--cabinet-muted)"
              >
                {clientsQuery.fetchStatus === 'paused'
                  ? 'Нет сети — ждём подключения'
                  : 'Загрузка клиента…'}
              </span>
            ) : clientLoadError ? (
              <Notice
                tone="error"
                role="alert"
                className="flex w-full min-w-0 items-center gap-2 !px-2 !py-0"
              >
                <span className="min-w-0 flex-1 text-xs">
                  Не удалось загрузить клиента
                </span>
                <AppButton
                  variant="secondary"
                  size="sm"
                  className="min-h-10"
                  aria-label="Повторить загрузку клиентов"
                  onClick={(clickEvent) => {
                    clickEvent.stopPropagation()
                    void clientsQuery.refetch({ cancelRefetch: false })
                  }}
                >
                  Повторить
                </AppButton>
              </Notice>
            ) : (
              <span className="min-w-0 truncate">
                {client
                  ? getPersonFullName(client, { fallback: client._id })
                  : clientMissing
                    ? 'Клиент не найден'
                    : '-'}
              </span>
            )}
            {client ? (
            <CardContacts
              client={client}
              avitoEventId={event.clientData?.lead?.source === 'avito' ? event._id : undefined}
            />
          ) : null}
            {extraContactDisplays.length > 0 ? (
              <div onClick={(event) => event.stopPropagation()}>
                <DropDown
                  trigger={
                    <button
                      type="button"
                      className={card.more}
                      aria-label={`Показать дополнительные контакты: ${extraContactDisplays.length}`}
                    >
                      +{extraContactDisplays.length}
                    </button>
                  }
                  placement="right"
                  menuPadding="sm"
                  menuClassName={cn(
                    card.contactMenu, styles.extraContactsMenu,
                    'w-[min(340px,calc(100vw-24px))] items-stretch justify-start'
                  )}
                  renderInPortal
                  turnOffAutoClose="inside"
                >
                  <div
                    className="flex w-full flex-col gap-2 p-2"
                    onClick={(event) => event.stopPropagation()}
                  >
                    <div className="text-sm font-semibold text-(--cabinet-ink)">
                      Дополнительные контакты
                    </div>
                    {extraContactDisplays.map((contact) => (
                      <div
                        key={contact.key}
                        className="rounded-xl bg-(--cabinet-paper) px-2 py-2"
                      >
                        <div className="text-sm font-semibold text-(--cabinet-ink)">
                          {contact.label}
                        </div>
                        {contact.comment ? (
                          <div className="text-xs text-(--cabinet-muted)">
                            {contact.comment}
                          </div>
                        ) : null}
                        <ContactsIconsButtons
                          user={contact.client}
                          showChat
                          compactButtons
                          cabinetIcons
                          className={cn(card.allChannels, 'mt-1')}
                        />
                      </div>
                    ))}
                  </div>
                </DropDown>
              </div>
            ) : null}
          </div>
        )}
      </div>
    </CardWrapper>
  )
}

export default EventCard
