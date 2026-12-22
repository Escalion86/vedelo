import { atom } from 'jotai'
import { atomFamily } from 'jotai-family'
import { apiJson } from '@helpers/apiClient'
import { queryClientAtom, queryValueAtom } from '../queryCollectionBridge'

// Сохранён старый интерфейс, но отдельного atomWithDefault с копией нет.
const eventFullAtomAsync = atomFamily((id) => {
  const cached = queryValueAtom(['event', id], null)
  return atom(
    (get) => {
      const value = get(cached)
      if (value || !id) return value
      const client = get(queryClientAtom)
      return client?.fetchQuery({ queryKey: ['event', id], queryFn: async ({ signal }) => {
        const payload = await apiJson(`/api/events/${encodeURIComponent(id)}`, { signal })
        if (!payload?.data?._id) throw new Error('Не удалось загрузить работу')
        return payload.data
      } }) ?? null
    },
    (get, set, value) => set(cached, value)
  )
})
export const eventFullSelectorAsync = eventFullAtomAsync
export default eventFullAtomAsync
