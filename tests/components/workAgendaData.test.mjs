import test from 'node:test'
import assert from 'node:assert/strict'
import { overdueTaskCount } from '../../helpers/agendaDue.mjs'
import { calendarIndex } from '../../helpers/cabinetCalendar.mjs'
import { buildAgenda, dayRows, intersections, matches, selectTaskGroups } from '../../layouts/content/WorkAgendaData.mjs'

const now = new Date(2026, 11, 16, 9)
const date = (hour, day = 16) => new Date(2026, 11, day, hour).toISOString()
const context = { now, contacts: new Map(), personal: [], events: [], transactions: [] }

test('В очереди нет прошедших событий, календарь и пересечения сохраняются', () => {
  const events = [{ _id: 'show', additionalEvents: [
    { kind: 'event', date: date(8), done: true },
    { kind: 'event', date: date(8), dateEnd: date(10) },
    { kind: 'event', date: new Date(+now + 61000) },
    { kind: 'event', date: date(11) },
    { date: date(8) },
  ] }]
  const personal = [{ kind: 'event', startAt: date(7) }]
  const { tasks, attentionTasks } = buildAgenda({ ...context, personal, events })
  assert.equal(overdueTaskCount(personal, events, [], now), 2)
  const { buckets, groups } = selectTaskGroups(tasks, now, '', 'all', 'all')
  assert.equal(buckets.open.length, 5)
  assert.equal(buckets.completed.length, 0)
  assert.deepEqual(groups.map(group => [group.key, group.items.length]), [['overdue', 2], ['today', 3]])
  assert.equal(buckets.all.some(row => row.linkedPhase === 'past'), false)
  assert.equal(intersections(dayRows(tasks, now)).length, 2)
  assert.deepEqual(attentionTasks, tasks.filter(row => row.linkedPhase !== 'past'))
  assert.equal(dayRows(attentionTasks, now).some(row => row.linkedPhase === 'past'), false)
  const start = new Date(2026, 11, 16)
  const calendar = calendarIndex(tasks, start, start).get(+start).filter(row => row.task?.kind === 'event')
  assert.deepEqual(calendar.map(row => row.linkedPhase), ['current', 'past', 'soon', 'future'])
  assert.deepEqual(calendar.map(row => row.linkedLabel), ['Сейчас', 'Прошло', 'Через 2 мин', ''])
})

test('Сценический выход закрытого заказа остаётся в календаре, но не в задачах', () => {
  const events = [{ _id: 'closed', status: 'closed', additionalEvents: [
    { kind: 'event', date: date(7), title: 'Выход' }, { date: date(7) },
  ] }]
  const { tasks, attentionTasks } = buildAgenda({ ...context, events })
  const start = new Date(2026, 11, 16)
  const history = calendarIndex(tasks, start, start).get(+start) ?? []
  assert.deepEqual(history.map(row => [row.title, row.linkedPhase]), [['Выход', 'past']])
  assert.deepEqual(attentionTasks, [])
  assert.deepEqual(selectTaskGroups(tasks, now, '', 'all', 'all').groups, [])
})

test('Важная заметка находится по тексту и не добавляет задачу', () => {
  const events = [{ _id: 'show', status: 'active', eventDate: date(17), importantNote: 'Белый костюм' }]
  const { jobs, tasks } = buildAgenda({ ...context, events })
  assert.equal(dayRows(jobs, now).filter(item => matches(item, 'КОСТЮМ')).length, 1)
  assert.equal(tasks.length, 0)
})

test('План делит встречи по полуночи, без вымышленного окончания или ложной коллизии на границе', () => {
  const rows = [
    { key: 'carry', date: date(23, 15), end: date(2) },
    { key: 'end', date: date(20, 15), end: date(0) },
    { key: 'work', date: date(10), end: date(12) },
    { key: 'brief', date: date(11) },
    { key: 'personal', date: date(11), end: date(13) },
    { key: 'tail', date: date(13), end: date(16) },
    { key: 'closed', date: date(11), end: date(14), done: true },
    { key: 'overnight', date: date(23), end: date(1, 17) },
  ]
  const visible = dayRows(rows, now)
  assert.deepEqual(visible.map(row => row.key), ['carry', 'work', 'personal', 'brief', 'tail', 'overnight'])
  assert.equal(visible[0].start, Date.parse(date(0)))
  assert.equal(visible.at(-1).finish, Date.parse(date(0, 17)))
  assert.deepEqual(intersections(visible).map(pair => [pair.start, pair.finish]),
    [[Date.parse(date(11)), Date.parse(date(12))]])
})

test('Остатки берут только нужную долю платежа, отдельное обещание не гасит ожидание задатка', () => {
  const events = [
    { _id: 'p', status: 'active', eventDate: date(11), contractSum: 18000 },
    { _id: 'q', status: 'active', eventDate: date(11), contractSum: 25000 },
    { _id: 'r', status: 'active', waitDeposit: true, depositExpectedAmount: 1000, depositDueAt: date(14) },
    { _id: 'past', status: 'active', waitDeposit: true, depositExpectedAmount: 900, depositDueAt: date(8) },
    { _id: 'closed', status: 'closed', eventDate: date(10), contractSum: 3000 },
    { _id: 'canceled', status: 'canceled', eventDate: date(10), contractSum: 3000, waitDeposit: true },
  ]
  const transactions = [
    { type: 'income', category: 'deposit', amount: 14000, allocations: [{ eventId: 'p', amount: 9000 }, { eventId: 'q', amount: 5000 }] },
    { eventId: 'r', amount: 1000, type: 'income', category: 'deposit', paymentMethod: 'obligation' },
  ]
  const agenda = buildAgenda({ ...context, events, transactions })
  assert.deepEqual(agenda.payments.map(row => [row.key, row.amount]), [['deposit:r', 1000], ['balance:p', 9000], ['balance:q', 20000]])
  assert.deepEqual(agenda.tasks.filter(row => row.overdue).map(row => row.key), ['deposit:past'])
  assert.deepEqual(buildAgenda({ ...context, events, transactions: null }).payments, [])
})

test('В «Важном» заявка без даты остаётся доступной, в задачах доступны поиск, привязка, статус и исходный индекс', () => {
  const contacts = new Map([['1', { name: 'Фёдор', client: { phone: '+70000000001' } }]])
  const events = [
    { _id: '1', status: 'draft', clientId: '1', additionalEvents: [{ title: 'Отправить смету', done: true }, { title: 'Перезвонить' }] },
    { _id: '2', status: 'draft', eventDate: date(9, 15) },
    { _id: '3', status: 'draft', additionalEvents: [{ title: 'Отправить счёт', date: date(11) }] },
    { _id: '4', status: 'canceled', additionalEvents: [{ title: 'Звонок' }] },
  ]
  const personal = [{ _id: 'p', kind: 'task', title: 'Печать', startAt: date(12) }]
  const { tasks, leads } = buildAgenda({ ...context, contacts, events, personal })
  assert.deepEqual(leads.map(row => row.event._id), ['1'])
  const { groups, buckets } = selectTaskGroups(tasks, now, 'федор', 'linked', 'withoutDate')
  assert.equal(buckets.completed.length, 1)
  assert.equal(groups[0].items[0].index, 1)
  assert.equal(matches(groups[0].items[0], '+7 (000) 000-00-01'), true)
  assert.equal(selectTaskGroups(tasks, now, '', 'personal', 'open').buckets.open.length, 1)
  assert.equal(selectTaskGroups(tasks, now, '', 'all', 'open').buckets.open.length, 3)
})

test('Дата мероприятия доступна для поиска отдельно от срока задачи и дня получения задатка', () => {
  const task = { title: 'Выслать договор', date: date(13) }
  const events = [
    { _id: 'card', status: 'active', eventDate: date(18, 22), additionalEvents: [task],
      waitDeposit: true, depositDueAt: date(15), depositExpectedAmount: 5000 },
    { _id: 'undated', status: 'draft', eventDate: null, additionalEvents: [task] },
    { _id: 'invalid', status: 'draft', eventDate: 'invalid', additionalEvents: [task] },
  ]
  const personal = [{ _id: 'p', kind: 'task', title: 'Печать', startAt: date(12) }]
  const { tasks } = buildAgenda({ ...context, events, personal })
  const linked = tasks.filter(row => matches(row, '22 дек'))
  assert.deepEqual(linked.map(row => [row.kind, row.date]), [['task', date(13)], ['deposit', date(15)]])
  assert.equal(tasks.filter(row => matches(row, 'Без даты')).length, 2)
  assert.equal(tasks.find(row => row.personal).eventDay, '')
  assert.equal(dayRows(tasks, now).find(row => row.kind === 'deposit').eventDay, '22 дек')
})

test('Связанное событие с длительностью получает окончание в расписании', () => {
  const events = [
    {
      _id: 'corp',
      status: 'active',
      eventDate: date(18, 26),
      additionalEvents: [
        {
          _id: 'linked-event',
          kind: 'event',
          title: 'Сценический выход',
          date: date(18, 26),
          dateEnd: new Date(2026, 11, 26, 18, 45).toISOString(),
          googleDurationMinutes: 90,
        },
        {
          _id: 'linked-event-default',
          kind: 'event',
          title: 'Встреча без длительности',
          date: date(19, 26),
        },
        {
          _id: 'linked-task',
          title: 'Связанная задача',
          date: date(18, 26),
        },
      ],
    },
  ]
  const { tasks } = buildAgenda({ ...context, events })
  assert.equal(
    tasks.find((row) => row.title === 'Сценический выход').end,
    new Date(2026, 11, 26, 18, 45).toISOString()
  )
  assert.equal(
    tasks.find((row) => row.title === 'Встреча без длительности').end,
    new Date(2026, 11, 26, 19, 30).toISOString()
  )
  assert.equal(tasks.find((row) => row.title === 'Связанная задача').end, null)

  const personal = [
    {
      _id: 'personal-event',
      kind: 'event',
      title: 'Личная встреча',
      startAt: date(18, 26),
      endAt: new Date(2026, 11, 26, 18, 45).toISOString(),
    },
    {
      _id: 'open-event',
      kind: 'event',
      title: 'Без окончания',
      startAt: date(20, 26),
    },
  ]
  const personalTasks = buildAgenda({ ...context, events: [], personal }).tasks
  assert.equal(
    personalTasks.find((row) => row.title === 'Личная встреча').end,
    new Date(2026, 11, 26, 18, 45).toISOString()
  )
  assert.equal(
    personalTasks.find((row) => row.title === 'Без окончания').end,
    null
  )
})
