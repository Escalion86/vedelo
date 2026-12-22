'use client'

import { useMemo } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiJson } from '@helpers/apiClient'
import { reachGoalOnce } from '@helpers/metrikaGoals'
import { queryKeys } from '@helpers/queryKeys'
import { writeEventQueries, optimisticEventOptions } from '@helpers/eventQueryCache'

const normalizeEventsPayload = (payload, fallbackMeta = {}) => {
  if (payload?.success === false || !Array.isArray(payload?.data)) throw new Error('Не удалось загрузить работы')
  return {
    data: payload.data,
    meta: payload?.meta && typeof payload.meta === 'object' ? payload.meta : fallbackMeta,
  }
}

const buildEventsUrl = ({ scope, limit, before, dateFrom, dateTo, onlyCanceled } = {}) => {
  const search = new URLSearchParams()
  if (scope) search.set('scope', scope)
  if (limit) search.set('limit', String(limit))
  if (before) search.set('before', before)
  if (onlyCanceled) search.set('statusCanceled', 'true')
  if (dateFrom) search.set('dateFrom', dateFrom)
  if (dateTo) search.set('dateTo', dateTo)
  const query = search.toString()
  return query ? `/api/events?${query}` : '/api/events'
}

const appendUniqueById = (prevItems = [], nextItems = []) => {
  const prev = Array.isArray(prevItems) ? prevItems : []
  const next = Array.isArray(nextItems) ? nextItems : []
  const prevIds = new Set(prev.map((item) => String(item?._id)))
  const uniqueNew = next.filter((item) => !prevIds.has(String(item?._id)))
  return uniqueNew.length > 0 ? [...prev, ...uniqueNew] : prev
}

const replaceEventById = (items = [], event) => {
  if (!event?._id) return Array.isArray(items) ? items : []
  const list = Array.isArray(items) ? items : []
  const index = list.findIndex(
    (item) => String(item?._id) === String(event._id)
  )
  if (index === -1) return [event, ...list]
  return list.map((item, itemIndex) => (itemIndex === index ? event : item))
}

const removeEventById = (items = [], eventId) => {
  const list = Array.isArray(items) ? items : []
  return list.filter((item) => String(item?._id) !== String(eventId))
}

const eventBelongsToClient = (event, clientId) =>
  Boolean(
    clientId &&
      (event?.clientId === clientId ||
        event?.otherContacts?.some((contact) => contact?.clientId === clientId))
  )

const updateEventInClientRelations = async (queryClient, eventId, event) => {
  if (!eventId) return
  const relatedQueries = {
    queryKey: ['clientRelations'],
    predicate: ({ queryKey: [, clientId], state }) =>
      eventBelongsToClient(event, clientId) ||
      state.fetchStatus === 'fetching' ||
      state.data?.events?.some((item) => item._id === eventId),
  }
  const relations = queryClient.getQueriesData(relatedQueries)
  if (relations.length === 0) return

  const queryKeysToUpdate = new Set(relations.map(([queryKey]) => queryKey))
  const affectedQueries = {
    queryKey: relatedQueries.queryKey,
    predicate: ({ queryKey }) => queryKeysToUpdate.has(queryKey),
  }
  await queryClient.cancelQueries(affectedQueries)
  for (const [queryKey] of relations) {
    queryClient.setQueryData(queryKey, (current) => {
      if (!current) return current
      const clientId = queryKey[1]
      if (eventBelongsToClient(event, clientId)) {
        return { ...current, events: replaceEventById(current.events, event) }
      }
      return {
        ...current,
        events: removeEventById(current.events, eventId),
        transactions: current.transactions.filter(
          (item) => item.eventId !== eventId || item.clientId === clientId
        ),
      }
    })
  }
  void queryClient.invalidateQueries(affectedQueries)
}

const setEventInQueries = (queryClient, event) => {
  writeEventQueries(queryClient, event)
}

const deleteEventFromQueries = (queryClient, eventId) => {
  queryClient.removeQueries({ queryKey: queryKeys.event(eventId) })
  queryClient.setQueriesData({ queryKey: ['events'] }, (prev) => {
    if (!prev || !Array.isArray(prev?.data)) return prev
    return {
      ...prev,
      data: removeEventById(prev.data, eventId),
    }
  })
  void queryClient.invalidateQueries({ queryKey: ['statistics'] })
}

export const useEventsQuery = ({
  scope,
  initialData,
  initialMeta,
  dateFrom,
  dateTo,
  ...options
} = {}) =>
  useQuery({
    queryKey: queryKeys.events({ scope: scope || 'all', dateFrom, dateTo }),
    queryFn: async ({ signal }) =>
      normalizeEventsPayload(
        await apiJson(buildEventsUrl({ scope, dateFrom, dateTo }), { signal }),
        initialMeta
      ),
    ...(Array.isArray(initialData)
      ? {
          initialData: {
            data: initialData,
            meta: initialMeta ?? {},
          },
        }
      : {}),
    ...options,
  })

export const useEventQuery = (eventId, initialData) =>
  useQuery({
    queryKey: queryKeys.event(eventId),
    queryFn: async ({ signal }) => {
      const payload = await apiJson(`/api/events/${eventId}`, { signal })
      return payload?.data
    },
    enabled: Boolean(eventId),
    initialData,
  })

export const useLoadMorePastEventsMutation = () => {
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: async ({ before, limit = 120, onlyCanceled } = {}) => {
      const eventsPayload = normalizeEventsPayload(
        await apiJson(buildEventsUrl({ scope: 'past', limit, before, onlyCanceled }))
      )
      const eventIds = eventsPayload.data
        .map((event) => event?._id)
        .filter(Boolean)
      const transactionsPayload =
        eventIds.length > 0
          ? await apiJson(
              `/api/transactions?eventIds=${encodeURIComponent(eventIds.join(','))}`
            )
          : { data: [] }

      return {
        ...eventsPayload,
        transactions: Array.isArray(transactionsPayload?.data)
          ? transactionsPayload.data
          : [],
      }
    },
    onSuccess: (payload, { onlyCanceled }) => {
      queryClient.setQueryData(queryKeys.events({ scope: 'past' }), (prev) => ({
        data: appendUniqueById(prev?.data, payload.data),
        // Загрузка отмен не сдвигает границу общей истории при сбросе фильтра.
        meta: onlyCanceled
          ? { ...prev?.meta, canceledPage: payload.meta }
          : payload.meta ?? prev?.meta ?? {},
      }))

      queryClient.setQueryData(['transactions', { scope: 'past' }], (prev) =>
        appendUniqueById(prev, payload.transactions)
      )
    },
  })
}

export const useEventActions = () => {
  const queryClient = useQueryClient()

  const { mutateAsync: saveEvent } = useMutation({
    ...optimisticEventOptions(queryClient),
    mutationFn: async ({ item, clone } = {}) => {
      const isUpdate = Boolean(item?._id && !clone)
      if (isUpdate) {
        const payload = await apiJson(`/api/events/${item._id}`, {
          method: 'PUT',
          body: JSON.stringify(item),
        })
        return payload?.data
      }

      const clearedItem = { ...(item ?? {}) }
      delete clearedItem._id
      const payload = await apiJson('/api/events', {
        method: 'POST',
        body: JSON.stringify(clearedItem),
      })
      return payload?.data
    },
    onSuccess: async (event, variables) => {
      setEventInQueries(queryClient, event)
      await updateEventInClientRelations(queryClient, event?._id, event)
      const isCreate = !variables?.item?._id || variables?.clone
      if (!isCreate) return
      reachGoalOnce('first_crm_item_created', {
        itemType: event?.status === 'draft' ? 'request' : 'event',
      })
      if (event?.status === 'draft') {
        reachGoalOnce('first_request_created', { eventId: event._id })
      } else {
        reachGoalOnce('first_event_created', {
          eventId: event?._id,
          status: event?.status,
        })
      }
    },
  })

  const { mutateAsync: deleteEvent } = useMutation({
    mutationFn: async (eventId) => {
      await apiJson(`/api/events/${eventId}`, {
        method: 'DELETE',
        body: JSON.stringify({}),
      })
      return eventId
    },
    onSuccess: async (eventId) => {
      deleteEventFromQueries(queryClient, eventId)
      await updateEventInClientRelations(queryClient, eventId)
    },
  })

  const { mutateAsync: updateEventStatus } = useMutation({
    ...optimisticEventOptions(queryClient),
    mutationFn: async ({ eventId, status }) => {
      const payload = await apiJson(`/api/events/${eventId}`, {
        method: 'PUT',
        body: JSON.stringify({ status }),
      })
      return payload?.data
    },
    onSuccess: async (event) => {
      setEventInQueries(queryClient, event)
      await updateEventInClientRelations(queryClient, event?._id, event)
    },
  })

  return useMemo(
    () => ({
      set: (item, clone) => saveEvent({ item, clone }),
      delete: (eventId) => deleteEvent(eventId),
      updateStatus: (eventId, status) => updateEventStatus({ eventId, status }),
    }),
    [deleteEvent, saveEvent, updateEventStatus]
  )
}
