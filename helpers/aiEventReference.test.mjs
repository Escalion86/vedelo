import test from 'node:test'
import assert from 'node:assert/strict'
import { aiDebtMonth, aiEventReference, aiTimeZone } from './aiEventReference.mjs'

const now = new Date('2026-12-19T04:30:00Z')
const zone = 'Asia/Krasnoyarsk'
const reference = text => aiEventReference(text, zone, now)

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

test('запрос долга за месяц не включает запросы конкретного клиента или дня', () => {
  const result = aiDebtMonth('Сколько мне должны за декабрьские мероприятия?', zone, now)
  assert.equal(result.start.toISOString(), '2026-11-30T17:00:00.000Z')
  assert.equal(result.end.toISOString(), '2026-12-31T17:00:00.000Z')
  assert.equal(aiDebtMonth('Сколько мне должны за 18 декабря?', zone, now), null)
  assert.equal(aiDebtMonth('Сколько мне должны за заказы Анны за декабрь?', zone, now), null)
})
