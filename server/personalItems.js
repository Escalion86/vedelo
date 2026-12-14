// This allowlist is shared by the web API and Android sync. Delivery state
// and mutation receipts must never reach either client.
export const personalItemDto = (item) => {
  const { _id, tenantId, ownerUserId, requestId, kind, syncVersion, updatedAt, deletedAt } = item
  const identity = { _id, tenantId, ownerUserId, requestId, kind, syncVersion, updatedAt, deletedAt }
  if (deletedAt) return identity
  return {
    ...identity,
    title: item.title,
    description: item.description,
    clientId: item.clientId,
    startAt: item.startAt,
    endAt: item.endAt,
    timeZone: item.timeZone,
    remindAt: item.remindAt,
    status: item.status,
    completedAt: item.completedAt,
    createdAt: item.createdAt,
  }
}

export class PersonalItemInputError extends Error {}

const dateOrNull = (value) => {
  if (value === null) return null
  // Require an explicit offset so the server's own time zone is irrelevant.
  if (
    typeof value === 'string' &&
    /^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)
  ) {
    const date = new Date(value)
    const day = value.slice(0, 10)
    if (Number.isFinite(date.getTime()) && new Date(day).toISOString().startsWith(day)) {
      return date
    }
  }
  throw new PersonalItemInputError('Укажите корректные дату и время.')
}

const isTimeZone = (value) => {
  if (typeof value !== 'string' || !value || value.length > 100 || /^[+-]/.test(value)) {
    return false
  }
  try {
    return Boolean(new Intl.DateTimeFormat('ru', { timeZone: value }))
  } catch {
    return false
  }
}

export const personalItemFields = (input, previous = {}) => {
  const {
    kind = previous.kind ?? 'task',
    title = previous.title,
    description = previous.description ?? '',
    status = previous.status ?? 'open',
    timeZone = previous.timeZone ?? 'UTC',
    clientId = previous.clientId?.toString() ?? null,
  } = input
  if (!['task', 'event'].includes(kind) || !['open', 'completed'].includes(status))
    throw new PersonalItemInputError('Проверьте тип и статус записи.')
  if (typeof title !== 'string' || !title.trim() || title.trim().length > 200)
    throw new PersonalItemInputError('Укажите название до 200 символов.')
  if (typeof description !== 'string' || description.length > 5000)
    throw new PersonalItemInputError('Описание может содержать до 5000 символов.')
  if (clientId !== null && (typeof clientId !== 'string' || !/^[a-f\d]{24}$/i.test(clientId)))
    throw new PersonalItemInputError('Проверьте выбранного клиента.')
  if (!isTimeZone(timeZone)) throw new PersonalItemInputError('Проверьте часовой пояс.')

  const date = (field) =>
    Object.hasOwn(input, field) ? dateOrNull(input[field]) : previous[field] ?? null
  const startAt = date('startAt')
  const endAt = date('endAt')
  if (kind === 'event' && !startAt)
    throw new PersonalItemInputError('Укажите начало события.')
  if (endAt && (kind !== 'event' || endAt <= startAt))
    throw new PersonalItemInputError('Окончание события должно быть позже начала.')

  return {
    kind,
    title: title.trim(),
    description: description.trim(),
    clientId: clientId?.toLowerCase() ?? null,
    status,
    startAt,
    endAt,
    timeZone,
    remindAt: date('remindAt'),
  }
}
