'use client'

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useSetAtom } from 'jotai'
import { apiJson } from '@helpers/apiClient'
import { reachGoal } from '@helpers/metrikaGoals'
import { queryKeys } from '@helpers/queryKeys'
import { hasAllocations } from '@helpers/transactionAllocations.mjs'
import transactionsAtom from '@state/atoms/transactionsAtom'

const fetchTransactions = async (url, options) => {
  const payload = await apiJson(url, options)
  if (!Array.isArray(payload?.data)) throw new Error('Invalid transactions response')
  return payload.data
}

export const useTransactionsQuery = (initialData, options = {}) =>
  useQuery({
    queryKey: queryKeys.transactionsAll,
    queryFn: () => fetchTransactions('/api/transactions'),
    initialData,
    ...options,
  })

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

const upsertTransaction = (items, transaction) => {
  if (!Array.isArray(items)) return transaction?._id ? [transaction] : []
  if (!transaction?._id) return items
  const exists = items.some((item) => item?._id === transaction._id)
  if (!exists) return [...items, transaction]
  return items.map((item) => (item?._id === transaction._id ? transaction : item))
}

const updateCachedTransactions = (queryClient, update) => {
  queryClient.setQueryData(queryKeys.transactionsAll, update)
  queryClient.setQueryData(queryKeys.transactionsList, (items) =>
    items === undefined ? undefined : update(items)
  )
}

const invalidateTransactions = (queryClient) => {
  for (const key of ['transactions', 'clientRelations', 'statistics']) {
    void queryClient.invalidateQueries({ queryKey: [key] })
  }
}

export const useCreateTransactionMutation = () => {
  const queryClient = useQueryClient()
  const setTransactions = useSetAtom(transactionsAtom)

  return useMutation({
    mutationFn: async (payload) =>
      apiJson('/api/transactions', {
        method: 'POST',
        body: JSON.stringify(payload),
      }),
    onSuccess: (payload) => {
      const transaction = payload?.data
      if (!transaction?._id) return
      updateCachedTransactions(queryClient, (prev = []) =>
        upsertTransaction(prev, transaction)
      )
      setTransactions((prev) => upsertTransaction(prev, transaction))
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
  const setTransactions = useSetAtom(transactionsAtom)

  return useMutation({
    mutationFn: async ({ transactionId, payload }) =>
      apiJson(`/api/transactions/${transactionId}`, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (payload) => {
      const transaction = payload?.data
      if (!transaction?._id) return
      updateCachedTransactions(queryClient, (prev = []) =>
        upsertTransaction(prev, transaction)
      )
      setTransactions((prev) => upsertTransaction(prev, transaction))
    },
    onSettled: () => invalidateTransactions(queryClient),
  })
}

export const useDeleteTransactionMutation = () => {
  const queryClient = useQueryClient()
  const setTransactions = useSetAtom(transactionsAtom)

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
      setTransactions(removeTransaction)
    },
    onSettled: () => invalidateTransactions(queryClient),
  })
}
