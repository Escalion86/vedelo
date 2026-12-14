import test from 'node:test'
import assert from 'node:assert/strict'
import { getPendingAttentionCount } from './upcomingEventsOverview.js'
import { getAdditionalEventsDisplayGroups } from './additionalEvents.js'
import {
  movePersonalItem, personalAttentionRows, personalCalendarItems, reminderMode,
  resolveReminder, taskRows,
} from './personalItems.mjs'

const when = (day, hour = 12) => new Date(2026, 11, day, hour).toISOString()
const now = new Date(when(14))
const event = {
  _id: 'same', kind: 'event', startAt: when(15), endAt: when(15, 14),
  remindAt: when(15, 11), title: 'Встреча', status: 'open',
}

test('В общем списке личные записи и задачи мероприятия с тем же ID не заменяют друг друга', () => {
  const personal = [event, { _id: 'unplanned' }, { ...event, deletedAt: when(13) }]
  const events = [
    { _id: 'linked', additionalEvents: [{ _id: 'same', date: when(15) }] },
    { _id: 'closed', status: 'closed', additionalEvents: [{}, { done: true }] },
  ]
  const all = taskRows(personal, events, 'all')
  assert.equal(new Set(all.map(({ key }) => key)).size, 4)
  assert.equal(taskRows(personal, events, 'personal').length, 2)
  assert.equal(taskRows(personal, events, 'linked').length, 2)
  const groups = getAdditionalEventsDisplayGroups(all, now)
  assert.deepEqual(groups.map(({ key, items }) => [key, items.length]),
    [['tomorrow', 2], ['withoutDate', 1], ['completed', 1]])
})

test('Во «Важном» учитываются срок или отдельное напоминание и выполненные сегодня', () => {
  const rows = personalAttentionRows([
    event, { startAt: when(14, 14) }, { remindAt: when(13) }, { startAt: when(24) },
    { status: 'completed', completedAt: when(14, 10) },
    { status: 'completed', completedAt: when(13) }, {}, { ...event, deletedAt: when(13) },
  ], now)
  assert.deepEqual(rows.map(({ segment }) => segment), ['tomorrow', 'today', 'overdue', 'today'])
  assert.equal(getPendingAttentionCount(rows), 3)
})

test('Перенос сохраняет интервал и сдвигает напоминание', () => {
  const next = movePersonalItem(event, when(19))
  assert.deepEqual(next, { startAt: when(19), endAt: when(19, 14), remindAt: when(19, 11) })
  assert.equal(reminderMode(next), '60')
  assert.equal(resolveReminder('60', next.startAt), next.remindAt)
  assert.equal(resolveReminder('custom', null, when(20)), when(20))
  assert.equal(resolveReminder('60', null), null)
  assert.equal(resolveReminder('none', event.startAt), null)
})

test('Календарь учитывает занятые дни интервала, но не полночь окончания и не задачи без срока', () => {
  const days = [14, 15, 16, 17].map((key) => ({ key, date: new Date(when(key, 0)) }))
  const rows = personalCalendarItems([
    { ...event, endAt: when(17, 0) },
    { kind: 'task', startAt: when(17, 0) },
    { kind: 'task', startAt: null, remindAt: when(14) },
    { ...event, deletedAt: when(14) },
  ], days)
  assert.deepEqual(rows.map(({ key }) => key), [15, 16, 17])
  assert.equal(rows[1].date.toISOString(), when(16, 0))
})
