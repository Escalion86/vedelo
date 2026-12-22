'use client'

import { useMemo, useState, useCallback, useEffect, useRef } from 'react'
import { useSearchParams } from 'next/navigation'
import { List } from 'react-window'
import CabinetIcon from '@components/CabinetIcon'
import RecordPanel, { RecordHeading, useRecordPane } from './RecordPanel'
import clientViewFunc from '@layouts/modals/modalsFunc/clientViewFunc'
import EmptyState from '@components/EmptyState'
import Notice from '@components/Notice'
import AppButton from '@components/AppButton'
import CardListSearch from '@components/CardListSearch'
import list from './CardList.module.css'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import ClientCard from '@layouts/cards/ClientCard'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import useUiDensity from '@helpers/useUiDensity'
import useSnackbar from '@helpers/useSnackbar'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useEventsQuery } from '@helpers/useEventsQuery'
import DropDown from '@components/DropDown'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import FiltersButton from '@components/FiltersButton'
import { faCheck, faUser, faUserPlus } from '@fortawesome/free-solid-svg-icons'
import { getEventStatusFlags } from '@helpers/eventStatusFilter'

const normalizeDigits = (value) => String(value ?? '').replace(/[^\d]/g, '')

const CLIENT_FILTER_OPTIONS = [
  { value: 'all', label: 'Все клиенты' },
  { value: 'requests', label: 'С заявками' },
  { value: 'events', label: 'С мероприятиями' },
  { value: 'canceled', label: 'Есть отмены' },
]

const CLIENT_SORTS = [
  'Сначала свежие заявки',
  'По имени от А до Я',
  'По имени от Я до А',
]
const clientName = (client) =>
  [client.firstName, client.secondName, client.thirdName]
    .filter(Boolean)
    .join(' ')
const matchesClient = (client, filter) => {
  if (filter === 'requests') return client.requestsCount > 0
  if (filter === 'events') return client.eventsCount > 0
  if (filter === 'canceled') return client.canceledEventsCount > 0
  return true
}

const ClientsContent = ({ onHeaderCountChange }) => {
  const snackbar = useSnackbar()
  const terms = useWorkItemTerminology()
  const filterLabel = (option) =>
    option.value === 'events' ? `С ${terms.pluralInstrumental}` : option.label
  const { isCompact } = useUiDensity()
  const clientsQuery = useClientsQuery()
  const { data: clients = [] } = clientsQuery
  const { data: eventsPayload } = useEventsQuery({
    scope: 'all',
  })
  const events = useMemo(() => eventsPayload?.data ?? [], [eventsPayload?.data])
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const searchParams = useSearchParams()
  const messengerClientId = searchParams.get('openMessenger') || ''
  const messengerProvider = searchParams.get('messengerProvider') || ''
  const messengerConversationId = searchParams.get('messengerConversationId') || ''
  const radistThreadId = searchParams.get('radistThreadId') || ''
  const messengerClient = clients.find(
    (client) => client._id === messengerClientId
  )
  const openedMessenger = useRef('')

  const [manualSearch, setManualSearch] = useState('')
  const search = messengerClientId
    ? String(
        messengerClient?.telegram ||
          messengerClient?.phone ||
          [
            messengerClient?.firstName,
            messengerClient?.secondName,
            messengerClient?.thirdName,
          ]
            .filter(Boolean)
            .join(' ') ||
          messengerClientId
      )
    : manualSearch
  const setSearch = (value) => {
    setManualSearch(value)
    if (messengerClientId) {
      const url = new URL(window.location.href)
      url.searchParams.delete('openMessenger')
      url.searchParams.delete('messengerProvider')
      url.searchParams.delete('messengerConversationId')
      url.searchParams.delete('radistThreadId')
      window.history.replaceState(
        null,
        '',
        `${url.pathname}${url.search}${url.hash}`
      )
    }
  }
  const [clientFilter, setClientFilter] = useState('all')
  const [sortIndex, setSortIndex] = useState(0)
  const [historyId, setHistoryId] = useState(null)
  const handlePasteSearch = async () => {
    try {
      const text = await navigator.clipboard.readText()
      setSearch(String(text ?? '').trim())
    } catch {
      snackbar.error(
        'Не удалось прочитать буфер обмена — вставьте текст вручную'
      )
    }
  }
  const itemHeight = isCompact ? 178 : 190

  useEffect(() => {
    if (!messengerClientId) {
      openedMessenger.current = ''
      return
    }
    const destination = JSON.stringify([messengerClientId, messengerProvider, messengerConversationId, radistThreadId])
    if (
      !messengerClient ||
      !modalsFunc.client?.messenger ||
      openedMessenger.current === destination
    )
      return
    openedMessenger.current = destination
    modalsFunc.client.messenger(messengerClientId, {
      provider: messengerProvider,
      conversationId: messengerConversationId,
      radistThreadId,
      openLatest: true,
    })
  }, [messengerClientId, messengerProvider, messengerConversationId, radistThreadId, messengerClient, modalsFunc.client])

  const groupedEvents = useMemo(() => {
    const groups = new Map()
    for (const event of events) {
      if (!groups.has(event.clientId)) groups.set(event.clientId, [])
      groups.get(event.clientId).push(event)
    }
    return groups
  }, [events])

  const foundClients = useMemo(() => {
    const lowerSearch = search.trim().toLowerCase()
    const digitsSearch = normalizeDigits(search)
    const now = new Date()
    return clients
      .map((client) => {
        const clientStats = (groupedEvents.get(client._id) ?? []).reduce(
          (stats, event) => {
            const statusFlags = getEventStatusFlags(event, now)
            const endDateValue = event.dateEnd ?? event.eventDate
            const endDate = endDateValue ? new Date(endDateValue) : null
            const isCompletedByDate =
              endDate &&
              !Number.isNaN(endDate.getTime()) &&
              endDate.getTime() < now.getTime()
            if (statusFlags.request) stats.requestsCount += 1
            else if (statusFlags.canceled) stats.canceledEventsCount += 1
            else if (
              statusFlags.finished ||
              statusFlags.closed ||
              isCompletedByDate
            )
              stats.completedEventsCount += 1
            else stats.eventsCount += 1

            const value =
              event.requestCreatedAt ?? event.createdAt ?? event.eventDate
            if (!value) return stats
            const requestDate = new Date(value)
            if (Number.isNaN(requestDate.getTime())) return stats
            if (!stats.lastRequest || requestDate > stats.lastRequest.date) {
              stats.lastRequest = { date: requestDate, status: event.status }
            }
            return stats
          },
          {
            requestsCount: 0,
            canceledEventsCount: 0,
            completedEventsCount: 0,
            eventsCount: 0,
            lastRequest: null,
          }
        )
        return {
          ...client,
          requestsCount: clientStats.requestsCount,
          eventsCount: clientStats.eventsCount,
          canceledEventsCount: clientStats.canceledEventsCount,
          completedEventsCount: clientStats.completedEventsCount,
          lastRequest: clientStats.lastRequest?.date ?? null,
          lastRequestStatus: clientStats.lastRequest?.status ?? '',
        }
      })
      .filter((client) => {
        if (messengerClientId) return client._id === messengerClientId
        if (!lowerSearch) return true
        const textMatch = [
          client.firstName,
          client.secondName,
          client.thirdName,
          client.telegram,
          client.whatsapp,
          client.email,
          client.instagram,
          client.vk,
          client.max,
          client.phone ? `+${client.phone}` : '',
        ]
          .join(' ')
          .toLowerCase()
          .includes(lowerSearch)

        if (textMatch) return true
        if (!digitsSearch) return false

        const contactsDigits = [
          client.phone,
          client.whatsapp,
          client.viber,
          client.telegram,
          client.max,
        ]
          .map(normalizeDigits)
          .filter(Boolean)
          .join(' ')

        return contactsDigits.includes(digitsSearch)
      })
      .sort((a, b) => {
        if (sortIndex)
          return (
            clientName(a).localeCompare(clientName(b), 'ru') *
            (sortIndex === 1 ? 1 : -1)
          )
        if (a.lastRequest && b.lastRequest)
          return b.lastRequest.getTime() - a.lastRequest.getTime()
        if (a.lastRequest) return -1
        if (b.lastRequest) return 1
        return (b.requestsCount || 0) - (a.requestsCount || 0)
      })
  }, [clients, groupedEvents, search, messengerClientId, sortIndex])

  const clientsWithStats = useMemo(
    () =>
      !messengerClientId && clientFilter !== 'all'
        ? foundClients.filter((client) => matchesClient(client, clientFilter))
        : foundClients,
    [clientFilter, foundClients, messengerClientId]
  )
  const counts = useMemo(
    () =>
      CLIENT_FILTER_OPTIONS.map(
        (option) =>
          foundClients.filter((client) => matchesClient(client, option.value))
            .length
      ),
    [foundClients]
  )
  const { ref, split, selectedId, select } = useRecordPane(clientsWithStats)

  const RowComponent = useCallback(
    ({ ariaAttributes, index, style }) => {
      const client = clientsWithStats[index]
      return (
        <div {...ariaAttributes} style={style}>
          <ClientCard
            style={{
              height: style.height,
              padding: split ? '5px 8px' : '0 8px 10px',
            }}
            client={client}
            selected={selectedId === client._id}
            onEdit={
              modalsFunc.client?.edit &&
              (() => modalsFunc.client.edit(client._id))
            }
            onWorks={() => {
              if (!split) return modalsFunc.client?.events?.(client._id)
              select(client._id)
              setHistoryId(client._id)
            }}
            onView={() => {
              if (!split) return modalsFunc.client?.view?.(client._id)
              select(client._id)
              setHistoryId(null)
            }}
            onDelete={
              modalsFunc.client?.delete &&
              (() => modalsFunc.client.delete(client._id))
            }
          />
        </div>
      )
    },
    [clientsWithStats, modalsFunc.client, select, selectedId, split]
  )

  useEffect(() => {
    onHeaderCountChange?.(clientsWithStats.length)
  }, [clientsWithStats.length, onHeaderCountChange])

  return (
    <div className={list.workspace} ref={ref}>
      <header className={list.head} data-split={split}>
        <RecordHeading
          title="Клиенты"
          label="Найдено клиентов"
          count={clientsWithStats.length}
        />
        <div className={list.find}>
          <CardListSearch
            label="Поиск клиента"
            value={search}
            onChange={setSearch}
            placeholder={
              split ? 'Имя, телефон или мессенджер' : 'Имя или телефон'
            }
          >
            <button
              type="button"
              onClick={handlePasteSearch}
              aria-label="Вставить в поиск из буфера обмена"
              title="Вставить в поиск из буфера обмена"
            >
              <CabinetIcon name="paste" size={18} />
            </button>
          </CardListSearch>
          <DropDown
            renderInPortal
            menuPadding={false}
            menuClassName="filter-menu w-[min(260px,calc(100vw-24px))] flex-col items-stretch overflow-hidden"
            trigger={
              <FiltersButton
                active={clientFilter !== 'all' || sortIndex > 0}
                count={clientFilter !== 'all' ? 1 : 0}
                aria-label={
                  clientFilter !== 'all'
                    ? 'Фильтры клиентов, есть активные фильтры'
                    : 'Фильтры клиентов'
                }
              />
            }
          >
            {CLIENT_FILTER_OPTIONS.map((option) => {
              const active = option.value === clientFilter
              return (
                <button
                  key={option.value}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`filter-menu-item ${
                    active ? 'filter-menu-item--active' : ''
                  }`}
                  onClick={() => setClientFilter(option.value)}
                >
                  {filterLabel(option)}
                  {active ? (
                    <FontAwesomeIcon icon={faCheck} className="h-4 w-4" />
                  ) : null}
                </button>
              )
            })}
            <div className="mt-1 border-t px-3 py-2 text-sm font-medium">
              Сортировка
            </div>
            {CLIENT_SORTS.map((label, index) => (
              <button
                type="button"
                key={label}
                role="menuitemradio"
                aria-checked={sortIndex === index}
                className={`filter-menu-item ${sortIndex === index ? 'filter-menu-item--active' : ''}`}
                onClick={() => setSortIndex(index)}
              >
                {label}
                {sortIndex === index && <CabinetIcon name="check" size={16} />}
              </button>
            ))}
          </DropDown>
        </div>
        <button
          type="button"
          className={list.add}
          onClick={() => modalsFunc.client?.add()}
          disabled={!modalsFunc.client?.add}
          aria-label="Добавить клиента"
        >
          <CabinetIcon name="add" size={18} />
          Клиент
        </button>
      </header>
      <div className={list.columns} data-split={split}>
        <div className={list.catalog}>
          {split && !messengerClientId && (
            <div
              className={list.presets}
              role="group"
              aria-label="Фильтры клиентов"
            >
              {CLIENT_FILTER_OPTIONS.map((option, index) => (
                <button
                  key={option.value}
                  type="button"
                  aria-pressed={option.value === clientFilter}
                  onClick={() => setClientFilter(option.value)}
                >
                  <span>
                    {index === 0
                      ? 'Все'
                      : index === 3
                        ? 'С отменами'
                        : filterLabel(option)}
                  </span>
                  <small>{counts[index]}</small>
                </button>
              ))}
            </div>
          )}
          {!split && clientFilter !== 'all' && (
            <button
              type="button"
              className={list.reset}
              onClick={() => setClientFilter('all')}
            >
              {filterLabel(
                CLIENT_FILTER_OPTIONS.find(
                  (item) => item.value === clientFilter
                )
              )}{' '}
              · Сбросить
            </button>
          )}
          <div className={list.body}>
            {clientsQuery.isError && !clients.length ? (
              <Notice tone="error" role="alert">
                Не удалось загрузить клиентов.{' '}
                <AppButton
                  variant="secondary"
                  size="sm"
                  onClick={() => clientsQuery.refetch()}
                >
                  Повторить
                </AppButton>
              </Notice>
            ) : clientsQuery.isPending && !clients.length ? (
              <div className={list.loading} role="status">
                Загрузка клиентов…
              </div>
            ) : clientsWithStats.length > 0 ? (
              <List
                rowCount={clientsWithStats.length}
                rowHeight={split ? 183 : itemHeight}
                rowComponent={RowComponent}
                rowProps={{}}
                style={{ height: '100%', width: '100%' }}
              />
            ) : clients.length === 0 ? (
              <EmptyState
                bordered={false}
                icon={<FontAwesomeIcon icon={faUserPlus} className="h-5 w-5" />}
                title="Пока нет ни одного клиента"
                hint="Клиенты появляются автоматически из заявок. Можно добавить клиента и вручную."
                actionLabel="Добавить клиента"
                onAction={() => modalsFunc.client?.add()}
              />
            ) : (
              <EmptyState
                bordered={false}
                icon={<FontAwesomeIcon icon={faUser} className="h-5 w-5" />}
                title="Клиенты не найдены"
                hint="Попробуйте изменить поисковый запрос или сбросить фильтр."
                actionLabel="Сбросить поиск и фильтр"
                onAction={() => {
                  setSearch('')
                  setClientFilter('all')
                }}
              />
            )}
          </div>
        </div>
        {split && (
          <RecordPanel
            id={selectedId}
            factory={clientViewFunc}
            label="Карточка клиента"
            viewProps={{ history: selectedId === historyId, setHistoryId }}
            empty="Нет клиентов для просмотра"
          />
        )}
      </div>
    </div>
  )
}

export default ClientsContent
