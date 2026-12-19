/* eslint-disable react-hooks/exhaustive-deps */
'use client'

import fieldHelp from '@helpers/fieldHelp.json'
import FieldHelp from '@components/FieldHelp'

import { addMoney, eventPayments, paymentSummary } from '@helpers/paymentSummary.mjs'
import { normalizeTransactionCategory } from '@helpers/transactionCategory.mjs'
import { expandTransactions, hasAllocations } from '@helpers/transactionAllocations.mjs'


import { useMemo, useState, useEffect, useRef } from 'react'
import { Bar } from '@nivo/bar'
import { useAtomValue } from 'jotai'
import CabinetIcon from '@components/CabinetIcon'
import ListFiltersMenu from '@components/ListFiltersMenu'
import Notice from '@components/Notice'
import { StatisticsBreakdown, StatisticsHero, StatisticsMath, StatisticsPeriod, statisticsHelp } from './StatisticsContentPanels'
import ComboBox from '@components/ComboBox'
import Button from '@components/Button'
import CheckBox from '@components/CheckBox'
import EmptyState from '@components/EmptyState'
import SectionCard from '@components/SectionCard'
import EventCard from '@layouts/cards/EventCard'
import tariffsAtom from '@state/atoms/tariffsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { modalsFuncAtom } from '@state/atoms'
import { MONTHS_FULL_1, TRANSACTION_CATEGORIES } from '@helpers/constants'
import { OBLIGATION_PAYMENT_METHOD } from '@helpers/transactionObligation'
import styles from './StatisticsContent.module.css'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import { useRouter } from 'next/navigation'
import formatAddress from '@helpers/formatAddress'
import { getDefaultStatisticsYear } from '@helpers/getDefaultStatisticsYear'
import { buildStatisticsChartData } from '@helpers/buildStatisticsChartData'
import { getStatisticsChartScale } from '@helpers/statisticsChartScale.mjs'
import { getStatisticsMonthDetails } from '@helpers/getStatisticsMonthDetails'
import { useStatisticsQuery } from '@helpers/useStatisticsQuery'
import TransactionCard from '@layouts/cards/TransactionCard'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'

const ALL_TOWNS_OPTION = 'Все города'

const isValidDate = (value) => {
  if (!value) return false
  const date = new Date(value)
  return !Number.isNaN(date.getTime())
}

const EVENT_STATUS_LABELS = Object.freeze({
  draft: 'Заявка',
  active: 'Активно',
  canceled: 'Отменено',
  finished: 'Завершено',
  closed: 'Закрыто',
})

const getEventStatusLabel = (status) =>
  EVENT_STATUS_LABELS[status] || status || 'Без статуса'

const getEventComputedStatus = (event) => {
  if (!event) return 'active'
  if (event.status === 'draft') return 'draft'
  if (event.status === 'canceled') return 'canceled'
  if (event.status === 'closed') return 'closed'

  const dateRaw = event.dateEnd ?? event.eventDate
  if (!isValidDate(dateRaw)) return event.status || 'active'

  const now = Date.now()
  return new Date(dateRaw).getTime() < now ? 'finished' : 'active'
}

const formatCurrency = (value) =>
  `${Number(value || 0).toLocaleString('ru-RU')} ₽`

const isPastMonthKey = (monthKey) => {
  const [year, month] = String(monthKey || '')
    .split('-')
    .map(Number)
  if (!Number.isInteger(year) || !Number.isInteger(month)) return false

  const now = new Date()
  const currentMonthValue = now.getFullYear() * 12 + now.getMonth()
  const targetMonthValue = year * 12 + (month - 1)

  return targetMonthValue < currentMonthValue
}

const MONTH_EVENT_STATUS_ITEMS = [
  { key: 'draft', label: 'Заявки', tone: 'primary' },
  { key: 'confirmed', label: 'Подтверждено', tone: 'info' },
  { key: 'finished', label: 'Завершено', tone: 'success' },
  { key: 'canceled', label: 'Отменено', tone: 'danger' },
]

const getEventStatusCountsTotal = (statusCounts = {}) =>
  MONTH_EVENT_STATUS_ITEMS.reduce(
    (sum, item) => sum + Number(statusCounts?.[item.key] ?? 0),
    0
  )

const MonthEventStatusCard = ({
  title,
  totalCount,
  statusCounts,
  isPastMonth,
  emptyText = 'Нет мероприятий',
}) => (
  <section className={styles.monthStatus}>
    <h3>{title}<span>{totalCount}</span></h3>
    {totalCount === 0 ? (
      <p className={styles.note}>{emptyText}</p>
    ) : (
      <>
        <div className={styles.monthStrip} aria-hidden="true">
          {MONTH_EVENT_STATUS_ITEMS.map(({ key, tone }) => (
            <span key={key} style={{
              backgroundColor: `var(--cabinet-${tone})`,
              width: `${(Number(statusCounts[key] ?? 0) / totalCount) * 100}%`,
            }} />
          ))}
        </div>
        <dl>
          {MONTH_EVENT_STATUS_ITEMS.map(({ key, label, tone }) => (
            <div key={key}>
              <dt>
                <i aria-hidden="true" style={{ backgroundColor: `var(--cabinet-${tone})` }} />
                {isPastMonth && key === 'draft' ? 'Без итога' : label}
              </dt>
              <dd>{Number(statusCounts[key] ?? 0)}</dd>
            </div>
          ))}
        </dl>
      </>
    )}
  </section>
)

function MonthMoney({ summary, expected, title }) {
  const { totalIncome, totalExpense, profit, paymentLeft, forecast, promisedIncome, plannedExpense } = summary
  return (
    <section className={styles.monthMoney} aria-label="Финансовый итог месяца">
      <div className={styles.monthTotal}>
        <span>
          {title}
          {expected && <FieldHelp text={fieldHelp['statistics.expectedProfit']} label={title} />}
        </span>
        <strong className={forecast < 0 ? styles.negative : undefined}>
          {formatCurrency(forecast)}
        </strong>
      </div>
      <dl className={styles.monthSplit}>
        <div className={styles.revenue}>
          <dt><CabinetIcon name="cashin" size={16} />Выручка</dt>
          <dd>{formatCurrency(totalIncome)}</dd>
        </div>
        <div>
          <dt><CabinetIcon name="cashout" size={16} />Расход</dt>
          <dd>{formatCurrency(totalExpense)}</dd>
        </div>
      </dl>
      {expected && (
        <dl className={styles.monthAmounts}>
          <div>
            <dt>Текущая прибыль</dt>
            <dd className={profit < 0 ? styles.negative : undefined}>{formatCurrency(profit)}</dd>
          </div>
          <div><dt>Недооплачено</dt><dd>{formatCurrency(paymentLeft)}</dd></div>
        </dl>
      )}
      {Boolean(promisedIncome || plannedExpense) && (
        <div className={styles.monthAmounts}>
          <h4><CabinetIcon name="clock" size={16} />Обязательства</h4>
          <dl>
            <div><dt>Получить</dt><dd>{formatCurrency(promisedIncome)}</dd></div>
            <div><dt>Выплатить</dt><dd>{formatCurrency(plannedExpense)}</dd></div>
          </dl>
          <p className={styles.note}>В фактические доходы и расходы не входят.</p>
        </div>
      )}
    </section>
  )
}

// Над столбцом показываем итог с учётом обязательств. Внутри сегментов
// оставляем факт и остаток, поэтому прогноз может отличаться от их суммы.
function renderAmountLabels({ bars }) {
  const groups = new Map()
  for (const bar of bars) {
    const row = bar.data?.data
    if (!row?.monthKey || !Number.isFinite(bar.y)) continue
    if (!groups.has(row.monthKey)) groups.set(row.monthKey, [])
    groups.get(row.monthKey).push(bar)
  }
  return <g pointerEvents="none" aria-hidden="true">
    {Array.from(groups, ([key, parts]) => {
      const row = parts[0].data.data
      const x = parts[0].x + parts[0].width / 2
      const top = Math.min(...parts.map(part => part.y))
      const pieces = parts.filter(bar => bar.height > 0)
      const tone = row.chartValue < 0 ? 'danger' : row.outstanding ? 'accent' : 'success'
      return <g key={key}>
        <text x={x} y={top - 7} textAnchor="middle" fill={`var(--cabinet-${tone})`}
          fontSize={11} fontWeight={650}>
          {row.chartLabel}
        </text>
        {pieces.length > 1 && pieces.map(bar => {
          const label = scaleMetric(bar.data.value, row.divisor)
          if (bar.height < 18 || label.length * 6 + 4 > bar.width) return null
          return <text key={bar.key} x={x} y={bar.y + bar.height / 2}
            textAnchor="middle" dominantBaseline="central"
            fill="var(--cabinet-surface)" fontSize={11} fontWeight={650}
            stroke={bar.color} paintOrder="stroke" strokeWidth={3} strokeLinejoin="round">{label}</text>
        })}
      </g>
    })}
  </g>
}

const scaleMetric = (value, divisor) =>
  (Number(value || 0) / divisor).toLocaleString('ru-RU', { maximumFractionDigits: 1 })

const EMPTY_ITEMS = []

// Одна выборка для страницы и открытых окон; данные приходят из общего Query-кэша.
const useFilteredStatistics = (
  data,
  { selectedYear, selectedTown, includeRequests, selectedMonthIndex = null }
) => {
  const events = data.events ?? EMPTY_ITEMS
  const transactions = data.transactions ?? EMPTY_ITEMS
  // Возврат и понесённые расходы по отменённой работе остаются в факте.
  // В прогнозе такая работа не создаёт задолженность.
  const periodEvents = useMemo(() => {
    return events.filter((event) => {
      if (!isValidDate(event?.eventDate)) return false
      const eventDate = new Date(event.eventDate)
      if (selectedYear && eventDate.getFullYear() !== selectedYear) return false
      if (selectedMonthIndex !== null && eventDate.getMonth() !== selectedMonthIndex) return false
      if (selectedTown && (event?.address?.town ?? '') !== selectedTown)
        return false
      const eventStatus = getEventComputedStatus(event)
      if (
        eventStatus === 'active' ||
        eventStatus === 'finished' ||
        eventStatus === 'closed' ||
        eventStatus === 'canceled'
      )
        return true
      return eventStatus === 'draft'
    })
  }, [events, selectedTown, selectedYear, selectedMonthIndex])

  const filteredEvents = useMemo(() =>
    includeRequests ? periodEvents : periodEvents.filter(event => event.status !== 'draft'),
  [periodEvents, includeRequests])

  const chartCountEvents = filteredEvents
  const filteredEventIds = useMemo(
    () => new Set(filteredEvents.map((event) => event?._id).filter(Boolean)),
    [filteredEvents]
  )

  const filteredTransactions = useMemo(
    () =>
      expandTransactions(transactions).filter((tx) => {
        if (tx?.eventId) return filteredEventIds.has(tx.eventId)
        if (selectedTown) return false
        if (!selectedYear) return true
        if (!isValidDate(tx?.date)) return false
        const when = new Date(tx.date)
        return when.getFullYear() === selectedYear &&
          (selectedMonthIndex === null || when.getMonth() === selectedMonthIndex)
      }),
    [filteredEventIds, selectedTown, selectedYear, transactions, selectedMonthIndex]
  )

  const eventFinanceMap = useMemo(
    () => eventPayments(filteredEvents, filteredTransactions),
    [filteredEvents, filteredTransactions]
  )

  const paymentLeftEvents = useMemo(
    () => filteredEvents
      .map(event => ({ event, paymentLeft: eventFinanceMap.get(event._id)?.remaining ?? 0 }))
      .filter(({ event, paymentLeft }) => event?._id && paymentLeft > 0),
    [eventFinanceMap, filteredEvents]
  )

  const depositPaidEvents = useMemo(() =>
    filteredEvents
      .filter(event => ['active', 'draft'].includes(getEventComputedStatus(event)))
      .map(event => ({ event, depositPaid: eventFinanceMap.get(event._id)?.paid ?? 0 }))
      .filter(({ event, depositPaid }) => event?._id && depositPaid > 0),
    [eventFinanceMap, filteredEvents]
  )

  return {
    periodEvents,
    filteredEvents,
    chartCountEvents,
    filteredTransactions,
    eventFinanceMap,
    paymentLeftEvents,
    depositPaidEvents,
  }
}

function reportStage(event) {
  const stage = getEventComputedStatus(event)
  if (stage === 'finished' || (stage === 'draft' && new Date(event.dateEnd || event.eventDate) < new Date())) return 'review'
  return stage
}

function StatisticsOperations({ type, category, filters }) {
  const { data = {} } = useStatisticsQuery()
  const { filteredTransactions, filteredEvents } = useFilteredStatistics(data, filters)
  const rows = filteredTransactions.filter(item => {
    if (type === 'all') return true
    if (type === 'plans') return item.paymentMethod === OBLIGATION_PAYMENT_METHOD
    return item.type === type && item.paymentMethod !== OBLIGATION_PAYMENT_METHOD &&
      (!category || normalizeTransactionCategory(item.category) === category)
  })
  const clients = new Map((data.clients || []).map(item => [item._id, item]))
  const events = new Map(filteredEvents.map(item => [item._id, item]))
  return <div className="space-y-2 pb-2">
    {rows.length ? rows.map(item => <TransactionCard key={item._id + ':' + (item.eventId || '')}
      transaction={item} client={clients.get(item.partyClientId || item.clientId)}
      event={events.get(item.eventId)} />) : <p>За этот период операций нет</p>}
  </div>
}

const StatisticsEventsDetails = ({ metric, filters }) => {
  const { data = {} } = useStatisticsQuery()
  const { paymentLeftEvents, depositPaidEvents, periodEvents, filteredEvents, eventFinanceMap } =
    useFilteredStatistics(data, filters)
  const items = metric === 'paymentLeft' ? paymentLeftEvents
    : metric === 'depositPaid' ? depositPaidEvents
    : (metric === 'paid' || metric.best ? filteredEvents : periodEvents).filter(event => {
      if (metric === 'paid') return eventFinanceMap.get(event._id)?.paid > 0
      if (metric.best) return eventFinanceMap.get(event._id)?.profit > 0
      return Boolean(event.isTransferred) === metric.transferred &&
        (!metric.status || reportStage(event) === metric.status)
    }).map(event => ({ event }))
  if (metric.best) items.sort((a, b) => eventFinanceMap.get(b.event._id).profit - eventFinanceMap.get(a.event._id).profit)
  return (
    <div className="pb-2 space-y-2">
      {!items.length && <p>За этот период данных нет</p>}
      {items.map(({ event }) => (
        <EventCard
          key={event._id}
          eventId={event._id}
          event={event}
          transactions={data.transactions}
        />
      ))}
    </div>
  )
}

const StatisticsMonthDetails = ({ monthKey, filters }) => {
  const { data = {} } = useStatisticsQuery()
  const terms = useWorkItemTerminology()
  const { filteredEvents, filteredTransactions, eventFinanceMap } =
    useFilteredStatistics(data, filters)
  const clientsMap = new Map(
    (data.clients ?? []).map((client) => [client._id, client])
  )
  const eventsMap = new Map(
    (data.events ?? []).map((event) => [event._id, event])
  )
  const details = getStatisticsMonthDetails({
    monthKey,
    filteredEvents,
    filteredTransactions,
    eventFinanceMap,
  })

  const isPastMonth = isPastMonthKey(monthKey)
  const hasUnderpaidEvents = Boolean(details.summary.hasUnderpaidEvents || details.summary.plannedExpense)
  const profitCardTitle =
    !hasUnderpaidEvents
      ? 'Фактическая прибыль'
      : 'Ожидаемая прибыль'
  const eventStatusCounts = details.summary.eventStatusCounts || {}
  const transferredEventStatusCounts =
    details.summary.transferredEventStatusCounts || {}
  const eventsTotal = getEventStatusCountsTotal(eventStatusCounts)
  const transferredEventsTotal = getEventStatusCountsTotal(
    transferredEventStatusCounts
  )

  return (
    <div className={styles.monthDetails}>
      <MonthMoney summary={details.summary} expected={hasUnderpaidEvents} title={profitCardTitle} />
      <div className={styles.monthGroups}>
        <MonthEventStatusCard
          isPastMonth={isPastMonth}
          title={
            terms.pluralGenitive[0].toUpperCase() +
            terms.pluralGenitive.slice(1)
          }
          totalCount={eventsTotal}
          statusCounts={eventStatusCounts}
          emptyText={`Нет ${terms.pluralGenitive}`}
        />
        {transferredEventsTotal > 0 ? (
          <MonthEventStatusCard
            isPastMonth={isPastMonth}
            title={`Переданных ${terms.pluralGenitive}`}
            totalCount={transferredEventsTotal}
            statusCounts={transferredEventStatusCounts}
            emptyText={`Нет переданных ${terms.pluralGenitive}`}
          />
        ) : null}
      </div>

      <div className="space-y-2">
        <h3>
          {terms.pluralCapitalized} месяца
        </h3>
        {details.events.length === 0 ? (
          <p className={styles.note}>
            Нет {terms.pluralGenitive} за этот месяц
          </p>
        ) : (
          <div className="space-y-2">
            {details.events.map((event) => (
              <EventCard
                key={event._id}
                eventId={event._id}
                event={event}
                transactions={details.transactions}
              />
            ))}
          </div>
        )}
      </div>

      <div className="space-y-2">
        <h3>
          Транзакции месяца
        </h3>
        {details.transactions.length === 0 ? (
          <p className={styles.note}>
            Нет транзакций за этот месяц
          </p>
        ) : (
          <div className="space-y-2">
            {details.transactions.map((transaction) => (
              <TransactionCard
                key={`${transaction._id}:${transaction.eventId || ''}`}
                transaction={transaction}
                client={clientsMap.get(transaction.partyClientId || transaction.clientId) || null}
                event={eventsMap.get(transaction.eventId) || null}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

const StatisticsContent = () => {
  const tariffsRaw = useAtomValue(tariffsAtom)
  const loggedUser = useAtomValue(loggedUserAtom)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const statisticsQuery = useStatisticsQuery()
  const statisticsData = statisticsQuery.data ?? {}
  const terms = useWorkItemTerminology()

  const transactions = Array.isArray(statisticsData.transactions)
    ? statisticsData.transactions
    : []
  const events = Array.isArray(statisticsData.events)
    ? statisticsData.events
    : []
  const services = Array.isArray(statisticsData.services)
    ? statisticsData.services
    : []
  const tariffs = Array.isArray(tariffsRaw) ? tariffsRaw : []
  const access = getUserTariffAccess(loggedUser, tariffs)
  const router = useRouter()
  const canShowStatistics = access.allowStatistics

  const eventsMap = useMemo(() => {
    const map = new Map()
    events.forEach((event) => {
      if (event?._id) map.set(event._id, event)
    })
    return map
  }, [events])

  const servicesMap = useMemo(() => {
    const map = new Map()
    services.forEach((service) => {
      if (service?._id) map.set(service._id, service)
    })
    return map
  }, [services])

  const availableYears = useMemo(() => {
    const years = new Set()
    events.forEach((event) => {
      if (!event?.eventDate) return
      const date = new Date(event.eventDate)
      if (Number.isNaN(date.getTime())) return
      years.add(date.getFullYear())
    })
    transactions.forEach((transaction) => {
      if (transaction?.eventId || hasAllocations(transaction) || !transaction?.date) return
      const date = new Date(transaction.date)
      if (Number.isNaN(date.getTime())) return
      years.add(date.getFullYear())
    })
    return Array.from(years).sort((a, b) => b - a)
  }, [events, transactions])

  const [selectedYear, setSelectedYear] = useState(null)
  const [selectedTown, setSelectedTown] = useState('')
  const [includeRequests, setIncludeRequests] = useState(false)
  const chartContainerRef = useRef(null)
  const [chartWidth, setChartWidth] = useState(0)
  const [chartColors, setChartColors] = useState(null)

  useEffect(() => {
    const element = chartContainerRef.current
    if (!element) return

    // Интерполятору Nivo нужны вычисленные цвета, включая смену темы без перезагрузки.
    const updateColors = () => {
      const style = getComputedStyle(element)
      const token = name => style.getPropertyValue(`--cabinet-${name}`).trim()
      setChartColors({
        due: token('primary'), paid: token('success'), grid: token('divider'),
        stripe: token('surface'), text: token('ink'), loss: token('danger'),
      })
    }
    updateColors()
    const theme = new MutationObserver(updateColors)
    theme.observe(document.body, { attributes: true, attributeFilter: ['class'] })

    const updateWidth = () => {
      const nextWidth = Math.max(0, Math.floor(element.clientWidth))
      setChartWidth(nextWidth)
    }

    updateWidth()

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => updateWidth())
      observer.observe(element)
      return () => {
        observer.disconnect()
        theme.disconnect()
      }
    }

    window.addEventListener('resize', updateWidth)
    return () => {
      window.removeEventListener('resize', updateWidth)
      theme.disconnect()
    }
  }, [
    selectedYear,
    selectedTown,
    includeRequests,
    events.length,
    transactions.length,
  ])

  const defaultYear = getDefaultStatisticsYear(availableYears)
  if (selectedYear === null && defaultYear !== null)
    setSelectedYear(defaultYear)

  const townsOptions = useMemo(() => {
    const set = new Set()
    events.forEach((event) => {
      if (!event?.eventDate || !isValidDate(event.eventDate)) return
      const date = new Date(event.eventDate)
      if (selectedYear && date.getFullYear() !== selectedYear) return
      const town = event?.address?.town
      if (typeof town === 'string' && town.trim()) set.add(town.trim())
    })
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'ru'))
  }, [events, selectedYear])

  const townsOptionsWithAll = useMemo(
    () => [ALL_TOWNS_OPTION, ...townsOptions],
    [townsOptions]
  )

  if (selectedTown && !townsOptions.includes(selectedTown)) {
    setSelectedTown('')
  }

  const annual = useFilteredStatistics(statisticsData, { selectedYear, selectedTown, includeRequests })
  const stats = useMemo(() => buildStatisticsChartData({
    selectedYear, eventsMap, filteredEvents: annual.filteredEvents,
    countEvents: annual.chartCountEvents, filteredTransactions: annual.filteredTransactions,
    eventFinanceMap: annual.eventFinanceMap,
  }), [annual.chartCountEvents, annual.eventFinanceMap, annual.filteredEvents,
    annual.filteredTransactions, eventsMap, selectedYear])

  const [chartMode, setChartMode] = useState('payments')
  const [pickedMonth, setPickedMonth] = useState(null)
  const showPayments = chartMode === 'payments'
  const months = useMemo(() => {
    if (!selectedYear || !stats.length) return []
    const now = new Date()
    return MONTHS_FULL_1.map((month, index) => {
      const monthKey = `${selectedYear}-${String(index + 1).padStart(2, '0')}`
      const row = stats.find(value => value.monthKey === monthKey)
      const distance = (selectedYear - now.getFullYear()) * 12 + index - now.getMonth()
      return {
        monthKey, month, index, isOpenMonth: distance === 0, isFuture: distance > 0,
        isUnfinished: distance >= 0, profit: 0, paymentLeft: 0, forecast: 0, received: 0,
        ...row, outstanding: row?.paymentLeft ?? 0, hasRecord: Boolean(row),
      }
    })
  }, [selectedYear, stats])

  const initialMonth = months.find(row => row.isOpenMonth && (row.eventCount || row.profit || row.paymentLeft))
    ?? months.findLast(row => row.eventCount || row.profit || row.paymentLeft)
    ?? months.findLast(row => row.hasRecord)
  const selectedMonth = months[pickedMonth] ?? initialMonth
  const half = selectedMonth?.index >= 6 ? 1 : 0
  const narrow = chartWidth < 604
  const visibleMonths = narrow ? months.slice(half * 6, half * 6 + 6) : months
  const firstMetric = showPayments ? 'Получено' : 'Текущая прибыль'
  const secondMetric = showPayments ? 'Осталось получить' : 'Недооплачено'
  const totalLabel = showPayments ? 'При полной оплате' : 'Ожидаемая прибыль'
  const chartAmount = row => showPayments ? row.received : row.profit
  const chartDue = row => showPayments ? row.outstanding : row.paymentLeft
  const chartTotal = row => showPayments ? addMoney(row.received, row.outstanding) : row.forecast

  const magnitude = visibleMonths.reduce((max, row) =>
    Math.max(max, Math.abs(chartAmount(row)) + chartDue(row), Math.abs(chartTotal(row))), 0)
  const { divisor, unit: chartUnit } = getStatisticsChartScale(magnitude)
  const chartRows = visibleMonths.map(row => {
    const chartValue = chartTotal(row)
    const known = row.hasRecord && Boolean(row.eventCount || row.expense || row.income || row.outstanding ||
      row.plannedExpense || row.promisedIncome || row.eventCounts?.canceled)
    return { ...row, divisor, chartValue, chartLabel: known ? scaleMetric(chartValue, divisor) : '—' }
  })
  const wholeYear = pickedMonth === -1
  const selectedMonthIndex = wholeYear ? null : selectedMonth?.index ?? null
  const filters = { selectedYear, selectedTown, includeRequests, selectedMonthIndex }
  const { periodEvents, filteredEvents, filteredTransactions, eventFinanceMap, paymentLeftEvents, depositPaidEvents } =
    useFilteredStatistics(statisticsData, filters)
  const financeSummary = useMemo(() => {
    const { income: totalIncome, expense: totalExpense, profit: netProfit, promisedIncome, plannedExpense } =
      paymentSummary(filteredTransactions)
    const actualExpenses = filteredTransactions.filter(
      tx => tx?.type === 'expense' && tx.paymentMethod !== OBLIGATION_PAYMENT_METHOD
    )
    const taxes = actualExpenses
      .filter(tx => tx.category === 'taxes')
      .reduce((sum, tx) => addMoney(sum, tx.amount), 0)
    const commissions = actualExpenses
      .filter(tx => tx.category === 'referral_out' || tx.category === 'organizer')
      .reduce((sum, tx) => addMoney(sum, tx.amount), 0)
    const paymentLeft = paymentLeftEvents.reduce(
      (sum, item) => addMoney(sum, item.paymentLeft),
      0
    )
    const depositPaid = depositPaidEvents.reduce(
      (sum, item) => addMoney(sum, item.depositPaid),
      0
    )
    const margin = totalIncome > 0 ? (netProfit / totalIncome) * 100 : 0

    return {
      totalIncome,
      totalExpense,
      promisedIncome,
      plannedExpense,
      forecast: addMoney(netProfit, paymentLeft, -plannedExpense),
      taxes,
      commissions,
      paymentLeft,
      depositPaid,
      netProfit,
      margin,
    }
  }, [depositPaidEvents, filteredTransactions, paymentLeftEvents])

  const expenseCategoryLabels = useMemo(() => {
    const map = new Map()
    TRANSACTION_CATEGORIES.forEach((item) => {
      map.set(item.value, item.name)
    })
    return map
  }, [])

  const topExpenseCategories = useMemo(() => {
    const map = new Map()
    filteredTransactions.forEach((tx) => {
      if (tx?.type !== 'expense' || tx.paymentMethod === OBLIGATION_PAYMENT_METHOD) return
      const key = normalizeTransactionCategory(tx?.category)
      const current = map.get(key) || 0
      map.set(key, addMoney(current, tx.amount))
    })
    return Array.from(map.entries())
      .map(([category, amount]) => ({
        category,
        label: expenseCategoryLabels.get(category) || category,
        amount,
      }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5)
  }, [expenseCategoryLabels, filteredTransactions])

  const topProfitableEvents = useMemo(() => {
    return filteredEvents
      .map((event) => {
        const finance = eventFinanceMap.get(event?._id) || {
          income: 0,
          expense: 0,
        }
        return {
          event,
          income: finance.income,
          expense: finance.expense,
          profit: finance.profit ?? 0,
        }
      })
      .sort((a, b) => b.profit - a.profit)
      .slice(0, 5)
  }, [eventFinanceMap, filteredEvents])

  const formatDateTime = (value) => {
    if (!value) return ''
    const date = new Date(value)
    if (Number.isNaN(date.getTime())) return ''
    return date.toLocaleString('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    })
  }

  const resolveServicesTitles = (ids = []) => {
    if (!Array.isArray(ids) || ids.length === 0) return ''
    return ids
      .map((id) => servicesMap.get(id)?.title ?? id)
      .filter(Boolean)
      .join(', ')
  }

  const resolveEventTitle = (event) => {
    if (!event) return ''
    const servicesTitle = resolveServicesTitles(event.servicesIds)
    const addressLine = formatAddress(event.address, '')
    return [event.eventType, servicesTitle, addressLine].filter(Boolean).join(' • ')
  }

  const openEventsDetailsModal = (title, metric) => {
    const EventsDetailsModal = () => (
      <StatisticsEventsDetails
        metric={metric}
        filters={filters}
      />
    )
    modalsFunc.custom?.({
      title,
      Children: EventsDetailsModal,
      declineButtonShow: false,
      closeButtonName: 'Закрыть',
    })
  }

  const openMonthDetailsModal = (monthStat) => {
    const monthKey = monthStat?.data?.monthKey ?? monthStat?.monthKey
    if (!monthKey) return

    const [year] = monthKey.split('-')
    const monthTitle = `${monthStat?.data?.month ?? monthStat?.month ?? 'Месяц'} ${year}`
    const MonthDetailsModal = () => (
      <StatisticsMonthDetails
        monthKey={monthKey}
        filters={{ selectedYear, selectedTown, includeRequests }}
      />
    )

    modalsFunc.custom?.({
      title: `Статистика за ${monthTitle}`,
      Children: MonthDetailsModal,
      declineButtonShow: false,
      closeButtonName: 'Закрыть',
    })
  }

  const filtersCount = Number(Boolean(selectedTown)) + Number(includeRequests)
  const math = () => modalsFunc.custom?.({
    title: 'Как считаются показатели', declineButtonShow: false, closeButtonName: 'Закрыть',
    Children: () => <StatisticsMath summary={financeSummary} />,
  })
  const openList = (title, type, category) => modalsFunc.custom?.({
    title, declineButtonShow: false, closeButtonName: 'Закрыть',
    Children: () => <StatisticsOperations filters={filters} type={type} category={category} />,
  })
  const period = <StatisticsPeriod year={selectedYear} month={selectedMonthIndex} years={availableYears}
    onSelect={(year, month) => {
      setSelectedYear(year)
      setPickedMonth(month ?? -1)
    }} />
  const hasData = Boolean(periodEvents.length || filteredTransactions.length)
  const paid = selectedMonthIndex === null
    ? months.reduce((sum, row) => addMoney(sum, row.received), 0)
    : selectedMonth?.received || 0
  const due = financeSummary.paymentLeft
  const total = showPayments ? addMoney(paid, due) : financeSummary.forecast
  const chartHeading = <>
    <h2>{showPayments ? 'Оплаты по месяцам' : 'Прибыль по месяцам'}</h2>
    <FieldHelp text={fieldHelp['statistics.monthGrouping']} label="Прибыль по месяцам" />
  </>
  const yearToggle = (
    <button type="button" className={styles.year}
      onClick={() => setPickedMonth(wholeYear ? selectedMonth?.index ?? 0 : -1)}>
      <CabinetIcon name="date" size={16} />{wholeYear ? 'К месяцу' : 'Весь год'}
    </button>
  )
  const chartNotes = <>
    <div className={styles.legend}>
      <span><i />{firstMetric}</span>
      <span><i />{secondMetric}</span>
      <span><i />Текущий месяц (в работе)</span>
      <span><i />Будущие месяцы</span>
      <div>
        {showPayments ? (
          <span>Оплата по договорам за вычетом возвратов. Чаевые, вознаграждения и обещанные платежи сюда не входят.</span>
        ) : (
          <>
            <span>Прогноз = текущая прибыль + остаток договоров − запланированные расходы.</span>
            <FieldHelp text={fieldHelp['statistics.expectedProfit']} label="Ожидаемая прибыль" />
          </>
        )}
      </div>
    </div>
    {!wholeYear && !showPayments && Boolean(selectedMonth?.plannedExpense || selectedMonth?.promisedIncome) && (
      <p className={styles.note}>Обязательства за месяц · получить {formatCurrency(selectedMonth.promisedIncome)} · выплатить {formatCurrency(selectedMonth.plannedExpense)}. В факт не входят.</p>
    )}
  </>
  const totalDetails = <>
    <div>
      <span>{totalLabel} · {wholeYear ? selectedYear + ' год' : selectedMonth?.month + ' ' + selectedYear}</span>
      <strong>{formatCurrency(total)}</strong>
    </div>
    <button type="button" className={styles.more}
      onClick={() => wholeYear || !selectedMonth ? math() : openMonthDetailsModal(selectedMonth)}>
      Подробнее
    </button>
  </>
  const paymentMetrics = hasData ? (
    <div className={styles.summaryMetrics} aria-label="Показатели графика" aria-live="polite">
      <div className={styles.payMetric}>
        <div className={styles.payMetricHead}>
          <button type="button" className={styles.payMetricLabel}
            onClick={() => openEventsDetailsModal('Оплаты по договорам', 'paid')}>
            Получено
          </button>
          <FieldHelp text={statisticsHelp.received} label="Получено" />
        </div>
        <button type="button" className={styles.payMetricValue} tabIndex={-1}
          onClick={() => openEventsDetailsModal('Оплаты по договорам', 'paid')}>
          <b>{formatCurrency(paid)}</b>{narrow && <CabinetIcon name="next" size={14} />}
        </button>
      </div>
      <div className={styles.payMetric}>
        <button type="button" className={styles.payMetricLabel}
          aria-label={`Остаток по оплате: открыть ${terms.pluralAccusative}`}
          onClick={() => openEventsDetailsModal(`${terms.pluralCapitalized} с остатком по оплате`, 'paymentLeft')}>
          Осталось получить
        </button>
        <button type="button" className={styles.payMetricValue} tabIndex={-1}
          onClick={() => openEventsDetailsModal(`${terms.pluralCapitalized} с остатком по оплате`, 'paymentLeft')}>
          <b>{formatCurrency(due)}</b>{narrow && <CabinetIcon name="next" size={14} />}
        </button>
      </div>
      <div className={`${styles.payMetric} ${styles.payMetricAdvance}`}>
        <button type="button" className={styles.payMetricLabel}
          disabled={financeSummary.depositPaid <= 0}
          aria-label={`Получено по предстоящим работам: открыть ${terms.pluralAccusative}`}
          onClick={() => openEventsDetailsModal(`Предстоящие ${terms.plural} с оплатами`, 'depositPaid')}>
          <CabinetIcon name="stpaid" size={18} />Получено авансом
        </button>
        <button type="button" className={styles.payMetricValue} tabIndex={-1}
          disabled={financeSummary.depositPaid <= 0}
          onClick={() => openEventsDetailsModal(`Предстоящие ${terms.plural} с оплатами`, 'depositPaid')}>
          <b>{formatCurrency(financeSummary.depositPaid)}</b>
          {narrow && financeSummary.depositPaid > 0 && <CabinetIcon name="next" size={14} />}
        </button>
      </div>
    </div>
  ) : null

  return (
    <div className={styles.page} data-compact={narrow}>
      {!canShowStatistics ? (
        <>
          <header className={styles.head}><h1>Статистика</h1></header>
          <SectionCard className="flex items-center justify-center flex-1 min-h-0 px-4">
            <EmptyState bordered={false}>
              <div className="flex flex-col items-center gap-4 text-center text-gray-500">
                <div className="text-lg font-semibold text-gray-700">
                  Статистика доступна только на расширенном тарифе
                </div>
                <Button
                  name="Сменить тариф"
                  onClick={() => router.push('/cabinet/tariff-select')}
                />
              </div>
            </EmptyState>
          </SectionCard>
        </>
      ) : (
        <>
          <header className={styles.head}>
            <h1>Статистика</h1>
            <button type="button" className={styles.info} aria-label="Как считаются показатели" onClick={math}>
              <CabinetIcon name="stinfo" />
            </button>
            {period}
            <ListFiltersMenu label="Фильтры статистики" active={filtersCount > 0} count={filtersCount}
              onReset={() => { setSelectedTown(''); setIncludeRequests(false) }}>
              <ComboBox label="Год" items={availableYears} value={selectedYear}
                onChange={value => setSelectedYear(value !== null ? Number(value) : null)}
                placeholder="Выберите год" fullWidth noMargin />
              <ComboBox label="Город" items={townsOptionsWithAll} value={selectedTown || ALL_TOWNS_OPTION}
                onChange={value => setSelectedTown(!value || value === ALL_TOWNS_OPTION ? '' : value)}
                placeholder="Все города" fullWidth noMargin />
              <CheckBox checked={includeRequests} onClick={() => setIncludeRequests(value => !value)}
                label="Учитывать заявки" help={fieldHelp['statistics.includeRequests']} noMargin
                wrapperClassName="min-h-[40px] pb-1" />
            </ListFiltersMenu>
          </header>
          <div className={styles.report}>
            {statisticsQuery.isError && <Notice role="alert" tone="error">
              Не удалось обновить статистику.
              <button type="button" onClick={() => statisticsQuery.refetch()}>Повторить</button>
            </Notice>}
            {statisticsQuery.isPending && <p role="status">Загружаем статистику…</p>}
            {filtersCount > 0 && <button className={styles.reset} type="button" aria-label="Сбросить фильтры"
              onClick={() => { setSelectedTown(''); setIncludeRequests(false) }}>
              {[selectedTown, includeRequests && 'С заявками'].filter(Boolean).join(' · ')} <CabinetIcon name="close" size={16} />
            </button>}
            {selectedYear && <StatisticsHero summary={financeSummary} openList={openList} math={math} period={period} metrics={paymentMetrics} />}
            <div className={styles.graph}>
              <div className={styles.chartHeader}>
                {!narrow && chartHeading}
                <div className={styles.tabs} role="group" aria-label="Что показать на графике">
                  <button type="button" aria-pressed={showPayments} onClick={() => setChartMode('payments')}>Оплаты</button>
                  <button type="button" aria-pressed={!showPayments} onClick={() => setChartMode('profit')}>Прибыль</button>
                </div>
                <span className={styles.unit}>{chartUnit}</span>
                {!narrow && yearToggle}
                {narrow && selectedMonth && (
                  <div className={styles.halves} role="group" aria-label="Полугодие">
                    {['Январь – июнь', 'Июль – декабрь'].map((name, i) => (
                      <button type="button" key={name} aria-label={name} title={name} aria-pressed={half === i}
                        onClick={() => setPickedMonth(i * 6 + selectedMonth.index % 6)}>
                        <CabinetIcon name={i ? 'next' : 'back'} size={18} />
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {narrow ? <div className={styles.stripes} aria-label="Штриховка месяцев">
                <span><i />Прошедшие</span>
                <span><i />Текущий</span>
                <span><i />Будущие</span>
              </div> : chartNotes}
            {stats.length === 0 ? (
              <EmptyState
                bordered={false}
                text={
                  selectedYear
                    ? 'Нет данных для выбранных фильтров'
                    : 'Нет данных для статистики'
                }
              />
            ) : (
              <div ref={chartContainerRef} className={styles.chart}>
                {narrow && !wholeYear && selectedMonth && (
                  <div aria-hidden="true" className={styles.selection} style={{ left: (selectedMonth.index % 6) * 100 / 6 + '%' }} />
                )}
                {chartWidth > 0 && chartColors ? (
                  <Bar
                    width={chartWidth}
                    height={narrow ? 144 : 208}
                    data={chartRows}
                    keys={showPayments ? ['received', 'outstanding'] : ['profit', 'paymentLeft']}
                    animate={false}
                    indexBy="month"
                    margin={{ top: 23, right: 0, bottom: narrow ? 3 : 8, left: narrow ? 0 : 44 }}
                    padding={narrow ? 0.28 : 0.2}
                    colors={({ id, data }) => {
                      if (id === 'paymentLeft' || id === 'outstanding') return chartColors.due
                      return data?.[id] < 0 ? chartColors.loss : chartColors.paid
                    }}
                    defs={[
                      {
                        id: 'futurePattern',
                        type: 'patternLines',
                        background: 'inherit',
                        color: chartColors.stripe,
                        rotation: -45,
                        lineWidth: narrow ? 1.5 : 3,
                        spacing: 6,
                      },
                      {
                        id: 'openMonthPattern',
                        type: 'patternLines',
                        background: 'inherit',
                        color: chartColors.stripe,
                        rotation: -45,
                        lineWidth: narrow ? 1 : 2,
                        spacing: 10,
                      },
                    ]}
                    fill={[
                      {
                        match: (d) =>
                          Boolean(
                            d?.data?.isOpenMonth ?? d?.data?.data?.isOpenMonth
                          ) &&
                          !Boolean(
                            d?.data?.isFuture ?? d?.data?.data?.isFuture
                          ),
                        id: 'openMonthPattern',
                      },
                      {
                        match: (d) =>
                          Boolean(d?.data?.isFuture ?? d?.data?.data?.isFuture),
                        id: 'futurePattern',
                      },
                    ]}
                    axisBottom={null}
                    enableGridY={!narrow}
                    gridYValues={5}
                    axisLeft={narrow ? null : {
                      tickValues: 5, tickSize: 0, tickPadding: 8,
                      format: value => scaleMetric(value, divisor),
                    }}
                    borderRadius={4}
                    enableLabel={false}
                    layers={[
                      'grid',
                      'axes',
                      'bars',
                      renderAmountLabels,
                      'markers',
                      'legends',
                      'annotations',
                    ]}
                    groupMode="stacked"
                    onClick={value => {
                      setPickedMonth(value.data?.index ?? value.index)
                      openMonthDetailsModal(value)
                    }}
                    valueFormat={(value) => value.toLocaleString('ru-RU')}
                    tooltip={({ indexValue, data }) => {
                      const eventCounts = data?.eventCounts || {}
                      const transferredEventCounts =
                        data?.transferredEventCounts || {}
                      const transferredEventsTotal = [
                        transferredEventCounts.finished,
                        transferredEventCounts.planned,
                        transferredEventCounts.draft,
                        transferredEventCounts.canceled,
                      ].reduce(
                        (sum, value) => sum + Number(value ?? 0),
                        0
                      )
                      const profit = chartAmount(data)
                      const paymentLeft = chartDue(data)
                      const totalProfit = chartTotal(data)
                      const totalProfitLabel = totalLabel
                      return (
                        <div className="px-2 py-1 text-xs text-gray-700 border border-gray-200 rounded shadow statistics-tooltip">
                          <div className="font-semibold">{indexValue}</div>
                          <div>
                            {firstMetric}{' '}
                            {profit.toLocaleString('ru-RU')} ₽
                          </div>
                          <div>
                            {secondMetric}{' '}
                            {paymentLeft.toLocaleString('ru-RU')} ₽
                          </div>
                          <div>
                            {totalProfitLabel}:{' '}
                            {totalProfit.toLocaleString('ru-RU')} ₽
                          </div>
                          <div className="mt-1 pt-1 border-t border-gray-100">
                            <div>
                              Проведено:{' '}
                              {Number(
                                eventCounts.finished ?? 0
                              ).toLocaleString('ru-RU')}
                            </div>
                            <div>
                              {data?.isUnfinished ? 'Предстоит' : 'В работе'}{' '}
                              {Number(
                                eventCounts.planned ?? 0
                              ).toLocaleString('ru-RU')}
                            </div>
                            <div>
                              {data?.isUnfinished ? 'Заявки' : 'Без итога'}{' '}
                              {Number(
                                eventCounts.draft ?? 0
                              ).toLocaleString('ru-RU')}
                            </div>
                            <div>
                              Отмены:{' '}
                              {Number(
                                eventCounts.canceled ?? 0
                              ).toLocaleString('ru-RU')}
                            </div>
                            {transferredEventsTotal > 0 && (
                              <div className="mt-1 pt-1 border-t border-gray-100">
                                <div className="font-medium">Передано:</div>
                                <div>
                                  Проведено:{' '}
                                  {Number(
                                    transferredEventCounts.finished ?? 0
                                  ).toLocaleString('ru-RU')}
                                </div>
                                <div>
                                  {data?.isUnfinished ? 'Предстоит' : 'В работе'}{' '}
                                  {Number(
                                    transferredEventCounts.planned ?? 0
                                  ).toLocaleString('ru-RU')}
                                </div>
                                <div>
                                  {data?.isUnfinished ? 'Заявки' : 'Без итога'}{' '}
                                  {Number(
                                    transferredEventCounts.draft ?? 0
                                  ).toLocaleString('ru-RU')}
                                </div>
                                <div>
                                  Отмены:{' '}
                                  {Number(
                                    transferredEventCounts.canceled ?? 0
                                  ).toLocaleString('ru-RU')}
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    }}
                    theme={{
                      text: { fontSize: 12, fill: chartColors.text },
                      grid: {
                        line: { stroke: chartColors.grid, strokeWidth: 1 },
                      },
                    }}
                  />
                ) : null}
                <div className={styles.months} style={{ paddingLeft: narrow ? 0 : 44 }} role="group" aria-label="Выбрать месяц">
                  {visibleMonths.map(row => (
                    <button
                      key={row.monthKey}
                      type="button"
                      aria-pressed={!wholeYear && selectedMonth?.monthKey === row.monthKey}
                      aria-label={`${row.month} ${selectedYear}, ${totalLabel} ${formatCurrency(chartTotal(row))}, ${firstMetric} ${formatCurrency(chartAmount(row))}, ${secondMetric} ${formatCurrency(chartDue(row))}, количество ${terms.pluralGenitive} ${row.eventCount || 0}`}
                      title={`${row.month} · ${firstMetric} ${formatCurrency(chartAmount(row))} · ${secondMetric} ${formatCurrency(chartDue(row))}`}
                      onClick={() => setPickedMonth(row.index)}
                    >
                      {row.month.slice(0, 3)}
                      {row.eventCount > 0 && <small><CabinetIcon size={13} name="work" />{row.eventCount}</small>}
                    </button>
                  ))}
                </div>

              </div>
            )}

            </div>
            {selectedYear && !hasData && stats.length > 0 && <EmptyState bordered={false} text="За этот период данных нет" />}
            {selectedYear && hasData && <>
              {!narrow && <div className={styles.readout} aria-label="Сумма за выбранный период">
                {totalDetails}
              </div>}
              <StatisticsBreakdown events={periodEvents} statusOf={reportStage} terms={terms}
                past={wholeYear ? selectedYear < new Date().getFullYear() : isPastMonthKey(selectedMonth?.monthKey)}
                openEvents={openEventsDetailsModal} openList={openList}
                categories={topExpenseCategories} totalExpense={financeSummary.totalExpense}
                best={topProfitableEvents.filter(row => row.profit > 0)} openEvent={id => modalsFunc.event?.view(id)}
                resolveTitle={resolveEventTitle} dateLabel={formatDateTime}
                statusLabel={event => getEventStatusLabel(getEventComputedStatus(event))}
                fees={financeSummary} totalPayments={filteredTransactions.length} />
            </>}
            {narrow && selectedYear && <section className={styles.explanation}>
              {hasData && <div className={styles.readout} aria-label="Сумма за выбранный период">{totalDetails}</div>}
              <div className={styles.chartHeader}>{chartHeading}{yearToggle}</div>
              {chartNotes}
            </section>}
          </div>
        </>
      )}
    </div>
  )
}

export default StatisticsContent
