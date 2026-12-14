'use client'

import { useAtomValue } from 'jotai'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { additionalEventsOverdueCountAtom } from '@state/selectors/additionalEventsOverdueCountAtom'
import { apiJson } from './apiClient'
import { queryKeys } from './queryKeys'

const endpoint = '/api/personal-items'

const checkOwner = (item, [, tenant, owner]) => {
  if (item?.tenantId !== tenant || item?.ownerUserId !== owner) {
    throw Object.assign(new Error('Сессия изменилась'), { status: 401 })
  }
}

const usePersonalKey = () => {
  const user = useAtomValue(loggedUserAtom)
  return queryKeys.personalItems(user?.tenantId || user?._id, user?._id)
}

export const usePersonalItems = (enabled = true) => {
  const queryKey = usePersonalKey()
  return useQuery({
    queryKey,
    enabled: enabled && Boolean(queryKey[2]),
    queryFn: async ({ signal }) => {
      const result = await apiJson(endpoint, { signal, cache: 'no-store' })
      if (!Array.isArray(result?.data)) throw new Error('Не удалось получить задачи и события без привязки')
      result.data.forEach((item) => checkOwner(item, queryKey))
      return result.data
    },
    retry: 1,
    staleTime: 15000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
    refetchInterval: 60000,
  })
}

export const useOverdueTaskCount = (enabled) => {
  const linked = useAtomValue(additionalEventsOverdueCountAtom)
  const { data, dataUpdatedAt } = usePersonalItems(enabled)
  const overdue = data?.filter((item) =>
    item.status === 'open' && Date.parse(item.startAt ?? item.remindAt) < dataUpdatedAt
  )
  return linked + (overdue?.length ?? 0)
}

export const personalError = (error) => {
  if (error?.status === 401) return 'Сессия изменилась. Войдите в кабинет заново.'
  if (error?.payload?.data?.deletedAt) return 'Запись уже удалена. Чтобы создать новую, откройте форму заново.'
  if (error?.status === 409) return 'Запись уже изменилась. Откройте её заново и проверьте данные.'
  if (error?.status === 404) return 'Запись или выбранный клиент больше недоступны.'
  if (error?.status === 400 && typeof error.payload?.error === 'string') return error.payload.error
  return 'Не удалось сохранить изменения. Проверьте соединение и повторите попытку.'
}

export const usePersonalMutation = () => {
  const queryKey = usePersonalKey()
  const client = useQueryClient()
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({ item, fields, remove }) => {
      const method = remove ? 'DELETE' : item ? 'PUT' : 'POST'
      const url = item ? endpoint + '/' + encodeURIComponent(item._id) : endpoint
      const result = await apiJson(url, {
        method,
        body: JSON.stringify(item ? { ...fields, syncVersion: item.syncVersion } : fields),
      })
      if (!result?.data?._id) throw new Error('Сохранение не подтверждено')
      checkOwner(result.data, queryKey)
      return result.data
    },
    onSuccess: async (saved) => {
      await client.cancelQueries({ queryKey })
      client.setQueryData(queryKey, (previous) => {
        if (!previous) return undefined
        const rows = previous.filter((item) => item._id !== saved._id)
        return saved.deletedAt ? rows : [...rows, saved]
      })
      void client.invalidateQueries({ queryKey })
    },
    onError: (error) => {
      if ([404, 409].includes(error.status)) void client.invalidateQueries({ queryKey })
    },
  })
}
