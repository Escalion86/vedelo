import test from 'node:test'
import assert from 'node:assert/strict'

import {
  getLinkedEventPhase,
  getAdditionalEventsSummary,
  getInAppReminderSummary,
  getEventOverdueAdditionalCount,
  eventHasAdditionalSegment,
  getRequestsWithoutNextStep,
  getAdditionalEventsDisplayGroups,
  isWaitingForDeposit,
  getWaitingDepositEvents,
  getSoonNoDepositEvents,
  isAdditionalEventDone,
  isAdditionalEventEvent,
  getAdditionalEventsListBySegments,
} from './additionalEvents.js'

test('Событие через полночь остаётся в сегодняшнем плане до конца, затем только в истории', () => {
  const now = new Date(2026, 5, 23, 0, 10)
  const date = new Date(2026, 5, 22, 23)
  const dateEnd = new Date(2026, 5, 23, 1)
  const item = Object.freeze({ kind: 'event', date, dateEnd, done: true })
  const event = { status: 'draft', additionalEvents: [item] }
  const events = [event]
  assert.equal(getEventOverdueAdditionalCount(event, now), 0)
  assert.deepEqual(getAdditionalEventsSummary(events, now), { overdue: 0, today: 1, tomorrow: 0 })
  assert.equal(eventHasAdditionalSegment(event, 'today', now), true)
  assert.equal(getAdditionalEventsListBySegments(events, now).today[0].dateEnd, dateEnd)
  assert.equal(getInAppReminderSummary(events, now).total, 1)
  assert.equal(getInAppReminderSummary(events, date).total, 1)
  assert.equal(getRequestsWithoutNextStep(events, now).length, 0)
  assert.equal(getRequestsWithoutNextStep(events, dateEnd).length, 1)
  assert.equal(getInAppReminderSummary(events, dateEnd).total, 0)
  assert.equal(eventHasAdditionalSegment(event, 'overdue', dateEnd), false)
  assert.deepEqual(getAdditionalEventsListBySegments(events, dateEnd), { overdue: [], today: [], tomorrow: [] })
  assert.equal(getAdditionalEventsDisplayGroups([item], dateEnd)[0].key, 'past')
})

test('Границы связанного события и резервная длительность', () => {
  const date = new Date(2026, 5, 22, 12)
  const at = (minutes) => new Date(+date + minutes * 60000)
  const item = { kind: 'event', date, dateEnd: at(60), googleDurationMinutes: 10 }
  for (const [minute, phase] of [[-15.01, 'future'], [-15, 'soon'], [-0.01, 'soon'], [0, 'current'], [59.99, 'current'], [60, 'past']]) {
    assert.equal(getLinkedEventPhase(item, at(minute)), phase)
  }
  assert.equal(getLinkedEventPhase({ ...item, dateEnd: null }, at(10)), 'past')
  assert.equal(getLinkedEventPhase({ kind: 'event', date }, at(29)), 'current')
  assert.equal(getLinkedEventPhase({ date }, date), null)
  assert.equal(getLinkedEventPhase({ ...item, date: 'нет' }, date), null)
  assert.equal(getLinkedEventPhase(item, new Date(NaN)), null)
})

test('deposit reminders include future dates and drafts, exclude actual payments and closed work', () => {
  const event = { _id: 'event', status: 'active', waitDeposit: true, depositDueAt: '2026-10-22T12:00:00Z' }
  const payment = { eventId: 'event', type: 'income', category: 'deposit', amount: 15000, paymentMethod: 'transfer' }
  assert.equal(isWaitingForDeposit(event), true)
  assert.equal(isWaitingForDeposit(event, [payment]), false)
  assert.equal(isWaitingForDeposit(event, [{ ...payment, paymentMethod: 'obligation' }]), true)
  assert.equal(isWaitingForDeposit(event, [{ ...payment, category: 'advance' }]), false)
  assert.equal(isWaitingForDeposit(event, [{ ...payment, eventId: 'other' }]), true)
  assert.equal(isWaitingForDeposit({ ...event, status: 'closed' }), false)
  assert.equal(isWaitingForDeposit({ ...event, status: 'canceled' }), false)
  assert.equal(getWaitingDepositEvents([{ ...event, status: 'draft' }]).length, 1)
  assert.equal(getSoonNoDepositEvents([event], [], new Date('2026-10-21')).length, 0)
  assert.equal(getSoonNoDepositEvents([{ ...event, status: 'draft' }], [], new Date('2026-10-23')).length, 1)
  assert.equal(isWaitingForDeposit({ ...event, status: 'draft' }, [payment]), true, 'partial draft confirmation remains reachable')
})

test('getAdditionalEventsDisplayGroups sorts events by date and keeps original indexes', () => {
  const now = new Date('2026-06-22T12:00:00+07:00')
  const groups = getAdditionalEventsDisplayGroups(
    [
      { title: 'Later', date: '2026-06-25T10:00:00+07:00' },
      { title: 'Tomorrow late', date: '2026-06-23T18:00:00+07:00' },
      { title: 'Overdue', date: '2026-06-22T10:00:00+07:00' },
      { title: 'Today', date: '2026-06-22T14:00:00+07:00' },
      { title: 'No date' },
      { title: 'Tomorrow early', date: '2026-06-23T09:00:00+07:00' },
    ],
    now
  )

  assert.deepEqual(
    groups.map((group) => ({
      key: group.key,
      label: group.label,
      items: group.items.map((item) => ({
        title: item.title,
        originalIndex: item.originalIndex,
      })),
    })),
    [
      {
        key: 'overdue',
        label: 'Просрочено',
        items: [{ title: 'Overdue', originalIndex: 2 }],
      },
      {
        key: 'today',
        label: 'Сегодня',
        items: [{ title: 'Today', originalIndex: 3 }],
      },
      {
        key: 'tomorrow',
        label: 'Завтра',
        items: [
          { title: 'Tomorrow early', originalIndex: 5 },
          { title: 'Tomorrow late', originalIndex: 1 },
        ],
      },
      {
        key: 'later',
        label: 'Позднее',
        items: [{ title: 'Later', originalIndex: 0 }],
      },
      {
        key: 'withoutDate',
        label: 'Без даты',
        items: [{ title: 'No date', originalIndex: 4 }],
      },
    ]
  )
})

test('event kind is never completed even if a legacy done flag is set', () => {
  const now = new Date('2026-06-22T12:00:00+07:00')
  const legacyEvent = {
    title: 'Встреча гостей',
    kind: 'event',
    date: '2026-06-22T14:00:00+07:00',
    done: true,
    doneAt: '2026-06-22T11:30:00+07:00',
  }
  const task = { title: 'Позвонить', date: '2026-06-22T14:00:00+07:00', done: true, doneAt: '2026-06-22T11:30:00+07:00' }
  assert.equal(isAdditionalEventEvent(legacyEvent), true)
  assert.equal(isAdditionalEventDone(legacyEvent), false)
  assert.equal(isAdditionalEventDone(task), true)
  const groups = getAdditionalEventsDisplayGroups([legacyEvent, task], now)
  assert.deepEqual(groups.map((group) => group.key), ['today', 'completed'])
  assert.equal(groups[0].items[0].kind, 'event')
  assert.equal(groups[0].items[0].displayDateLabel, '')
  assert.equal(groups[0].items[0].displayDate, legacyEvent.date)
  assert.equal(groups[1].items[0].title, 'Позвонить')

  const segments = getAdditionalEventsListBySegments([{ _id: 'e', additionalEvents: [legacyEvent, task] }], now)
  assert.equal(segments.today.length, 1)
  assert.equal(segments.today[0].kind, 'event')
  assert.equal(segments.today[0].title, 'Встреча гостей')
})

test('getAdditionalEventsDisplayGroups moves done events to completed group with done date', () => {
  const now = new Date('2026-06-22T12:00:00+07:00')
  const groups = getAdditionalEventsDisplayGroups(
    [
      {
        title: 'Completed overdue',
        date: '2026-06-20T10:00:00+07:00',
        done: true,
        doneAt: '2026-06-22T11:30:00+07:00',
      },
      { title: 'Overdue active', date: '2026-06-22T10:00:00+07:00' },
    ],
    now
  )

  assert.deepEqual(
    groups.map((group) => ({
      key: group.key,
      label: group.label,
      items: group.items.map((item) => ({
        title: item.title,
        originalIndex: item.originalIndex,
        displayDate: item.displayDate,
      })),
    })),
    [
      {
        key: 'overdue',
        label: 'Просрочено',
        items: [
          {
            title: 'Overdue active',
            originalIndex: 1,
            displayDate: '2026-06-22T10:00:00+07:00',
          },
        ],
      },
      {
        key: 'completed',
        label: 'Выполненные',
        items: [
          {
            title: 'Completed overdue',
            originalIndex: 0,
            displayDate: '2026-06-22T11:30:00+07:00',
          },
        ],
      },
    ]
  )
})
