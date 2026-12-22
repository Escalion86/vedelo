// Допуск проверяется заново перед полным журналом, а не берётся из SSR/кэша.
export const loadExportSnapshot = async ({ read, tenant, signal }) => {
  const statistics = await read('/api/statistics', { cache: 'no-store', signal })
  const data = statistics?.data
  if (statistics?.success !== true || !['events', 'clients', 'services', 'transactions'].every(name => Array.isArray(data?.[name]))) {
    throw new Error('Не удалось подтвердить доступ и полноту экспорта')
  }
  if (data.filters && (data.filters.year || data.filters.town || data.filters.status !== 'all')) throw new Error('Неполная статистика')
  const ledger = await read('/api/transactions', { cache: 'no-store', signal })
  if (ledger?.success !== true || !Array.isArray(ledger.data) || ledger.meta?.hasMore || ledger.meta?.complete === false) throw new Error('Не удалось получить полный журнал')
  const rows = { ...data, transactions: ledger.data }
  for (const name of ['events', 'clients', 'services', 'transactions']) {
    const ids = new Set()
    for (const row of rows[name]) {
      if (!row?._id || ids.has(String(row._id)) || String(row.tenantId) !== String(tenant)) throw new Error('Данные другого кабинета или неполный ответ')
      ids.add(String(row._id))
    }
  }
  if (signal?.aborted) throw new Error('Загрузка отменена')
  return rows
}
