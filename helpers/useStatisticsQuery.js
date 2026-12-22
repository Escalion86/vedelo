'use client'

import { useQuery } from '@tanstack/react-query'
import { apiJson } from '@helpers/apiClient'
import { queryKeys } from '@helpers/queryKeys'

// Полный серверный ответ без фильтров содержит исходные платежи (allocations
// не разворачиваются). SSR-коллекции и частичные DTO здесь недопустимы.
export const statisticsOptions = {
  queryKey: queryKeys.statistics(),
  queryFn: async ({ signal }) => {
    const payload = await apiJson('/api/statistics', { cache: 'no-store', signal })
    const data = payload?.data
    if (payload?.success === false || !['events', 'clients', 'services', 'transactions'].every(name => Array.isArray(data?.[name]))) {
      throw new Error('Не удалось загрузить полную статистику')
    }
    return data
  },
}

export const useStatisticsQuery = (options = {}) => useQuery({ ...statisticsOptions, ...options })
