import test from 'node:test'
import assert from 'node:assert/strict'
import { buildAiEditSteps, validateAiEditPatch } from './aiEditContract.mjs'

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
    { question: 'Уточните способ', steps: [] })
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
  assert.deepEqual(buildAiEditSteps({ question: 'Какая оплата?', actions: [payment] }, snapshot), { question: 'Какая оплата?', steps: [] })
})
test('closed orders, repeated targets and invalid duration are rejected', () => {
  assert.throws(() => build([], { ...snapshot, event: { ...snapshot.event, status: 'closed' } }))
  const action = { entity: 'event', id: 'e', operation: 'update', patch: { contractSum: 5 } }
  assert.throws(() => build([action, action]), /несколько раз/)
  assert.throws(() => build([{ ...action, patch: { dateEnd: '2026-10-20T10:00:00Z' } }]), /Начало/)
})
