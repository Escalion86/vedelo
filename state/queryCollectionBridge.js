import { atom } from 'jotai'
import { QueryObserver } from '@tanstack/react-query'

// Jotai хранит только подключение и номер ревизии, никогда серверные строки.
export const queryClientAtom = atom(null)
const revisionAtom = atom(0)
const emptyList = Object.freeze([])
const emptyObject = Object.freeze({})
const bindings = new WeakMap()

export const bindQueryStore = (store, client) => {
  bindings.get(store)?.()
  client.setQueryDefaults(['localChanges'], { gcTime: Infinity })
  store.set(queryClientAtom, client)
  const unsubscribe = client.getQueryCache().subscribe((event) => {
    const name = event.query.queryKey[0]
    if (event.type === 'updated' && Array.isArray(rowsOf(name, event.query.state.data)) &&
        JSON.stringify(event.query.queryKey) === JSON.stringify(fullKey(name))) {
      client.removeQueries({ queryKey: ['compat', name], exact: true })
    }
    if (event.type === 'updated' || event.type === 'removed' || event.type === 'added') {
      store.set(revisionAtom, (n) => n + 1)
    }
  })
  bindings.set(store, unsubscribe)
  return unsubscribe
}

const fullKey = (name) => name === 'events'
  ? ['events', { scope: 'all' }]
  : name === 'transactions' ? ['transactions', { scope: 'list' }] : [name, {}]
const rowsOf = (name, value) => name === 'events' ? value?.data : value
const singular = { events: 'event', clients: 'client', services: 'service', users: 'user', tariffs: 'tariff', serviceGroups: 'serviceGroup' }

// Отдельный Query содержит только неподтверждённые правки услуг, не каталог.
// Жизненный цикл и изоляция совпадают с QueryClient кабинета (включая clear()).
const overlayRows = (client, name, rows) => {
  const changes = client.getQueryData(['localChanges', name])
  if (!changes?.length) return rows
  const pending = new Map(changes.map(change => [change.id, change]))
  const result = []
  for (const row of rows) {
    const id = String(row._id)
    const change = pending.get(id)
    if (!change) result.push(row)
    else if (change.row) result.push(change.row)
    pending.delete(id)
  }
  for (const change of pending.values()) if (change.row) result.push(change.row)
  return result
}

const readCollection = (client, name) => {
  if (!client) return emptyList
  const complete = rowsOf(name, client.getQueryData(fullKey(name)))
  if (Array.isArray(complete)) return overlayRows(client, name, complete)
  // Только прочитанные строки для старых карточек. Этот union не initialData
  // полного GET: отсутствие полного списка остаётся undefined в Query.
  const result = new Map()
  const updatedAt = new Map()
  for (const query of client.getQueryCache().getAll()) {
    const [root] = query.queryKey
    const value = query.state.data
    let rows
    if (root === name) rows = rowsOf(name, value)
    else if (root === 'compat' && query.queryKey[1] === name) rows = value
    else if (root === 'clientRelations' || root === 'statistics') rows = value?.[name]
    else if (root === singular[name] && value?._id) rows = [value]
    if (Array.isArray(rows)) for (const row of rows) if (row?._id) {
      const id = String(row._id)
      if (!updatedAt.has(id) || query.state.dataUpdatedAt >= updatedAt.get(id)) {
        result.set(id, row)
        updatedAt.set(id, query.state.dataUpdatedAt)
      }
    }
  }
  return overlayRows(client, name, result.size ? [...result.values()] : emptyList)
}

// Для коллекций, которые читаются только через Jotai, подписка тоже должна
// удерживать Query от GC. disabled-наблюдатель не выполняет запросы и не
// меняет staleTime; явные removeQueries/clear по-прежнему удаляют данные.
const retainedQueryAtom = (client, queryKey) => {
  const mounted = atom(null)
  mounted.onMount = () => {
    const cache = client.getQueryCache()
    let observed, unsubscribe
    const attach = () => {
      const query = cache.find({ queryKey, exact: true })
      if (query === observed) return
      unsubscribe?.()
      observed = query
      unsubscribe = query
        ? new QueryObserver(client, { queryKey, enabled: false }).subscribe(() => {})
        : undefined
    }
    const off = cache.subscribe(event => {
      if (event.type === 'added' || event.type === 'removed') attach()
    })
    attach()
    return () => { off(); unsubscribe?.() }
  }
  return mounted
}

const retainQuery = (key) => {
  const subscriptions = new WeakMap()
  return (get, client) => {
    if (!client) return
    if (!subscriptions.has(client)) subscriptions.set(client, retainedQueryAtom(client, key))
    get(subscriptions.get(client))
  }
}

export const collectionAtom = (name, { retainWhileMounted = false } = {}) => {
  const snapshots = new WeakMap()
  const retain = retainWhileMounted ? retainQuery(fullKey(name)) : null
  return atom(
    (get) => {
      get(revisionAtom)
      const client = get(queryClientAtom)
      retain?.(get, client)
      const rows = readCollection(client, name)
      if (!client) return rows
      const previous = snapshots.get(client)
      if (previous && previous.length === rows.length && previous.every((row, i) => row === rows[i])) return previous
      snapshots.set(client, rows)
      return rows
    },
    (get, set, update) => {
      const client = get(queryClientAtom)
      if (!client) return
      const previous = readCollection(client, name)
      const next = typeof update === 'function' ? update(previous) : update
      if (!Array.isArray(next)) return
      const byId = new Map(next.map(row => [String(row?._id), row]))
      const previousIds = new Set(previous.map(row => String(row?._id)))
      if (name === 'services') {
        const key = ['localChanges', name]
        const changes = new Map((client.getQueryData(key) ?? []).map(change => [change.id, change]))
        for (const row of next) {
          const id = String(row._id)
          if (row._localOnly) changes.set(id, { id, row })
          else changes.delete(id) // Явное подтверждение записи, не ответ GET.
        }
        for (const id of previousIds) if (!byId.has(id)) changes.set(id, { id, row: null })
        if (changes.size) client.setQueryData(key, [...changes.values()])
        else client.removeQueries({ queryKey: key, exact: true })
        // Серверный снимок остаётся серверным. Локальная правка накладывается
        // при чтении; запоздалый GET не отменяет её и не скрывает соседей.
        const confirmed = next.filter(row => !row._localOnly)
        for (const [queryKey, rows] of client.getQueriesData({ queryKey: ['services'] })) {
          if (!Array.isArray(rows)) continue
          const merged = rows.map(row => confirmed.find(item => String(item._id) === String(row._id)) ?? row)
          for (const row of confirmed) if (!merged.some(item => String(item._id) === String(row._id))) merged.push(row)
          client.setQueryData(queryKey, merged)
        }
        if (!client.getQueryData(fullKey(name))) client.setQueryData(['compat', name], confirmed)
        set(revisionAtom, n => n + 1)
        return
      }
      const patchRows = (rows) => rows.filter(row => !previousIds.has(String(row?._id)) || byId.has(String(row?._id)))
        .map(row => byId.get(String(row?._id)) ?? row)
      let completeFound = false
      for (const query of client.getQueryCache().getAll()) {
        const [root] = query.queryKey
        const value = query.state.data
        if (root === name && Array.isArray(rowsOf(name, value))) {
          const isComplete = JSON.stringify(query.queryKey) === JSON.stringify(fullKey(name))
          completeFound ||= isComplete
          const rows = isComplete ? next : patchRows(rowsOf(name, value))
          client.setQueryData(query.queryKey, name === 'events' ? { ...value, data: rows } : rows)
        } else if ((root === 'clientRelations' || root === 'statistics') && Array.isArray(value?.[name])) {
          client.setQueryData(query.queryKey, { ...value, [name]: patchRows(value[name]) })
        } else if (root === singular[name] && value?._id && byId.has(String(value._id))) {
          client.setQueryData(query.queryKey, byId.get(String(value._id)))
        } else if (root === singular[name] && value?._id && previousIds.has(String(value._id))) {
          client.removeQueries({ queryKey: query.queryKey, exact: true })
        }
      }
      // Отдельный неполный Query только для legacy-записи до первой загрузки.
      // После получения полной коллекции он не читается и не затеняет [].
      if (!completeFound) client.setQueryData(['compat', name], next)
      void client.invalidateQueries({ queryKey: ['statistics'] })
      set(revisionAtom, n => n + 1)
    }
  )
}

export const queryValueAtom = (key, fallback = emptyObject, { retainWhileMounted = false } = {}) => {
  const retain = retainWhileMounted ? retainQuery(key) : null
  return atom(
    (get) => {
      get(revisionAtom)
      const client = get(queryClientAtom)
      retain?.(get, client)
      return client?.getQueryData(key) ?? fallback
    },
    (get, set, update) => {
      const client = get(queryClientAtom)
      if (!client) return
      client.setQueryData(key, previous => typeof update === 'function' ? update(previous ?? fallback) : update)
      set(revisionAtom, n => n + 1)
    }
  )
}
