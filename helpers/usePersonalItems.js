'use client'

import { useEffect, useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { needsDepositCheck, overdueTaskCount } from './agendaDue.mjs'
import { useEventsQuery } from './useEventsQuery'
import { useTransactionsQuery } from './useTransactionsQuery'
import { apiJson } from './apiClient'
import { queryKeys } from './queryKeys'
import { statisticsOptions } from './useStatisticsQuery'
import { ledgerQueryOptions } from './ledgerQueryOptions'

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

// При переходе между разделами SSR может заполнить ключи all лишь частью записей.
// Отдельный ключ защищает полную выборку, общий префикс сохраняет обновления после мутаций.
const useAgendaOptions = (key, enabled) => {
  const [, tenant, owner] = usePersonalKey()
  const client = useQueryClient()
  return useMemo(() => {
    // Сохранение работы обновляет сразу несколько списков по префиксу ['events'].
    const belongs = row => !row.tenantId || String(row.tenantId) === String(tenant)
    return {
      queryKey: key({ scope: 'agenda', tenant, owner }),
      queryFn: async ({ signal }) => {
        // На странице статистики её полный ответ уже нужен основному экрану.
        // Для счётчика используем те же работы и их платежи, но не выдаём
        // статистический набор операций за полный журнал экспорта.
        if (typeof window !== 'undefined' && window.location.pathname === '/cabinet/statistics') {
          const stats = await client.fetchQuery({ ...statisticsOptions, staleTime: 60_000 })
          return key === queryKeys.events ? { data: stats.events, meta: {} } : stats.transactions
        }
        if (key === queryKeys.transactions) {
          // fetchQuery дедуплицирует одновременно смонтированный список и меню.
          // Успешный пустой журнал также полный; его не нужно читать повторно.
          return client.fetchQuery({
            ...ledgerQueryOptions(client),
            staleTime: 60_000,
          })
        }
        const payload = await apiJson('/api/events', { signal })
        if (payload?.success === false || !Array.isArray(payload?.data)) throw new Error('Не удалось получить работы')
        return payload
      },
      enabled: enabled && Boolean(tenant && owner),
      staleTime: 60_000,
      refetchOnWindowFocus: true,
      refetchOnReconnect: true,
      select: key === queryKeys.events
        ? payload => ({ ...payload, data: payload.data.filter(belongs) })
        : rows => rows.filter(belongs),
    }
  }, [key, tenant, owner, enabled, client])
}

export const useAgendaEvents = (enabled = true) =>
  useEventsQuery(useAgendaOptions(queryKeys.events, enabled))

export const useAgendaTransactions = (enabled = true) =>
  useTransactionsQuery(undefined, useAgendaOptions(queryKeys.transactions, enabled))

export const useAgendaNow = (enabled = true) => {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    if (!enabled) return
    let timer
    const tick = () => {
      clearTimeout(timer)
      setNow(new Date())
      // Пересчитываем просрочку одновременно на экране и в меню при смене минуты.
      timer = setTimeout(tick, 60_001 - Date.now() % 60_000)
    }
    tick()
    window.addEventListener('focus', tick)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('focus', tick)
    }
  }, [enabled])
  return now
}

const empty = []
export const useOverdueTaskCount = (enabled = true) => {
  const now = useAgendaNow(enabled)
  const { data: personal = empty } = usePersonalItems(enabled)
  const { data: payload } = useAgendaEvents(enabled)
  const events = payload?.data ?? empty
  const checkDeposits = useMemo(() => enabled && needsDepositCheck(events, now), [enabled, events, now])
  const operations = useAgendaTransactions(checkDeposits)
  const transactions = checkDeposits && operations.isSuccess ? operations.data : null
  return useMemo(
    () => enabled ? overdueTaskCount(personal, events, transactions, now) : 0,
    [enabled, personal, events, transactions, now]
  )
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
