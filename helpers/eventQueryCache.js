// Единые правила записи работ во все уже загруженные области Query.
export const eventInScope = (event, params = {}, now = Date.now()) => {
  if (params.tenant && event.tenantId && String(params.tenant) !== String(event.tenantId)) return false
  if (params.scope === 'drafts' && event.status !== 'draft') return false
  const end = event.dateEnd || event.eventDate
  const past = end ? new Date(end).getTime() < now : event.status === 'canceled'
  if (params.scope === 'past' && !past) return false
  if (params.scope === 'upcoming' && past) return false
  if (params.dateFrom && (!event.eventDate || new Date(event.eventDate) < new Date(params.dateFrom))) return false
  if (params.dateTo && (!event.eventDate || new Date(event.eventDate) >= new Date(params.dateTo))) return false
  return true
}

export const writeEventQueries = (client, event) => {
  if (!event?._id) return
  client.setQueryData(['event', event._id], event)
  for (const [key, value] of client.getQueriesData({ queryKey: ['events'] })) {
    if (!Array.isArray(value?.data)) continue
    if (key[1]?.tenant && event.tenantId && String(key[1].tenant) !== String(event.tenantId)) continue
    const index = value.data.findIndex(row => row._id === event._id)
    const data = value.data.filter(row => row._id !== event._id)
    if (eventInScope(event, key[1])) data.splice(index < 0 ? 0 : index, 0, event)
    client.setQueryData(key, { ...value, data })
  }
}

// onMutate исполняется и для приостановленной scope-мутации. Журнал на запись,
// а не снимок всех списков: отказ соседа не возвращает чужую отклонённую правку.
const journals = new WeakMap()
const project = (client, journal) => {
  const current = journal.operations.reduce((row, pending) => ({ ...row, ...pending }), journal.base)
  if (journal.committed) {
    writeEventQueries(client, current)
    return
  }
  // Восстанавливаем только эту строку, её прежнее место и принадлежность.
  // Не превращаем краткую строку списка в загруженную полную карточку.
  if (journal.detail !== undefined) client.setQueryData(['event', current._id], current)
  else client.removeQueries({ queryKey: ['event', current._id], exact: true })
  for (const { key, index } of journal.positions) {
    const value = client.getQueryData(key)
    if (!Array.isArray(value?.data)) continue
    const data = value.data.filter(row => row._id !== current._id)
    const pending = journal.operations.length > 0
    const belongs = pending ? eventInScope(current, key[1]) : index >= 0
    // Во время правки можно показать переход в другую полную область, но
    // неизвестную строку в усечённый список добавлять нельзя.
    if (belongs && (index >= 0 || (pending && !value.meta?.hasMore))) {
      data.splice(index < 0 ? 0 : index, 0, current)
    }
    client.setQueryData(key, { ...value, data })
  }
}
const finish = (client, context, saved) => {
  if (!context) return
  const { journal, operation, id, registry } = context
  if (saved?._id) {
    journal.base = saved
    journal.committed = true
  }
  journal.operations = journal.operations.filter(row => row !== operation)
  project(client, journal)
  if (!journal.operations.length) registry.delete(id)
}

export const optimisticEventOptions = (client) => ({
  scope: { id: 'cabinet-event-writes' },
  onMutate: async (variables) => {
    const item = variables.item || (variables.eventId ? { _id: variables.eventId, status: variables.status } : null)
    if (!item?._id || variables.clone) return null
    await client.cancelQueries({ queryKey: ['events'] })
    await client.cancelQueries({ queryKey: ['event', item._id] })
    const lists = client.getQueriesData({ queryKey: ['events'] })
    const previous = client.getQueryData(['event', item._id]) || lists.flatMap(([, value]) => value?.data || []).find(row => row._id === item._id)
    if (!previous) return null
    let registry = journals.get(client)
    if (!registry) journals.set(client, registry = new Map())
    let journal = registry.get(item._id)
    if (!journal) registry.set(item._id, journal = {
      base: previous,
      detail: client.getQueryData(['event', item._id]),
      positions: lists.filter(([, value]) => Array.isArray(value?.data)).map(([key, value]) => ({
        key, index: value.data.findIndex(row => row._id === item._id),
      })),
      operations: [],
    })
    const operation = { ...item }
    journal.operations.push(operation)
    project(client, journal)
    return { journal, operation, id: item._id, registry }
  },
  onSettled: (saved, error, variables, context) => {
    finish(client, context, error ? undefined : saved)
    // Ответ записи уже содержит актуальную работу. Не перечитываем все области
    // после каждого PUT; при неопределённом исходе помечаем их для явного повтора.
    if (error) void client.invalidateQueries({ queryKey: ['events'], refetchType: 'none' })
    void client.invalidateQueries({ queryKey: ['statistics'] })
  },
})
