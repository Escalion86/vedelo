import { z } from 'zod'
import { moneyCents } from '../../shared/domain/paymentSummary.generated'
import { transactionParts } from '../../shared/domain/transactionAllocations'
import type { StatisticsPayload } from './statistics'

const payment = z.object({
  _id: z.string(),
  tenantId: z.string(),
  type: z.enum(['income', 'expense']),
  paymentMethod: z.string().nullish(),
  date: z.string().refine(value => Number.isFinite(Date.parse(value))).nullish(),
  amount: z.number().finite(),
  eventId: z.string().nullish(),
  category: z.string().nullish(),
  allocations: z.array(z.object({
    eventId: z.string(),
    category: z.enum(['deposit', 'final_payment']),
    amount: z.number().finite(),
  })).optional(),
})

const unavailable = () => new Error('STATISTICS_METHODS_UNAVAILABLE')

// Старый DTO статистики не передавал способ оплаты. Сверяем только строки
// текущего отчёта, включая отдельные доли одного платежа. Не объединяем суммы
// из разных ответов и не обращаемся к общему офлайн-кэшу.
export async function withStatisticsMethods(
  data: StatisticsPayload,
  tenantId: string | undefined,
  loadPayments: () => Promise<unknown>,
): Promise<StatisticsPayload> {
  const legacy = data.transactions.filter(row => row.paymentMethod === undefined)
  if (!legacy.length) return data
  if (!tenantId) throw unavailable()
  const response = z.object({ success: z.literal(true), data: z.array(z.unknown()) }).safeParse(await loadPayments())
  if (!response.success) throw unavailable()
  const wanted = new Set(legacy.map(row => row._id))
  const methods = new Map<string, string>()
  // При исполнении обязательства дата меняется на фактическую. Если это
  // произошло между ответами, нельзя показывать новый факт в прежнем месяце.
  const key = (tx: Pick<z.infer<typeof payment>, '_id' | 'eventId' | 'amount' | 'category' | 'type' | 'date'>) =>
    JSON.stringify([tx._id, tx.eventId || '', tx.type, tx.category || '', moneyCents(tx.amount),
      tx.date ? Date.parse(tx.date) : null])
  for (const raw of response.data.data) {
    const row = payment.safeParse(raw)
    if (!row.success || row.data.tenantId !== tenantId || !wanted.has(row.data._id)) continue
    for (const part of transactionParts(row.data)) methods.set(key(part), row.data.paymentMethod || '')
  }
  return { ...data, transactions: data.transactions.map(row => {
    if (row.paymentMethod !== undefined) return row
    const paymentMethod = methods.get(key(row))
    if (paymentMethod === undefined) throw unavailable()
    return { ...row, paymentMethod }
  }) }
}

