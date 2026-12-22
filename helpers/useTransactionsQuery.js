'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@helpers/apiClient'
import { reachGoal } from '@helpers/metrikaGoals'
import { queryKeys } from '@helpers/queryKeys'
import { writeTransactionQueries } from '@helpers/transactionQueryCache'
import { ledgerQueryOptions } from '@helpers/ledgerQueryOptions'
import { hasAllocations } from '@helpers/transactionAllocations.mjs'

const fetchTransactions = async (url, options) => {
  const payload = await apiJson(url, options)
  if (!Array.isArray(payload?.data)) throw new Error('Invalid transactions response')
  return payload.data
}

export const useTransactionsQuery = (initialData, options = {}) => {
  const client = useQueryClient()
  return useQuery({
    ...ledgerQueryOptions(client),
    initialData,
    ...options,
  })
}

export const useEventTransactionsQuery = (eventId) =>
  useQuery({
    queryKey: queryKeys.eventTransactions(eventId),
    queryFn: ({ signal }) => {
      if (!eventId) return []
      return fetchTransactions(
        `/api/transactions?eventIds=${encodeURIComponent(eventId)}`,
        { signal }
      )
    },
    enabled: Boolean(eventId),
    staleTime: 0,
  })

const updateCachedTransactions = (queryClient, update) => {
  queryClient.setQueriesData({ queryKey: ['transactions'] }, (items) =>
    Array.isArray(items) ? update(items) : items
  )
}

const invalidateTransactions = (queryClient) => {
  for (const key of ['transactions', 'clientRelations', 'statistics']) {
    void queryClient.invalidateQueries({ queryKey: [key] })
  }
}

export const useCreateTransactionMutation = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (payload) =>
      apiJson('/api/transactions', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (payload) => {
      const transaction = payload?.data
      if (!transaction?._id) return
      writeTransactionQueries(queryClient, transaction)
      reachGoal('transaction_created', {
        transactionId: transaction._id,
        type: transaction.type,
        category: transaction.category,
      })
    },
    onSettled: () => invalidateTransactions(queryClient),
  })
}

export const useUpdateTransactionMutation = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ transactionId, payload }) =>
      apiJson(`/api/transactions/${transactionId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (payload) => {
      const transaction = payload?.data
      if (!transaction?._id) return
      writeTransactionQueries(queryClient, transaction)
    },
    onSettled: () => invalidateTransactions(queryClient),
  })
}

export const useDeleteTransactionMutation = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async (transaction) => {
      const id = transaction?._id ?? transaction
      const version = hasAllocations(transaction)
        ? `?syncVersion=${transaction.syncVersion ?? 1}`
        : ''
      return apiJson(`/api/transactions/${id}${version}`, {
        method: 'DELETE',
        body: JSON.stringify({}),
      })
    },
    onSuccess: (data, transaction) => {
      const transactionId = transaction?._id ?? transaction
      const removeTransaction = (prev = []) =>
        Array.isArray(prev)
          ? prev.filter((item) => item?._id !== transactionId)
          : prev
      updateCachedTransactions(queryClient, removeTransaction)
    },
    onSettled: () => invalidateTransactions(queryClient),
  })
}
