import { buildStatisticsChartData as buildChart } from './monthChart.generated'
import type { StatisticsPayload } from './statistics'
type ChartEvent = StatisticsPayload['events'][number]
type ChartTransaction = StatisticsPayload['transactions'][number]
type Finance = { income: number; expense: number; paid?: number }
type Counts = { finished: number; planned: number; draft: number; canceled: number }
export type MonthStat = { monthKey: string; month: string; income: number; expense: number; profit: number; isFuture: boolean; isOpenMonth: boolean; isUnfinished: boolean; plannedIncome: number; promisedIncome: number; plannedExpense: number; forecast: number; received: number; paymentLeft: number; eventCount: number; eventCounts: Counts; transferredEventCounts: Counts }

// JS-агрегация общая с Web. Оставляем типизированный контракт для экранов APK.
export const buildStatisticsChartData = buildChart as unknown as (input: {
  selectedYear: number | null
  filteredEvents?: ChartEvent[]
  filteredTransactions?: ChartTransaction[]
  countEvents?: ChartEvent[]
  eventsMap?: Map<string, ChartEvent>
  eventFinanceMap?: Map<string, Finance>
  currentDate?: Date
}) => MonthStat[]
