import { apiJson } from '@helpers/apiClient'
import { queryKeys } from './queryKeys'

// Один полный журнал для списка, меню и подтверждённого перехода. Query сам
// дедуплицирует чтения. Запись после начала GET имеет приоритет над его снимком.
export const ledgerQueryOptions = (client) => ({
  queryKey: queryKeys.transactionsList,
  queryFn: async ({ signal }) => {
    const revision = client.getQueryState(queryKeys.transactionsList)?.dataUpdateCount ?? 0
    const payload = await apiJson('/api/transactions', { signal, cache: 'no-store' })
    if (payload?.success === false || !Array.isArray(payload?.data) ||
        payload?.complete === false || payload?.transactionsComplete === false ||
        payload?.meta?.hasMore === true || payload?.meta?.complete === false) {
      throw new Error('Не удалось получить полный журнал платежей')
    }
    const current = client.getQueryState(queryKeys.transactionsList)
    if (current && current.dataUpdateCount !== revision && Array.isArray(current.data)) return current.data
    return payload.data
  },
})
