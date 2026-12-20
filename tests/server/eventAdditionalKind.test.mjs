import test from 'node:test'
import assert from 'node:assert/strict'

import { normalizeAdditionalEvents } from '../../server/eventApiNormalization.js'

test('additionalEvents normalize kind and never keep done for events', () => {
  const items = normalizeAdditionalEvents([
    {
      _id: 'task-1',
      title: 'Позвонить',
      date: '2026-12-20T10:00:00.000Z',
      done: true,
      doneAt: '2026-12-20T11:00:00.000Z',
    },
    {
      _id: 'event-1',
      kind: 'event',
      title: 'Встреча гостей',
      date: '2026-12-21T12:00:00.000Z',
      done: true,
      doneAt: '2026-12-21T13:00:00.000Z',
    },
    {
      _id: 'unknown-kind',
      kind: 'other',
      title: 'Задача по умолчанию',
      date: null,
    },
  ])

  assert.equal(items.length, 3)
  assert.deepEqual(
    items.map(({ kind, title, done, doneAt }) => ({ title, kind, done, doneAt })),
    [
      {
        title: 'Позвонить',
        kind: 'task',
        done: true,
        doneAt: new Date('2026-12-20T11:00:00.000Z'),
      },
      {
        title: 'Встреча гостей',
        kind: 'event',
        done: false,
        doneAt: null,
      },
      {
        title: 'Задача по умолчанию',
        kind: 'task',
        done: false,
        doneAt: null,
      },
    ]
  )
})

test('additionalEvents preserve event kind when user has no Google tasks beta', () => {
  const items = normalizeAdditionalEvents(
    [
      {
        _id: 'event-1',
        kind: 'event',
        title: 'Встреча', 
        done: true,
        googleSyncMode: 'task',
        googleDurationMinutes: 90,
        date: '2026-12-21T12:00:00.000Z',
        dateEnd: '2026-12-21T13:30:00.000Z',
      },
      {
        title: 'Задача со старым окончанием',
        kind: 'task',
        date: '2026-12-21T12:00:00.000Z',
        dateEnd: '2026-12-21T13:30:00.000Z',
      },
    ],
    {
      user: { role: 'user' },
      previous: [
        {
          _id: 'event-1',
          googleSyncMode: 'event',
          googleDurationMinutes: 45,
        },
      ],
    }
  )

  assert.equal(items[0].kind, 'event')
  assert.equal(items[0].done, false)
  assert.equal(items[0].googleSyncMode, 'event')
  assert.equal(items[0].googleDurationMinutes, 45)
  assert.equal(items[0].dateEnd.toISOString(), '2026-12-21T13:30:00.000Z')
  assert.equal(items[1].kind, 'task')
  assert.equal(items[1].dateEnd, null)
})
