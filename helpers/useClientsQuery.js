'use client'

import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@helpers/apiClient'
import { queryKeys } from '@helpers/queryKeys'

const upsertById = (items = [], nextItem) => {
  if (!nextItem?._id) return Array.isArray(items) ? items : []
  const list = Array.isArray(items) ? items : []
  const exists = list.some((item) => String(item?._id) === String(nextItem._id))
  if (!exists) return [...list, nextItem]
  return list.map((item) =>
    String(item?._id) === String(nextItem._id) ? nextItem : item
  )
}

const removeById = (items = [], itemId) => {
  const list = Array.isArray(items) ? items : []
  return list.filter((item) => String(item?._id) !== String(itemId))
}


const setClientInQueries = (queryClient, client) => {
  if (!client?._id) return
  queryClient.setQueryData(queryKeys.client(client._id), client)
  queryClient.setQueriesData({ queryKey: ['clients'] }, (prev) => {
    if (!Array.isArray(prev)) return prev
    return upsertById(prev, client)
  })
}

export const deleteClientFromQueries = (queryClient, clientId) => {
  queryClient.setQueryData(['compat', 'clients'], prev => Array.isArray(prev) ? removeById(prev, clientId) : prev)
  queryClient.removeQueries({ queryKey: queryKeys.client(clientId) })
  queryClient.setQueriesData({ queryKey: ['clients'] }, (prev) => {
    if (!Array.isArray(prev)) return prev
    return removeById(prev, clientId)
  })
}

export const useClientsQuery = (initialData) =>
  useQuery({
    queryKey: queryKeys.clients(),
    queryFn: async ({ signal }) => {
      const payload = await apiJson('/api/clients', { signal })
      if (!Array.isArray(payload?.data) || payload?.success === false) {
        throw new Error('Не удалось загрузить клиентов')
      }
      return payload.data
    },
    retry: 1,
    refetchOnReconnect: true,
    ...(Array.isArray(initialData) ? { initialData } : {}),
  })

export const useClientQuery = (clientId, initialData) =>
  useQuery({
    queryKey: queryKeys.client(clientId),
    queryFn: async () => {
      const payload = await apiJson(`/api/clients/${clientId}`)
      return payload?.data
    },
    enabled: Boolean(clientId),
    initialData,
  })

export const useClientRelationsQuery = (clientId) => {

  return useQuery({
    queryKey: queryKeys.clientRelations(clientId),
    queryFn: async ({ signal }) => {
      const payload = await apiJson(
        `/api/clients/${encodeURIComponent(clientId)}/relations`,
        { signal }
      )
      signal.throwIfAborted()
      const relations = payload?.data
      if (
        !Array.isArray(relations?.events) ||
        !Array.isArray(relations?.transactions)
      ) {
        throw new Error('Не удалось загрузить связанные данные клиента')
      }


      return relations
    },
    enabled: Boolean(clientId),
  })
}

export const useClientActions = () => {
  const queryClient = useQueryClient()

  const { mutateAsync: saveClient } = useMutation({
    mutationFn: async ({ item, clone } = {}) => {
      const isUpdate = Boolean(item?._id && !clone)
      if (isUpdate) {
        const payload = await apiJson(`/api/clients/${item._id}`, {
          method: 'PUT',
          body: JSON.stringify(item),
        })
        return payload?.data
      }

      const clearedItem = { ...(item ?? {}) }
      delete clearedItem._id
      const payload = await apiJson('/api/clients', {
        method: 'POST',
        body: JSON.stringify(clearedItem),
      })
      return payload?.data
    },
    onSuccess: (client) => {
      setClientInQueries(queryClient, client)
      void queryClient.invalidateQueries({ queryKey: ['statistics'] })
    },
  })

  const { mutateAsync: deleteClient } = useMutation({
    mutationFn: async (clientId) => {
      await apiJson(`/api/clients/${clientId}`, {
        method: 'DELETE',
        body: JSON.stringify({}),
      })
      return clientId
    },
    onSuccess: (clientId) => {
      deleteClientFromQueries(queryClient, clientId)
      void queryClient.invalidateQueries({ queryKey: ['statistics'] })
    },
  })

  return useMemo(
    () => ({
      set: (item, clone) => saveClient({ item, clone }),
      delete: (clientId) => deleteClient(clientId),
    }),
    [deleteClient, saveClient]
  )
}
