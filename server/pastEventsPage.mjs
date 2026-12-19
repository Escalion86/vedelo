import mongoose from 'mongoose'
import { buildPastCompletionQuery } from '../helpers/eventScopeQueries.mjs'

const { ObjectId } = mongoose.Types
export const PAST_EVENTS_PAGE_SIZE = 120

// Старый ISO-курсор ограничивал дату завершения. Сохраняем это ограничение
// и на следующих страницах, где границу уже задают дата сортировки и ID.
const parseBefore = (before, now) => {
  if (!before) return {}
  const [stamp, id, legacy] = before.split('|')
  const date = new Date(stamp)
  if (!Number.isFinite(date.getTime())) return {}
  if (id === undefined) return date < now ? { cutoff: date } : {}
  if (!ObjectId.isValid(id)) return {}
  const cutoff = new Date(legacy)
  return {
    cutoff: cutoff < now ? cutoff : null,
    match: {
      $or: [
        { sortDate: { $lt: date } },
        { sortDate: date, _id: { $lt: new ObjectId(id) } },
      ],
    },
  }
}

export async function loadPastEventsPage(
  Events,
  {
    tenantId,
    now = new Date(),
    filters = [],
    before,
    limit = PAST_EVENTS_PAGE_SIZE,
    countOnly = false,
  }
) {
  // aggregate не приводит строковый tenantId к ObjectId автоматически.
  const query = {
    tenantId: new ObjectId(String(tenantId)),
    ...buildPastCompletionQuery(now),
    ...(filters.length ? { $and: filters } : {}),
  }
  const meta = {
    scope: 'past',
    limit: countOnly ? 0 : limit,
    hasMore: false,
    nextBefore: null,
  }
  if (countOnly) {
    return {
      data: [],
      meta: { ...meta, totalCount: await Events.countDocuments(query) },
    }
  }

  const { cutoff, match } = parseBefore(before, now)
  const pageQuery = cutoff
    ? { ...query, ...buildPastCompletionQuery(cutoff) }
    : query
  // Сортируем только ключи. Полные документы читаем через find, чтобы
  // сохранить исключение служебных полей модели (select: false).
  const [totalCount, keys] = await Promise.all([
    Events.countDocuments(query),
    Events.aggregate([
      { $match: pageQuery },
      {
        $project: {
          sortDate: {
            $ifNull: [
              '$eventDate',
              '$dateEnd',
              '$requestCreatedAt',
              '$createdAt',
              new Date(0),
            ],
          },
        },
      },
      ...(match ? [{ $match: match }] : []),
      { $sort: { sortDate: -1, _id: -1 } },
      { $limit: limit + 1 },
    ]),
  ])
  const page = keys.slice(0, limit)
  const last = page.at(-1)
  const rows = page.length
    ? await Events.find({
        ...pageQuery,
        _id: { $in: page.map(({ _id }) => _id) },
      }).lean()
    : []
  const byId = new Map(rows.map((row) => [String(row._id), row]))
  return {
    data: page.map(({ _id }) => byId.get(String(_id))).filter(Boolean),
    meta: {
      ...meta,
      totalCount,
      hasMore: keys.length > limit,
      nextBefore: last
        ? [last.sortDate.toISOString(), last._id, cutoff?.toISOString()]
            .filter(Boolean)
            .join('|')
        : null,
    },
  }
}
