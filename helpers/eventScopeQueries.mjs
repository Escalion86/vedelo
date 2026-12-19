// В MongoDB равенство null охватывает и записи без поля.
// Статус определяет раздел только при отсутствии обеих дат работы.
const completionQuery = (dateFilter, withoutDateStatus) => ({
  $or: [
    { dateEnd: dateFilter },
    { dateEnd: null, eventDate: dateFilter },
    { dateEnd: null, eventDate: null, status: withoutDateStatus },
  ],
})

export const buildPastCompletionQuery = (now) =>
  completionQuery({ $lt: now }, 'canceled')

export const buildUpcomingCompletionQuery = (now) =>
  completionQuery({ $gte: now }, { $ne: 'canceled' })
