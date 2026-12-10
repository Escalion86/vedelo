'use client'

import { useQuery } from '@tanstack/react-query'
import { apiJson } from '@helpers/apiClient'

export const useWebBillingConfig = () =>
  useQuery({
    queryKey: ['billing-config'],
    queryFn: async () => (await apiJson('/api/billing/config')).data,
    staleTime: 0,
  })
