import test from 'node:test'
import assert from 'node:assert/strict'
import {
  buildPastCompletionQuery,
  buildUpcomingCompletionQuery,
} from './eventScopeQueries.mjs'

const now = new Date('2026-07-05T10:00:00.000Z')

test('отмена без дат исключена из предстоящих, будущие отмены доступны', () => {
  assert.deepEqual(buildUpcomingCompletionQuery(now), {
    $or: [
      { dateEnd: { $gte: now } },
      { dateEnd: null, eventDate: { $gte: now } },
      { dateEnd: null, eventDate: null, status: { $ne: 'canceled' } },
    ],
  })
})

test('из работ без даты только отменённые попадают в прошедшие', () => {
  assert.deepEqual(buildPastCompletionQuery(now), {
    $or: [
      { dateEnd: { $lt: now } },
      { dateEnd: null, eventDate: { $lt: now } },
      { dateEnd: null, eventDate: null, status: 'canceled' },
    ],
  })
})
