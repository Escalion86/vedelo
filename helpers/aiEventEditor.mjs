const same = (left, right) => JSON.stringify(left) === JSON.stringify(right)

// Только сравнение для меток формы: defaults редактора не считаем правкой.
export const additionalEventReviewKey = (item) => {
  const isEvent = item.kind === 'event'
  const done = !isEvent && Boolean(item.done)
  const duration = item.googleDurationMinutes ?? 30
  const start = Date.parse(item.date)
  const end = isEvent && Number.isFinite(start)
    ? item.dateEnd || new Date(start + duration * 60000).toISOString()
    : null
  return JSON.stringify([
    isEvent ? 'event' : 'task', item.title || '', item.description || '',
    item.date || null, end, done, done ? item.doneAt ?? null : null,
    item.googleSyncMode || 'event', duration,
  ])
}

export function aiEventEditorOptions(plan, event) {
  if (!plan?.planId || String(plan.eventId) !== String(event?._id))
    throw new Error('Не удалось открыть запись для проверки изменений')
  const originals = [...(event.additionalEvents || [])]
  const aiAdditionalEventIndexes = (plan.eventPatch?.additionalEvents || []).flatMap((item, index) => {
    const match = originals.findIndex(old => item._id
      ? String(old._id) === String(item._id)
      : !old._id && additionalEventReviewKey(old) === additionalEventReviewKey(item))
    const original = match < 0 ? null : originals.splice(match, 1)[0]
    return original && additionalEventReviewKey(original) === additionalEventReviewKey(item) ? [] : [index]
  })
  return {
    initialEvent: { ...event, ...(plan.eventPatch || {}) },
    originalEventDates: { eventDate: event.eventDate, dateEnd: event.dateEnd },
    // Полный список плана не означает, что ИИ менял каждую строку.
    aiAdditionalEventIndexes,
    aiFilledFields: [
      ...Object.keys(plan.eventPatch || {}),
      ...(plan.clientPatch ? ['clientId'] : []),
    ],
    aiPlan: plan,
  }
}

// Only manual corrections relative to the AI preview. Never send the stale full
// event after applying a resumable plan (which can also change tasks/payments).
export function manualAiEventChanges(baseline, current) {
  return Object.fromEntries(Object.entries(current).filter(([key, value]) =>
    key !== '_id' && !same(value, baseline[key])))
}

export async function saveAiEventReview({ plan, state, baseline, current, setEvent, request, refresh, onProgress }) {
  state.manualChanges ??= manualAiEventChanges(baseline, current)
  try {
    const applied = await request('/api/events/ai-edit', {
      method: 'POST', body: JSON.stringify({ mode: 'apply', planId: plan.planId }),
    })
    if (Array.isArray(applied.completed)) onProgress?.(applied.completed)
    if (applied.conflict || !applied.done)
      throw new Error(applied.error || 'Не все изменения сохранены. Проверьте данные и повторите сохранение.')
    if (Object.keys(state.manualChanges).length) {
      const saved = await setEvent({ ...state.manualChanges, _id: plan.eventId }, false)
      if (!saved?._id) throw new Error('Не удалось подтвердить сохранение ручных правок. Повторите сохранение для сверки.')
      return saved
    }
    const result = await request(`/api/events/${plan.eventId}`, { cache: 'no-store' })
    if (!result.data?._id) throw new Error('Не удалось перечитать сохранённую запись. Повторите сохранение для сверки.')
    return result.data
  } finally {
    await refresh()
  }
}
