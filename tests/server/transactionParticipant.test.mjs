import test from 'node:test'
import assert from 'node:assert/strict'
import { transactionParticipant } from '../../server/transactionParticipant.mjs'

const main = '1'.repeat(24)
const guest = '2'.repeat(24)
const other = '3'.repeat(24)
const event = {
  _id: 'job', tenantId: 'company', clientId: main, otherContacts: [{ clientId: guest }],
}
const clients = {
  exists: async (filter) => {
    assert.deepEqual(filter, { _id: guest, tenantId: 'company' })
    return true
  },
}
const check = (body, options) => transactionParticipant({
  tenantId: 'company', event, clients, category: 'other', body, ...options,
})

test('Отдельный участник не заменяет владельца работы, назначение не заменяет комментарий', async () => {
  assert.deepEqual(await check({ partyClientId: guest, customPurpose: '  Пробная съёмка  ', comment: 'тест' }),
    { fields: { partyClientId: guest, customPurpose: 'Пробная съёмка' } })
  assert.deepEqual(await check({ partyClientId: main }), { fields: { partyClientId: null } })
  assert.deepEqual(await check({ customPurpose: 'Оплата' }, { event: null }), { fields: { customPurpose: 'Оплата' } })
})

test('Отклоняет чужую работу, чужой контакт, контакт вне списка, операторы и платёж с распределением', async () => {
  for (const [partyClientId, extra] of [
    [guest, { event: { ...event, tenantId: 'foreign' } }],
    [guest, { clients: { exists: async ({ tenantId }) => tenantId === 'foreign' } }],
    [other, {}], [guest, { event: null }], [guest, { split: {} }],
    [{ $ne: null }, {}], [[guest], {}], ['invalid', {}],
  ]) assert.equal((await check({ partyClientId }, extra)).status, 400)
})

test('Старая форма сохраняет участника, явное снятие и новая работа не переносят старую связь', async () => {
  const existing = { partyClientId: guest, eventId: event._id, customPurpose: 'Пример' }
  const historic = { existing, event: { ...event, otherContacts: [] } }
  assert.deepEqual(await check({}, historic), { fields: {} })
  assert.deepEqual(await check({ partyClientId: guest }, historic), { fields: {} })
  assert.deepEqual(await check({ partyClientId: null }, historic), { fields: { partyClientId: null } })
  assert.deepEqual(await check({}, { existing, event: null }), { fields: { partyClientId: null } })
  assert.deepEqual(await check({}, { existing, split: {} }), { fields: { partyClientId: null, customPurpose: '' } })
  assert.equal((await check({ partyClientId: guest }, {
    existing, event: { ...event, _id: 'different', otherContacts: [] },
  })).status, 400)
})

test('Назначение ограничено 80 символами и категорией «Другое»', async () => {
  for (const value of ['а'.repeat(81), { $gt: 1 }, ['текст']]) {
    assert.equal((await check({ customPurpose: value })).status, 400)
  }
  assert.equal((await check({ customPurpose: 'Пакет' }, { category: 'deposit' })).status, 400)
  assert.equal((await check({ customPurpose: 'Пакет' }, { split: {} })).status, 400)
})
