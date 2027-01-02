import test from 'node:test'
import assert from 'node:assert/strict'
import { aiAssistantTarget, explicitAiEventRequestKind } from './aiEventRequestKind.mjs'
import { aiEventReference } from './aiEventReference.mjs'
import { fullPaymentDetails, parseAiTransactionRequest as parse, paymentAmountCorrection, paymentInstructionSource, paymentSpeech, recoverPaymentSpeech, resolvePaymentSpeech, simplePaymentSpeech } from './aiTransactionRequest.mjs'

test('телефон в реквизитах клиента не сумма, а следующий расход сохраняется', () => {
  for (const phone of ['7 9 9 9 1 1 1 2 2 3 3', '89991112233', '+7 (999) 111-22-33', '999 111 22 33']) {
    const text = `Добавь задаток 15 000 рублей переводом: клиент: ${phone}`
    assert.deepEqual(parse(text).items, [{ amount: 15000 }])
    assert.deepEqual(parse(`${text}, и добавь расход 700 рублей`).items.map(item => item.amount), [15000, 700])
  }
  assert.deepEqual(parse('Добавь доход 7 рублей переводом').items, [{ type: 'income', amount: 7 }])
})

test('минуты не склеиваются с количеством транзакций', () => {
  for (const time of ['19:20', '19.20', '19:00', '19:30']) {
    for (const count of ['две', '2']) {
      const text = `Добавь к мероприятию 18 декабря в ${time} ${count} транзакции: доход 40000 и расход 4000`
      assert.deepEqual(parse(text), {
        requested: true, count: 2,
        items: [{ type: 'income', amount: 40000 }, { type: 'expense', amount: 4000 }],
      }, text)
      assert.equal(paymentInstructionSource(text), `к мероприятию 18 декабря в ${time} 2 транзакции: доход 40000 и расход 4000`)
    }
  }
  assert.equal(parse('Добавь к мероприятию 18 декабря в 19:20 двадцать две транзакции').count, 22)
})

test('короткая фраза «за мероприятие … транзакцию» распознаётся как операция существующей записи', () => {
  const text = 'За мероприятие 22 декабря в 16:30 транзакцию на сумму 12 тысяч рублей, остаток оплаты переводом.'
  assert.deepEqual(parse(text), { requested: true, count: null, items: [{ amount: 12000 }] })
  assert.equal(paymentInstructionSource(text), 'транзакцию на сумму 12 тысяч рублей, остаток оплаты переводом.')
  for (const allowQuestion of [false, true]) assert.equal(explicitAiEventRequestKind(text, { allowQuestion }), 'edit')
  assert.equal(aiAssistantTarget(text), null)
  for (const variant of [
    'За мероприятие завтра в 19:30 транзакцию на 12 тысяч рублей переводом.',
    'За мероприятие, которое прошло 22 декабря в 16:30, транзакцию на 12 тысяч рублей переводом.',
    'Добавь за мероприятие 22 декабря в 16:30 транзакцию на сумму 12 тысяч рублей переводом.',
    'Внеси за заказ 18 декабря в 19:00 оплату 5000 рублей наличными.',
    'Запиши за мероприятие 22 декабря расход 4000 на такси.',
    'По заказу 18 декабря 2026 в 19:00 оплату 5000 рублей наличными.',
    'За мероприятие 22 декабря в 16:30, остаток оплаты 12 тысяч рублей переводом.',
  ]) assert.equal(parse(variant).requested, true, variant)
  for (const bad of [
    'За мероприятие 22 декабря в 16:30 обсудили транзакцию на 12 тысяч рублей.',
    'За мероприятие, которое прошло 22 декабря в 16:30, обсудили транзакцию на 12 тысяч рублей.',
    'За мероприятие 22 декабря в 16:30 обещали полную оплату завтра.',
    'Свадьба Анны в субботу в шесть, задаток десять тысяч.',
    'За мероприятие 22 декабря в 16:30 транзакцию не вноси.',
  ]) assert.equal(parse(bad).requested, false, bad)
})

test('минуты начала мероприятия не задают число платежей', () => {
  for (const time of ['19:30', '19.30']) {
    const text = `Добавь за мероприятие завтра в ${time} транзакцию на сумму 12000 рублей переводом`
    assert.deepEqual(parse(text), { requested: true, count: null, items: [{ amount: 12000 }] })
  }
})

test('произнесённые минуты не задают количество транзакций', () => {
  const text = 'Добавь за мероприятие завтра в девятнадцать тридцать транзакцию на 12000 рублей'
  assert.deepEqual(parse(text), { requested: true, count: null, items: [{ amount: 12000 }] })
})

for (const prefix of ['За', 'Добавь за']) {
  test(`${prefix} мероприятие: сотни после тысяч с валютой и без неё`, () => {
    for (const currency of [' рублей', '']) {
      const text = `${prefix} мероприятие 22 декабря в 19:30 транзакцию на двенадцать тысяч пятьсот${currency} переводом`
      assert.deepEqual(parse(text), { requested: true, count: null, items: [{ amount: 12500 }] }, text)
      assert.ok(paymentInstructionSource(text).endsWith(`транзакцию на 12500${currency} переводом`))
    }
    const spoken = `${prefix} мероприятие 22 декабря в девятнадцать тридцать транзакцию на 12000 рублей`
    assert.deepEqual(parse(spoken), { requested: true, count: null, items: [{ amount: 12000 }] })
  })
}

for (const tail of ['платёж 12000 заблокирован банком', 'платёж 12000 прошёл', 'платёж на 12000 переводом?',
  'платёж 12000 поступил ли', 'транзакцию на 12000 рублей банк не провёл']) {
  test(`без глагола не принимать за команду: ${tail}`, () => {
    const text = `За мероприятие 22 декабря в 19:30 ${tail}`
    assert.deepEqual(parse(text), { requested: false, count: null, items: [] })
    assert.equal(paymentInstructionSource(text), '')
  })
}

for (const tail of ['платёж 12000 отклонён банком', 'платёж 12000, плательщик отказался платить']) {
  test(`не является поручением: ${tail}`, () => {
    const text = `За мероприятие 22 декабря в 16:30 ${tail}`
    assert.equal(parse(text).requested, false)
    assert.equal(paymentInstructionSource(text), '')
  })
}

test('отказ и обещание с суммой не являются короткой командой оплаты', () => {
  for (const tail of ['транзакцию 12000 не вноси', 'оплату 12000 обещали', 'платёж 12000 ожидается', 'транзакцию 12000 отменили'])
    assert.equal(parse(`За мероприятие завтра в 19:30 ${tail}`).requested, false, tail)
})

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

test('полная оплата: поправка начала не подменяет время операций, минуты не становятся суммами', () => {
  const text = 'За мероприятие 18 декабря в 19:01 полная оплата; расход 4,5 тысячи. Обе на 18 декабря в 20:25.' +
    '\nВопрос помощника: Совпадений нет.\nУточнение: в 19:00.' +
    '\nВопрос помощника: Наличными или переводом?\nУточнение: первая картой, вторая наличными.'
  const timeZone = 'Asia/Krasnoyarsk', year = 2026
  const reference = aiEventReference(text, timeZone, new Date('2026-12-19T00:00:00Z'))
  assert.equal(reference.start.toISOString(), '2026-12-18T12:00:00.000Z')
  assert.deepEqual(fullPaymentDetails(text, { reference, timeZone, year }).items, [
    { type: 'income', category: 'final_payment', amount: undefined, date: '2026-12-18T13:25:00.000Z', paymentMethod: 'transfer' },
    { type: 'expense', category: 'expense', amount: 4500, date: '2026-12-18T13:25:00.000Z', paymentMethod: 'cash' },
  ])
  for (const phrase of ['Полная оплата; расход 4000. Обе на 31 февраля в 20:00.',
    'Полная оплата; расход 4000. Обе на 18 декабря в 20:00. Обе на 18 декабря в 19:00.',
    'Полная оплата; расход 4000. Обе наличными и переводом.',
    'Полная оплата; расход 4000; измени договор.']) {
    assert.ok(fullPaymentDetails(phrase, { timeZone, year }).question, phrase)
  }
  assert.equal(explicitAiEventRequestKind('Создай заявку на свадьбу, ожидается полная оплата.'), 'create')
  assert.equal(explicitAiEventRequestKind('Измени комментарий на «полная оплата».'), 'edit')
})

const fullRequest = 'За мероприятие 18 декабря в 19:00 Полная оплата; вторая транзакция на 4000 рублей — расход. Обе транзакции указаны на 18 декабря в 20:00.'
const fullDetails = text => {
  const timeZone = 'Asia/Krasnoyarsk', year = 2026
  const reference = aiEventReference(text, timeZone, new Date('2026-12-19T00:00:00Z'))
  assert.equal(reference.start.toISOString(), '2026-12-18T12:00:00.000Z')
  return fullPaymentDetails(text, { reference, timeZone, year })
}
const clarification = reply => '\nВопрос помощника: Уточните данные операций.\nУточнение: ' + reply
const fullRows = (firstMethod, secondMethod) => [
  { type: 'income', category: 'final_payment', amount: undefined, date: '2026-12-18T13:00:00.000Z', paymentMethod: firstMethod },
  { type: 'expense', category: 'expense', amount: 4000, date: '2026-12-18T13:00:00.000Z', paymentMethod: secondMethod },
]

test('полная оплата: явная сумма с точкой или запятой не заменяется остатком', () => {
  for (const [value, expected] of [['10.00', 10], ['10,05', 10.05], ['10.01 ₽', 10.01], ['18 000,50 ₽', 18000.5], ['двадцать пять тысяч', 25000]]) {
    const text = fullRequest.replace('Полная оплата', 'Полная оплата ' + value) + clarification('обе наличными')
    const rows = fullRows('cash', 'cash')
    rows[0].amount = expected
    assert.deepEqual(fullDetails(text), { items: rows }, value)
  }
})

test('полная оплата: целиком проверяет сумму, не принимает фрагмент, знак или ноль', () => {
  for (const value of ['4000 000', '20 5 тысяч', '4.000', '4 наличными 000', '4 наличными тысячи', '-4000', '−4000', '0', '10000000001', '4000 или 4500', 'не знаю сколько']) {
    for (const text of [fullRequest.replace('4000', value), fullRequest.replace('Полная оплата', 'Полная оплата ' + value)]) {
      const { items, question } = fullDetails(text + clarification('обе наличными'))
      assert.ok(question, text)
      assert.equal(items, undefined, text)
    }
    assert.equal(paymentAmountCorrection('вторая ' + value), null, value)
  }
  assert.ok(fullDetails(fullRequest.replace('Полная оплата', 'Полная оплата 18.12') + clarification('обе наличными')).question)
  assert.equal(paymentAmountCorrection('вторая 18.12'), null)
  assert.deepEqual(paymentAmountCorrection('вторая 10.00'), { index: 1, amount: 10 })
})

test('полная оплата: поправка суммы относится только к названной операции', () => {
  const text = fullRequest.replace('Полная оплата', 'Полная оплата 10.00').replace('4000', '4000 000')
  const methods = clarification('обе наличными')
  assert.ok(fullDetails(text + methods + clarification('первую 18000')).question)
  const rows = fullRows('cash', 'cash')
  rows[0].amount = 18000
  assert.deepEqual(fullDetails(text + methods + clarification('вторая 4000') + clarification('первую 18000')), { items: rows })
  const missingExpense = fullRequest.replace('вторая транзакция на 4000 рублей — расход', 'расход') + methods
  assert.ok(fullDetails(missingExpense).question)
  assert.deepEqual(fullDetails(missingExpense + clarification('вторая 4000')), { items: fullRows('cash', 'cash') })
})

test('полная оплата: речь без пунктуации сохраняет две операции и оба времени', () => {
  const text = fullRequest.replace(/[;.]/gu, '').replace(' — ', ' ')
  assert.equal(explicitAiEventRequestKind(text, { allowQuestion: false }), 'edit')
  assert.deepEqual(fullDetails(text + clarification('первую переводом, вторую наличными')), { items: fullRows('transfer', 'cash') })
  assert.deepEqual(fullDetails(text + clarification('первую переводом вторую наличными')), { items: fullRows('transfer', 'cash') })
  assert.deepEqual(fullDetails(text + clarification('обе наличными')), { items: fullRows('cash', 'cash') })
})

test('полная оплата: после ответа без номера принимает адресованные способы', () => {
  const unclear = fullRequest + clarification('наличными')
  assert.ok(fullDetails(unclear).question)
  assert.ok(fullDetails(unclear + clarification('вторую наличными')).question)
  assert.deepEqual(fullDetails(unclear + clarification('обе наличными')), { items: fullRows('cash', 'cash') })
  assert.deepEqual(fullDetails(unclear + clarification('первую переводом') + clarification('вторую наличными')), { items: fullRows('transfer', 'cash') })
})

test('полная оплата: не теряет отрицания, противоречия и лишние операции', () => {
  const unclear = fullRequest + clarification('первую не наличными, вторую наличными')
  assert.ok(fullDetails(unclear).question)
  assert.ok(fullDetails(unclear + clarification('вторую наличными')).question)
  assert.deepEqual(fullDetails(unclear + clarification('первую переводом')), { items: fullRows('transfer', 'cash') })
  const conflict = fullRequest + clarification('обе наличными и переводом')
  assert.ok(fullDetails(conflict).question)
  assert.deepEqual(fullDetails(conflict + clarification('первую переводом, вторую наличными')), { items: fullRows('transfer', 'cash') })
  const conflictingDate = fullRequest + ' Обе на 18 декабря в 19:00.' + clarification('обе наличными')
  assert.ok(fullDetails(conflictingDate).question)
  assert.deepEqual(fullDetails(conflictingDate + clarification('обе на 18 декабря в 20:00')), { items: fullRows('cash', 'cash') })
  assert.equal(explicitAiEventRequestKind(fullRequest.replace('Полная оплата', 'Не получена полная оплата')), 'clarify')
  for (const extra of ['; расход 4000', '; третья транзакция на 500', '; расход', '; не расход 500', '; обнови комментарий']) {
    assert.ok(fullDetails(fullRequest + extra + clarification('обе наличными')).question, extra)
  }
})

test('полная оплата: не отбрасывает хвост после даты из ответа о выборе записи', () => {
  const text = fullRequest + '\nВопрос помощника: Совпадений нет.\nУточнение: мероприятие 18 декабря в 19:00 и добавь расход 6000'
  assert.ok(fullDetails(text + clarification('обе наличными')).question)
})

test('узкий разбор: отдельные цитаты, оговорка и только пользовательские данные', () => {
  const originalDate = 'мероприятии 18 декабря, которое было в 19 часов 20 минут'
  const full = 'Первая транзакция — полная оплата 20 тысяч, ой, прошу прощения, 40 тысяч рублей.'
  const fee = 'А вторая транзакция — расход 4 тысячи рублей за рекомендацию.'
  const text = `Создай в ${originalDate}, две транзакции. ${full} ${fee} Обе транзакции переводом.`
  const model = { operations: [{ kind: 'full', quote: full }, { kind: 'referral_out', quote: fee }] }
  const context = { full: true, year: 2026, timeZone: 'Asia/Krasnoyarsk' }
  const question = '\nВопрос помощника: 99 ₽ наличными 12 декабря в 22:22?\nУточнение: '
  const solve = (request, value = model) => resolvePaymentSpeech(paymentSpeech(request, { originalDate }), value, context)
  assert.match(solve(text).question, /дату и время/iu)
  assert.deepEqual(solve(text + question + '18 декабря в 20:00.').items, [
    { type: 'income', amount: 40000, category: 'final_payment', paymentMethod: 'transfer', date: '2026-12-18T13:00:00.000Z' },
    { type: 'expense', amount: 4000, category: 'referral_out', paymentMethod: 'transfer', date: '2026-12-18T13:00:00.000Z' },
  ])
  for (const bad of [
    { operations: [{ kind: 'full', quote: full.split(',')[0] }, model.operations[1]] },
    { operations: [{ kind: 'full', quote: `${full} ${fee}` }] },
    { operations: [model.operations[0], { kind: 'expense', quote: 'расход 4 тысячи рублей' }] },
  ]) assert.equal(solve(text + question + '18 декабря в 20:00', bad).items, undefined)
  for (const extra of ['Перенеси начало на 20:00.', 'И добавь задачу.', 'Пока не перевели.', 'Добавь третий расход 4000 ₽.'])
    assert.equal(solve(`${text} ${extra}` + question + '18 декабря в 20:00').items, undefined, extra)
})

test('остаток и рекомендация: порядок из речи, общие реквизиты и безопасный ответ после старого вопроса', () => {
  const context = { full: false, year: 2026, timeZone: 'Asia/Krasnoyarsk' }
  const expense = 'Расход за рекомендацию — четыре тысячи рублей.'
  const income = 'А остаток оплаты — сорок тысяч рублей.'
  const initial = `Добавь платежи. ${expense} ${income} Оба платежа сделаны 18 декабря в 20:00 переводом.`
  const rows = { operations: [{ kind: 'referral_out', quote: expense }, { kind: 'final_payment', quote: income }] }
  const solve = (source, model = rows) => resolvePaymentSpeech(paymentSpeech(source), model, context)
  const expected = [
    { type: 'expense', category: 'referral_out', amount: 4000, paymentMethod: 'transfer', date: '2026-12-18T13:00:00.000Z' },
    { type: 'income', category: 'final_payment', amount: 40000, paymentMethod: 'transfer', date: '2026-12-18T13:00:00.000Z' },
  ]
  assert.deepEqual(solve(initial).items, expected)
  const transfer = income.replace('рублей.', 'рублей, тоже.')
  const explicit = expense.replace('рублей.', 'рублей переводом.')
  assert.deepEqual(solve(`Внеси платежи. ${explicit} ${transfer} Платежи проведены 18 декабря в 20:00.`, {
    operations: [{ kind: 'referral_out', quote: explicit }, { kind: 'final_payment', quote: transfer }],
  }).items, expected)
  assert.equal(solve(initial, { operations: [rows.operations[0], { ...rows.operations[1], type: 'expense' }] }).items, undefined)
  for (const [source, operations] of [
    [initial.replace(income, 'А остаток оплаты — 40 000 рублей.'), [rows.operations[0], { kind: 'final_payment', quote: 'А остаток оплаты — 40' }]],
    [initial.replace(income + ' ', ''), [rows.operations[0]]],
    [initial.replace(expense, 'Расход за рекомендацию — 4 процента.'), [{ kind: 'referral_out', quote: 'Расход за рекомендацию — 4 процента.' }, rows.operations[1]]],
    [initial.replace('20:00', '25:00'), rows.operations],
    [initial.replace('20:00', '20:00 МСК'), rows.operations],
  ]) assert.equal(solve(source, { operations }).items, undefined, source)
  for (const value of ['минус четыре тысячи рублей', 'четыре с половиной тысячи рублей', 'четыре тысячи евро', 'от 4000 рублей']) {
    const amended = expense.replace('четыре тысячи рублей', value)
    const result = solve(initial.replace(expense, amended), { operations: [{ ...rows.operations[0], quote: amended }, rows.operations[1]] })
    assert.equal(result.items, undefined, value)
    assert.match(result.question, /Сколько вы заплатили за рекомендацию/u)
  }
  const pending = initial.replace('сорок тысяч рублей', '20 или 40 тысяч рублей')
  const pendingModel = { operations: [rows.operations[0], { kind: 'final_payment', quote: income.replace('сорок тысяч рублей', '20 или 40 тысяч рублей') }] }
  for (const reply of ['Остаток оплаты 40 тысяч рублей переводом.', 'Сорок тысяч рублей, остаток оплаты.']) {
    const text = `${pending}\nВопрос помощника: Какую операцию добавить первой?\nУточнение: ${reply}`
    assert.deepEqual(solve(text, pendingModel).items, expected)
  }
  for (const bad of ['расход 40 тысяч рублей', '4 процента', '–4000', '.50', '40 тысяч рублей и добавь ещё расход', 'не добавляй остаток оплаты']) {
    assert.equal(solve(pending + '\nУточнение: ' + bad, pendingModel).items, undefined, bad)
  }
  assert.equal(solve(`${pending}\nУточнение: Добавь ещё расход.\nУточнение: 40 тысяч`, pendingModel).items, undefined)
  for (const extra of [' Отмени платёж.', ' Перенеси встречу.', ' Ещё один расход.', ' Запиши третью операцию.']) {
    const amended = expense + extra
    assert.equal(solve(initial.replace(expense, amended), { operations: [{ ...rows.operations[0], quote: amended }, rows.operations[1]] }).items, undefined)
  }
})

test('после потери черновика восстановление сохраняет границы строк, но не сдвигает «вчера»', () => {
  const context = { full: false, unanchored: true, year: 2026, timeZone: 'Asia/Krasnoyarsk' }
  const text = 'Добавь к мероприятию 18 декабря в 19:20 две транзакции:\nОстаток оплаты 20 или 40 тысяч переводом\nРасход за рекомендацию 4000 рублей наличными\nОбе вчера в 20:00.'
  const speech = reply => paymentSpeech(text + reply, { originalDate: 'мероприятию 18 декабря в 19:20' })
  const withAmount = '\nУточнение: 40 тысяч'
  const ask = recoverPaymentSpeech(speech(withAmount), context)
  assert.match(ask.question, /Укажите дату для всех операций/u)
  const result = recoverPaymentSpeech(speech(withAmount + '\nУточнение: 19 декабря'), context)
  assert.deepEqual(result.items?.map(({ amount, date }) => [amount, date]), [
    [40000, '2026-12-19T13:00:00.000Z'], [4000, '2026-12-19T13:00:00.000Z'],
  ])
})

test('восстановление не назначает короткий ответ произвольной строке', () => {
  const context = { full: false, unanchored: true, year: 2026, timeZone: 'Asia/Krasnoyarsk' }
  const initial = 'Добавь две транзакции. Первая — остаток оплаты 40 тысяч рублей переводом. Вторая — расход за рекомендацию 4 тысячи рублей, тоже переводом. Обе 18 декабря в 20:00.'
  const recover = (...replies) => recoverPaymentSpeech({ initial, replies }, context)
  const orphan = recover('4 тысячи')
  assert.equal(orphan.items, undefined)
  assert.match(orphan.question, /номер|назначение/u)
  assert.deepEqual(orphan.draft.rows.map(row => row.amount), [40000, 4000])
  assert.deepEqual(recover('4 тысячи', 'Вторая операция').items?.map(row => row.amount), [40000, 4000])
  assert.deepEqual(recover('4 тысячи', 'Остаток оплаты 50 тысяч', '№ 2').items?.map(row => row.amount), [50000, 4000])
  assert.equal(recover('4 процента', 'Вторая операция').items, undefined)
})

test('опасная команда не проходит, исправление суммы не считается отрицанием команды', () => {
  assert.equal(explicitAiEventRequestKind('Не добавляй расход 4000 по мероприятию 18 декабря в 19:20'), 'clarify')
  assert.equal(explicitAiEventRequestKind('Полная оплата не двадцать, а сорок тысяч'), 'edit')
  const quote = 'Внеси полную оплату не 20 тысяч, а 40 тысяч переводом 19 декабря в 20:00'
  const context = { full: true, year: 2026, timeZone: 'Asia/Krasnoyarsk' }
  const result = resolvePaymentSpeech(paymentSpeech(quote), { operations: [{ kind: 'full', quote }] }, context)
  assert.deepEqual(result.items?.map(row => row.amount), [40000])
})

test('узкий разбор не превращает приблизительные суммы и проценты в рубли', () => {
  const context = { full: false, year: 2026, timeZone: 'Asia/Krasnoyarsk' }
  for (const amount of ['4 тысячи с чем-то', '4 процента', 'около четырех тысяч', 'приблизительно 4000', '4%']) {
    const quote = `Внеси расход ${amount} наличными 19 декабря в 21:00`
    const speech = paymentSpeech(quote)
    assert.equal(simplePaymentSpeech(speech, context)?.items, undefined, amount)
    const solve = replies => resolvePaymentSpeech({ ...speech, replies }, { operations: [{ kind: 'expense', quote }] }, context)
    for (const replies of [[], [amount]]) {
      const state = solve(replies)
      assert.equal(state.items, undefined, amount)
      assert.match(state.question, /сумма|сколько/iu, amount)
      assert.doesNotMatch(state.question, /или/iu, amount)
    }
    assert.deepEqual(solve([amount, '4 тысячи']).items, [
      { type: 'expense', amount: 4000, category: 'expense', paymentMethod: 'cash', date: '2026-12-19T14:00:00.000Z' },
    ], amount)
  }
})

test('узкий разбор: назначение не теряется и обрывки суммы не склеиваются', () => {
  const context = { full: false, year: 2026, timeZone: 'Asia/Krasnoyarsk' }
  for (const [purpose, category] of [['на налоги', 'taxes'], ['за проезд', 'travel'], ['организатору', 'organizer'], ['возврат клиенту', 'refund']]) {
    const text = `Внеси расход 4000 рублей ${purpose} наличными 19 декабря в 21:00`
    const speech = paymentSpeech(text)
    assert.equal(simplePaymentSpeech(speech, context)?.items[0].category, category, text)
    assert.equal(resolvePaymentSpeech(speech, { operations: [{ kind: 'expense', quote: text }] }, context).items, undefined, text)
  }
  for (const text of ['Внеси расход 4 наличными тысячи 19 декабря в 21:00', 'Внеси расход 4000 наличными 19 декабря в 21:00 за аренду аппаратуры']) {
    const speech = paymentSpeech(text)
    assert.equal(simplePaymentSpeech(speech, context), null, text)
    assert.equal(resolvePaymentSpeech(speech, { operations: [{ kind: 'expense', quote: text }] }, context).items, undefined, text)
  }
})
