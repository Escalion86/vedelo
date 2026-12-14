import { buildDeviceProjection, serializeDeviceProjection } from './projection'
import { toDateKey } from '../../features/events/calendar'
it('projects only caller fields, numeric phones and open work; excludes documents and other private CRM content', () => {
  const data = buildDeviceProjection([{ _id: 'c', firstName: 'Имя', phone: 79990000000, telegramPhone: '+79991111111', inn: 'private', documents: [] }], [
    { _id: 'e', clientId: 'c', status: 'draft', eventDate: '2026-10-31T12:00:00Z', description: '<p>Описание</p>',
      additionalEvents: [{ title: 'Позвонить', date: '2026-10-31T10:00:00Z' }, { title: 'Закрыто', done: true }] },
    { _id: 'closed', status: 'closed' }, { _id: 'canceled', status: 'canceled' },
  ], '2026-10-31T09:00:00Z')
  expect(data.clients[0]).toEqual({ id: 'c', name: 'Имя', phones: ['79990000000', '+79991111111'] })
  expect(data.events).toHaveLength(1)
  expect(data.events[0]).toMatchObject({ status: 'draft', tasks: [{ title: 'Позвонить', date: Date.parse('2026-10-31T10:00:00Z') }] })
  expect(data.syncedAt).toBe(Date.parse('2026-10-31T09:00:00Z'))
  expect(JSON.stringify(data)).not.toContain('private')
})
it('does not present local republishing as a successful server sync', () => {
  expect(buildDeviceProjection([], [], null).syncedAt).toBe(0)
  expect(buildDeviceProjection([], [], 'invalid').syncedAt).toBe(0)
})

it('preserves local all-day dates for the upcoming widget alongside the existing caller timestamps', () => {
  const projection = buildDeviceProjection([], [
    { _id: 'same-day', status: 'active', eventDate: '2026-12-06' },
    { _id: 'several-days', status: 'draft', eventDate: '2026-12-06', dateEnd: '2026-12-08' },
    { _id: 'timed', status: 'active', eventDate: '2026-12-06T16:00:00+07:00' },
  ])
  expect(projection.events[0]).toMatchObject({
    start: Date.parse('2026-12-06'), end: Date.parse('2026-12-06'),
    widgetStartDay: '2026-12-06', widgetEndDay: '2026-12-06',
  })
  expect(projection.events[1]).toMatchObject({ widgetStartDay: '2026-12-06', widgetEndDay: '2026-12-08' })
  expect(projection.events[2]).not.toHaveProperty('widgetStartDay')
  expect(projection.events[2]).not.toHaveProperty('widgetEndDay')
})

it('keeps recent closed work per linked client without adding closed work or tasks to the summary widget', () => {
  const data = buildDeviceProjection([{ _id: 'c' }, { _id: 'other' }], [
    { _id: 'older', clientId: 'c', status: 'closed', eventDate: '2020-10-31T12:00:00Z' },
    {
      _id: 'latest', clientId: 'c', otherContacts: [{ clientId: 'other' }], status: 'closed',
      eventDate: '2021-10-31T09:00:00Z', dateEnd: '2021-11-01T09:00:00Z', eventType: 'Праздник',
      description: '<p>Детали</p>', additionalEvents: [{ title: 'Не показывать в виджете' }],
    },
    { _id: 'canceled', clientId: 'c', status: 'canceled', eventDate: '2022-10-31T12:00:00Z' },
    { _id: 'undated', clientId: 'c', status: 'closed' },
    { _id: 'unlinked', clientId: 'outside', status: 'closed', eventDate: '2022-10-31T12:00:00Z' },
    { _id: 'scheduled', clientId: 'c', status: 'closed', eventDate: '2100-10-31T12:00:00Z' },
  ])

  expect(data.events).toEqual([])
  expect(data.closedEvents.map(event => event.id)).toEqual(['latest', 'scheduled'])
  expect(data.closedEvents[0]).toMatchObject({
    title: 'Праздник', clientIds: ['c', 'other'], status: 'closed', end: Date.parse('2021-11-01T09:00:00Z'),
  })
  expect(data.closedEvents[0]).not.toHaveProperty('tasks')
})

it('projects date counts for orders and open contact tasks without personal details', () => {
  const instant = '2026-12-12T00:30:00Z'
  const data = buildDeviceProjection([], [
    { _id: 'closed', status: 'closed', eventDate: '2026-11-30', dateEnd: '2026-12-01', eventType: 'Личное название' },
    { _id: 'draft', status: 'draft', eventDate: '2026-11-30', additionalEvents: [
      { date: '2026-11-30', title: 'Личная задача' }, { date: '2026-11-30', done: true }, { date: '2026-02-30' }, {},
    ] },
    { _id: 'active', status: 'active', eventDate: instant, additionalEvents: [{ date: instant }] },
    { _id: 'canceled', status: 'canceled', eventDate: '2026-11-30', additionalEvents: [{ date: '2026-11-30' }] },
  ])

  expect(data.calendarDays).toEqual({ '2026-11-30': [2, 1], [toDateKey(instant)!]: [1, 1] })
  expect(buildDeviceProjection([], []).calendarDays).toEqual({})
})

it('projects a chronological agenda from the same occurrences using only kind, local time and plain title', () => {
  const morning = new Date(2026, 10, 30, 9, 15).toISOString()
  const midday = new Date(2026, 10, 30, 12, 45).toISOString()
  const data = buildDeviceProjection([{ _id: 'client-secret', firstName: 'Имя клиента', phone: 79990000000 }], [
    { _id: 'closed-secret', status: 'closed', eventDate: midday, clientId: 'client-secret',
      eventType: '  <b>Открытие</b>\n<script>приватное</script>', description: 'Описание клиента' },
    { _id: 'draft-secret', status: 'draft', eventDate: '2026-11-30', additionalEvents: [
      { date: morning, title: 'Подтвердить\tдетали\u202e', description: 'Частная заметка' },
      { date: '2026-11-30', done: true, title: 'Готово' }, { date: '2026-02-30' }, {},
    ] },
    { _id: 'canceled-secret', status: 'canceled', eventDate: morning, additionalEvents: [{ date: midday }] },
  ])

  expect(data.calendarDays).toEqual({ '2026-11-30': [2, 1] })
  expect(data.calendarAgenda).toEqual({ '2026-11-30': [
    ['work', '', ''],
    ['task', '09:15', 'Подтвердить детали'],
    ['work', '12:45', 'Открытие'],
  ] })
  expect(buildDeviceProjection([], []).calendarAgenda).toEqual({})
})

it('sorts by actual time when the local hour is repeated during a time change', () => {
  const times = ['2026-11-01T01:15:00-04:00', '2026-11-01T01:05:00-05:00']
  const dateKey = toDateKey(times[0])!
  const data = buildDeviceProjection([], [
    { _id: 'later', status: 'active', eventDate: times[1], eventType: 'Позднее' },
    { _id: 'earlier', status: 'active', eventDate: times[0], eventType: 'Раньше' },
  ])
  if (dateKey === toDateKey(times[1])) {
    expect(data.calendarAgenda[dateKey].map(row => row[2])).toEqual(['Раньше', 'Позднее'])
  } else {
    expect(data.calendarAgenda[dateKey].map(row => row[2])).toEqual(['Раньше'])
    expect(data.calendarAgenda[toDateKey(times[1])!].map(row => row[2])).toEqual(['Позднее'])
  }
})

it('bounds agenda titles and preserves all counts when nearby days fill the list', () => {
  const now = new Date(2026, 10, 28, 10)
  const clock = jest.spyOn(Date, 'now').mockReturnValue(now.getTime())
  try {
    const days = Array.from({ length: 90 }, (_, index) =>
      toDateKey(new Date(2026, 10, 28 + index))!)
    const events = [...days].reverse().flatMap(day => Array.from({ length: 50 }, (_, index) => ({
      _id: `${day}-${index}`, status: 'active' as const, eventDate: day, eventType: '😀'.repeat(80),
    })))
    const data = buildDeviceProjection([], events)
    expect(data.calendarDays[days[89]]).toEqual([50, 0])
    expect(data.calendarAgenda[days[89]]).toBeUndefined()
    expect(data.calendarAgenda[days[0]]).toHaveLength(48)
    expect(data.calendarAgenda[days[0]][0][2]).toBe('😀'.repeat(55) + '…')
    expect(Object.values(data.calendarAgenda).flat()).toHaveLength(4096)
  } finally {
    clock.mockRestore()
  }
})

it('respects the native UTF-8 size limit without dropping calendar counts or caller data', () => {
  const limit = 8 * 1024 * 1024
  const projection = buildDeviceProjection([], [
    { _id: 'work', status: 'active', eventType: 'Задача 😀', eventDate: '2026-11-28' },
  ])
  const bytesToAdd = limit - Buffer.byteLength(JSON.stringify(projection))
  // Use a large synthetic text value to isolate the writer's byte boundary from the agenda's row limit.
  projection.events[0].description = 'я'.repeat(Math.floor(bytesToAdd / 2)) + 'x'.repeat(bytesToAdd % 2)
  const atLimit = serializeDeviceProjection(projection)
  expect(Buffer.byteLength(atLimit)).toBe(limit)
  expect(JSON.parse(atLimit).calendarAgenda).toEqual(projection.calendarAgenda)

  projection.events[0].description += 'x'
  const fallback = serializeDeviceProjection(projection)
  const decoded = JSON.parse(fallback)
  expect(Buffer.byteLength(fallback)).toBeLessThan(limit)
  expect(decoded).not.toHaveProperty('calendarAgenda')
  expect(decoded.calendarDays).toEqual(projection.calendarDays)
  expect(decoded.events).toEqual(projection.events)
})

it('keeps the previous count-only projection if optional widget dates exceed the byte limit', () => {
  const limit = 8 * 1024 * 1024
  const projection = buildDeviceProjection([], [{ _id: 'work', status: 'active', eventDate: '2026-12-06' }])
  const { calendarAgenda: _agenda, ...countOnly } = projection
  const { widgetStartDay: _startDay, widgetEndDay: _endDay, ...event } = countOnly.events[0]
  const bytesToAdd = limit - Buffer.byteLength(JSON.stringify({ ...countOnly, events: [event] }))
  projection.events[0].description = 'x'.repeat(bytesToAdd)

  const serialized = serializeDeviceProjection(projection)
  expect(Buffer.byteLength(serialized)).toBe(limit)
  const decoded = JSON.parse(serialized)
  expect(decoded).not.toHaveProperty('calendarAgenda')
  expect(decoded.events[0]).not.toHaveProperty('widgetStartDay')
  expect(decoded.events[0]).toMatchObject({ start: event.start, end: event.end })
  expect(decoded.calendarDays).toEqual(projection.calendarDays)
  expect(serializeDeviceProjection({ ...projection, coach: { owner: 'owner', steps: ['Уточнить сроки'] } })).toBe(serialized)
})

it('projects only the resolved work item terminology from settings', () => {
  const settings = { _id: 'settings', custom: { onboardingActivityPreset: 'repair_home', privateSetting: 'secret' } }
  const projection = buildDeviceProjection([], [], null, settings)
  expect(projection.workItemMode).toBe('orders')
  expect(JSON.stringify(projection)).not.toContain('secret')
  expect(buildDeviceProjection([], [], null, {
    ...settings,
    custom: { ...settings.custom, primaryEntityTerminology: 'events' },
  }).workItemMode).toBe('events')
  expect(buildDeviceProjection([], [], null).workItemMode).toBe('events')
})
