import type { Event } from '../../shared/domain/types'
import { applyTaskActionToEvent, applyTaskChangeToEvent } from '../../shared/domain/taskActions'
import { selectAttention } from '../attention/selectors'
import { countOverdueTasks } from '../navigation/bottomBar'
import { taskRows } from '../tasks/selectors'
import { getEventCardAttention } from './eventCard'

const start = Date.parse('2026-10-01T10:00:00Z')
const at = (minutes: number) => new Date(start + minutes * 60000)
const linked = { kind: 'event' as const, _id: 'show', title: 'Выход', date: at(0).toISOString() }
const work: Event = { _id: 'work', status: 'draft', additionalEvents: [linked] }

it.each<[number | undefined, number]>([[5, 5], [1440, 1440], [4, 30], [1441, 30], [undefined, 30]])('старая длительность %s', (googleDurationMinutes, minutes) => {
  const event = { ...work, additionalEvents: [{ ...linked, googleDurationMinutes, dateEnd: linked.date }] }
  expect(getEventCardAttention(event, [], new Date(at(minutes).getTime() - 1))).toMatchObject({ dateLabel: 'Сейчас', overdueCount: 0 })
  expect(getEventCardAttention(event, [], at(minutes))).toBeNull()
})

it('события не считаются задачами, прошедшее не замещает следующий шаг', () => {
  const now = at(30)
  const event: Event = { ...work, additionalEvents: [linked, { date: linked.date }, { ...linked, date: at(40).toISOString() }, { kind: 'task', date: linked.date }] }
  expect(countOverdueTasks([event], now)).toBe(2)
  expect(selectAttention([event], [], [], now).pending).toEqual({ overdue: 2, today: 0, tomorrow: 0 })
  expect(taskRows([event], [], 'all', 'all').map(row => row.kind === 'task' && row.index)).toEqual([1, 3])
  expect(selectAttention([work], [], [], now).withoutNextStep).toEqual([work])
  expect(selectAttention([work], [], [], at(1)).withoutNextStep).toEqual([])
  expect(getEventCardAttention({ ...event, waitDeposit: true, depositDueAt: linked.date }, [], now)).toMatchObject({ hiddenCount: 3, overdueCount: 2, tone: 'danger' })
})

it('команды выполнения не меняют событие', () => {
  expect(applyTaskActionToEvent(work, 'show', 'complete')).toBeNull()
  expect(applyTaskChangeToEvent(work, 0, { type: 'complete' }, at(1))).toBeNull()
})
