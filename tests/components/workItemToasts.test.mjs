import test from 'node:test'
import assert from 'node:assert/strict'
import { workItemToasts } from '../../helpers/workItemToasts.mjs'

test('Тосты заказа и мероприятия используют выбранную терминологию', () => {
  const orders = workItemToasts({ custom: { primaryEntityTerminology: 'orders' } })
  assert.equal(orders.update.success, 'Заказ сохранён')
  assert.equal(orders.add.success, 'Заказ создан')
  assert.equal(orders.delete.error, 'Не удалось удалить заказ')
  assert.equal(orders.cancel.success, 'Заказ отменён')
  const events = workItemToasts()
  assert.equal(events.update.success, 'Мероприятие сохранено')
  assert.equal(events.add.success, 'Мероприятие создано')
  assert.equal(events.close.success, 'Мероприятие закрыто')
  assert.equal(events.activate.error, 'Не удалось активировать мероприятие')
})
