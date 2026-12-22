// Частичный журнал работы не получает платежи соседних работ.
export const writeTransactionQueries = (client, transaction) => {
  if (!transaction?._id) return
  for (const [key, rows] of client.getQueriesData({ queryKey: ['transactions'] })) {
    if (!Array.isArray(rows)) continue
    const rest = rows.filter(row => row._id !== transaction._id)
    const params = key[1]
    const user = client.getQueryData(['loggedUser'])
    const ownerMatches = !params?.owner || !user?._id || String(params.owner) === String(user._id)
    const tenantMatches = !params?.tenant || String(params.tenant) === String(transaction.tenantId)
    // Полный журнал agenda принадлежит ровно одному кабинету. Не переносим
    // платежи в сохранённый чужой ключ, даже если его строки ещё в кэше.
    if (!tenantMatches || !ownerMatches) continue
    const full = params?.scope === 'list' || params?.scope === 'agenda'
    const belongs = key[1] === 'event' && (
      transaction.eventId === key[2] || transaction.allocations?.some(row => row.eventId === key[2])
    )
    const alreadyPresent = rows.some(row => row._id === transaction._id)
    client.setQueryData(key, full || belongs || (key[1] !== 'event' && alreadyPresent) ? [...rest, transaction] : rest)
  }
}
