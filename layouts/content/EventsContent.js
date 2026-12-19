'use client'
import { isEventImportChecked } from '@helpers/fileImport.mjs'

import { useMemo, useCallback, useState, useEffect, useId, useRef } from 'react'
import { List, useListRef } from 'react-window'
import CabinetIcon from '@components/CabinetIcon'
import Link from 'next/link'
import eventViewFunc from '@layouts/modals/modalsFunc/eventViewFunc'
import RecordPanel, { RecordHeading, useRecordPane } from './RecordPanel'
import ChevronLeftIcon from '@mui/icons-material/ChevronLeft'
import ChevronRightIcon from '@mui/icons-material/ChevronRight'
import FilterAltIcon from '@mui/icons-material/FilterAlt'
import ListFiltersMenu from '@components/ListFiltersMenu'
import NoteAddIcon from '@mui/icons-material/NoteAdd'
import ComboBox from '@components/ComboBox'
import EmptyState from '@components/EmptyState'
import CabinetFilterChip from '@components/CabinetFilterChip'
import MutedText from '@components/MutedText'
import SectionCard from '@components/SectionCard'
import useEventCreateMenu from '@helpers/useEventCreateMenu'
import { usePersonalItems } from '@helpers/usePersonalItems'
import Notice from '@components/Notice'
import { personalCalendarItems } from '@helpers/personalItems.mjs'
import PersonalItemCard, { personalTime } from '@components/PersonalItemCard'
import openPersonalItem from '@layouts/modals/modalsFunc/personalItemFunc'
// import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom, modalsAtom } from '@state/atoms'
import EventCard from '@layouts/cards/EventCard'
import { IMPORTANT_NOTE_ROW_HEIGHT } from '@components/ImportantNote'
import CardListSearch from '@components/CardListSearch'
import { useClientsQuery } from '@helpers/useClientsQuery'
import servicesAtom from '@state/atoms/servicesAtom'
import list from './CardList.module.css'
import { useSearchParams, useRouter, usePathname } from 'next/navigation'
import { eventHasAdditionalSegment } from '@helpers/additionalEvents'
import AppButton from '@components/AppButton'
import useUiDensity from '@helpers/useUiDensity'
import { getData } from '@helpers/CRUD'
import { getEventIncomingSourceLabel } from '@helpers/eventSource'
import {
  useEventsQuery,
  useLoadMorePastEventsMutation,
} from '@helpers/useEventsQuery'
import { useTransactionsQuery } from '@helpers/useTransactionsQuery'
import { getEventStatusFlags } from '@helpers/eventStatusFilter'
import { isPastRequest } from '@helpers/pastRequests'
import {
  createEventListFiltersState,
  getStatusFilterDefaults,
  getStatusFilterKeys,
  readEventListFiltersState,
  writeEventListFiltersState,
} from '@helpers/eventListFilters'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'

// Неделя в календаре месяца начинается с понедельника (локально для этого экрана,
// общий DAYS_OF_WEEK в helpers/constants остаётся с воскресенья для форматтеров дат)
const DAYS_OF_WEEK_MONDAY_START = ['ПН', 'ВТ', 'СР', 'ЧТ', 'ПТ', 'СБ', 'ВС']

const STATUS_FILTER_LABELS = {
  request: 'Заявки',
  active: 'Мероприятия',
  finished: 'Завершены',
  closed: 'Закрыты',
  canceled: 'Отменены',
}

const CHECK_FILTER_LABELS = {
  checked: 'Проверенные',
  unchecked: 'Не проверенные',
}

const UPCOMING_QUICK_FILTERS = [
  {
    key: 'requests',
    label: 'Заявки',
    statusFilter: { request: true, active: false, canceled: false },
  },
  {
    key: 'active',
    label: 'В работе',
    statusFilter: { request: false, active: true, canceled: false },
  },
  {
    key: 'undated',
    label: 'Без даты',
    statusFilter: getStatusFilterDefaults('upcoming'),
  },
]

const PAST_QUICK_FILTERS = [
  {
    key: 'needsDecision',
    label: 'Требуют решения',
    statusFilter: {
      request: true,
      finished: true,
      closed: false,
      canceled: false,
    },
    transferredMode: 'all',
  },
  {
    key: 'needsClose',
    label: 'Нужно закрыть',
    statusFilter: {
      request: false,
      finished: true,
      closed: false,
      canceled: false,
    },
    transferredMode: 'exclude',
  },
  {
    key: 'closed',
    label: 'Закрытые',
    statusFilter: {
      request: false,
      finished: false,
      closed: true,
      canceled: false,
    },
    transferredMode: 'all',
  },
  {
    key: 'canceled',
    label: 'Отмененные',
    statusFilter: {
      request: false,
      finished: false,
      closed: false,
      canceled: true,
    },
    transferredMode: 'all',
  },
]

const getCalendarItemTimeLabel = (value) => {
  const date = value ? new Date(value) : null
  if (!date || Number.isNaN(date.getTime())) return 'Время не указано'
  return date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })
}

const PersonalDayItems = ({ day }) => {
  const { data = [] } = usePersonalItems()
  const rows = personalCalendarItems(data, [day]).sort(
    (a, b) => a.date - b.date
  )
  return rows.map(({ personal }) => (
    <PersonalItemCard key={personal._id} item={personal} />
  ))
}

const DayEventsModal = ({ day, eventItems, additionalItems, openEvent }) => (
  <div className="flex flex-col gap-2 px-1 py-1">
    <PersonalDayItems day={day} />
    {eventItems.length > 0 ? (
      <>
        <div className="text-sm font-semibold text-gray-700">Мероприятия</div>
        <div className="grid min-w-0">
          {eventItems.map((item) => (
            <EventCard
              key={item.eventId}
              eventId={item.eventId}
              event={item.event}
            />
          ))}
        </div>
      </>
    ) : null}
    {additionalItems.length > 0 ? (
      <>
        <div className="mt-2 text-sm font-semibold text-gray-700">
          Задачи/События
        </div>
        {additionalItems.map((item, index) => (
          <div
            key={`month-day-additional-${item.eventId}-${item.index}-${index}`}
            className="rounded border border-gray-200 bg-white px-3 py-2"
          >
            <div className="text-sm font-semibold text-gray-900">
              {item.title}
            </div>
            <div className="text-xs text-gray-600">
              {item.done ? 'Выполнено' : 'Активно'} •{' '}
              {getCalendarItemTimeLabel(item.date)}
            </div>
            {item.description ? (
              <div className="text-xs text-gray-600">{item.description}</div>
            ) : null}
            <div className="mt-2">
              <AppButton
                variant="secondary"
                size="sm"
                className="tablet:w-auto w-full rounded-md"
                onClick={() => openEvent?.(item.eventId)}
              >
                Открыть мероприятие
              </AppButton>
            </div>
          </div>
        ))}
      </>
    ) : null}
  </div>
)

const getMonthItemToneClassName = (item) => {
  if (item.type === 'event') {
    if (item.status === 'canceled') {
      return 'border-red-200 bg-red-50 text-red-700'
    }
    if (item.status === 'draft') {
      return 'border-gray-200 bg-gray-100 text-gray-700'
    }
    if (item.status === 'closed') {
      return 'border-emerald-200 bg-emerald-50 text-emerald-700'
    }
    return 'border-blue-200 bg-blue-50 text-blue-700'
  }

  if (item.done) {
    return 'border-emerald-200 bg-emerald-50 text-emerald-700 line-through'
  }

  return 'border-amber-200 bg-amber-50 text-amber-700'
}

const EventStatusFilterChips = ({
  value,
  onChange,
  mode = 'all',
  activeLabel,
}) => {
  const keys = getStatusFilterKeys(mode)

  const handleToggle = (key) => {
    const next = { ...value, [key]: !value[key] }
    const hasAnySelected = keys.some((statusKey) => Boolean(next[statusKey]))
    if (!hasAnySelected) next[key] = true
    onChange(next)
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {keys.map((key) => (
        <CabinetFilterChip
          key={key}
          active={Boolean(value[key])}
          label={
            key === 'active' && activeLabel ? activeLabel : STATUS_FILTER_LABELS[key]
          }
          onClick={() => handleToggle(key)}
        />
      ))}
    </div>
  )
}

const EventCheckFilterChips = ({ value, onChange }) => {
  const keys = ['checked', 'unchecked']

  const handleToggle = (key) => {
    const next = { ...value, [key]: !value[key] }
    if (!next.checked && !next.unchecked) {
      const fallbackKey = key === 'checked' ? 'unchecked' : 'checked'
      next[fallbackKey] = true
    }
    onChange(next)
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {keys.map((key) => (
        <CabinetFilterChip
          key={key}
          active={Boolean(value[key])}
          label={CHECK_FILTER_LABELS[key]}
          onClick={() => handleToggle(key)}
        />
      ))}
    </div>
  )
}

const EventTransferredFilterChip = ({ value, onChange }) => (
  <div className={list.transfer}>
    <div className="mb-1.5 text-xs font-medium">Передача</div>
    <CabinetFilterChip
      active={value}
      label="Переданы"
      onClick={() => onChange(!value)}
    />
  </div>
)

const parseBooleanSearchParam = (value) => {
  if (value === '1' || value === 'true') return true
  if (value === '0' || value === 'false') return false
  return null
}

const toMonthStart = (value = new Date()) =>
  new Date(value.getFullYear(), value.getMonth(), 1)

const toDateKey = (value) => {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, '0')
  const d = String(date.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

const toMinuteOfDay = (value) => {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 0
  return date.getHours() * 60 + date.getMinutes()
}

const getValidDateTime = (value) => {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isNaN(time) ? null : time
}

const isUpcomingEvent = (event, now) => {
  const end =
    getValidDateTime(event.dateEnd) ?? getValidDateTime(event.eventDate)
  return end === null ? event.status !== 'canceled' : end >= now
}

// Дата заявки определяет место отмены в списке, но не день в календаре.
const pastListTime = (event) =>
  getValidDateTime(event.eventDate) ??
  getValidDateTime(event.dateEnd) ??
  getValidDateTime(event.requestCreatedAt) ??
  getValidDateTime(event.createdAt) ??
  0

const EventsContent = ({
  filter = 'all',
  eventsPaging = null,
  onHeaderCountChange,
}) => {
  const { isCompact } = useUiDensity()
  const workItemTerms = useWorkItemTerminology()
  const eventsScope =
    filter === 'upcoming' ? 'upcoming' : filter === 'past' ? 'past' : 'all'

  const [viewMode, setViewMode] = useState('list')
  const [searchOpen, setSearchOpen] = useState(false)
  const [search, setSearch] = useState('')
  const query = viewMode === 'list' ? search.trim().toLocaleLowerCase('ru') : ''
  const { data: clients } = useClientsQuery()
  const services = useAtomValue(servicesAtom)
  const personal = usePersonalItems(viewMode === 'month')
  const [monthCursor, setMonthCursor] = useState(() => toMonthStart(new Date()))
  const monthAutoPositionedRef = useRef(false)

  // Сетка дней календаря (включая дни соседних месяцев), неделя с понедельника
  const monthGridDays = useMemo(() => {
    const monthStart = toMonthStart(monthCursor)
    const year = monthStart.getFullYear()
    const month = monthStart.getMonth()

    // getDay(): воскресенье = 0 → переводим в понедельник = 0
    const toMondayIndex = (date) => (date.getDay() + 6) % 7

    const firstDay = new Date(year, month, 1)
    const gridStart = new Date(year, month, 1 - toMondayIndex(firstDay))

    const lastDay = new Date(year, month + 1, 0)
    const gridEnd = new Date(
      year,
      month,
      lastDay.getDate() + (6 - toMondayIndex(lastDay))
    )

    const diffMs = gridEnd.getTime() - gridStart.getTime()
    const totalDays = Math.ceil(diffMs / (1000 * 60 * 60 * 24)) + 1
    const weeksCount = Math.ceil(totalDays / 7)
    const gridSize = weeksCount * 7

    return Array.from({ length: gridSize }, (_, index) => {
      const day = new Date(
        gridStart.getFullYear(),
        gridStart.getMonth(),
        gridStart.getDate() + index
      )
      return {
        date: day,
        key: toDateKey(day),
        inCurrentMonth: day.getMonth() === month,
      }
    })
  }, [monthCursor])

  const { data: eventsPayload } = useEventsQuery({
    scope: eventsScope,
    initialMeta: eventsPaging ?? {},
  })
  const events = useMemo(
    () => (Array.isArray(eventsPayload?.data) ? eventsPayload.data : []),
    [eventsPayload?.data]
  )
  const loadMorePastEventsMutation = useLoadMorePastEventsMutation()
  const { data: transactions = [] } = useTransactionsQuery(undefined, {
    enabled: false,
  })
  // const siteSettings = useAtomValue(siteSettingsAtom)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const modals = useAtomValue(modalsAtom)
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const listRef = useListRef()
  const openHandledRef = useRef(false)
  const upcomingOverviewActionHandledRef = useRef(false)
  const [selectedTown, setSelectedTown] = useState(
    () => createEventListFiltersState(filter).selectedTown
  )
  const [pendingOpenId, setPendingOpenId] = useState(null)
  const [checkFilter, setCheckFilter] = useState(
    () => createEventListFiltersState(filter).checkFilter
  )
  const [statusFilter, setStatusFilter] = useState(
    () => createEventListFiltersState(filter).statusFilter
  )
  const [transferredMode, setTransferredMode] = useState(
    () => createEventListFiltersState(filter).transferredMode
  )
  const [additionalQuickFilter, setAdditionalQuickFilter] = useState('')
  const onlyCanceled =
    filter === 'past' &&
    statusFilter.canceled &&
    !statusFilter.request &&
    !statusFilter.finished &&
    !statusFilter.closed
  const paging = eventsPayload?.meta ?? eventsPaging
  const pastPage = onlyCanceled ? (paging?.canceledPage ?? paging) : paging
  const pastHasMore =
    filter === 'past' && Boolean(pastPage?.hasMore && pastPage.nextBefore)
  const pastNextBefore = pastPage?.nextBefore
  const {
    mutate: loadMorePast,
    isPending: pastLoadingMore,
    isError: loadPastFailed,
  } = loadMorePastEventsMutation
  const [serverFilteredCount, setServerFilteredCount] = useState(null)
  const skipEventFiltersPersistRef = useRef(true)
  const statusFilterKeys = useMemo(() => getStatusFilterKeys(filter), [filter])
  const itemHeight = isCompact ? 204 : 210

  const [nowTime, setNowTime] = useState(Date.now)
  useEffect(() => {
    const updateTime = () => setNowTime(Date.now())
    const timer = window.setInterval(updateTime, 60000)
    window.addEventListener('focus', updateTime)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', updateTime)
    }
  }, [])

  const baseEvents = useMemo(() => {
    if (filter === 'all') return events

    return events.filter(
      (event) => isUpcomingEvent(event, nowTime) === (filter === 'upcoming')
    )
  }, [events, filter, nowTime])

  const townsOptions = useMemo(() => {
    const townsSet = new Set()
    baseEvents.forEach((event) => {
      const town = event?.address?.town
      if (typeof town === 'string' && town.trim()) townsSet.add(town.trim())
    })
    return Array.from(townsSet).sort((a, b) => a.localeCompare(b, 'ru'))
  }, [baseEvents])

  const filteredEvents = useMemo(() => {
    if (!selectedTown) return baseEvents
    return baseEvents.filter(
      (event) => (event?.address?.town ?? '') === selectedTown
    )
  }, [selectedTown, baseEvents])

  const hasUncheckedEvents = useMemo(
    () => filteredEvents.some((event) => !isEventImportChecked(event)),
    [filteredEvents]
  )

  if (selectedTown && !townsOptions.includes(selectedTown)) {
    setSelectedTown('')
  }

  useEffect(() => {
    if (modals.length === 0) {
      openHandledRef.current = false
    }
  }, [modals.length])

  useEffect(() => {
    const nextFilters =
      typeof window === 'undefined'
        ? createEventListFiltersState(filter)
        : readEventListFiltersState(filter, window.localStorage)

    skipEventFiltersPersistRef.current = true
    // Гидратация сохранённых фильтров из localStorage при смене раздела.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSelectedTown(nextFilters.selectedTown)
    setCheckFilter(nextFilters.checkFilter)
    setStatusFilter(nextFilters.statusFilter)
    setTransferredMode(nextFilters.transferredMode)
    setAdditionalQuickFilter('')
  }, [filter])

  useEffect(() => {
    if (filter !== 'past') return

    const requestParam = parseBooleanSearchParam(
      searchParams?.get('statusRequest')
    )
    const finishedParam = parseBooleanSearchParam(
      searchParams?.get('statusFinished')
    )
    const closedParam = parseBooleanSearchParam(
      searchParams?.get('statusClosed')
    )
    const canceledParam = parseBooleanSearchParam(
      searchParams?.get('statusCanceled')
    )
    const transferredParam = parseBooleanSearchParam(
      searchParams?.get('statusTransferred')
    )

    if (
      requestParam === null &&
      finishedParam === null &&
      closedParam === null &&
      transferredParam === null &&
      canceledParam === null
    ) {
      return
    }

    // Deep link задаёт начальные фильтры; последующие изменения делает пользователь.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setStatusFilter({
      // Старые ссылки на закрытие/отмену сохраняют прежнюю выборку.
      request: requestParam ?? false,
      finished:
        finishedParam === null
          ? getStatusFilterDefaults('past').finished
          : finishedParam,
      closed:
        closedParam === null
          ? getStatusFilterDefaults('past').closed
          : closedParam,
      canceled:
        canceledParam === null
          ? getStatusFilterDefaults('past').canceled
          : canceledParam,
    })
    const hasSelectedStatus = [
      requestParam,
      finishedParam,
      closedParam,
      canceledParam,
    ].some((value) => value === true)
    if (transferredParam !== null) {
      setTransferredMode(
        transferredParam ? (hasSelectedStatus ? 'all' : 'only') : 'exclude'
      )
    }
  }, [filter, searchParams])

  useEffect(() => {
    if (typeof window === 'undefined') return

    if (skipEventFiltersPersistRef.current) {
      skipEventFiltersPersistRef.current = false
      return
    }

    writeEventListFiltersState(filter, window.localStorage, {
      selectedTown,
      checkFilter,
      statusFilter,
      transferredMode,
    })
  }, [checkFilter, filter, selectedTown, statusFilter, transferredMode])

  const filteredByCheck = useMemo(() => {
    if (checkFilter.checked && checkFilter.unchecked) return filteredEvents
    if (checkFilter.checked)
      return filteredEvents.filter((event) => isEventImportChecked(event))
    if (checkFilter.unchecked)
      return filteredEvents.filter((event) => !isEventImportChecked(event))
    return filteredEvents
  }, [checkFilter, filteredEvents])

  const searchedEvents = useMemo(() => {
    if (!query) return filteredByCheck
    const names = new Map(
      clients?.map((c) => [
        c._id,
        [c.firstName, c.secondName, c.thirdName, c.phone].join(' '),
      ])
    )
    const labels = new Map(
      services?.map((service) => [service._id, service.title])
    )
    const digits = /^[+\d\s()-]+$/.test(query) && query.replace(/\D/g, '')
    return filteredByCheck.filter(
      (event) =>
        [
          event.eventType,
          event.importantNote,
          event.address?.town,
          event.address?.street,
          event.address?.house,
          names.get(event.clientId),
          ...(event.servicesIds ?? []).map((id) => labels.get(id)),
        ]
          .join(' ')
          .toLocaleLowerCase('ru')
          .includes(query) ||
        (digits &&
          names.get(event.clientId)?.replace(/\D/g, '').includes(digits))
    )
  }, [clients, filteredByCheck, query, services])

  const { matchingEvents, quickFilters } = useMemo(() => {
    const defaults = getStatusFilterDefaults(filter)
    const options =
      filter === 'past' ? PAST_QUICK_FILTERS : UPCOMING_QUICK_FILTERS
    const presets = [
      { key: 'main', label: 'Все', statusFilter: defaults },
      ...options,
    ].map((preset) => ({ ...preset, count: 0 }))
    const now = new Date(nowTime)
    const matches = (event, flags, statuses, transferred, segment) => {
      if (transferred === 'only' && !flags.transferred) return false
      if (transferred === 'exclude' && flags.transferred) return false
      if (!statusFilterKeys.some((key) => statuses[key] && flags[key]))
        return false
      if (segment === 'undated') return !event.eventDate && !event.dateEnd
      return !segment || eventHasAdditionalSegment(event, segment, now)
    }
    const rows = searchedEvents.filter((event) => {
      const flags = getEventStatusFlags(event, now)
      for (const preset of presets) {
        if (
          matches(
            event,
            flags,
            preset.statusFilter,
            preset.transferredMode ?? 'all',
            preset.key === 'undated' ? preset.key : ''
          )
        )
          preset.count++
      }
      return matches(
        event,
        flags,
        statusFilter,
        transferredMode,
        additionalQuickFilter
      )
    })
    return { matchingEvents: rows, quickFilters: presets }
  }, [
    additionalQuickFilter,
    filter,
    nowTime,
    searchedEvents,
    statusFilter,
    statusFilterKeys,
    transferredMode,
  ])

  const sortedEvents = useMemo(() => {
    if (filter === 'upcoming') {
      return [...matchingEvents].sort((a, b) => {
        const aEventDate = getValidDateTime(a?.eventDate)
        const bEventDate = getValidDateTime(b?.eventDate)
        const aNoDate = aEventDate === null
        const bNoDate = bEventDate === null
        const aApiNoDate = aNoDate && Boolean(getEventIncomingSourceLabel(a))
        const bApiNoDate = bNoDate && Boolean(getEventIncomingSourceLabel(b))

        if (aApiNoDate !== bApiNoDate) return aApiNoDate ? -1 : 1
        if (aNoDate !== bNoDate) return aNoDate ? 1 : -1

        if (!aNoDate && !bNoDate && aEventDate !== bEventDate) {
          return aEventDate - bEventDate
        }

        const aRequestCreatedAt = getValidDateTime(a?.requestCreatedAt) ?? 0
        const bRequestCreatedAt = getValidDateTime(b?.requestCreatedAt) ?? 0
        return bRequestCreatedAt - aRequestCreatedAt
      })
    }

    // У равных дат сохраняем порядок выдачи сервера, в том числе в ячейке месяца.
    const time =
      filter === 'past'
        ? pastListTime
        : (event) => getValidDateTime(event.eventDate) ?? 0
    return [...matchingEvents].sort((a, b) => time(b) - time(a))
  }, [matchingEvents, filter])

  useEffect(() => {
    const urlTargetId = searchParams?.get('openEvent')
    const urlTab = searchParams?.get('openTab') || null
    const urlAction = searchParams?.get('openAction') || null
    const urlDate = searchParams?.get('openDate') || null

    if (!urlTargetId && !pendingOpenId && typeof window !== 'undefined') {
      const storedId = window.sessionStorage.getItem('openEvent')
      if (storedId) {
        const storedAt = Number(
          window.sessionStorage.getItem('openEventAt') || 0
        )
        if (!storedAt || Date.now() - storedAt < 2 * 60 * 1000) {
          // Одноразовый запрос открытия из sessionStorage после гидратации.
          // eslint-disable-next-line react-hooks/set-state-in-effect
          setPendingOpenId(storedId)
        }
        window.sessionStorage.removeItem('openEvent')
        window.sessionStorage.removeItem('openEventAt')
        window.sessionStorage.removeItem('openEventPage')
      }
    }

    const targetId = urlTargetId || pendingOpenId
    if (!targetId) return
    let isActive = true
    let attempts = 0

    const scheduleRetry = () => {
      if (!isActive) return
      if (attempts >= 10) return
      attempts += 1
      setTimeout(tryOpen, 250)
    }

    const tryOpen = () => {
      if (!isActive) return
      if (openHandledRef.current) return
      if (!modalsFunc.event?.view) return scheduleRetry()
      if (!events || events.length === 0) return scheduleRetry()

      const indexInAll = events.findIndex(
        (item) => String(item?._id) === String(targetId)
      )
      if (indexInAll === -1) return scheduleRetry()

      const event = events[indexInAll]
      const shouldBeUpcoming = isUpcomingEvent(event, Date.now())
      const expectedPage = shouldBeUpcoming ? 'eventsUpcoming' : 'eventsPast'

      if (
        filter !== 'all' &&
        expectedPage !==
          (filter === 'upcoming' ? 'eventsUpcoming' : 'eventsPast')
      ) {
        // Store deep link params for cross-page navigation
        const params = new URLSearchParams()
        params.set('openEvent', targetId)
        if (urlTab) params.set('openTab', urlTab)
        if (urlAction) params.set('openAction', urlAction)
        if (urlDate) params.set('openDate', urlDate)
        router.replace(`/cabinet/${expectedPage}?${params.toString()}`)
        return
      }

      const eventTown = event?.address?.town ?? ''
      if (selectedTown && eventTown !== selectedTown) {
        setSelectedTown(eventTown)
        return
      }

      if (!checkFilter.checked || !checkFilter.unchecked) {
        const isChecked = isEventImportChecked(event)
        const isVisible =
          (isChecked && checkFilter.checked) ||
          (!isChecked && checkFilter.unchecked)
        if (!isVisible) {
          setCheckFilter({ checked: true, unchecked: true })
          return
        }
      }

      const allStatusSelected = statusFilterKeys.every((key) =>
        Boolean(statusFilter[key])
      )
      const flags = getEventStatusFlags(event, new Date())
      if (transferredMode === 'only' && !flags.transferred) {
        setTransferredMode('all')
        return
      }
      if (transferredMode === 'exclude' && flags.transferred) {
        setTransferredMode('all')
        return
      }
      if (!allStatusSelected) {
        const isVisible = statusFilterKeys.some(
          (key) => Boolean(statusFilter[key]) && Boolean(flags[key])
        )
        if (!isVisible) {
          setStatusFilter({
            ...getStatusFilterDefaults(filter),
            ...(flags.canceled ? { canceled: true } : {}),
          })
          return
        }
      }

      const index = sortedEvents.findIndex(
        (item) => String(item?._id) === String(targetId)
      )
      if (index === -1) return scheduleRetry()

      let scrollAttempts = 0
      const tryScroll = () => {
        if (!isActive) return
        if (listRef.current?.scrollToRow) {
          listRef.current.scrollToRow({ index, align: 'center' })
        } else if (scrollAttempts < 6) {
          scrollAttempts += 1
          setTimeout(tryScroll, 100)
        }
      }
      tryScroll()

      setTimeout(() => {
        if (!isActive) return
        const viewOptions = {}
        if (urlTab) viewOptions.tab = urlTab
        if (urlAction) viewOptions.action = urlAction
        if (urlDate) viewOptions.date = urlDate
        modalsFunc.event?.view(
          targetId,
          Object.keys(viewOptions).length > 0 ? viewOptions : undefined
        )
        openHandledRef.current = true
        if (pendingOpenId) setPendingOpenId(null)
        if (pathname) router.replace(pathname, { scroll: false })
      }, 200)
    }

    tryOpen()
    return () => {
      isActive = false
    }
  }, [
    checkFilter.checked,
    checkFilter.unchecked,
    events,
    filter,
    modalsFunc.event,
    pathname,
    listRef,
    router,
    searchParams,
    selectedTown,
    sortedEvents,
    pendingOpenId,
    statusFilter,
    statusFilterKeys,
    transferredMode,
  ])

  // Handle openAction=upcomingOverview from push notification click
  useEffect(() => {
    if (typeof window === 'undefined') return
    const action = searchParams?.get('openAction')
    if (action !== 'upcomingOverview') return
    if (upcomingOverviewActionHandledRef.current) return
    if (modals.length > 0) return

    upcomingOverviewActionHandledRef.current = true
    if (pathname) {
      window.history.replaceState(window.history.state, '', pathname)
      router.replace(pathname, { scroll: false })
    }

    const timer = setTimeout(() => {
      modalsFunc.event?.upcomingOverview?.()
    }, 300)

    return () => clearTimeout(timer)
  }, [searchParams, modals.length, modalsFunc, pathname, router])

  useEffect(() => {
    if (filter !== 'past') return

    if (!pastHasMore) return

    let isActive = true
    const search = new URLSearchParams({
      scope: 'past',
      countOnly: '1',
      statusRequest: String(Boolean(statusFilter.request)),
      statusFinished: String(Boolean(statusFilter.finished)),
      statusClosed: String(Boolean(statusFilter.closed)),
      statusCanceled: String(Boolean(statusFilter.canceled)),
      transferredMode,
    })

    if (selectedTown) search.set('town', selectedTown)
    if (additionalQuickFilter)
      search.set('additionalQuick', additionalQuickFilter)
    if (checkFilter.checked !== checkFilter.unchecked) {
      search.set('calendarChecked', String(Boolean(checkFilter.checked)))
    }

    ;(async () => {
      try {
        const response = await getData(
          `/api/events?${search.toString()}`,
          null,
          null,
          null,
          true
        )
        const totalCount = Number(response?.meta?.totalCount)
        if (!isActive) return
        setServerFilteredCount(
          Number.isFinite(totalCount) ? totalCount : sortedEvents.length
        )
      } catch (error) {
        if (!isActive) return
        setServerFilteredCount(sortedEvents.length)
      }
    })()

    return () => {
      isActive = false
    }
  }, [
    additionalQuickFilter,
    checkFilter.checked,
    checkFilter.unchecked,
    filter,
    pastHasMore,
    selectedTown,
    sortedEvents.length,
    statusFilter.canceled,
    statusFilter.closed,
    statusFilter.finished,
    statusFilter.request,
    transferredMode,
  ])

  const displayedCount =
    filter === 'past' && pastHasMore && !query
      ? (serverFilteredCount ?? sortedEvents.length)
      : sortedEvents.length

  useEffect(() => {
    onHeaderCountChange?.(displayedCount)
  }, [displayedCount, onHeaderCountChange])

  const currentMonthStart = useMemo(() => toMonthStart(new Date()), [])
  const isUpcomingMinMonth =
    filter === 'upcoming' &&
    monthCursor.getTime() <= currentMonthStart.getTime()

  const isStatusFilterDefault = useMemo(() => {
    const defaults = getStatusFilterDefaults(filter)
    return statusFilterKeys.every(
      (key) => Boolean(statusFilter[key]) === Boolean(defaults[key])
    )
  }, [filter, statusFilter, statusFilterKeys])

  const isCheckFilterDefault = checkFilter.checked && checkFilter.unchecked
  const hasActiveFilters = [
    query,
    selectedTown,
    filter !== 'all' && !isStatusFilterDefault,
    hasUncheckedEvents && !isCheckFilterDefault,
    additionalQuickFilter,
    transferredMode !== 'all',
  ].some(Boolean)

  const resetFilters = useCallback(() => {
    setSearch('')
    setSelectedTown('')
    setCheckFilter({ checked: true, unchecked: true })
    setStatusFilter(getStatusFilterDefaults(filter))
    setTransferredMode('all')
    setAdditionalQuickFilter('')
  }, [filter])

  const activeQuickFilter = quickFilters.find(
    (preset) =>
      (preset.transferredMode ?? 'all') === transferredMode &&
      (preset.key === 'undated' ? 'undated' : '') === additionalQuickFilter &&
      statusFilterKeys.every(
        (key) =>
          Boolean(statusFilter[key]) === Boolean(preset.statusFilter[key])
      )
  )?.key

  const setQuickFilter = (preset) => {
    const reset = activeQuickFilter === preset.key
    setStatusFilter(
      reset ? getStatusFilterDefaults(filter) : preset.statusFilter
    )
    setTransferredMode(reset ? 'all' : (preset.transferredMode ?? 'all'))
    setAdditionalQuickFilter(
      !reset && preset.key === 'undated' ? 'undated' : ''
    )
    listRef.current?.scrollToRow?.({ index: 0, align: 'start' })
  }

  const handleLoadMorePast = useCallback(() => {
    if (pastLoadingMore || !pastHasMore) return
    loadMorePast({ before: pastNextBefore, limit: 120, onlyCanceled })
  }, [loadMorePast, pastHasMore, pastLoadingMore, pastNextBefore, onlyCanceled])

  // Первая страница общей истории может не содержать ни одной отмены.
  useEffect(() => {
    if (
      viewMode === 'list' &&
      onlyCanceled &&
      !paging?.canceledPage &&
      !sortedEvents.length &&
      !loadPastFailed
    ) {
      handleLoadMorePast()
    }
  }, [
    viewMode,
    onlyCanceled,
    paging?.canceledPage,
    sortedEvents.length,
    loadPastFailed,
    handleLoadMorePast,
  ])

  const monthTitle = useMemo(
    () =>
      monthCursor.toLocaleDateString('ru-RU', {
        month: 'long',
        year: 'numeric',
      }),
    [monthCursor]
  )

  const monthItemsByDay = useMemo(() => {
    const map = new Map()
    sortedEvents.forEach((event) => {
      const pushByDate = (dateValue, payload) => {
        const dayKey = toDateKey(dateValue)
        if (!dayKey) return
        if (!map.has(dayKey)) map.set(dayKey, [])
        map.get(dayKey).push(payload)
      }

      pushByDate(event?.eventDate, {
        type: 'event',
        eventId: event?._id,
        event,
        title: event?.eventType || 'Мероприятие',
        description: event?.description || '',
        date: event?.eventDate ?? null,
        status: event?.status || 'active',
        time: toMinuteOfDay(event?.eventDate),
      })
      ;(Array.isArray(event?.additionalEvents)
        ? event.additionalEvents
        : []
      ).forEach((item, index) => {
        pushByDate(item?.date, {
          type: 'additional',
          eventId: event?._id,
          title: item?.title || `Задача #${index + 1}`,
          description: item?.description || '',
          date: item?.date ?? null,
          index,
          status: item?.done ? 'done' : 'active',
          done: Boolean(item?.done),
          time: toMinuteOfDay(item?.date),
        })
      })
    })

    if (viewMode === 'month') {
      for (const row of personalCalendarItems(
        personal.data ?? [],
        monthGridDays
      )) {
        if (!map.has(row.key)) map.set(row.key, [])
        map.get(row.key).push({ ...row, time: toMinuteOfDay(row.date) })
      }
    }

    map.forEach((items, key) => {
      map.set(
        key,
        [...items].sort((a, b) => {
          if (a.time !== b.time) return a.time - b.time
          if (a.type === b.type) return 0
          return a.type === 'event' ? -1 : 1
        })
      )
    })
    return map
  }, [sortedEvents, personal.data, monthGridDays, viewMode])

  const monthMeta = useMemo(() => {
    const meta = { events: 0, additional: 0 }
    const personalIds = new Set()
    monthGridDays.forEach((day) => {
      if (!day.inCurrentMonth) return
      const dayItems = monthItemsByDay.get(day.key) || []
      dayItems.forEach((item) => {
        if (item.type === 'personal') personalIds.add(item.personal._id)
        else if (item.type === 'event') meta.events += 1
        else meta.additional += 1
      })
    })
    return { ...meta, personal: personalIds.size }
  }, [monthGridDays, monthItemsByDay])

  useEffect(() => {
    if (viewMode !== 'month') {
      monthAutoPositionedRef.current = false
      return
    }
    // Для upcoming не даём уйти раньше текущего месяца
    if (
      filter === 'upcoming' &&
      monthCursor.getTime() < currentMonthStart.getTime()
    ) {
      // Автопозиционирование после загрузки страниц календаря, с защитой ref.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setMonthCursor(currentMonthStart)
      return
    }
    // Если данные еще не загрузились — ждём (не фиксируем флаг)
    if (sortedEvents.length === 0 || personal.isLoading) return
    if (monthAutoPositionedRef.current) return

    // Проверяем, есть ли события в текущем видимом месяце
    const hasItemsInCurrentMonth = monthGridDays.some((day) => {
      if (!day.inCurrentMonth) return false
      const items = monthItemsByDay.get(day.key)
      return Array.isArray(items) && items.length > 0
    })
    if (hasItemsInCurrentMonth) {
      monthAutoPositionedRef.current = true
      return
    }

    // В текущем месяце нет событий — переходим на первый месяц, где есть
    const firstDate = sortedEvents.find((event) => event.eventDate)?.eventDate
    const parsed = firstDate ? new Date(firstDate) : null
    if (!parsed || Number.isNaN(parsed.getTime())) {
      monthAutoPositionedRef.current = true
      return
    }
    setMonthCursor(toMonthStart(parsed))
    monthAutoPositionedRef.current = true
  }, [
    currentMonthStart,
    filter,
    monthCursor,
    monthGridDays,
    monthItemsByDay,
    personal.isLoading,
    sortedEvents,
    viewMode,
  ])

  // Авто-подгрузка прошедших мероприятий при навигации по месяцам в календаре
  useEffect(() => {
    if (viewMode !== 'month' || filter !== 'past') return
    if (!pastHasMore || pastLoadingMore || loadPastFailed) return

    const hasItemsInCurrentMonth = monthGridDays.some((day) => {
      if (!day.inCurrentMonth) return false
      const items = monthItemsByDay.get(day.key)
      return items?.some((item) => item.type !== 'personal')
    })

    if (!hasItemsInCurrentMonth) {
      handleLoadMorePast()
    }
  }, [
    monthCursor,
    monthGridDays,
    monthItemsByDay,
    pastHasMore,
    pastLoadingMore,
    loadPastFailed,
    viewMode,
    filter,
    handleLoadMorePast,
  ])

  const openDayEventsModal = useCallback(
    (day) => {
      const dayItems = monthItemsByDay.get(day?.key) || []
      if (dayItems.length === 0) return

      const dayEvents = dayItems
        .filter((item) => item.type === 'event')
        .map((item) => ({
          ...item,
          eventId: String(item.eventId ?? ''),
          title:
            typeof item.title === 'string' && item.title.trim()
              ? item.title.trim()
              : 'Мероприятие',
        }))
        .filter((item) => item.eventId)
      const dayAdditionalEvents = dayItems.filter(
        (item) => item.type === 'additional'
      )

      const dayTitle = day?.date
        ? day.date.toLocaleDateString('ru-RU', {
            day: '2-digit',
            month: 'long',
            year: 'numeric',
          })
        : 'Выбранный день'

      modalsFunc.add({
        title: `План на день: ${dayTitle}`,
        confirmButtonName: 'Закрыть',
        onConfirm: true,
        showDecline: false,
        Children: DayEventsModal,
        childrenProps: {
          day,
          eventItems: dayEvents,
          additionalItems: dayAdditionalEvents,
          openEvent: modalsFunc.event?.view,
        },
      })
    },
    [modalsFunc, monthItemsByDay]
  )

  const { ref, split, wideList, selectedId, select } = useRecordPane(
    sortedEvents,
    viewMode === 'list'
  )
  const quickFilterId = useId()
  const showQuickCounts =
    Array.isArray(eventsPayload?.data) &&
    (filter === 'upcoming' || (split && !pastHasMore))

  const RowComponent = useCallback(
    ({ ariaAttributes, index, style }) => {
      const contentRowCount =
        sortedEvents.length + (filter === 'past' && pastHasMore ? 1 : 0)
      if (index >= contentRowCount) {
        // Пустая строка-спейсер: FAB не перекрывает действия последней карточки
        return <div style={style} aria-hidden="true" />
      }
      // Технический отступ в конце списка не входит в число доступных строк.
      const itemProps = { ...ariaAttributes, 'aria-setsize': contentRowCount }
      if (filter === 'past' && index >= sortedEvents.length) {
        return (
          <div
            {...itemProps}
            style={{ ...style, padding: '6px 8px' }}
            className="flex items-center justify-center"
          >
            <AppButton
              variant="secondary"
              size="sm"
              className="rounded-md px-4"
              disabled={pastLoadingMore}
              onClick={handleLoadMorePast}
            >
              {pastLoadingMore ? 'Загрузка...' : 'Загрузить еще прошедшие'}
            </AppButton>
          </div>
        )
      }
      const event = sortedEvents[index]

      return (
        <div {...itemProps} style={style}>
          <EventCard
            eventId={event._id}
            inList
            selected={selectedId === event._id}
            onView={split && selectedId !== event._id ? select : undefined}
            event={event}
            style={{ height: style.height, padding: '5px 8px' }}
            transactions={transactions}
          />
        </div>
      )
    },
    [
      filter,
      pastLoadingMore,
      pastHasMore,
      sortedEvents,
      handleLoadMorePast,
      selectedId,
      select,
      split,
      transactions,
    ]
  )

  const listContentRowCount =
    sortedEvents.length + (filter === 'past' && pastHasMore ? 1 : 0)

  const getEventRowHeight = useCallback(
    (index) => {
      if (index >= listContentRowCount) return 16
      const row = sortedEvents[index]
      const hasNote =
        row?.additionalEvents?.some((item) => item?.date && !item.done) ||
        (row?.waitDeposit &&
          (row.status === 'active' || row.status === 'draft')) ||
        (row?.status === 'canceled' && row.cancelReason)
      // В широкой колонке обе подписи помещаются в одну строку каждая.
      const compactNote =
        wideList &&
        !row?.cancelReason &&
        !row?.additionalEvents?.some(
          (item) => !item?.done && (item?.title?.length || 0) > 21
        ) &&
        Object.values(row?.address || {}).join(' ').length <= 35
      return (
        (wideList ? 211 : itemHeight) +
        (row?.importantNote?.trim() ? IMPORTANT_NOTE_ROW_HEIGHT : 0) +
        (hasNote && !compactNote ? 32 : 0) +
        (isPastRequest(row, new Date(nowTime)) ? 64 : 0)
      )
    },
    [listContentRowCount, itemHeight, sortedEvents, nowTime, wideList]
  )

  const { draftModals, createRequest: handleCreateRequest } =
    useEventCreateMenu()

  return (
    <div className={list.workspace} ref={ref}>
      {draftModals}
      <header className={list.head} data-split={split}>
        <RecordHeading
          title={workItemTerms.pluralCapitalized}
          label={`Найдено ${workItemTerms.pluralGenitive}`}
          count={displayedCount}
        />
        {filter !== 'all' && (
          <nav
            className={list.tabs}
            aria-label={`Список ${workItemTerms.pluralGenitive}`}
          >
            <Link
              href="/cabinet/eventsUpcoming"
              aria-current={filter === 'upcoming' ? 'page' : undefined}
            >
              Предстоящие
            </Link>
            <Link
              href="/cabinet/eventsPast"
              aria-current={filter === 'past' ? 'page' : undefined}
            >
              Прошедшие
            </Link>
            {!split && <Link href="/cabinet/tasks">Задачи</Link>}
          </nav>
        )}
        {!split && viewMode === 'list' && (
          <button
            type="button"
            className={list.round}
            aria-expanded={searchOpen}
            aria-label={searchOpen ? 'Закрыть поиск' : 'Поиск'}
            onClick={() => {
              setSearchOpen(!searchOpen)
              setSearch('')
            }}
          >
            <CabinetIcon name={searchOpen ? 'close' : 'search'} />
          </button>
        )}
        {viewMode === 'list' && (split || searchOpen || search) && (
          <div className={list.find}>
            <CardListSearch
              label={`Поиск ${workItemTerms.pluralGenitive}`}
              placeholder={
                split
                  ? `Клиент, телефон или ${workItemTerms.label}`
                  : `Имя или ${workItemTerms.label}`
              }
              value={search}
              onChange={setSearch}
              focusOnOpen={!split && searchOpen}
            />
          </div>
        )}
        <button
          type="button"
          className={list.round}
          onClick={() => {
            if (viewMode === 'list' && router.push)
              router.push('/cabinet/eventsUpcoming?view=calendar')
            else setViewMode((value) => (value === 'list' ? 'month' : 'list'))
          }}
          aria-label={
            viewMode === 'list' ? 'Показать календарь' : 'Показать список'
          }
        >
          <CabinetIcon name={viewMode === 'list' ? 'date' : 'listing'} />
        </button>
        <ListFiltersMenu
          label={`Фильтры ${workItemTerms.pluralGenitive}`}
          active={hasActiveFilters}
          onReset={resetFilters}
        >
          <ComboBox
            label="Город"
            items={townsOptions}
            value={selectedTown}
            onChange={(value) => setSelectedTown(value ?? '')}
            placeholder="Все города"
            activePlaceholder
            fullWidth
            noMargin
            className="mt-1"
          />
          {filter !== 'all' ? (
            <div className="flex flex-col gap-2">
              {hasUncheckedEvents ? (
                <EventCheckFilterChips
                  value={checkFilter}
                  onChange={setCheckFilter}
                />
              ) : null}
              {filter === 'past' && (
                <button
                  type="button"
                  className="filter-menu-item"
                  aria-pressed={activeQuickFilter === 'needsClose'}
                  onClick={() =>
                    setQuickFilter(
                      PAST_QUICK_FILTERS.find(
                        (item) => item.key === 'needsClose'
                      )
                    )
                  }
                >
                  Нужно закрыть
                </button>
              )}
              <EventStatusFilterChips
                value={statusFilter}
                onChange={(value) => {
                  setStatusFilter(value)
                  setAdditionalQuickFilter('')
                }}
                mode={filter}
                activeLabel={workItemTerms.pluralCapitalized}
              />
              <EventTransferredFilterChip
                value={transferredMode !== 'exclude'}
                onChange={(active) =>
                  setTransferredMode(active ? 'all' : 'exclude')
                }
              />
            </div>
          ) : null}
        </ListFiltersMenu>
      </header>
      <div className={list.columns} data-split={split}>
        <div className={list.catalog}>
          {filter !== 'all' && viewMode === 'list' && (
            <div
              className={list.presets}
              data-upcoming={filter === 'upcoming' || undefined}
              role="group"
              aria-label="Быстрые фильтры"
            >
              {quickFilters
                .filter(
                  ({ key }) =>
                    (key !== 'main' || split) &&
                    (key !== 'needsClose' || activeQuickFilter === key) &&
                    (key !== 'needsDecision' ||
                      activeQuickFilter !== 'needsClose')
                )
                .map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    aria-label={item.label}
                    aria-describedby={
                      showQuickCounts ? quickFilterId + item.key : undefined
                    }
                    aria-pressed={activeQuickFilter === item.key}
                    onClick={() => setQuickFilter(item)}
                  >
                    {!split &&
                      !showQuickCounts &&
                      activeQuickFilter === item.key && (
                        <CabinetIcon name="check" size={14} />
                      )}
                    <span>{item.label}</span>
                    {showQuickCounts && (
                      <small id={quickFilterId + item.key}>{item.count}</small>
                    )}
                  </button>
                ))}
            </div>
          )}
          {query && pastHasMore && (
            <p className={list.hint}>Поиск среди загруженных записей</p>
          )}
          <SectionCard className={list.body}>
            {viewMode === 'list' ? (
              sortedEvents.length > 0 ? (
                <List
                  listRef={listRef}
                  rowCount={listContentRowCount + 1}
                  rowHeight={getEventRowHeight}
                  rowComponent={RowComponent}
                  rowProps={{}}
                  style={{ height: '100%', width: '100%' }}
                />
              ) : pastHasMore && loadPastFailed ? (
                <Notice tone="error" role="alert">
                  Не удалось загрузить записи.{' '}
                  <AppButton
                    variant="secondary"
                    size="sm"
                    onClick={handleLoadMorePast}
                  >
                    Повторить
                  </AppButton>
                </Notice>
              ) : pastHasMore && pastLoadingMore ? (
                <EmptyState role="status" text="Загрузка записей…" />
              ) : pastHasMore ? (
                <EmptyState
                  icon={<FilterAltIcon />}
                  title="Среди загруженных записей совпадений нет"
                  hint="Можно проверить более ранние записи."
                  actionLabel="Загрузить ещё"
                  onAction={handleLoadMorePast}
                />
              ) : filter === 'past' &&
                !hasActiveFilters &&
                baseEvents.some((event) => event.status === 'canceled') ? (
                <EmptyState
                  icon={<FilterAltIcon />}
                  title="В этом разделе пока только отменённые записи"
                  actionLabel="Показать отменённые"
                  onAction={() =>
                    setQuickFilter(
                      PAST_QUICK_FILTERS.find((item) => item.key === 'canceled')
                    )
                  }
                />
              ) : baseEvents.length === 0 && !hasActiveFilters ? (
                <EmptyState
                  icon={<NoteAddIcon />}
                  title={
                    filter === 'past'
                      ? `Прошедших ${workItemTerms.pluralGenitive} пока нет`
                      : 'Пока нет ни одной заявки'
                  }
                  hint={
                    filter === 'past'
                      ? `Заявки с прошедшей датой, завершённые и закрытые ${workItemTerms.plural} появятся здесь автоматически.`
                      : 'Создайте первую заявку — вручную, голосом или свободным текстом. Дальше Ведело напомнит о следующем контакте и задатке.'
                  }
                  actionLabel={filter === 'past' ? null : 'Создать заявку'}
                  onAction={filter === 'past' ? null : handleCreateRequest}
                />
              ) : (
                <EmptyState
                  icon={<FilterAltIcon />}
                  title="По выбранным фильтрам ничего не найдено"
                  hint="Попробуйте изменить условия или сбросить все фильтры."
                  actionLabel="Сбросить фильтры"
                  onAction={resetFilters}
                />
              )
            ) : (
              <div className="flex h-full min-h-0 flex-col gap-3 overflow-hidden">
                <SectionCard className="border border-gray-200 bg-white/95 p-3 shadow-sm">
                  <div className="flex flex-col items-center gap-2">
                    <div className="flex items-center justify-center gap-2">
                      <AppButton
                        variant="secondary"
                        size="sm"
                        className="flex h-9 w-9 items-center justify-center rounded-md p-0"
                        disabled={isUpcomingMinMonth}
                        onClick={() =>
                          setMonthCursor((prev) =>
                            filter === 'upcoming' &&
                            prev.getTime() <= currentMonthStart.getTime()
                              ? currentMonthStart
                              : toMonthStart(
                                  new Date(
                                    prev.getFullYear(),
                                    prev.getMonth() - 1,
                                    1
                                  )
                                )
                          )
                        }
                        title="Предыдущий месяц"
                        aria-label="Предыдущий месяц"
                      >
                        <ChevronLeftIcon fontSize="small" />
                      </AppButton>
                      <AppButton
                        variant="secondary"
                        size="sm"
                        className="rounded-md px-3"
                        onClick={() => setMonthCursor(toMonthStart(new Date()))}
                      >
                        Сегодня
                      </AppButton>
                      <AppButton
                        variant="secondary"
                        size="sm"
                        className="flex h-9 w-9 items-center justify-center rounded-md p-0"
                        onClick={() =>
                          setMonthCursor((prev) =>
                            toMonthStart(
                              new Date(
                                prev.getFullYear(),
                                prev.getMonth() + 1,
                                1
                              )
                            )
                          )
                        }
                        title="Следующий месяц"
                        aria-label="Следующий месяц"
                      >
                        <ChevronRightIcon fontSize="small" />
                      </AppButton>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-center">
                      <div className="text-sm font-semibold text-gray-800 capitalize">
                        {monthTitle}
                      </div>
                      <MutedText className="text-xs">
                        {workItemTerms.pluralCapitalized}: {monthMeta.events} |
                        Задач: {monthMeta.additional}
                        {monthMeta.personal
                          ? ` | Личных: ${monthMeta.personal}`
                          : ''}
                      </MutedText>
                      {sortedEvents.some(
                        (event) => !event.eventDate && !event.dateEnd
                      ) ? (
                        <AppButton
                          variant="secondary"
                          size="sm"
                          onClick={() => setViewMode('list')}
                        >
                          Записи без даты — в списке
                        </AppButton>
                      ) : null}
                    </div>
                  </div>
                </SectionCard>
                {personal.isError ? (
                  <Notice tone="error" role="alert">
                    Задачи и события без привязки не загрузились.{' '}
                    <AppButton
                      variant="secondary"
                      size="sm"
                      onClick={() => personal.refetch()}
                    >
                      Повторить
                    </AppButton>
                  </Notice>
                ) : null}
                <div className="event-month-calendar min-h-0 flex-1 overflow-auto rounded-lg border bg-white pb-8 sm:pb-24">
                  <div className="event-month-calendar__weekdays sticky top-0 z-10 grid grid-cols-7 border-b shadow-sm backdrop-blur">
                    {DAYS_OF_WEEK_MONDAY_START.map((dayName) => (
                      <div
                        key={dayName}
                        className="px-1.5 py-1.5 text-center text-[11px] font-semibold"
                      >
                        {dayName}
                      </div>
                    ))}
                  </div>
                  <div className="event-month-calendar__grid grid grid-cols-7">
                    {monthGridDays.map((day) => {
                      const dayItems = monthItemsByDay.get(day.key) || []
                      const hasDayContent = dayItems.length > 0
                      const visibleDayItems = dayItems.slice(0, 2)
                      const extraCount =
                        dayItems.length - visibleDayItems.length
                      const today = new Date()
                      const todayStart = new Date(
                        today.getFullYear(),
                        today.getMonth(),
                        today.getDate()
                      ).getTime()
                      const dayStart = new Date(
                        day.date.getFullYear(),
                        day.date.getMonth(),
                        day.date.getDate()
                      ).getTime()
                      const isToday = dayStart === todayStart
                      const isPastDay = dayStart < todayStart
                      return (
                        <div
                          key={day.key}
                          className={`event-month-calendar__day min-h-[62px] border-r border-b p-1 ${
                            day.inCurrentMonth
                              ? isPastDay
                                ? 'event-month-calendar__day--past'
                                : isToday
                                  ? 'event-month-calendar__day--today'
                                  : 'event-month-calendar__day--current'
                              : 'event-month-calendar__day--outside'
                          } ${hasDayContent ? 'event-month-calendar__day--interactive cursor-pointer' : ''}`}
                          onClick={() => openDayEventsModal(day)}
                        >
                          <div
                            className={`event-month-calendar__day-number mb-1 inline-flex h-5 min-w-5 items-center justify-center rounded px-1 text-xs font-semibold ${
                              isToday
                                ? 'event-month-calendar__day-number--today'
                                : day.inCurrentMonth
                                  ? isPastDay
                                    ? 'event-month-calendar__day-number--past'
                                    : 'event-month-calendar__day-number--current'
                                  : 'event-month-calendar__day-number--outside'
                            }`}
                          >
                            {day.date.getDate()}
                          </div>
                          <div className="flex flex-col gap-0.5">
                            {visibleDayItems.map((item, index) => (
                              <button
                                key={`${day.key}-${item.type}-${item.personal?._id ?? item.eventId}-${index}`}
                                type="button"
                                className={`flex w-full cursor-pointer items-center gap-1 truncate rounded border px-1 py-0.5 text-left text-[10px] leading-tight ${getMonthItemToneClassName(item)}`}
                                title={
                                  item.personal
                                    ? `${item.title} · ${personalTime(item.personal)}`
                                    : item.title
                                }
                                onClick={(event) => {
                                  event.stopPropagation()
                                  if (item.personal)
                                    openPersonalItem(modalsFunc, {
                                      item: item.personal,
                                    })
                                  else modalsFunc.event?.view?.(item.eventId)
                                }}
                              >
                                <span
                                  className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                                    item.type === 'event'
                                      ? 'bg-current'
                                      : 'border border-current'
                                  }`}
                                />
                                <span className="min-w-0 truncate">
                                  {item.personal
                                    ? `${item.personal.kind === 'event' ? 'Событие' : 'Задача'} · `
                                    : ''}
                                  {item.title}
                                </span>
                              </button>
                            ))}
                            {extraCount > 0 ? (
                              <div className="px-1 text-[10px] leading-tight text-gray-500">
                                +{extraCount} еще
                              </div>
                            ) : null}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            )}
          </SectionCard>
        </div>
        {split && (
          <RecordPanel
            id={selectedId}
            factory={eventViewFunc}
            label={
              workItemTerms.mode === 'orders'
                ? 'Выбранный заказ'
                : 'Выбранное мероприятие'
            }
            empty={`Нет ${workItemTerms.pluralGenitive} для просмотра`}
          />
        )}
      </div>
    </div>
  )
}

export default EventsContent
