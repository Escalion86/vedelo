import test from 'node:test'
import assert from 'node:assert/strict'
import { parseAiTransactionRequest as parse, paymentAmountCorrection } from './aiTransactionRequest.mjs'

test('only an unambiguous numbered amount can bypass a new model call', () => {
  for (const text of ['Вторая — 4 500', 'вторая 4500', 'вторая транзакция на 4,5 тысячи рублей'])
    assert.deepEqual(paymentAmountCorrection(text), { index: 1, amount: 4500 })
  for (const text of ['вторая 18 декабря', 'вторая в 19:20', 'вторая 4500 наличными', 'первая 10, вторая 20'])
    assert.equal(paymentAmountCorrection(text), null)
})

const request = 'создай две транзакции для мероприятия которое прошло 18 декабря в 19:20. Одна транзакция доход на 20 тысяч рублей, а вторая расход на 4 тысячи рублей'
const pair = {
  requested: true, count: 2,
  items: [{ type: 'income', amount: 20000 }, { type: 'expense', amount: 4000 }],
}

test('extracts the two operations without treating the work date or time as money', () => {
  for (const text of [
    request,
    'Внеси в мероприятие доход 20000, расход 4000',
    'Запиши доход 20 000 и расход 4 000 к заказу',
    'Добавь две транзакции. Доход двадцать тысяч, расход четыре тысячи',
    'Создай 2 транзакции 18.12 в 19:20. 20 тысяч доход и 4000 ₽ расход',
    'Доход 20к и расход 4 тыс. по мероприятию',
  ]) assert.deepEqual(parse(text), pair, text)
})

test('recognizes requests with prepositions, counts and plural payment names', () => {
  for (const text of [
    'Добавь две оплаты к заказу',
    'Добавь в мероприятие две транзакции',
    'Внеси 2 платежа по заказу',
    'Пожалуйста, создай две операции для мероприятия',
    'Запиши к юбилею Анны два расхода, на такси и цветы',
    'Добавь к свадьбе Анны два платежа по 4000 рублей',
    'Доход и расход по мероприятию',
  ]) assert.equal(parse(text).count, 2, text)
  assert.equal(parse('Добавь к заказу Анны оплату').requested, true)
  assert.equal(parse('Зафиксируй платежи по заказу').count, null)
  assert.deepEqual(parse('Внеси три платежа по 4000 к заказу 31 декабря').items,
    [{ amount: 4000 }, { amount: 4000 }, { amount: 4000 }])
  assert.deepEqual(parse('Добавь к заказу 2 оплаты 5000 и 10 тысяч').items,
    [{ amount: 5000 }, { amount: 10000 }])
  assert.deepEqual(parse('Внеси доход 2,5 тысячи, расход 120,50 ₽').items,
    [{ type: 'income', amount: 2500 }, { type: 'expense', amount: 120.5 }])
  assert.deepEqual(parse('Внеси в заказ Иванова два дохода и один расход').items,
    [{ type: 'income' }, { type: 'income' }, { type: 'expense' }])
  assert.deepEqual(parse('Внеси расход без мероприятия 500 сегодня наличными').items,
    [{ type: 'expense', amount: 500 }])
})

test('does not turn a description, question or correction into a new payment', () => {
  for (const text of [
    'Свадьба Анны в субботу в шесть, задаток десять тысяч.',
    'Создай мероприятие на пятницу, стоимость 20 000, задаток 4 тысячи',
    'Оформи новый заказ на 20 тысяч, предоплата 4000, оплата на месте',
    'Сколько транзакций было в мероприятии?',
    'Подскажи, как добавить две транзакции для мероприятия?',
    'Покажи доход и расход по мероприятию',
    'Не добавляй транзакции, только исправь комментарий',
    'Исправь сумму оплаты с 5000 на 4500',
    'Добавь задачу записать расход на дорогу',
    'Добавь в мероприятие срок оплаты',
    'Запиши комментарий к заказу про доход и расход',
  ]) assert.equal(parse(text).requested, false, text)
})

test('applies numbered corrections to the original rows and ignores quoted AI questions', () => {
  const first = request + '\nВопрос помощника: Доход 9 000 ₽? Создать 3 операции?\nУточнение: вторая — 4 500'
  const second = first + '\nВопрос помощника: Как оплачен расход на 4 000?\nУточнение: вторая наличными'
  assert.deepEqual(parse(second).items, [pair.items[0], { type: 'expense', amount: 4500, paymentMethod: 'cash' }])
  assert.deepEqual(parse(request + '\nУточнение: обе 18 декабря в 19:20, первая переводом, вторая наличными').items,
    [{ ...pair.items[0], paymentMethod: 'transfer' }, { ...pair.items[1], paymentMethod: 'cash' }])
  assert.deepEqual(parse(request + '\nУточнение: обе наличными').items,
    pair.items.map((row) => ({ ...row, paymentMethod: 'cash' })))
  assert.deepEqual(parse(request + '\nУточнение: обе 18 декабря 2026, доход переводом, расход наличными').items,
    [{ ...pair.items[0], paymentMethod: 'transfer' }, { ...pair.items[1], paymentMethod: 'cash' }])
})
