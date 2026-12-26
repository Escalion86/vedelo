import agendaStyles from '@layouts/content/WorkAgendaPanels.module.css'
import AttentionWorkspace from '@layouts/content/AttentionWorkspace'
import DepositReminderCard from '@components/DepositReminderCard'
import receiveDepositFunc from './receiveDepositFunc'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import RadistInbox from '@components/RadistInbox'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import useRadistAccess from '@helpers/useRadistAccess'
import PersonalItemCard from '@components/PersonalItemCard'
import { useAgendaEvents, useAgendaNow, useAgendaTransactions, usePersonalItems } from '@helpers/usePersonalItems'
import { personalAttentionRows } from '@helpers/personalItems.mjs'
import LoadingSpinner from '@components/LoadingSpinner'
import ModalSection from '@components/ModalSection'
import TaskGroupSection from '@components/TaskGroupSection'
import TaskPostponeActions from '@components/TaskPostponeActions'
import QuickActionButtons from '@components/QuickActionButtons'
import StatusChip from '@components/StatusChip'
import RequestsWithoutNextStep from '@components/RequestsWithoutNextStep'
import PastRequests from '@components/PastRequests'
import ExpiredProposals from '@components/ExpiredProposals'
import { getPastRequests } from '@helpers/pastRequests'
import formatDateTime from '@helpers/formatDateTime'
import { PROVIDER_LABELS } from '@helpers/incomingMessageNotification'
import {
  getAdditionalEventSegment,
  getAdditionalEventsListBySegments,
  getWaitingDepositEvents,
  getUpcomingEventsByDays,
  isAdditionalEventDone,
  isAdditionalEventEvent,
} from '@helpers/additionalEvents'
import {
  getServerSyncQueueSummary,
  readServerSyncQueue,
  SERVER_SYNC_FLUSH_NOW_EVENT,
  SERVER_SYNC_QUEUE_CHANGED_EVENT,
} from '@helpers/serverSyncQueue'
import { modalsFuncAtom } from '@state/atoms'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import { useAtomValue } from 'jotai'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useClientsQuery } from '@helpers/useClientsQuery'
import getPersonFullName from '@helpers/getPersonFullName'
import {
  buildClientEvents,
  formatClientEventDate,
  formatClientEventDaysLeft,
} from '@helpers/clientSignificantDates'
import { useRouter } from 'next/navigation'
import { getData } from '@helpers/CRUD'
import getNoun from '@helpers/getNoun'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import styles from '@layouts/content/WorkAgenda.module.css'
import taskStyles from './AdditionalEvent.module.css'
import { useMessengerSummaryQuery } from '@helpers/useMessengerSummary'
import {
  getEventAddressLine,
  getEventTitle,
  getPendingAttentionCount,
  moveDateToDayOffset,
} from '@helpers/upcomingEventsOverview'
import AdditionalEventCard from './AdditionalEventCard'
import EventCard from '@layouts/cards/EventCard'
import openEventAdditionalEventEditorModal from './eventAdditionalEventEditorModal'
import openEventAdditionalEventViewModal from './eventAdditionalEventViewModal'
import openAttentionTaskDateModal from './attentionTaskDateFunc'

const renderAlert = children => <div className={taskStyles.alerts}>{children}</div>

const SEGMENT_META = {
  overdue: {
    title: 'Просрочено',
    emptyText: 'Просроченных задач нет',
  },
  today: {
    title: 'Сегодня',
    emptyText: 'На сегодня задач нет',
  },
  tomorrow: {
    title: 'Завтра',
    emptyText: 'На завтра задач нет',
  },
}

const OVERVIEW_PREVIEW_COUNT = 12

const OverviewList = ({ title, items, className, renderItem }) => {
  const [expanded, setExpanded] = useState(false)
  const moreId = useId()
  const hiddenCount = items.length - OVERVIEW_PREVIEW_COUNT
  const actionLabel = expanded ? 'Свернуть' : `Показать ещё (${hiddenCount})`

  return (
    <>
      <div className={className}>
        {items.slice(0, OVERVIEW_PREVIEW_COUNT).map(renderItem)}
      </div>
      {hiddenCount > 0 ? (
        <>
          <AppButton
            variant="ghost"
            size="sm"
            className="mt-2 min-h-10 cursor-pointer"
            aria-label={`${actionLabel} · ${title}`}
            aria-expanded={expanded}
            aria-controls={moreId}
            onClick={() => setExpanded(!expanded)}
          >
            {actionLabel}
          </AppButton>
          <div id={moreId} className={className} hidden={!expanded}>
            {expanded
              ? items.slice(OVERVIEW_PREVIEW_COUNT).map((item, index) =>
                  renderItem(item, index + OVERVIEW_PREVIEW_COUNT)
                )
              : null}
          </div>
        </>
      ) : null}
    </>
  )
}

const normalizeText = (value, fallback = '') => {
  if (!value) return fallback
  return (
    String(value)
      .replace(/<[^>]+>/g, '')
      .trim() || fallback
  )
}

const parseDateSafe = (value) => {
  if (!value) return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date
}

const isSameDay = (a, b) => {
  const dateA = parseDateSafe(a)
  const dateB = parseDateSafe(b)
  if (!dateA || !dateB) return false
  return (
    dateA.getFullYear() === dateB.getFullYear() &&
    dateA.getMonth() === dateB.getMonth() &&
    dateA.getDate() === dateB.getDate()
  )
}

const readQueueSummary = () => getServerSyncQueueSummary(readServerSyncQueue())

const getInitials = (name) =>
  String(name || '')
    .split(' ')
    .map((part) => part.trim()[0])
    .filter(Boolean)
    .slice(0, 2)
    .join('')
    .toUpperCase()

export const UpcomingEventsOverview = ({ closeModal, inboxFooter, page = false, prompt, tip }) => {
  const overviewRef = useRef(null)
  const [pane, setPane] = useState('inbox')
  const [pastAttempt, setPastAttempt] = useState(0)
  const terms = useWorkItemTerminology()
  const personal = usePersonalItems()
  const { data: eventsPayload, isPending: isEventsPending, isError: eventsError, refetch: retryEvents } = useAgendaEvents()
  // Полная выборка включает прошедшие заявки и задачи без даты работы.
  const events = useMemo(() => eventsPayload?.data ?? [], [eventsPayload?.data])
  const { data: transactions = [], isPending: isTransactionsPending, isError: transactionsError, refetch: retryTransactions } =
    useAgendaTransactions()
  const { data: clients = [], isPending: isClientsPending, isError: clientsError, refetch: retryClients } = useClientsQuery()
  const {
    data: messengerSummary,
    isLoading: isMessengerSummaryLoading,
    isError: isMessengerSummaryError,
    refetch: retryMessages,
  } = useMessengerSummaryQuery()
  const loggedUser = useAtomValue(loggedUserAtom)
  const radistAllowed = useRadistAccess(loggedUser)
  const radistEnabled = !!messengerSummary?.radistEnabled && radistAllowed
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const itemsFunc = useAtomValue(itemsFuncAtom)
  const router = useRouter()
  const [savingKey, setSavingKey] = useState('')
  const [pastClosableCount, setPastClosableCount] = useState(null)
  const [queueSummary, setQueueSummary] = useState(readQueueSummary)
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  )

  const now = useAgendaNow(true, events)
  const pastRequests = useMemo(
    () => getPastRequests(events, now),
    [events, now]
  )
  const segmentedAdditional = useMemo(
    () => getAdditionalEventsListBySegments(events, now),
    [events, now]
  )
  const waitingDepositEvents = useMemo(
    () => page || transactionsError ? [] : getWaitingDepositEvents(events, transactions),
    [events, transactions, transactionsError, page]
  )
  const upcomingEvents = useMemo(
    () => getUpcomingEventsByDays(events, 3, now),
    [events, now]
  )
  const clientEvents = useMemo(
    () => buildClientEvents(clients, now),
    [clients, now]
  )
  const unreadItems = useMemo(
    () =>
      Array.isArray(messengerSummary?.unreadItems)
        ? messengerSummary.unreadItems
        : [],
    [messengerSummary?.unreadItems]
  )
  const totalUnreadMessages = useMemo(
    () =>
      unreadItems.reduce(
        (total, item) => total + Math.max(0, Number(item?.unreadCount || 0)),
        0
      ),
    [unreadItems]
  )
  const segmentedItems = useMemo(() => {
    const withType = (items) =>
      (Array.isArray(items) ? items : []).map((item) => ({
        ...item,
        reminderType: 'additional',
      }))
    const extraBySegment = { overdue: [], today: [], tomorrow: [] }
    waitingDepositEvents.forEach((event) => {
      const segment = getAdditionalEventSegment(event.depositDueAt, now)
      if (segment) {
        extraBySegment[segment].push({
          eventId: event._id,
          date: event.depositDueAt,
          index: -1,
          reminderType: 'deposit',
          event,
        })
      }
    })

    const parseTime = (value) => {
      const date = parseDateSafe(value)
      return date ? date.getTime() : 0
    }

    const doneBySegment = {
      overdue: [],
      today: [],
      tomorrow: [],
    }
    for (const row of personalAttentionRows(personal.data ?? [], now)) {
      const groups = row.reminderType === 'personal_done' ? doneBySegment : extraBySegment
      groups[row.segment].push(row)
    }
    ;(Array.isArray(events) ? events : []).forEach((event) => {
      ;(Array.isArray(event?.additionalEvents)
        ? event.additionalEvents
        : []
      ).forEach((item, index) => {
        if (!isAdditionalEventDone(item)) return
        const doneToday = isSameDay(item?.doneAt, now)
        let segment = getAdditionalEventSegment(item?.date, now)
        if (!segment || !(segment in doneBySegment)) {
          // Задача без даты или с датой «позднее»: показываем, только если
          // выполнена сегодня — чтобы действие можно было отменить.
          if (!doneToday) return
          segment = 'today'
        }
        if (segment === 'overdue' && !doneToday) return
        doneBySegment[segment].push({
          eventId: event?._id,
          eventDate: event?.eventDate ?? null,
          eventType: event?.eventType ?? '',
          eventStatus: event?.status ?? '',
          eventAddress: event?.address ?? null,
          eventTown: event?.address?.town ?? '',
          eventDescription: event?.description ?? '',
          title: item?.title ?? '',
          description: item?.description ?? '',
          date: item?.date ?? null,
          doneAt: item?.doneAt ?? null,
          index,
          done: true,
          reminderType: 'additional_done',
        })
      })
    })

    Object.keys(doneBySegment).forEach((key) => {
      doneBySegment[key].sort((a, b) => parseTime(a?.date) - parseTime(b?.date))
    })

    return {
      overdue: withType(segmentedAdditional.overdue)
        .concat(extraBySegment.overdue)
        .sort((a, b) => parseTime(a.date) - parseTime(b.date))
        .concat(doneBySegment.overdue),
      today: withType(segmentedAdditional.today)
        .concat(extraBySegment.today)
        .sort((a, b) => parseTime(a.date) - parseTime(b.date))
        .concat(doneBySegment.today),
      tomorrow: withType(segmentedAdditional.tomorrow)
        .concat(extraBySegment.tomorrow)
        .sort((a, b) => parseTime(a.date) - parseTime(b.date))
        .concat(doneBySegment.tomorrow),
    }
  }, [events, now, waitingDepositEvents, segmentedAdditional, personal.data])

  const getEventById = (eventId) =>
    (events ?? []).find((item) => String(item?._id) === String(eventId))

  const getAdditionalEventSource = (eventId, additionalEventIndex) => {
    const event = getEventById(eventId)
    if (!event) return { event: null, sourceItem: null, additionalEvents: [] }
    const additionalEvents = Array.isArray(event.additionalEvents)
      ? event.additionalEvents
      : []
    return {
      event,
      sourceItem: additionalEvents[additionalEventIndex] ?? null,
      additionalEvents,
    }
  }

  const updateAdditionalEvents = async (eventId, nextAdditionalEvents) => {
    const event = getEventById(eventId)
    if (!event) return
    await itemsFunc?.event?.set(
      {
        _id: event._id,
        additionalEvents: nextAdditionalEvents,
      },
      false,
      true
    )
  }

  const updateAdditionalEventDate = async (
    eventId,
    additionalEventIndex,
    date
  ) => {
    if (!eventId || !date) return
    const { sourceItem, additionalEvents } = getAdditionalEventSource(
      eventId,
      additionalEventIndex
    )
    if (!sourceItem) return
    const nextAdditionalEvents = additionalEvents.map((item, idx) =>
      idx === additionalEventIndex
        ? { ...item, date: date.toISOString() }
        : item
    )
    const actionKey = `${eventId}-${additionalEventIndex}`
    try {
      setSavingKey(actionKey)
      await updateAdditionalEvents(eventId, nextAdditionalEvents)
    } finally {
      setSavingKey('')
    }
  }

  const shiftAdditionalEventDate = async (
    eventId,
    additionalEventIndex,
    targetDayOffset
  ) => {
    const { sourceItem } = getAdditionalEventSource(
      eventId,
      additionalEventIndex
    )
    if (!sourceItem) return
    const baseDate = parseDateSafe(sourceItem?.date) || new Date()
    const nextDate = moveDateToDayOffset(baseDate, targetDayOffset, now)
    await updateAdditionalEventDate(eventId, additionalEventIndex, nextDate)
  }

  const openEvent = (eventId) => {
    closeModal?.()
    setTimeout(() => modalsFunc.event?.view(eventId), 150)
  }

  const openClientMessenger = (clientId) => {
    if (!clientId) return
    closeModal?.()
    setTimeout(() => modalsFunc.client?.messenger(clientId), 150)
  }

  const openClientCard = (clientId) => {
    if (!clientId) return
    closeModal?.()
    setTimeout(() => modalsFunc.client?.view(clientId), 150)
  }

  const toggleAdditionalEventDone = async (eventId, additionalEventIndex) => {
    const { sourceItem, additionalEvents } = getAdditionalEventSource(
      eventId,
      additionalEventIndex
    )
    if (!sourceItem || isAdditionalEventEvent(sourceItem)) return

    const nextAdditionalEvents = additionalEvents.map((item, idx) =>
      idx === additionalEventIndex
        ? {
            ...item,
            done: !Boolean(item?.done),
            doneAt: !Boolean(item?.done) ? new Date().toISOString() : null,
          }
        : item
    )
    await updateAdditionalEvents(eventId, nextAdditionalEvents)
  }

  const editAdditionalEvent = (eventId, additionalEventIndex) => {
    const { sourceItem } = getAdditionalEventSource(
      eventId,
      additionalEventIndex
    )
    if (!sourceItem) return
    openEventAdditionalEventEditorModal({
      modalsFunc,
      index: additionalEventIndex,
      sourceItem,
      onConfirm: async (nextItem) => {
        const { additionalEvents } = getAdditionalEventSource(
          eventId,
          additionalEventIndex
        )
        const nextAdditionalEvents = additionalEvents.map((item, idx) =>
          idx === additionalEventIndex ? { ...item, ...nextItem } : item
        )
        await updateAdditionalEvents(eventId, nextAdditionalEvents)
      },
    })
  }

  const deleteAdditionalEvent = async (eventId, additionalEventIndex) => {
    const { sourceItem, additionalEvents } = getAdditionalEventSource(
      eventId,
      additionalEventIndex
    )
    if (!sourceItem) return
    const nextAdditionalEvents = additionalEvents.filter(
      (_, idx) => idx !== additionalEventIndex
    )
    await updateAdditionalEvents(eventId, nextAdditionalEvents)
  }

  const confirmDeleteAdditionalEvent = (eventId, additionalEventIndex) => {
    const { sourceItem } = getAdditionalEventSource(
      eventId,
      additionalEventIndex
    )
    if (!sourceItem) return
    modalsFunc.confirm({
      title: isAdditionalEventEvent(sourceItem)
        ? 'Удаление события'
        : 'Удаление задачи',
      text: isAdditionalEventEvent(sourceItem)
        ? 'Удалить это событие?'
        : 'Удалить эту задачу?',
      onConfirm: async () => {
        await deleteAdditionalEvent(eventId, additionalEventIndex)
      },
    })
  }

  const openAdditionalEventView = (eventId, additionalEventIndex) => {
    const { event, sourceItem } = getAdditionalEventSource(
      eventId,
      additionalEventIndex
    )
    if (!event || !sourceItem) return
    openEventAdditionalEventViewModal({
      modalsFunc,
      event,
      item: sourceItem,
      index: additionalEventIndex,
      onToggleDone: (index) => toggleAdditionalEventDone(eventId, index),
      onEdit: (index) => editAdditionalEvent(eventId, index),
      onDelete: (index) => deleteAdditionalEvent(eventId, index),
      onOpenEvent: () => openEvent(eventId),
    })
  }

  useEffect(() => {
    const refreshQueueState = () => {
      setQueueSummary(readQueueSummary())
      setIsOnline(typeof navigator === 'undefined' ? true : navigator.onLine)
    }

    refreshQueueState()
    window.addEventListener(SERVER_SYNC_QUEUE_CHANGED_EVENT, refreshQueueState)
    window.addEventListener('online', refreshQueueState)
    window.addEventListener('offline', refreshQueueState)

    return () => {
      window.removeEventListener(
        SERVER_SYNC_QUEUE_CHANGED_EVENT,
        refreshQueueState
      )
      window.removeEventListener('online', refreshQueueState)
      window.removeEventListener('offline', refreshQueueState)
    }
  }, [])

  const requestSync = () => {
    window.dispatchEvent(new CustomEvent(SERVER_SYNC_FLUSH_NOW_EVENT))
    setTimeout(() => setQueueSummary(readQueueSummary()), 250)
  }

  // Считаем прошедшие, но не закрытые мероприятия — их нужно закрыть
  // (те же условия, что у быстрого фильтра на странице «Прошедшие»).
  useEffect(() => {
    let isActive = true

    ;(async () => {
      try {
        const response = await getData(
          '/api/events?scope=past&countOnly=1&statusFinished=true&statusClosed=false&statusTransferred=false&statusCanceled=false',
          null,
          null,
          null,
          true
        )
        const totalCount = Number(response?.meta?.totalCount)
        if (!isActive) return
        setPastClosableCount(Number.isFinite(totalCount) ? totalCount : -1)
      } catch (error) {
        if (!isActive) return
        setPastClosableCount(-1)
      }
    })()

    return () => {
      isActive = false
    }
  }, [pastAttempt])

  const openClosePastEvents = () => {
    closeModal?.()
    router.push(
      '/cabinet/eventsPast?statusFinished=true&statusClosed=false&statusTransferred=false&statusCanceled=false'
    )
  }

  const summaryChips = useMemo(
    () =>
      [
        {
          key: 'overdue',
          targetId: 'attention-seg-overdue',
          label: 'просрочено',
          count: getPendingAttentionCount(segmentedItems.overdue, now),
        },
        {
          key: 'today',
          targetId: 'attention-seg-today',
          label: 'сегодня',
          count: getPendingAttentionCount(segmentedItems.today, now),
        },
        {
          key: 'tomorrow',
          targetId: 'attention-seg-tomorrow',
          label: 'завтра',
          count: getPendingAttentionCount(segmentedItems.tomorrow, now),
        },
        {
          key: 'messages',
          targetId: 'attention-messages',
          label: 'сообщений',
          count: totalUnreadMessages,
        },
        {
          key: 'closePast',
          targetId: 'attention-close-past',
          label: 'к закрытию',
          count: pastClosableCount,
        },
        {
          key: 'pastRequests',
          targetId: 'attention-past-requests',
          label: `${getNoun(pastRequests.length, 'заявка', 'заявки', 'заявок', false)} с прошедшей датой`,
          count: eventsError ? 0 : pastRequests.length,
        },
        {
          key: 'clientEvents',
          targetId: 'attention-client-events',
          label: 'даты клиентов',
          count: clientEvents.length,
        },
      ].filter((chip) => chip.count > 0),
    [now, segmentedItems, totalUnreadMessages, pastClosableCount, clientEvents, pastRequests.length, eventsError]
  )

  const scrollToSection = (key, id) => {
    const plan = ['today', 'tomorrow', 'clientEvents'].includes(key)
    setPane(plan ? 'plan' : 'inbox')
    requestAnimationFrame(() => {
      // Одновременно могут быть открыты страница и модальный обзор.
      const target = overviewRef.current?.querySelector('#' + id)
      if (!target) return
      target.tabIndex = -1
      target.focus({ preventScroll: true })
      target.scrollIntoView({ block: 'start' })
    })
  }

  const syncTone =
    queueSummary.conflict > 0 || queueSummary.failed > 0
      ? 'overdue'
      : queueSummary.syncing > 0
        ? 'today'
        : 'upcoming'
  const syncButtonDisabled =
    !isOnline || queueSummary.ready === 0 || queueSummary.syncing > 0
  const isOverviewPending =
    personal.isLoading ||
    isEventsPending ||
    isTransactionsPending ||
    isClientsPending ||
    isMessengerSummaryLoading ||
    pastClosableCount === null

  if (isOverviewPending) {
    return (
      <div
        className="attention-section flex min-h-56 items-center justify-center rounded-lg border p-4"
        role="status"
        aria-live="polite"
      >
        <LoadingSpinner
          size="sm"
          heightClassName="h-auto"
          text="Проверяем важные дела…"
        />
      </div>
    )
  }

  const renderSegment = (key) => {
    const meta = SEGMENT_META[key]
    const items = segmentedItems[key] ?? []
    return (
      <TaskGroupSection
        key={key}
        id={`attention-seg-${key}`}
        group={key}
        title={meta.title}
        count={getPendingAttentionCount(items, now)}
      >
        {items.length === 0 ? (
          <div className="card-muted mt-2 text-sm">{meta.emptyText}</div>
        ) : (
          <OverviewList
            title={meta.title}
            items={items}
            className="mt-2 flex flex-col gap-2"
            renderItem={(item, idx) => {
              if (item.personal) {
                return (
                  <PersonalItemCard key={`personal:${item.personal._id}`} attention
                    item={item.personal}
                    client={clients.find((client) => client._id === item.personal.clientId)} />
                )
              }
              const eventAddressLine = getEventAddressLine({
                address: item.eventAddress,
              })
              const keyValue = `${item.eventId}-${item.index}-${idx}`

              if (
                item.reminderType === 'additional' ||
                item.reminderType === 'additional_done'
              ) {
                const card = (
                  <AdditionalEventCard
                    key={keyValue}
                    item={{
                      ...item,
                      displayDate:
                        item.reminderType === 'additional_done'
                          ? (item.doneAt ?? item.date)
                          : item.date,
                      displayDateLabel:
                        item.reminderType === 'additional_done'
                          ? 'Выполнено'
                          : '',
                      title: normalizeText(item.title, item.kind === 'event' ? 'Событие' : 'Задача'),
                      description: normalizeText(item.description),
                    }}
                    index={item.index}
                    onOpen={() =>
                      openAdditionalEventView(item.eventId, item.index)
                    }
                    onOpenEvent={() => openEvent(item.eventId)}
                    onToggleDone={(index) =>
                      toggleAdditionalEventDone(item.eventId, index)
                    }
                    onEdit={(index) =>
                      editAdditionalEvent(item.eventId, index)
                    }
                    onDelete={(index) =>
                      confirmDeleteAdditionalEvent(item.eventId, index)
                    }
                  >
                    {item.linkedPhase && (
                      <strong className={agendaStyles.phase} data-phase={item.linkedPhase}>
                        {item.linkedLabel || new Date(item.date).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })}
                      </strong>
                    )}
                    <div className={taskStyles.muted}>
                      {getEventTitle(item)}
                      {item.eventDate
                        ? ` • начало ${formatDateTime(
                            item.eventDate,
                            true,
                            false,
                            true,
                            false
                          )}`
                        : ''}
                    </div>
                    {eventAddressLine ? (
                      <div className={taskStyles.muted}>
                        {eventAddressLine}
                      </div>
                    ) : null}
                    {item.reminderType === 'additional' ? (
                      <div
                        className="mt-2"
                        onClick={(event) => event.stopPropagation()}
                        onKeyDown={(event) => event.stopPropagation()}
                      >
                        <TaskPostponeActions
                          disabled={
                            savingKey === `${item.eventId}-${item.index}`
                          }
                          onPostpone={(offset) =>
                            shiftAdditionalEventDate(
                              item.eventId,
                              item.index,
                              offset
                            )
                          }
                          onSelectDate={() =>
                            openAttentionTaskDateModal({
                              modalsFunc,
                              date: item.date,
                              onConfirm: (date) =>
                                updateAdditionalEventDate(
                                  item.eventId,
                                  item.index,
                                  date
                                ),
                            })
                          }
                        />
                      </div>
                    ) : null}
                  </AdditionalEventCard>
                )
                return card
              }

              return (
                <DepositReminderCard
                  key={keyValue}
                  event={item.event}
                  segment={key}
                  onOpen={() => openEvent(item.eventId)}
                  onReceive={() => modalsFunc.add(receiveDepositFunc(item.event))}
                  onPostpone={async (offset) => {
                    const date = moveDateToDayOffset(item.date, offset, new Date())
                    await itemsFunc.event.set(
                      { _id: item.eventId, depositDueAt: date.toISOString() },
                      false,
                      true
                    )
                  }}
                />
              )
            }}
          />
        )}
      </TaskGroupSection>
    )
  }

  const failures = [
    personal.isError && ['задачи и события без привязки', personal.refetch],
    eventsError && [terms.plural, retryEvents],
    transactionsError && ['платежи', retryTransactions],
    clientsError && ['клиентов', retryClients],
    pastClosableCount < 0 && ['число незакрытых ' + terms.pluralGenitive, () => setPastAttempt((value) => value + 1)],
  ].filter(Boolean)
  const dayLabel = now.toLocaleDateString('ru-RU', {
    weekday: 'long', day: 'numeric', month: 'long',
  })
  const upcomingTitle = terms.pluralCapitalized + ' на 3 дня'
  const openTasks = () => {
    closeModal?.()
    router.push('/cabinet/tasks')
  }

  const notices = {
    expired: renderAlert(
      <ExpiredProposals onOpenEvent={openEvent} />
    ),
    past: renderAlert(
      <PastRequests
        requests={pastRequests}
        now={now}
        isError={eventsError}
        onRetry={retryEvents}
        onOpenEvent={openEvent}
      />
    ),
    close: renderAlert(
      <ModalSection
        id="attention-close-past"
        className="attention-layer attention-layer--critical"
        title={`Закрытие ${terms.pluralGenitive}`}
        titleClassName="card-title"
        titleRight={
          <StatusChip tone="overdue">{pastClosableCount}</StatusChip>
        }
      >
        <div className="attention-layer-card mt-2 rounded-lg border px-3 py-2">
          <div className={taskStyles.strong}>
            К закрытию · {pastClosableCount}
          </div>
          <div className={taskStyles.muted + ' mt-1'}>
            Проверьте оплаты и закройте завершённые {terms.pluralAccusative}.
          </div>
          <AppButton
            variant="secondary"
            size="sm"
            className="tablet:w-auto mt-2 w-full"
            onClick={openClosePastEvents}
          >
            Перейти в «Прошедшие»
          </AppButton>
        </div>
      </ModalSection>
    ),
    messages: renderAlert(
      <ModalSection
        id="attention-messages"
        className="attention-section attention-section--messages"
        title={radistEnabled ? 'Переписки' : 'Неотвеченные сообщения'}
        titleClassName="card-title"
        titleRight={
          <StatusChip tone={totalUnreadMessages > 0 ? 'overdue' : 'upcoming'}>
            {totalUnreadMessages}
          </StatusChip>
        }
      >
        <RadistInbox enabled={radistEnabled} count={messengerSummary?.radistUnassignedCount}>
        {isMessengerSummaryLoading && unreadItems.length === 0 ? (
          <div className={taskStyles.muted + ' mt-2'}>
            Проверяем входящие сообщения...
          </div>
        ) : isMessengerSummaryError ? (
          <Notice tone="error" role="alert">
            Не удалось загрузить непрочитанные сообщения.{' '}
            <AppButton size="sm" variant="secondary" onClick={() => retryMessages()}>Повторить</AppButton>
          </Notice>
        ) : unreadItems.length === 0 ? (
          <div className={taskStyles.muted + ' mt-2'}>
            Неотвеченных сообщений нет
          </div>
        ) : (
          <div className="mt-2 flex flex-col gap-2">
            {unreadItems.slice(0, 20).map((item) => {
              const providerNames = [...new Set((item.providers || [])
                .flatMap((provider) => item.providerLabels?.[provider] || [PROVIDER_LABELS[provider] || provider]))]
                .join(', ')
              const canOpenClientMessenger = Boolean(item.clientId)
              const openCardMessenger = (event) => {
                if (
                  !canOpenClientMessenger ||
                  event.target?.closest?.('button, a')
                ) {
                  return
                }
                openClientMessenger(item.clientId)
              }
              const openCardMessengerFromKeyboard = (event) => {
                if (
                  !canOpenClientMessenger ||
                  !['Enter', ' '].includes(event.key) ||
                  event.target?.closest?.('button, a')
                ) {
                  return
                }
                event.preventDefault()
                openClientMessenger(item.clientId)
              }
              return (
                <div
                  key={item.key}
                  className={`attention-layer-card rounded border px-3 py-2 ${
                    canOpenClientMessenger
                      ? 'hover:border-general cursor-pointer transition-colors'
                      : ''
                  }`}
                  role={canOpenClientMessenger ? 'button' : undefined}
                  tabIndex={canOpenClientMessenger ? 0 : undefined}
                  aria-label={
                    canOpenClientMessenger
                      ? `Открыть диалог с клиентом ${normalizeText(
                          item.clientName,
                          'Клиент'
                        )}`
                      : undefined
                  }
                  onClick={openCardMessenger}
                  onKeyDown={openCardMessengerFromKeyboard}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <div className="attention-msg-avatar" aria-hidden="true">
                        {getInitials(normalizeText(item.clientName, 'К'))}
                      </div>
                      <div className={taskStyles.strong + ' min-w-0 truncate'}>
                        {normalizeText(item.clientName, 'Клиент')}
                      </div>
                    </div>
                    <StatusChip tone="overdue">{item.unreadCount}</StatusChip>
                  </div>
                  <div className={taskStyles.muted + ' mt-1'}>
                    {providerNames || 'Входящий канал'}
                    {item.lastMessageAt
                      ? ` • ${formatDateTime(
                          item.lastMessageAt,
                          true,
                          false,
                          true,
                          false
                        )}`
                      : ''}
                  </div>
                  {item.lastMessageText ? (
                    <div className={taskStyles.muted + ' mt-1 line-clamp-2'}>
                      {normalizeText(item.lastMessageText)}
                    </div>
                  ) : null}
                  {item.event ? (
                    <div className={taskStyles.preview}>
                      <b>{terms.labelCapitalized} ·</b>{' '}
                      {normalizeText(item.event.eventType, 'Без названия')}
                      {item.event.eventDate
                        ? ` • ${formatDateTime(
                            item.event.eventDate,
                            true,
                            false,
                            true,
                            false
                          )}`
                        : ''}
                    </div>
                  ) : (
                    <div className={taskStyles.muted + ' mt-2'}>
                      Нет ближайшего {terms.genitive}
                    </div>
                  )}
                  <QuickActionButtons
                    wrapperClassName="mt-2"
                    actions={[
                      item.clientId
                        ? {
                            key: 'open-chat',
                            label: 'Открыть диалог',
                            variant: 'primary',
                            className: 'w-full tablet:w-auto',
                            onClick: () => openClientMessenger(item.clientId),
                          }
                        : null,
                      item.event?._id
                        ? {
                            key: 'open-event',
                            label: `Открыть ${terms.accusative}`,
                            variant: 'secondary',
                            className: 'w-full tablet:w-auto',
                            onClick: () => openEvent(item.event._id),
                          }
                        : null,
                    ].filter(Boolean)}
                  />
                </div>
              )
            })}
          </div>
        )}
        </RadistInbox>
      </ModalSection>
    ),
    sync: renderAlert(
      <ModalSection
        className="attention-section"
        title="Синхронизация"
        titleClassName="card-title"
        titleRight={
          <StatusChip tone={syncTone}>{queueSummary.total}</StatusChip>
        }
      >
        <div className="attention-layer-card mt-2 rounded border px-3 py-2">
          <div className={taskStyles.strong}>
            {isOnline
              ? queueSummary.syncing > 0
                ? 'Синхронизация выполняется'
                : 'Есть локальные изменения'
              : 'Нет сети'}
          </div>
          <div className={taskStyles.muted + ' mt-1'}>
            Ожидают отправки: {queueSummary.pending}. Готовы к повтору:{' '}
            {queueSummary.ready}. Ошибки: {queueSummary.failed}. Конфликты:{' '}
            {queueSummary.conflict}.
          </div>
          {queueSummary.waitingRetry > 0 ? (
            <div className={taskStyles.muted + ' mt-1'}>
              {queueSummary.waitingRetry} измен. будут повторены позже
            </div>
          ) : null}
          {queueSummary.conflict > 0 ? (
            <div className={taskStyles.error + ' mt-1'}>
              Есть конфликт: изменение не будет отправлено автоматически.
            </div>
          ) : null}
          <AppButton
            variant="secondary"
            size="sm"
            className="tablet:w-auto mt-2 w-full"
            disabled={syncButtonDisabled}
            onClick={requestSync}
          >
            Синхронизировать
          </AppButton>
        </div>
      </ModalSection>
    ),
    dates: renderAlert(
      <ModalSection
        id="attention-client-events"
        className="attention-section"
        title="События клиентов"
        titleClassName="card-title"
        titleRight={
          <StatusChip tone="upcoming">{clientEvents.length}</StatusChip>
        }
      >
        <OverviewList
          title="События клиентов"
          items={clientEvents}
          className="mt-2 flex flex-col gap-2"
          renderItem={(item) => (
            <button
              key={`${item.client?._id}-${item.title}-${item.nextDate.toISOString()}`}
              type="button"
              className="attention-layer-card hover:border-general flex cursor-pointer items-start justify-between gap-3 rounded border px-3 py-2 text-left transition-colors"
              onClick={() => openClientCard(item.client?._id)}
            >
              <div className="min-w-0">
                <div className={taskStyles.strong}>
                  {item.title}
                </div>
                <div className={taskStyles.muted + ' truncate'}>
                  {getPersonFullName(item.client, { fallback: 'Без имени' })}
                </div>
                {item.comment ? (
                  <div className={taskStyles.muted + ' mt-1 line-clamp-2'}>
                    {item.comment}
                  </div>
                ) : null}
              </div>
              <div className="shrink-0 text-right">
                <div className={taskStyles.strong}>
                  {formatClientEventDate(item.nextDate)}
                </div>
                <div className={taskStyles.muted}>
                  {formatClientEventDaysLeft(item.daysLeft)}
                </div>
              </div>
            </button>
          )}
        />
      </ModalSection>
    ),
    reviews: inboxFooter,
  }

  if (page) return (
    <AttentionWorkspace events={events} personal={personal.data ?? []} clients={clients}
      transactions={transactionsError ? null : transactions} now={now}
      prompt={prompt} tip={tip} notices={notices} openTasks={openTasks}
      counts={{ messages: totalUnreadMessages || Number(isMessengerSummaryError), radistEnabled,
        past: pastRequests.length || Number(eventsError), close: pastClosableCount,
        sync: queueSummary.total, dates: clientEvents.length }}
      failures={failures} />
  )

  return (
    <div ref={overviewRef} className={styles.overview + ' ' + taskStyles.attention}>
      <div className={styles.toolbar}>
        <div className={styles.date}>{dayLabel}</div>
        <button type="button" className={styles.link} onClick={openTasks}>
          Все задачи
        </button>
      </div>
      {failures.map(([name, retry]) => (
        <Notice key={name} tone="error" role="alert" className="mb-3">
          Не удалось загрузить {name}.{' '}
          <AppButton size="sm" variant="secondary" onClick={() => retry()}>Повторить</AppButton>
        </Notice>
      ))}
      {summaryChips.length > 0 && (
        <div className={styles.summary} role="group" aria-label="Перейти к разделу">
          {summaryChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              data-tone={chip.key}
              onClick={() => scrollToSection(chip.key, chip.targetId)}
            >
              <strong>{chip.count}</strong> {chip.label}
            </button>
          ))}
        </div>
      )}
      <div className={styles.switcher} role="group" aria-label="Разделы важного">
        <button type="button" aria-pressed={pane === 'inbox'} onClick={() => setPane('inbox')}>
          Мои дела
        </button>
        <button type="button" aria-pressed={pane === 'plan'} onClick={() => setPane('plan')}>
          План
        </button>
      </div>
      <div className={styles.panes}>
        <section className={styles.column} data-active={pane === 'inbox'} aria-label="Мои дела">
          <h2 className={styles.heading}>Мои дела</h2>
          {renderSegment('overdue')}
          <RequestsWithoutNextStep onOpenEvent={openEvent} now={now} />
          {notices.expired}
          {notices.past}
          {pastClosableCount > 0 && notices.close}

          {notices.messages}

          {queueSummary.total > 0 && notices.sync}
          {inboxFooter}
        </section>
        <section className={styles.column} data-active={pane === 'plan'} aria-label="План">
          <h2 className={styles.heading}>План</h2>
          {renderSegment('today')}
          {renderSegment('tomorrow')}
          <ModalSection
            id="attention-events"
            className="attention-section attention-section--events"
            title={upcomingTitle}
            titleClassName="card-title"
            titleRight={
              <StatusChip tone="upcoming">{upcomingEvents.length}</StatusChip>
            }
          >
            {upcomingEvents.length === 0 ? (
              <div className="card-muted mt-2 text-sm">
                {eventsError ? 'Список пока недоступен' : `В ближайшие 3 дня ${terms.pluralGenitive} нет`}
              </div>
            ) : (
              <OverviewList
                title={upcomingTitle}
                items={upcomingEvents}
                className="mt-2 grid min-w-0"
                renderItem={(event) => (
                  <EventCard
                    key={event._id}
                    eventId={event._id}
                    event={event}
                    transactions={transactions}
                    noHorizontalPadding
                  />
                )}
              />
            )}
          </ModalSection>

          {clientEvents.length > 0 && notices.dates}
        </section>
      </div>
    </div>
  )
}

const upcomingEventsOverviewFunc = () => ({
  title: 'Требует внимания',
  confirmButtonName: 'Закрыть',
  showDecline: false,
  onConfirm: true,
  Children: UpcomingEventsOverview,
})

export default upcomingEventsOverviewFunc
