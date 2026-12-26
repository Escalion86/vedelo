import test from 'node:test'
import assert from 'node:assert/strict'
import { aiDebtMonth, aiEventReference, aiPaymentDateTime, aiTimeZone, paymentDateTimeSource } from './aiEventReference.mjs'
import { fullPaymentDetails } from './aiTransactionRequest.mjs'

const now = new Date('2026-12-19T04:30:00Z')
const zone = 'Asia/Krasnoyarsk'
const reference = text => aiEventReference(text, zone, now)

test('время словами перед транзакцией сужает поиск до минуты', () => {
  for (const prefix of ['За', 'Добавь за']) {
    const result = reference(`${prefix} мероприятие 22 декабря в девятнадцать тридцать транзакцию на 12000 рублей`)
    assert.equal(result.hasTime, true)
    assert.equal(result.start.toISOString(), '2026-12-22T12:30:00.000Z')
    assert.equal(result.end.toISOString(), '2026-12-22T12:31:00.000Z')
    assert.equal(result.originalDate, 'мероприятие 22 декабря в девятнадцать тридцать')
  }
})

test('находит начало прошедшего мероприятия в местном времени с точностью до минуты', () => {
  for (const phrase of [
    'Создай две транзакции для мероприятия которое прошло 18 декабря в 19:20.',
    'Внеси расход по заказу от 18.12.2026 в 19.20',
    'Добавь к мероприятию, которое состоялось 18 декабря 2026 года, в 19:20 доход',
  ]) {
    const { start, end } = reference(phrase)
    assert.equal(start.toISOString(), '2026-12-18T12:20:00.000Z')
    assert.equal(end - start, 60000)
  }
})

test('без времени используется весь день, в январе прошедший декабрь относится к предыдущему году', () => {
  const { start, end } = aiEventReference('для мероприятия, которое прошло 18 декабря', zone, new Date('2027-01-02T00:00Z'))
  assert.equal(start.toISOString(), '2026-12-17T17:00:00.000Z')
  assert.equal(end.toISOString(), '2026-12-18T17:00:00.000Z')
  assert.equal(reference('по заказу 31 декабря').end.toISOString(), '2026-12-31T17:00:00.000Z')
})

test('дата операции и дата в вопросе помощника не определяют время начала', () => {
  assert.equal(reference('Добавь к заказу оплату от 18 декабря в 19:20'), null)
  assert.equal(reference('Добавь доход\nВопрос помощника: Для заказа 18 декабря?\nУточнение: да'), null)
  assert.ok(reference('к мероприятию 31 февраля в 18:00').question)
  assert.equal(aiTimeZone('bad'), zone)
})

test('при ошибке поиска можно поправить время, а уточнение даты платежа не меняет цель', () => {
  const phrase = 'Добавь две транзакции к заказу 18 декабря в 18:20'
  assert.equal(reference(phrase + '\nВопрос помощника: Совпадений нет.\nУточнение: в 19:20').start.toISOString(), '2026-12-18T12:20:00.000Z')
  assert.equal(reference(phrase + '\nВопрос помощника: Дата операций?\nУточнение: 19 декабря').start.toISOString(), '2026-12-18T11:20:00.000Z')
})

test('в голосовом запросе выделяет точный исходный фрагмент работы, а не время операций', () => {
  const phrase = 'Создай в мероприятии 18 декабря, которое было в 19 часов 20 минут, две транзакции. Первая транзакция — полная оплата 20 тысяч, ой, прошу прощения, 40 тысяч рублей. А вторая транзакция — расход 4 тысячи рублей за рекомендацию. Обе транзакции переводом.'
  const result = reference(phrase + '\nВопрос помощника: На какие дату и время записать операции?\nУточнение: 18 декабря в 20:00')
  assert.equal(result.start.toISOString(), '2026-12-18T12:20:00.000Z')
  assert.equal(result.end.toISOString(), '2026-12-18T12:21:00.000Z')
  assert.equal(result.hasTime, true)
  assert.equal(result.originalDate, 'мероприятии 18 декабря, которое было в 19 часов 20 минут')
  assert.deepEqual(result.referenceReplies, [])
  const capitalized = 'Мероприятие 18 декабря в 19 часов 20 минут'
  assert.equal(reference(capitalized + ', полная оплата').originalDate, capitalized)
})

test('понимает часы без минут и словесное время; учитывает год и часовой пояс', () => {
  assert.equal(reference('Мероприятие 18 декабря в 19 часов').start.toISOString(), '2026-12-18T12:00:00.000Z')
  assert.equal(reference('Мероприятие 18 декабря в двадцать один час пять минут').start.toISOString(), '2026-12-18T14:05:00.000Z')
  const past = aiEventReference('Заказ 18 декабря, который был в девятнадцать часов двадцать минут', 'Europe/Moscow', new Date('2027-01-02T00:00Z'))
  assert.equal(past.start.toISOString(), '2026-12-18T16:20:00.000Z')
  assert.equal(past.year, 2026)
})

test('уточнение начала меняет выбор, но сохраняет исходную ссылку и не поглощает другие указания', () => {
  const phrase = 'Для мероприятия 18 декабря в 18 часов внеси оплату.'
  const prefix = phrase + '\nВопрос помощника: Уточните время начала.\nУточнение: '
  const timeOnly = reference(prefix + 'в 19 часов 20 минут.')
  assert.equal(timeOnly.start.toISOString(), '2026-12-18T12:20:00.000Z')
  assert.equal(timeOnly.originalDate, 'мероприятия 18 декабря в 18 часов')
  assert.deepEqual(timeOnly.referenceReplies, ['в 19 часов 20 минут.'])
  const dateAndTime = '19 декабря в 19 часов'
  assert.equal(reference(prefix + dateAndTime).start.toISOString(), '2026-12-19T12:00:00.000Z')
  assert.deepEqual(reference(prefix + dateAndTime).referenceReplies, [dateAndTime])
  const named = reference(prefix + 'Мероприятие 19 декабря в 19 часов и пять минут.')
  assert.equal(named.start.toISOString(), '2026-12-19T12:05:00.000Z')
  assert.deepEqual(named.referenceReplies, ['мероприятие 19 декабря в 19 часов и пять минут.'])
  assert.deepEqual(reference(prefix + dateAndTime + ' и добавь расход 4000').referenceReplies, [])
  assert.equal(reference(prefix + 'оплату от 19 декабря в 19 часов').start.toISOString(), '2026-12-18T11:00:00.000Z')
  assert.ok(reference(prefix + 'в 25 часов').question)
})

test('отбрасывает невалидное время и не читает сумму или дату операции как время работы', () => {
  for (const time of ['в 24 часа', 'в 19 часов 60 минут', 'в 19 часов 150 минут', 'в 19 часов девяносто минут', 'в 19:2', 'в 19:20:30']) {
    assert.ok(reference(`Заказ 18 декабря ${time}`).question, time)
  }
  for (const suffix of [' в 20 тысяч рублей', ' 20.00 рублей', ', оплату зачисли 19 декабря в 20 часов']) {
    const result = reference('Заказ 18 декабря' + suffix)
    assert.equal(result.hasTime, false, suffix)
    assert.equal(result.originalDate, 'Заказ 18 декабря')
  }
})

test('время операции с единицами времени не добавляет групп экспортируемому шаблону', () => {
  const source = new RegExp(`^(${paymentDateTimeSource})$`, 'u')
  for (const [value, iso] of [
    ['18 декабря в 20 часов', '2026-12-18T13:00:00.000Z'],
    ['18 декабря в 20 часов 15 минут', '2026-12-18T13:15:00.000Z'],
    ['18.12.2025 в 20:15', '2025-12-18T13:15:00.000Z'],
  ]) {
    assert.deepEqual(source.exec(value)?.slice(1), [value])
    assert.equal(aiPaymentDateTime(value, zone, 2026), iso)
  }
  for (const value of ['18 декабря в 25 часов', '18 декабря в 20 часов 65 минут', '31 февраля в 20 часов', '18 декабря 20 тысяч рублей', '18 декабря в 20:00:15']) {
    assert.equal(aiPaymentDateTime(value, zone, 2026), null, value)
  }
  assert.equal(source.test('18 декабря 20 тысяч рублей'), false)
  assert.equal(source.test('18 декабря в 20'), false)
})

test('разбор полной оплаты использует время операции с часами и минутами отдельно от начала', () => {
  const text = 'За мероприятие 18 декабря в 19 часов 20 минут полная оплата; расход 4000. Обе на 18 декабря в 20 часов 15 минут переводом.'
  const target = reference(text)
  assert.equal(target.start.toISOString(), '2026-12-18T12:20:00.000Z')
  const result = fullPaymentDetails(text, { reference: target, timeZone: zone, year: target.year })
  assert.deepEqual(result, { items: [
    { type: 'income', category: 'final_payment', amount: undefined, date: '2026-12-18T13:15:00.000Z', paymentMethod: 'transfer' },
    { type: 'expense', category: 'expense', amount: 4000, date: '2026-12-18T13:15:00.000Z', paymentMethod: 'transfer' },
  ] })
})

test('запрос долга за месяц не включает запросы конкретного клиента или дня', () => {
  const result = aiDebtMonth('Сколько мне должны за декабрьские мероприятия?', zone, now)
  assert.equal(result.start.toISOString(), '2026-11-30T17:00:00.000Z')
  assert.equal(result.end.toISOString(), '2026-12-31T17:00:00.000Z')
  assert.equal(aiDebtMonth('Сколько мне должны за 18 декабря?', zone, now), null)
  assert.equal(aiDebtMonth('Сколько мне должны за заказы Анны за декабрь?', zone, now), null)
})
