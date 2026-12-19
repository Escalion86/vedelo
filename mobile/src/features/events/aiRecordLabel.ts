export function aiDateTime(value?: string | null) {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toLocaleString('ru-RU', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  })
}

export function aiRecordLabel(record: {
  title: string; client?: string; date?: string | null; localDateLabel?: string | null
}) {
  return [record.title, record.client, record.localDateLabel || aiDateTime(record.date)].filter(Boolean).join(' · ')
}
