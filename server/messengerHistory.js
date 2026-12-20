// Выборка с конца, показ от старых к новым. Стабильный порядок даже внутри одной секунды.
export function parseBefore(value) {
  if (value === null || value === undefined) return null
  const match = /^(null|\d{1,15}):([a-f0-9]{24})$/.exec(value)
  if (!match)
    throw Object.assign(new Error('Некорректная позиция истории'), {
      status: 400,
      code: 'bad_cursor',
    })
  return {
    sentAt: match[1] === 'null' ? null : new Date(Number(match[1])),
    _id: match[2],
  }
}
export async function historyPage(Messages, scope, limit, before = null) {
  const filter = { ...scope }
  if (before)
    filter.$or = [
      { sentAt: before.sentAt, _id: { $lt: before._id } },
      ...(before.sentAt
        ? [{ sentAt: { $lt: before.sentAt } }, { sentAt: null }]
        : []),
    ]
  const rows = await Messages.find(filter)
    .select('-raw -attachments.raw')
    .sort({ sentAt: -1, _id: -1 })
    .limit(limit + 1)
    .lean()
  const more = rows.length > limit
  if (more) rows.pop()
  const first = rows.at(-1)
  return {
    messages: rows.reverse(),
    before: more
      ? `${first.sentAt == null ? 'null' : new Date(first.sentAt).getTime()}:${first._id}`
      : null,
  }
}
