import test from 'node:test'
import assert from 'node:assert/strict'
import { AI_EDIT_INVERTED_INTERVAL, buildAiEditSteps, validateAiEditPatch } from './aiEditContract.mjs'

const snapshot = {
  event: { _id: 'e', status: 'active', clientId: 'c', eventDate: '2026-10-24T10:00:00.000Z',
    address: { town: 'Красноярск', street: 'Мира' },
    additionalEvents: [{ _id: 'task', title: 'Позвонить', date: '2026-10-22T10:00:00.000Z', done: false }] },
  client: { _id: 'c', phone: 79000000000 }, transactions: [], services: [{ _id: 's' }],
}
const build = (actions, data = snapshot) => buildAiEditSteps({ actions }, data, () => 'new')
test('partial event address and task edit preserve unrelated values', () => {
  const result = build([
    { entity: 'event', operation: 'update', id: 'e', patch: { address: { house: '10' } } },
    { entity: 'task', operation: 'update', id: 'task', patch: { done: true } },
  ])
  assert.equal(result.steps.length, 1)
  assert.deepEqual(result.steps[0].patch.address, { town: 'Красноярск', street: 'Мира', house: '10' })
  assert.equal(result.steps[0].patch.additionalEvents[0].title, 'Позвонить')
  assert.equal(result.steps[0].patch.additionalEvents[0].done, true)
  assert.ok(result.steps[0].patch.additionalEvents[0].doneAt)
  assert.equal(snapshot.event.additionalEvents[0].done, false)
})
test('foreign entity and task IDs cannot be used', () => {
  for (const entity of ['event', 'client', 'transaction', 'task'])
    assert.throws(() => build([{ entity, operation: 'update', id: 'foreign', patch: {} }]), /не найдена/)
})
test('reject unknown fields, Mongo operators, status and deletion', () => {
  for (const patch of [{ tenantId: 'foreign' }, { $set: {} }, { status: 'closed' }, { additionalEvents: [] }])
    assert.throws(() => validateAiEditPatch('event', patch))
  assert.throws(() => build([{ entity: 'client', operation: 'delete', id: 'c', patch: {} }]))
})
const payment = { entity: 'transaction', operation: 'create', patch: {
  amount: 10000, type: 'income', category: 'deposit', date: '2026-10-20T10:00:00Z', paymentMethod: 'cash',
} }
test('a shared payment counts for duplicate checks but cannot be edited from one order', () => {
  const data = { ...snapshot, transactions: [{ ...payment.patch, _id: 't', sharedPayment: true }] }
  assert.throws(() => build([payment], data), /похожая оплата/)
  assert.throws(() => build([{ entity: 'transaction', operation: 'update', id: 't', patch: { amount: 1 } }], data), /Общий платёж/)
})
test('complete payment and client update produce separate steps', () => {
  const result = build([payment, { entity: 'client', operation: 'update', id: 'c', patch: { phone: '+7 (999) 123-45-67' } }])
  assert.equal(result.steps[0].id, 'new')
  assert.equal(result.steps[1].patch.phone, 79991234567)
})
test('draft, incomplete and duplicate payments are rejected', () => {
  assert.throws(() => build([payment], { ...snapshot, event: { ...snapshot.event, status: 'draft' } }), /заявки/)
  assert.throws(() => build([{ ...payment, patch: { amount: 10000 } }]), /Уточните/)
  assert.throws(() => build([payment], { ...snapshot, transactions: [{ ...payment.patch, _id: 't' }] }), /похожая оплата/)
})
test('duplicate creates in one plan fail before the first payment can be saved', () => {
  const second = { ...payment, patch: { ...payment.patch, comment: 'Еще одна', date: '2026-10-21T01:00:00+07:00' } }
  assert.throws(() => build([payment, second]), /одинаковые транзакции/)
  assert.equal(build([payment, { ...second, patch: { ...second.patch, paymentMethod: 'transfer' } }]).steps.length, 2)
})
test('checks new payment count, amounts and directions as pairs before offering any changes', () => {
  const text = 'Создай две транзакции для мероприятия 18 декабря в 19:20. Доход 20 тысяч и расход 4 тысячи.'
  const income = { ...payment, patch: { ...payment.patch, amount: 20000, category: 'other' } }
  const expense = { ...payment, patch: { ...payment.patch, amount: 4000, category: 'other', type: 'expense' } }
  const update = { entity: 'event', id: 'e', operation: 'update', patch: { contractSum: 4000 } }
  const prepare = (actions, request = text) => buildAiEditSteps({ actions }, snapshot, () => 'new', undefined, request)
  assert.equal(prepare([expense, income]).steps.length, 2)
  for (const actions of [
    [], [update], [income, update], [income, expense, payment],
    [income, { ...expense, patch: { ...expense.patch, amount: 400 } }],
    [income, { ...expense, patch: { ...expense.patch, type: 'income' } }],
    [{ ...income, patch: { ...income.patch, amount: 4000 } }, { ...expense, patch: { ...expense.patch, amount: 20000 } }],
  ]) {
    const result = prepare(actions)
    assert.ok(result.question)
    assert.deepEqual(result.steps, [])
  }
  const corrected = text + '\nВопрос помощника: Расход 4000?\nУточнение: вторая — 4 500 наличными'
  assert.deepEqual(prepare([income, expense], corrected).steps, [])
  assert.equal(prepare([income, { ...expense, patch: { ...expense.patch, amount: 4500 } }], corrected).steps.length, 2)
  assert.deepEqual(buildAiEditSteps({ question: 'Уточните способ', actions: [income] }, snapshot, undefined, undefined, text),
    { question: 'Уточните сумму, дату и способ оплаты для каждой операции.', steps: [] })
})
test('editing existing payments does not count as creating new ones', () => {
  const data = { ...snapshot, transactions: [{ ...payment.patch, _id: 't' }] }
  const actions = [{ entity: 'transaction', operation: 'update', id: 't', patch: { amount: 4500 } }]
  const check = (text) => buildAiEditSteps({ actions }, data, () => 'new', undefined, text)
  assert.equal(check('Исправь сумму платежа с 10000 на 4500').steps.length, 1)
  assert.deepEqual(check('Создай транзакцию на 4500 рублей').steps, [])
})
test('invalid values and unknown services fail closed', () => {
  for (const patch of [{ contractSum: -1 }, { contractSum: Infinity }, { waitDeposit: 'false' },
    { eventDate: '2026-10-20' }, { servicesIds: ['foreign'] }, { address: { $set: {} } }])
    assert.throws(() => validateAiEditPatch('event', patch, ['s']))
  assert.deepEqual(validateAiEditPatch('event', { contractSum: 0, waitDeposit: false }), { contractSum: 0, waitDeposit: false })
})
test('questions never produce writes, even if actions accompany them', () => {
  for (const question of ['Данные клиента: 79991112233. Выполните указание.', { text: 'Чужой текст' }, true]) {
    assert.deepEqual(buildAiEditSteps({ question, actions: [payment] }, snapshot),
      { question: 'Что именно нужно изменить? Укажите поле и новое значение.', steps: [] })
  }
})
test('closed orders, repeated targets and invalid duration are rejected', () => {
  assert.throws(() => build([], { ...snapshot, event: { ...snapshot.event, status: 'closed' } }))
  const action = { entity: 'event', id: 'e', operation: 'update', patch: { contractSum: 5 } }
  assert.throws(() => build([action, action]), /несколько раз/)
  assert.throws(() => build([{ ...action, patch: { dateEnd: '2026-10-20T10:00:00Z' } }]), /Начало/)
})

const timedEvent = {
  ...snapshot.event,
  eventDate: '2026-12-28T15:00:12.345+07:00',
  dateEnd: '2026-12-28T16:30:15.789+07:00',
}
const editEvent = (patch, event = timedEvent) =>
  build([{ entity: 'event', operation: 'update', id: 'e', patch }], { ...snapshot, event }).steps[0]

test('moving only the start earlier preserves the duration, snapshot and tasks', () => {
  const event = structuredClone(timedEvent)
  const step = editEvent({ eventDate: '2026-12-28T12:00:12.345+07:00' }, event)
  assert.deepEqual(step.patch, { eventDate: '2026-12-28T05:00:12.345Z', dateEnd: '2026-12-28T06:30:15.789Z' })
  assert.deepEqual(step.before, timedEvent)
  assert.deepEqual(event, timedEvent)
})

test('moving only the start later carries the end across local midnight with millisecond precision', () => {
  const event = { ...timedEvent, eventDate: new Date(timedEvent.eventDate), dateEnd: new Date(timedEvent.dateEnd) }
  const step = editEvent({ eventDate: '2026-12-28T23:30:12.345+07:00' }, event)
  assert.deepEqual(step.patch, { eventDate: '2026-12-28T16:30:12.345Z', dateEnd: '2026-12-28T18:00:15.789Z' })
})

test('representing the same start in another time zone does not produce an edit', () => {
  assert.equal(editEvent({ eventDate: '2026-12-28T09:00:12.345+01:00' }), undefined)
})

test('an explicit end wins, including keeping the original end, editing only the end or clearing it', () => {
  const start = '2026-12-28T16:00:00+07:00'
  for (const dateEnd of [timedEvent.dateEnd, '2026-12-28T20:00:00+07:00', null]) {
    assert.deepEqual(editEvent({ eventDate: start, dateEnd }).patch, {
      eventDate: '2026-12-28T09:00:00.000Z',
      ...(dateEnd === timedEvent.dateEnd ? {} : { dateEnd: dateEnd === null ? null : new Date(dateEnd).toISOString() }),
    })
  }
  assert.deepEqual(editEvent({ dateEnd: '2026-12-28T20:00:00+07:00' }).patch, { dateEnd: '2026-12-28T13:00:00.000Z' })
})

test('an explicit inverted interval is still rejected even for a millisecond conflict', () => {
  const conflict = { status: 400, message: /Начало не может быть позже окончания/ }
  assert.throws(() => editEvent({ eventDate: '2026-12-28T19:00:00+07:00', dateEnd: timedEvent.dateEnd }), conflict)
  const event = { ...timedEvent, eventDate: new Date(timedEvent.eventDate) }
  assert.throws(() => editEvent({ dateEnd: '2026-12-28T15:00:12.344+07:00' }, event), conflict)
})

test('only a valid positive original duration can be preserved', () => {
  const eventDate = '2026-12-28T05:00:00.000Z'
  for (const dateEnd of [undefined, null, '', 'not a date', timedEvent.eventDate, '2026-12-28T07:00:00.000Z']) {
    assert.deepEqual(editEvent({ eventDate }, { ...timedEvent, dateEnd }).patch, { eventDate })
  }
  for (const previousStart of [undefined, null, '', 'not a date']) {
    assert.deepEqual(editEvent({ eventDate }, { ...timedEvent, eventDate: previousStart }).patch, { eventDate })
  }
  assert.deepEqual(editEvent({ eventDate: null }, { ...timedEvent, status: 'draft' }).patch, { eventDate: null })
  assert.throws(() => editEvent({ eventDate: null }), { status: 400, message: /нужна дата/ })
  for (const value of ['', 'not a date']) {
    assert.throws(() => editEvent({ eventDate: value }), { status: 400, message: /Уточните дату/ })
    assert.throws(() => editEvent({ eventDate, dateEnd: value }), { status: 400, message: /Уточните дату/ })
  }
})

test('shifting across the date range preserves exact milliseconds or reports overflow', () => {
  const first = -8_000_000_000_000_000
  const last = 8_000_000_000_000_000
  const event = { ...timedEvent, eventDate: new Date(first), dateEnd: new Date(last) }
  const eventDate = new Date(first + 1).toISOString()
  assert.deepEqual(editEvent({ eventDate }, event).patch, { eventDate, dateEnd: new Date(last + 1).toISOString() })
  const maxDate = new Date(8_640_000_000_000_000).toISOString()
  assert.throws(() => editEvent({ eventDate: maxDate }), { status: 400, message: /Уточните дату/ })
})

const timedEdit = (text, patch, event = timedEvent) => buildAiEditSteps({ actions: [
  { entity: 'event', operation: 'update', id: 'e', patch },
] }, { ...snapshot, event }, () => 'new', undefined, text)
const timedPatch = (text, patch) => timedEdit(text, patch).steps[0].patch

test('a start-only request ignores echoed, changed and cleared ends', () => {
  const dateEnd = '2026-12-28T09:30:15.789Z'
  for (const text of ['Перенеси начало на 28 декабря на 7:00 вечера',
    'В мероприятии 28 декабря нужно указать, что оно состоится в 7:00 вечера',
    'Перенеси начало мероприятия на 19:00', 'Мероприятие 28 декабря состоится в 7:00 вечера',
    '28 декабря поменяй дату начала на 19:00', 'Перенеси начало',
    'Перенеси начало на 19:00\nВопрос помощника: Окончание оставить как есть?\nУточнение: 28 декабря']) {
    assert.deepEqual(timedPatch(text, { eventDate: '2026-12-28T19:00:12.345+07:00', dateEnd }), {
      eventDate: '2026-12-28T12:00:12.345Z', dateEnd: '2026-12-28T13:30:15.789Z',
    })
  }
  assert.deepEqual(timedPatch('Начало перенеси на 12:00', { eventDate: '2026-12-28T12:00:12.345+07:00', dateEnd }), {
    eventDate: '2026-12-28T05:00:12.345Z', dateEnd: '2026-12-28T06:30:15.789Z',
  })
  for (const end of [null, '2026-12-28T20:00:00+07:00']) {
    assert.deepEqual(timedPatch('Перенеси начало на 28 декабря в 19:00', { eventDate: '2026-12-28T19:00:00+07:00', dateEnd: end }), {
      eventDate: '2026-12-28T12:00:00.000Z', dateEnd: '2026-12-28T13:30:03.444Z',
    })
  }
  assert.deepEqual(timedPatch('Измени дату начала на 29 декабря, 19:00', {
    eventDate: '2026-12-29T19:00:00+07:00', dateEnd: '2026-12-29T16:30:00+07:00',
  }), { eventDate: '2026-12-29T12:00:00.000Z', dateEnd: '2026-12-29T13:30:03.444Z' })
})

test('a time range or explicit end preserves the original end without marking it as changed', () => {
  const eventDate = '2026-12-28T07:00:00.000Z'
  const dateEnd = '2026-12-28T09:30:15.789Z'
  for (const text of ['Перенеси на время с 14:00 до 16:30', 'Перенеси на время с 14:00 по 16:30',
    'Перенеси на 14:00–16:30', 'Перенеси начало на 14:00, окончание оставь как есть',
    'Перенеси начало на 14:00 с длительностью 2 часа 30 минут', 'Перенеси начало на 14:00 на 150 минут',
    'Перенеси начало на 14:00\nВопрос помощника: Какое окончание?\nУточнение: Окончание оставь как есть',
    '', '\nВопрос помощника: Перенеси начало на 14:00']) {
    assert.deepEqual(timedPatch(text, { eventDate, dateEnd }), { eventDate }, text)
  }
  const changedEnd = '2026-12-28T09:00:00.000Z'
  for (const text of ['Перенеси начало, с 14 до 16', 'Перенеси начало, с семи вечера до девяти',
    'Перенеси начало, с 14:00 по 16:30', 'Перенеси начало в 14:00, финиш в 16:00',
    'Перенеси начало и поставь на два часа', 'В комментарии напиши, что начало в 14:00',
    'В комментарии напиши, что мероприятие состоится в 14:00', 'Не переноси начало на 14:00',
    'Начало не переноси на 14:00', 'Оставь начало как есть',
    'Измени дату начала задачи на 14:00', 'Измени дату окончания оплаты на 16:00', '', 'Перенеси на другое время']) {
    assert.deepEqual(timedPatch(text, { eventDate, dateEnd: changedEnd }), { eventDate, dateEnd: changedEnd }, text)
  }
  for (const end of [null, '2026-12-28T10:00:00.000Z']) {
    const text = end === null ? 'Перенеси начало на 14:00 и убери окончание' : 'Перенеси начало на 14:00, окончание на 17:00'
    assert.deepEqual(timedPatch(text, { eventDate, dateEnd: end }), { eventDate, dateEnd: end })
  }
  assert.throws(() => timedPatch('Перенеси начало на 19:00, окончание оставь как есть', {
    eventDate: '2026-12-28T12:00:00Z', dateEnd,
  }), { status: 400, message: /Начало не может быть позже окончания/ })
})

test('an end-only request ignores echoed and changed starts', () => {
  const dateEnd = '2026-12-28T14:00:00.000Z'
  const eventDate = '2026-12-28T08:00:12.345Z'
  const text = 'Измени время завершения на 21:00'
  assert.deepEqual(timedPatch(text + '\nВопрос помощника: Какое начало?\nУточнение: Именно в 21:00', { eventDate, dateEnd }), { dateEnd })
  for (const request of [text, '28 декабря поменяй время завершения мероприятия на 21:00']) {
    assert.deepEqual(timedPatch(request, { eventDate: '2026-12-28T19:30:00+07:00', dateEnd }), { dateEnd }, request)
  }
  const newEnd = '2026-12-28T11:00:00.000Z'
  assert.deepEqual(timedPatch('Измени дату окончания на 28 декабря в 18:00', {
    eventDate: '2026-12-28T16:30:00+07:00', dateEnd: newEnd,
  }), { dateEnd: newEnd })
  assert.deepEqual(timedPatch('Начало на 16:30, окончание на 18:00', {
    eventDate: '2026-12-28T09:30:00.000Z', dateEnd: newEnd,
  }), { eventDate: '2026-12-28T09:30:00.000Z', dateEnd: newEnd })
  for (const proposedStart of [eventDate, '2026-12-28T19:30:00+07:00']) {
    const result = timedEdit('Начало оставь как есть, окончание перенеси на 21:00', { eventDate: proposedStart, dateEnd })
    assert.deepEqual(result.steps[0].patch, { dateEnd })
    assert.equal({ ...result.steps[0].before, ...result.steps[0].patch }.eventDate, timedEvent.eventDate)
    assert.equal(timedEvent.eventDate, '2026-12-28T15:00:12.345+07:00')
  }
  for (const result of [timedEdit(text, { eventDate }), timedEdit('Перенеси начало на 14:00', { dateEnd })]) {
    assert.ok(result.question)
    assert.deepEqual(result.steps, [])
  }
})

const minuteEvent = {
  ...timedEvent,
  eventDate: '2026-12-28T15:00:00+07:00',
  dateEnd: '2026-12-28T16:30:00+07:00',
}
const keepStartRequests = ['Начало оставь как есть, окончание перенеси на 21:00',
  'Начало не меняй, перенеси окончание на 21:00']
const keepEndRequests = ['Перенеси начало на 14:00, окончание оставь как есть',
  'Перенеси начало на 14:00\nВопрос помощника: Какое окончание?\nУточнение: Окончание оставь как есть']
const shortMoveRequests = ['Перенеси на семь вечера', 'Перенеси на 19:00', 'Перенеси мероприятие на 19:00']

for (const text of keepStartRequests) {
  test(`Запрет менять начало важнее предложения модели: ${text}`, () => {
    const event = structuredClone(minuteEvent)
    const result = timedEdit(text, { eventDate: '2026-12-28T19:30:00+07:00', dateEnd: '2026-12-28T21:00:00+07:00' }, event)
    assert.equal(result.question, '')
    assert.equal(result.steps.length, 1)
    const step = result.steps[0]
    assert.deepEqual(step.patch, { dateEnd: '2026-12-28T14:00:00.000Z' })
    assert.equal({ ...step.before, ...step.patch }.eventDate, minuteEvent.eventDate)
    assert.deepEqual(event, minuteEvent)
  })
}

for (const text of keepEndRequests) {
  test(`Запрет менять окончание исключает сдвиг длительности: ${text}`, () => {
    for (const extra of [{ dateEnd: minuteEvent.dateEnd }, { dateEnd: '2026-12-28T22:00:00+07:00' }, { dateEnd: null }, {}]) {
      const event = structuredClone(minuteEvent)
      const result = timedEdit(text, { eventDate: '2026-12-28T14:00:00+07:00', ...extra }, event)
      assert.equal(result.question, '')
      assert.equal(result.steps.length, 1)
      const step = result.steps[0]
      assert.equal(step.patch.eventDate, '2026-12-28T07:00:00.000Z')
      assert.equal(new Date({ ...step.before, ...step.patch }.dateEnd).toISOString(), '2026-12-28T09:30:00.000Z')
      assert.deepEqual(event, minuteEvent)
    }
  })
}

test('Начало позже сохраняемого окончания проходит действующий путь инверсии', () => {
  for (const extra of [{ dateEnd: minuteEvent.dateEnd }, { dateEnd: '2026-12-28T22:00:00+07:00' }, {}]) {
    assert.throws(() => timedEdit('Перенеси начало на 19:00, окончание оставь как есть', {
      eventDate: '2026-12-28T19:00:00+07:00', ...extra,
    }, minuteEvent), { status: 400, code: AI_EDIT_INVERTED_INTERVAL, message: /Начало не может быть позже окончания/ })
  }
})

for (const text of shortMoveRequests) {
  test(`Короткая команда сдвигает начало и сохраняет длительность: ${text}`, () => {
    const event = structuredClone(minuteEvent)
    const result = timedEdit(text, { eventDate: '2026-12-28T19:00:00+07:00', dateEnd: minuteEvent.dateEnd }, event)
    assert.equal(result.question, '')
    assert.equal(result.steps.length, 1)
    assert.deepEqual(result.steps[0].patch, { eventDate: '2026-12-28T12:00:00.000Z', dateEnd: '2026-12-28T13:30:00.000Z' })
    assert.deepEqual(event, minuteEvent)
  })
}

test('Отсутствующую запрошенную границу уточняют, не подменяют другой', () => {
  for (const text of [...keepStartRequests, ...keepEndRequests, ...shortMoveRequests]) {
    const missingEnd = keepStartRequests.includes(text)
    for (const patch of [missingEnd ? { eventDate: '2026-12-28T19:30:00+07:00' } : { dateEnd: minuteEvent.dateEnd },
      missingEnd ? { dateEnd: null } : { eventDate: null }, {}, { description: 'Не относится ко времени' }]) {
      const result = timedEdit(text, patch, minuteEvent)
      assert.match(result.question, missingEnd ? /Уточните окончание/ : /Уточните начало/)
      assert.deepEqual(result.steps, [])
    }
  }
})

test('Короткий перенос не распознаётся в диапазонах, длительности, отрицаниях, комментариях и задачах', () => {
  const patch = { eventDate: '2026-12-28T07:00:00.000Z', dateEnd: '2026-12-28T09:00:00.000Z' }
  for (const text of ['Перенеси на другое время', 'Перенеси на 14:00–16:00', 'Перенеси на время с 14:00 до 16:00',
    'Перенеси на семь вечера до девяти', 'Перенеси на 14:00 с длительностью 2 часа', 'Перенеси на 14:00 на два часа',
    'Перенеси на 14:00, окончание на 16:00', 'Перенеси на 14:00, начало на 15:00',
    'Не перенеси на 14:00', 'Не надо: перенеси на 14:00', 'В комментарии напиши: перенеси на 14:00',
    'В заметке напиши: перенеси мероприятие на 14:00', 'Перенеси задачу на 14:00',
    'Перенеси на 14:00 или 15:00', 'Оставь начало как есть',
    '\nВопрос помощника: Перенеси на 14:00', '\nВопрос помощника: Перенеси на 14:00\nУточнение: Да']) {
    assert.deepEqual(timedEdit(text, patch, minuteEvent).steps[0].patch, patch, text)
  }
})

test('Вопрос помощника не становится запретом сдвигать окончание или командой менять начало', () => {
  for (const text of shortMoveRequests) {
    const result = timedEdit(`${text}\nВопрос помощника: Окончание оставь как есть`, {
      eventDate: '2026-12-28T19:00:00+07:00', dateEnd: minuteEvent.dateEnd,
    }, minuteEvent)
    assert.deepEqual(result.steps[0].patch, { eventDate: '2026-12-28T12:00:00.000Z', dateEnd: '2026-12-28T13:30:00.000Z' })
  }
  const result = timedEdit(`${keepStartRequests[0]}\nВопрос помощника: Перенеси начало на 19:30`, {
    eventDate: '2026-12-28T19:30:00+07:00', dateEnd: '2026-12-28T21:00:00+07:00',
  }, minuteEvent)
  assert.deepEqual(result.steps[0].patch, { dateEnd: '2026-12-28T14:00:00.000Z' })
})
