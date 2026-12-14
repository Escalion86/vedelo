import { movePersonalItem, personalDateInput, personalDateIso, validatePersonalValues, type PersonalItem } from '../../shared/domain/personalItems'
import type { Event } from '../../shared/domain/types'
import { selectAttention } from '../attention/selectors'
import { personalCalendar, taskRows, withPersonalAttention } from './selectors'

const now = new Date(2026, 11, 14, 12)
const task: PersonalItem = {
  _id: 'same', ownerUserId: 'owner', tenantId: 'tenant', requestId: 'request', syncVersion: 1,
  kind: 'task', title: 'Проверить остатки', status: 'open', description: '', clientId: null,
  timeZone: 'Asia/Krasnoyarsk', startAt: null, endAt: null, remindAt: null, completedAt: null,
}
const linked: Event = { _id: 'same', status: 'draft', additionalEvents: [{ _id: 'same', title: 'Позвонить' }] }

test('у списка разные ключи двух источников, есть фильтры, задачи без срока и завершённые', () => {
  const personal = [task, { ...task, _id: 'done', status: 'completed' as const }]
  const events: Event[] = [linked, { ...linked, _id: 'closed', status: 'closed' }]
  expect(taskRows(events, personal, 'all', 'all').map(row => row.key)).toEqual(['personal:same', 'same:task:same', 'personal:done'])
  expect(taskRows(events, personal, 'personal', 'completed').map(row => row.key)).toEqual(['personal:done'])
  expect(taskRows(events, personal, 'linked', 'open').map(row => row.key)).toEqual(['same:task:same'])
})

test('во Важном нет повторов и финансового закрытия, у дела без срока учитывается напоминание', () => {
  const before = new Date(now.getTime() - 60000).toISOString()
  const after = new Date(now.getTime() + 60000).toISOString()
  const tomorrow = new Date(now.getTime() + 86400000).toISOString()
  const overview = withPersonalAttention(selectAttention([linked], [], [], now), [
    task, { ...task, _id: 'old', kind: 'event', startAt: before },
    { ...task, _id: 'today', remindAt: after }, { ...task, _id: 'due', startAt: tomorrow, remindAt: before },
    { ...task, _id: 'closed', startAt: before, status: 'completed' }, { ...task, _id: 'removed', deletedAt: before, startAt: before },
  ], now)
  expect(overview.pending).toEqual({ overdue: 1, today: 1, tomorrow: 1 })
  expect(overview.groups.today[0].key).toBe('personal:today')
  expect(overview.pastUnclosed).toHaveLength(0)
  expect(overview.withoutNextStep).toEqual([linked])
  expect(personalCalendar([{ ...task, remindAt: after }], now, '2026-12-14').rows).toHaveLength(0)
})

test('многодневная встреча занимает только дни интервала в исходном часовом поясе', () => {
  const event: PersonalItem = { ...task, kind: 'event', startAt: '2026-12-14T16:30:00Z', endAt: '2026-12-15T17:00:00Z',
    remindAt: '2026-12-14T15:30:00Z' }
  const calendar = personalCalendar([event], now, '2026-12-15')
  expect(calendar.counts).toEqual({ '2026-12-14': 1, '2026-12-15': 1 })
  expect(calendar.rows).toHaveLength(1)
  expect(movePersonalItem(event, '2026-12-16')).toMatchObject({
    startAt: '2026-12-16T16:30:00.000Z', endAt: '2026-12-17T17:00:00.000Z', remindAt: '2026-12-16T15:30:00.000Z',
  })
})

test('валидация дат и интервала, сохранение исходного времени в повторяющийся час', () => {
  const zone = 'America/New_York'
  const original = '2026-11-01T06:30:00.000Z'
  expect(personalDateIso(personalDateInput(original, zone), zone, original)).toBe(original)
  expect(() => personalDateIso('2026-03-08 02:30', zone)).toThrow('Проверьте')
  expect(() => personalDateIso('2026-02-31 13:15', task.timeZone)).toThrow('Проверьте')
  expect(() => validatePersonalValues({ ...task, kind: 'event' })).toThrow('начало')
  expect(() => validatePersonalValues({ ...task, kind: 'event', startAt: original, endAt: original })).toThrow('позже')
  expect(validatePersonalValues(task).startAt).toBeNull()
})
