import { createEventDraft } from '../../shared/domain/eventForm'
import type { Client, Transaction } from '../../shared/domain/types'
import { clientSummary, compactFieldGroups, datesSummary, financeSummary, tasksSummary, transferSummary, validationSection } from './compactEventFormHelpers'

const colleague = { _id: 'colleague-a', firstName: '', secondName: ' ', thirdName: '' } as Client

it('передача найденному коллеге без ФИО использует согласованный fallback _id', () => {
  const draft = createEventDraft()
  draft.values.isTransferred = true
  draft.values.colleagueId = colleague._id
  expect(transferSummary(draft, [colleague])).toBe('Передано: colleague-a')
})
it('сводка передачи учитывает сохранённый флаг, неизвестного коллегу и имя', () => {
  const draft = createEventDraft()
  draft.values.colleagueId = colleague._id
  expect(transferSummary(draft, [colleague])).toBe('')
  draft.values.isTransferred = true
  expect(transferSummary(draft, [])).toBe('Передано коллеге')
  draft.values.colleagueId = ''
  expect(transferSummary(draft, [colleague])).toBe('Передано коллеге')
  draft.values.colleagueId = colleague._id
  expect(transferSummary(draft, [{ ...colleague, firstName: ' Анна ', secondName: ' Иванова ', thirdName: ' Петровна ' }])).toBe('Передано: Анна Иванова Петровна')
})
it('сводка клиента различает пустую, недоступную и найденную связь', () => {
  const draft = createEventDraft()
  expect(clientSummary(draft, [])).toBe('Клиент не выбран')
  draft.values.clientId = colleague._id
  expect(clientSummary(draft, [])).toBe('Клиент недоступен на устройстве')
  expect(clientSummary(draft, [colleague])).toBe(colleague._id)
})
it.each([
  ['Выберите коллегу', 'details'], ['Некорректная дата заявки', 'details'], ['Выберите клиента', 'client'],
  ['Проверьте дату заявки', 'details'],
  ['Укажите срок контакта', 'tasks'], ['Укажите причину отмены', 'status'], ['Некорректная сумма', 'finance'],
  ['Укажите дату начала', 'dates'],
])('ошибка %s раскрывает соответствующий раздел', (message, section) => {
  expect(validationSection(message)).toBe(section)
})

it('сводка дат сокращает диапазон одного дня и показывает обе даты для разных дней', () => {
  expect(datesSummary('', '')).toBe('Дата пока неизвестна')
  expect(datesSummary('неверная дата', '')).toBe('Проверьте дату начала')
  expect(datesSummary('2026-10-15 12:00', '2026-10-15 14:30', 2026)).toBe('15 окт., 12:00 — 14:30')
  expect(datesSummary('2026-10-15 12:00', '2026-10-16 00:30', 2026)).toBe('15 окт., 12:00 — 16 окт., 00:30')
})

it('сводка задач показывает ближайшую невыполненную задачу либо количество задач без даты', () => {
  const task = (title: string, dateInput = '', done = false) => ({ localKey: title, title, dateInput, done })
  const undated = [task('Без даты')]
  expect(tasksSummary([])).toBe('Добавить напоминание')
  expect(tasksSummary(undated)).toBe('Задач без даты: 1')
  expect(tasksSummary([
    ...undated, task('Позже', '2026-10-15 18:00'), task('Готово', '2026-10-15 08:00', true), task('Позвонить', '2026-10-15 09:00'),
  ])).toBe('15 окт., 09:00 · Позвонить')
})

it('сводка финансов исключает обязательства из факта и не скрывает ожидание до фактического задатка', () => {
  const values = { ...createEventDraft().values, contractSum: '500', waitDeposit: true, depositExpectedAmount: '100' }
  const obligation = { type: 'income', amount: 100, paymentMethod: 'obligation', category: 'deposit' } as Transaction
  const deposit = { ...obligation, paymentMethod: 'cash' } as Transaction
  expect(financeSummary(values, [obligation])).toBe('Оплачено: 0 ₽ · Договорная сумма: 500 ₽ · Ждём задаток 100 ₽')
  expect(financeSummary(values, [deposit])).toBe('Оплачено: 100 ₽ · Договорная сумма: 500 ₽')
  expect(financeSummary(values, [], true)).toContain('Оплаты недоступны')
})
it('группы подсветки включают передачу, даты, адрес, финансы и статус', () => {
  expect(compactFieldGroups.details).toEqual(expect.arrayContaining(['isTransferred', 'colleagueId']))
  expect(compactFieldGroups.dates).toEqual(['eventDate', 'dateEnd'])
  expect(compactFieldGroups.location).toContain('addressComment')
  expect(compactFieldGroups.finance).toContain('depositExpectedAmount')
  expect(compactFieldGroups.status).toContain('cancelReason')
})
