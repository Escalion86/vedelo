import {
  formatEventDateInput,
  parseEventDateInput,
  serializeEventTasks,
  validateEventDates,
  type EventTaskDraft,
} from './eventForm'

const task = (overrides: Partial<EventTaskDraft> = {}): EventTaskDraft => ({
  localKey: 'task-1',
  title: 'Перезвонить',
  dateInput: '2026-08-01 12:00',
  done: false,
  ...overrides,
})

describe('event form dates', () => {
  it('parses valid local input and rejects incomplete values', () => {
    expect(parseEventDateInput('2026-08-15 18:30')).toMatch(/^2026-08-15T/)
    expect(parseEventDateInput('2026-08-15')).toBe(new Date(2026, 7, 15, 0, 0).toISOString())
    expect(parseEventDateInput('2026-02-30 18:30')).toBeUndefined()
    expect(parseEventDateInput('')).toBeNull()
  })

  it('formats ISO value without shifting the displayed local time', () => {
    const source = new Date(2026, 7, 15, 18, 30).toISOString()
    expect(formatEventDateInput(source)).toBe('2026-08-15 18:30')
  })

  it('validates the end date and every contact task', () => {
    expect(validateEventDates({
      eventDate: '2026-08-15 18:00',
      dateEnd: '2026-08-15 17:00',
      depositDueAt: '',
      tasks: [],
    })).toBe('Дата окончания не может быть раньше даты начала')
    expect(validateEventDates({
      eventDate: '',
      dateEnd: '',
      depositDueAt: '',
      tasks: [task({ title: '' })],
    })).toBe('У каждого следующего контакта должно быть название')
  })

  it('serializes task state for the sync payload', () => {
    expect(serializeEventTasks([task({ _id: 'server-task', description: '  После сметы  ' })]))
      .toEqual([expect.objectContaining({
        _id: 'server-task',
        title: 'Перезвонить',
        description: 'После сметы',
        done: false,
      })])
  })
})

import { createEventDraft, eventPlainText, eventSection, serializeEventChanges, serializeEventDraft, validateEventDraft } from './eventForm'
import type { Event } from './types'
const allowed = { clientIds: new Set(['local-client']), serviceIds: new Set(['service']) }
const fixture: Event = { _id: 'local-event', status: 'active', eventType: 'Заказ',
  eventDate: '2026-10-03T11:32:17.123+07:00', dateEnd: '2026-10-03T12:00:00+07:00',
  description: '<p>Описание &amp; условия</p>', clientId: 'local-client',
  contractSum: 100, servicesIds: ['archived-service'], calendarImportChecked: false }

it('важное сохраняется отдельно от комментария и задач, копируется и явно очищается', () => {
  const draft = createEventDraft(fixture)
  expect(draft.values.importantNote).toBe('')
  expect(serializeEventChanges(draft, allowed)).toEqual({})
  const text = 'Не включать свет\nДо выхода < 5 минут'
  draft.values.importantNote = '  ' + text + '\n'
  expect(serializeEventChanges(draft, allowed)).toEqual({ importantNote: text })
  const source = { ...fixture, importantNote: text }
  const edit = createEventDraft(source)
  expect(serializeEventChanges(edit, allowed)).toEqual({})
  expect(serializeEventDraft(createEventDraft(source, true), allowed)).toMatchObject({
    importantNote: text, description: fixture.description, additionalEvents: [],
  })
  edit.values.importantNote = ' \n '
  expect(serializeEventChanges(edit, allowed)).toEqual({ importantNote: '' })
})
it('применяет предел 500 после обрезки внешних пробелов и не сохраняет урезанную заметку молча', () => {
  const draft = createEventDraft(fixture)
  draft.values.importantNote = '  ' + 'ы'.repeat(500) + ' '
  expect(serializeEventDraft(draft, allowed).importantNote).toHaveLength(500)
  draft.values.importantNote = 'ы'.repeat(501)
  expect(() => serializeEventDraft(draft, allowed)).toThrow('500')
})
it('правка названия не отправляет неизменённые данные PWA и настройки следующего контакта', () => {
  const source: Event = { ...fixture, additionalEvents: [{ _id: 'task', title: 'Позвонить',
    date: fixture.eventDate, description: '<p>Уточнить</p>', googleCalendarEventId: 'google-event',
    googleSyncMode: 'task', googleDurationMinutes: 90 }], agreedProposal: { proposalId: 'proposal' } }
  const draft = createEventDraft(source)
  draft.values.eventType = 'Новое название'
  expect(serializeEventChanges(draft, allowed)).toEqual({ eventType: 'Новое название' })
  draft.tasks[0].title = 'Перезвонить'
  expect(serializeEventChanges(draft, allowed).additionalEvents).toEqual([
    expect.objectContaining({ ...source.additionalEvents![0], title: 'Перезвонить' }),
  ])
  const cloned = serializeEventChanges(createEventDraft(source, true), allowed)
  expect(cloned.additionalEvents![0]).not.toHaveProperty('googleCalendarEventId')
  expect(cloned.additionalEvents![0]).not.toHaveProperty('_id')
  expect(cloned.additionalEvents![0].googleSyncMode).toBe('task')
})

it('неизменённая форма не создаёт замену вложенных данных, явная очистка отправляется', () => {
  const draft = createEventDraft(fixture)
  expect(serializeEventChanges(draft, allowed)).toEqual({})
  draft.values.description = ''
  expect(serializeEventChanges(draft, allowed)).toEqual({ description: '' })
})

it('дата без времени разбирается и отображается в локальной зоне', () => {
  expect(parseEventDateInput('2026-10-03')).toBe(new Date(2026, 9, 3).toISOString())
  expect(formatEventDateInput('2026-10-03')).toBe('2026-10-03 00:00')
  expect(parseEventDateInput('2026-13-03')).toBeUndefined()
  expect(parseEventDateInput('2026-01-03 24:00')).toBeUndefined()
  expect(parseEventDateInput('2026-01-03T11:00Z')).toBeUndefined()
})
it('serialization сохраняет точность исходных дат и HTML при правке другого поля', () => {
  const draft = createEventDraft(fixture)
  expect(draft.values.description).toBe('Описание & условия')
  draft.values.eventType = 'Другой тип'
  const result = serializeEventDraft(draft, allowed)
  expect(result).toMatchObject({ eventDate: fixture.eventDate, dateEnd: fixture.dateEnd,
    description: fixture.description, clientId: 'local-client', servicesIds: ['archived-service'] })
  // Местное начало должно предшествовать окончанию с фиксированным смещением +07:00.
  draft.values.eventDate = '2026-10-02 10:30'
  draft.values.description = 'Новый текст'
  expect(serializeEventDraft(draft, allowed)).toMatchObject({
    eventDate: new Date(2026, 9, 2, 10, 30).toISOString(),
    dateEnd: fixture.dateEnd,
    description: 'Новый текст',
  })
})
it('фильтрует неизвестные услуги и не переносит служебные и web-only поля', () => {
  const draft = createEventDraft({ ...fixture, tenantId: ' чужой ', role: 'admin', showOnSite: true } as Event)
  draft.serviceIds = ['service', 'service', 'unknown', 'archived-service']
  Object.assign(draft.values, { tenantId: 'foreign', _id: 'other', $set: { status: 'closed' }, images: ['url'] })
  const result = serializeEventDraft(draft, allowed)
  expect(result.servicesIds).toEqual(['service', 'archived-service'])
  for (const key of ['tenantId', 'role', '_id', '$set', 'showOnSite', 'images', 'source', 'localKey']) expect(result).not.toHaveProperty(key)
  draft.values.clientId = 'foreign-client'
  expect(() => serializeEventDraft(draft, allowed)).toThrow('контакт недоступен')
})
it('проверяет статус, суммы, дату заявки и коллегу', () => {
  const draft = createEventDraft(fixture)
  draft.values.status = 'finished' as Event['status']
  expect(validateEventDraft(draft)).toContain('статус')
  draft.values.status = 'closed'
  draft.values.contractSum = '-1'
  expect(validateEventDraft(draft)).toContain('неотрицательными')
  draft.values.contractSum = 'Infinity'
  expect(validateEventDraft(draft)).toContain('неотрицательными')
  draft.values.contractSum = '0'
  draft.values.requestCreatedAt = '2026-02-30'
  expect(validateEventDraft(draft)).toContain('дату заявки')
  draft.values.requestCreatedAt = '2026-10-01'
  draft.values.isTransferred = true
  expect(validateEventDraft(draft)).toContain('коллегу')
  draft.values.colleagueId = 'local-client'
  expect(validateEventDraft(draft)).toBe('')
  expect(serializeEventDraft(draft, allowed).colleagueId).toBe('local-client')
})
it.each(['draft', 'active', 'closed', 'canceled'] as const)('сохраняет допустимый статус %s', (status) => {
  expect(serializeEventDraft(createEventDraft({ ...fixture, status, cancelReason: status === 'canceled' ? 'Передумал' : '' }), allowed).status).toBe(status)
})
it('недопустимая вкладка заменяется общими данными; HTML преобразуется в текст', () => {
  expect(eventSection(['finance'])).toBe('general')
  expect(eventSection('unknown')).toBe('general')
  expect(eventSection('contacts')).toBe('contacts')
  expect(eventPlainText('<p>Привет<br>мир &#33;</p><script>bad()</script>')).toBe('Привет\nмир !')
})
it('правка локации очищает прежние координаты и ссылки навигации', () => {
  const draft = createEventDraft({ ...fixture, address: { town: 'Красноярск', latitude: '56', longitude: '92', link2Gis: 'https://2gis.ru/old' } })
  expect(serializeEventDraft(draft, allowed).address.latitude).toBe('56')
  draft.values.town = 'Москва'
  expect(serializeEventDraft(draft, allowed).address).toMatchObject({ town: 'Москва', latitude: '', longitude: '', link2Gis: '' })
})
it('сериализует общие поля и проверку импорта, сохраняет задачи без server ID', () => {
  const draft = createEventDraft({ ...fixture, importedFromFile: true, additionalEvents: [{ title: 'Задача', date: fixture.eventDate, description: '<p>Детали</p>', done: true }] })
  draft.values.fileImportChecked = true
  draft.values.calendarImportChecked = true
  draft.values.isTransferred = true
  draft.values.colleagueId = 'local-client'
  draft.values.entrance = ' 2 '
  expect(serializeEventDraft(draft, allowed)).toMatchObject({ fileImportChecked: true, calendarImportChecked: true,
    isTransferred: true, colleagueId: 'local-client', address: { entrance: '2' },
    additionalEvents: [{ title: 'Задача', date: fixture.eventDate, description: '<p>Детали</p>', done: true }] })
  expect(createEventDraft({ ...fixture, additionalEvents: [{ _id: 'task', done: true }] }, true).tasks[0])
    .toMatchObject({ _id: undefined, done: false, doneAt: null })
})

it('дата нужна для подтверждения и закрытия, для отмены обязательна причина', () => {
  const draft = createEventDraft()
  expect(validateEventDraft(draft)).toBe('Выберите клиента')
  draft.values.clientId = 'local-client'
  expect(validateEventDraft(draft)).toBe('')
  draft.values.status = 'closed'
  expect(validateEventDraft(draft)).toBe('Укажите дату начала')
  draft.values.status = 'active'
  expect(validateEventDraft(draft)).toBe('Укажите дату начала')
  draft.values.eventDate = '2026-10-15'
  expect(validateEventDraft(draft)).toBe('')
  draft.values.status = 'canceled'
  expect(validateEventDraft(draft)).toBe('Укажите причину отмены')
  draft.values.eventDate = ''
  draft.values.cancelReason = '  '
  expect(validateEventDraft(draft)).toBe('Укажите причину отмены')
  draft.values.cancelReason = ' Передумал '
  expect(serializeEventDraft(draft, allowed)).toMatchObject({
    status: 'canceled', cancelReason: 'Передумал', eventDate: null, dateEnd: null,
  })
  draft.values.eventDate = 'не дата'
  expect(validateEventDraft(draft)).toContain('Дата должна быть')
})

it('ALIGN: при возврате отменённой заявки в работу прежняя причина очищается', () => {
  const draft = createEventDraft({ ...fixture, status: 'canceled', cancelReason: 'Отказ' })
  draft.values.status = 'active'
  expect(serializeEventDraft(draft, allowed).cancelReason).toBe('')
})

it('H: правка финансов не снимает сохранённую передачу коллеге', () => {
  const draft = createEventDraft({ ...fixture, isTransferred: true, colleagueId: 'colleague' })
  expect(draft.values.isTransferred).toBe(true)
  draft.values.financeComment = 'Оплата после выполнения'
  expect(serializeEventDraft(draft, {
    ...allowed, clientIds: new Set(['local-client', 'colleague']),
  })).toMatchObject({ isTransferred: true, colleagueId: 'colleague', financeComment: 'Оплата после выполнения' })
})

it('P/Q: финансовый комментарий и договорность проецируются только как поддерживаемые поля', () => {
  const draft = createEventDraft({ ...fixture, financeComment: 'Аванс 30%', isByContract: true })
  expect(draft.values.financeComment).toBe('Аванс 30%')
  expect(draft.values.isByContract).toBe(true)
  draft.values.financeComment = '  Оплата частями  '
  const result = serializeEventDraft(draft, allowed)
  expect(result.financeComment).toBe('Оплата частями')
  expect(result.isByContract).toBe(true)
  for (const key of ['tenantId', 'role', '_id', '$set', 'showOnSite', 'localKey', 'source']) expect(result).not.toHaveProperty(key)
})

it('Q: оплаченный задаток выключает ожидание и очищает срок только при явном флаге факта', () => {
  const draft = createEventDraft()
  draft.values.clientId = 'local-client'
  draft.values.waitDeposit = true
  draft.values.depositExpectedAmount = '5000'
  draft.values.depositDueAt = '2026-10-20 12:00'
  const withoutFact = serializeEventDraft(draft, allowed)
  expect(withoutFact).toMatchObject({ waitDeposit: true, depositExpectedAmount: 5000, depositDueAt: new Date(2026, 9, 20, 12, 0).toISOString() })
  const withFact = serializeEventDraft(draft, { ...allowed, depositPaid: true })
  expect(withFact).toMatchObject({ waitDeposit: false, depositExpectedAmount: null, depositDueAt: null })
})

it('Q: пустые финансы не выдумывают суммы и не отправляют undefined-поля', () => {
  const draft = createEventDraft()
  draft.values.clientId = 'local-client'
  const result = serializeEventDraft({ ...draft, source: undefined }, allowed)
  expect(result.contractSum).toBe(0)
  expect(result.depositExpectedAmount).toBeNull()
  expect(result.depositDueAt).toBeNull()
  expect(result.financeComment).toBe('')
  expect(result.isByContract).toBe(false)
  expect(result.waitDeposit).toBe(false)
})
