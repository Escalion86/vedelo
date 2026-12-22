'use client'

import { createStore, Provider } from 'jotai'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { bindQueryStore } from '@state/queryCollectionBridge'
import { activateStore } from '@state/store'
import { hydrateCabinetQueries } from '@helpers/hydrateCabinetQueries'
import { ledgerQueryOptions } from '@helpers/ledgerQueryOptions'
import { queryKeys } from '@helpers/queryKeys'

let active
const pagesByClient = new WeakMap()
export const cabinetOwnerKey = (user) => JSON.stringify([
  user?.tenantId || user?._id || null,
  user?._id || null,
  Boolean(user?.impersonation?.active),
  user?.impersonation?.originalUserId || null,
  user?.role || null,
])

const createState = (owner, props) => {
  const queryClient = new QueryClient({ defaultOptions: {
    queries: { staleTime: 30000, gcTime: 300000, refetchOnWindowFocus: false, retry: 1 },
    mutations: { retry: 0 },
  } })
  const store = createStore()
  bindQueryStore(store, queryClient)
  hydrateCabinetQueries(queryClient, props)
  pagesByClient.set(queryClient, props.page)
  return { owner, queryClient, store }
}

const OwnerState = ({ owner, initial, children }) => {
  const [state] = useState(() => {
    // На сервере ни пользовательский кэш, ни атомы не разделяются запросами.
    if (typeof window === 'undefined') return createState(owner, initial)
    if (!active || active.owner !== owner) {
      const previous = active
      active = createState(owner, initial)
      active.previous = previous?.queryClient
    }
    activateStore(active.store)
    return active
  })
  useEffect(() => {
    // Старый кэш уже недоступен новому Provider на первом рендере.
    // Очищаем после commit, не вызывая обновление старого дерева в render.
    if (state.previous) {
      void state.previous.cancelQueries()
      state.previous.clear()
    }
  }, [state])
  useEffect(() => {
    const client = state.queryClient
    const previousPage = pagesByClient.get(client)
    pagesByClient.set(client, initial.page)
    if (!previousPage || previousPage === initial.page || initial.page !== 'transactions') return
    if (client.getQueryData(queryKeys.transactionsList) === undefined) return
    // Полный SSR без версии не перетирает GET. При настоящем переходе
    // подтверждаем актуальность отдельно, в том числе успешно пустого журнала.
    // Без refetch активных наблюдателей: далее один общий fetchQuery.
    void client.invalidateQueries({ queryKey: queryKeys.transactionsList, exact: true, refetchType: 'none' })
    void client.fetchQuery({ ...ledgerQueryOptions(client), staleTime: 0 }).catch(() => {
      // Query сохраняет ошибку и прежние данные для штатного повтора экрана.
    })
  }, [initial.page, state])
  return <QueryClientProvider client={state.queryClient}>
    <Provider store={state.store}>{children}</Provider>
  </QueryClientProvider>
}

export default function CabinetStateBoundary({ initial, children }) {
  const owner = cabinetOwnerKey(initial.loggedUser)
  return <OwnerState key={owner} owner={owner} initial={initial}>{children}</OwnerState>
}
