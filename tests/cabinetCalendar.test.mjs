import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  calendarDate,
  calendarDays,
  setCalendarMonth,
  calendarIndex,
  calendarConflicts,
  freeWindows,
  timeLabel,
  slotDate,
} from '../helpers/cabinetCalendar.mjs'

const day = new Date(2026, 11, 17)
const at = (hours, minutes = 0) => new Date(2026, 11, 17, hours, minutes)
test('Календарь показывает полные недели с понедельника и корректно меняет месяц', () => {
  const full = calendarDays(new Date(2026, 10, 1), false)
  assert.equal(full.length, 42)
  assert.equal(full[0].getDay(), 1)
  assert.equal(full.at(-1).getDay(), 0)
  assert.equal(calendarDays(day, true).length, 7)
  assert.deepEqual(
    setCalendarMonth(new Date(2024, 0, 31), 1),
    new Date(2024, 1, 29)
  )
  assert.deepEqual(calendarDate('2026-02-31', day), day)
  assert.equal(timeLabel(1440), '24:00')
  assert.equal(slotDate(day, 930), at(15, 30).toISOString())
})

test('Учитываются многодневные заказы, полночь не занимает следующий день, отмены не занимают время', () => {
  const entries = calendarIndex(
    [
      { kind: 'lead', date: at(-1), end: at(31) },
      { kind: 'book', date: at(9), end: at(24) },
      { kind: 'book', event: { status: 'canceled' }, date: at(9) },
      { kind: 'task', date: at(9), done: true },
      { kind: 'task', date: null },
    ],
    day,
    at(48)
  )
  assert.deepEqual(
    entries.get(+day).map((r) => [r.a, r.b]),
    [
      [0, 1440],
      [540, 1440],
    ]
  )
  assert.deepEqual(
    entries.get(+at(24)).map((r) => [r.a, r.b]),
    [[0, 420]]
  )
  assert.equal(entries.has(+at(48)), false)
})

test('Соседние интервалы разрешены. Задачи не исключают время. Неизвестное окончание исключает остаток дня', () => {
  const rows = calendarIndex(
    [
      { kind: 'book', date: at(10), end: at(12) },
      { kind: 'lead', date: at(11), end: at(13) },
      { kind: 'event', date: at(13), end: at(14) },
      { kind: 'task', date: at(14, 15) },
      { kind: 'book', date: at(16) },
    ],
    day,
    day
  ).get(+day)
  assert.deepEqual(
    calendarConflicts(rows).map((r) => [r.a, r.b]),
    [[660, 720]]
  )
  assert.deepEqual(freeWindows(rows, day, at(8)), [
    { a: 540, b: 600 },
    { a: 840, b: 960 },
  ])
  assert.deepEqual(freeWindows(rows, day, at(9, 5)), [{ a: 840, b: 960 }])
  assert.deepEqual(freeWindows(rows, day, at(14, 30)), [{ a: 870, b: 960 }])
  assert.deepEqual(freeWindows(rows, day, at(25)), [])
})

test('Переданные заявки выделены отдельно, не считаются накладкой и не занимают время в поиске окон', () => {
  const rows = calendarIndex(
    [
      {
        kind: 'lead',
        event: { status: 'draft', isTransferred: true },
        date: at(10),
        end: at(12),
      },
      {
        kind: 'lead',
        event: { status: 'draft', isTransferred: true },
        date: at(11),
        end: at(13),
      },
      {
        kind: 'book',
        event: { status: 'active' },
        date: at(11),
        end: at(14),
      },
      {
        kind: 'lead',
        event: { status: 'draft', isTransferred: true },
        date: at(15),
      },
    ],
    day,
    day
  ).get(+day)
  assert.deepEqual(calendarConflicts(rows), [])
  assert.deepEqual(freeWindows(rows, day, at(8)), [
    { a: 540, b: 660 },
    { a: 840, b: 1260 },
  ])

  const withRealOverlap = calendarIndex(
    [
      { kind: 'book', event: { status: 'active' }, date: at(10), end: at(12) },
      { kind: 'book', event: { status: 'active' }, date: at(11), end: at(13) },
      {
        kind: 'lead',
        event: { status: 'draft', isTransferred: true },
        date: at(10, 30),
        end: at(12, 30),
      },
    ],
    day,
    day
  ).get(+day)
  const pairs = calendarConflicts(withRealOverlap)
  assert.deepEqual(
    pairs.map((pair) => ({
      a: pair.a,
      b: pair.b,
      transferred:
        Boolean(pair.left.event?.isTransferred) ||
        Boolean(pair.right.event?.isTransferred),
    })),
    [{ a: 660, b: 720, transferred: false }]
  )
})
