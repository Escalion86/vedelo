// @ts-nocheck
// Generated from helpers/buildStatisticsChartData.js by generate-pwa-domain.cjs.
import { addMoney, eventBalance, paymentSummary } from '../../shared/domain/paymentSummary.generated'

const isValidDate = (value) => {
  if (!value) return false
  const date = new Date(value)
  return !Number.isNaN(date.getTime())
}

const buildMonthLabel = (date) => date.toLocaleString('ru-RU', { month: 'long' })

const getMonthKey = (date, year) =>
  `${year}-${String(date.getMonth() + 1).padStart(2, '0')}`

const getMonthIndexFromKey = (monthKey) => Number(monthKey.slice(5, 7)) - 1

const createEmptyEventCounts = () => ({
  finished: 0,
  planned: 0,
  draft: 0,
  canceled: 0,
})

const getNonCanceledEventCountsTotal = (eventCounts) =>
  Number(eventCounts?.finished ?? 0) +
  Number(eventCounts?.planned ?? 0) +
  Number(eventCounts?.draft ?? 0)

const getEventCountKey = (event, currentDate) => {
  if (event?.status === 'draft') return 'draft'
  if (event?.status === 'canceled') return 'canceled'

  const dateRaw = event?.dateEnd ?? event?.eventDate
  if (isValidDate(dateRaw) && new Date(dateRaw).getTime() < currentDate.getTime()) {
    return 'finished'
  }

  return 'planned'
}

const ensureMonthBucket = ({
  byMonth,
  date,
  selectedYear,
  isFutureMonth,
  isOpenCurrentMonth,
  isUnfinishedMonth,
}) => {
  const key = getMonthKey(date, selectedYear)
  if (!byMonth.has(key)) {
    byMonth.set(key, {
      monthKey: key,
      month: buildMonthLabel(date),
      income: 0,
      expense: 0,
      profit: 0,
      isFuture: isFutureMonth(date.getMonth()),
      isOpenMonth: isOpenCurrentMonth(date.getMonth()),
      isUnfinished: isUnfinishedMonth(date.getMonth()),
      rows: [],
      received: 0,
      paymentLeft: 0,
      eventCount: 0,
      eventCounts: createEmptyEventCounts(),
      transferredEventCounts: createEmptyEventCounts(),
    })
  }
  return byMonth.get(key)
}

export const buildStatisticsChartData = ({
  selectedYear,
  filteredEvents = [],
  filteredTransactions = [],
  countEvents,
  eventsMap = new Map(),
  eventFinanceMap = new Map(),
  currentDate = new Date(),
}) => {
  if (!selectedYear) return []

  const byMonth = new Map()
  const currentYear = currentDate.getFullYear()
  const currentMonth = currentDate.getMonth()
  const isFutureMonth = (monthIndex) =>
    selectedYear > currentYear ||
    (selectedYear === currentYear && monthIndex > currentMonth)
  const isOpenCurrentMonth = (monthIndex) =>
    selectedYear === currentYear && monthIndex === currentMonth
  const isUnfinishedMonth = (monthIndex) =>
    isFutureMonth(monthIndex) || isOpenCurrentMonth(monthIndex)

  const chartCountEvents = Array.isArray(countEvents) ? countEvents : filteredEvents

  chartCountEvents.forEach((event) => {
    if (!event?.eventDate || !isValidDate(event.eventDate)) return
    const date = new Date(event.eventDate)
    if (date.getFullYear() !== selectedYear) return
    const bucket = ensureMonthBucket({
      byMonth,
      date,
      selectedYear,
      isFutureMonth,
      isOpenCurrentMonth,
      isUnfinishedMonth,
    })
    const countKey = getEventCountKey(event, currentDate)
    const eventCountsTarget = event?.isTransferred
      ? bucket.transferredEventCounts
      : bucket.eventCounts
    eventCountsTarget[countKey] += 1
    if (countKey !== 'canceled' && !event?.isTransferred) {
      bucket.eventCount += 1
    }
  })

  filteredEvents.forEach((event) => {
    if (!event?.eventDate || !isValidDate(event.eventDate)) return
    const date = new Date(event.eventDate)
    if (date.getFullYear() !== selectedYear) return
    const bucket = ensureMonthBucket({
      byMonth,
      date,
      selectedYear,
      isFutureMonth,
      isOpenCurrentMonth,
      isUnfinishedMonth,
    })
    const finance = eventFinanceMap.get(event?._id)
    bucket.received = addMoney(bucket.received, Math.max(0, finance?.paid ?? finance?.income ?? 0))
    bucket.paymentLeft = addMoney(bucket.paymentLeft, eventBalance(event, finance))
  })

  filteredTransactions.forEach((transaction) => {
    const event = transaction?.eventId ? eventsMap.get(transaction.eventId) : null
    const dateSource = event?.eventDate ?? transaction?.date
    if (!isValidDate(dateSource)) return
    const date = new Date(dateSource)
    if (date.getFullYear() !== selectedYear) return
    const bucket = ensureMonthBucket({
      byMonth,
      date,
      selectedYear,
      isFutureMonth,
      isOpenCurrentMonth,
      isUnfinishedMonth,
    })
    bucket.rows.push(transaction)
  })

  const eventMonthIndexes = Array.from(byMonth.values())
    .filter(
      (value) =>
        Number(value.eventCount ?? 0) +
          getNonCanceledEventCountsTotal(value.transferredEventCounts) >
        0
    )
    .map((value) => getMonthIndexFromKey(value.monthKey))
    .filter((monthIndex) => monthIndex >= 0 && monthIndex <= 11)

  const hasEventMonthRange = eventMonthIndexes.length > 0
  const minEventMonthIndex = hasEventMonthRange
    ? Math.min(...eventMonthIndexes)
    : 0
  const maxEventMonthIndex = hasEventMonthRange
    ? Math.max(...eventMonthIndexes)
    : 11

  if (hasEventMonthRange) {
    for (let monthIndex = minEventMonthIndex; monthIndex <= maxEventMonthIndex; monthIndex += 1) {
      ensureMonthBucket({
        byMonth,
        date: new Date(selectedYear, monthIndex, 1),
        selectedYear,
        isFutureMonth,
        isOpenCurrentMonth,
        isUnfinishedMonth,
      })
    }
  }

  return Array.from(byMonth.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, { rows, ...month }]) => {
      const { income, expense, profit, promisedIncome, plannedExpense } = paymentSummary(rows)
      return {
        ...month,
        income, expense, profit, promisedIncome, plannedExpense,
        forecast: addMoney(profit, month.paymentLeft, -plannedExpense),
        plannedIncome: month.isFuture ? profit : 0,
      }
    })
}
