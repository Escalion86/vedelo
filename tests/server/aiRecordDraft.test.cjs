const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

async function harness({ fields, clients = [], question = '', questionField, timeZone = 'Asia/Krasnoyarsk' } = {}) {
  const calls = []
  const { load } = await createLoader({
    '@models/SiteSettings': { findOne(filter) {
      assert.deepEqual(filter, { tenantId: 'own' })
      return { select: () => ({ lean: async () => ({ timeZone }) }) }
    } },
    '@models/Clients': { find(filter) {
      assert.deepEqual(filter, { tenantId: 'own' })
      return { select: (keys) => {
        assert.doesNotMatch(keys, /Name|comment|tenantId/)
        return { lean: async () => clients.filter((row) => row.tenantId === filter.tenantId) }
      } }
    } },
    '@server/aiSettings': { getTenantAiSettings: async (tenantId, options) => {
      assert.equal(tenantId, 'own')
      assert.deepEqual(options, { userId: 'user' })
      return {}
    } },
    '@server/aiChatCompletion': { requestAiChatCompletion: async (args) => {
      assert.equal(args.feature, 'event_draft')
      assert.equal(args.purpose, 'command')
      assert.deepEqual(args.settings, { tenantId: 'own', userId: 'user' })
      calls.push(args.messages)
      return { content: JSON.stringify({ question, questionField, fields }) }
    } },
  })
  const { prepareAiRecordDraft } = load('server/aiRecordDraft.js')
  const prepare = (entity, text, more = {}) => prepareAiRecordDraft({ tenantId: 'own', userId: 'user', entity, text, ...more })
  return { calls, prepare }
}

test('new clients keep only supplied contacts, do not send a directory and ignore other tenants', async () => {
  const { prepare, calls } = await harness({
    fields: { clientName: 'Анна', phone: '79991110000', telegram: '@madeup', email: 'fake@example.com' },
    clients: [
      { tenantId: 'other', email: 'anna@example.com' },
      { tenantId: 'own', email: 'directory-only@example.com' },
    ],
  })
  const result = await prepare('client', 'Создай клиента Анна, почта anna@example.com')
  assert.equal(result.intent, 'record')
  assert.equal(result.recordDraft.entity, 'client')
  assert.equal(result.recordDraft.fields.firstName, 'Анна')
  assert.equal(result.recordDraft.fields.email, 'anna@example.com')
  assert.equal(result.recordDraft.fields.phone, null)
  assert.equal(result.recordDraft.fields.telegram, '')
  assert.doesNotMatch(JSON.stringify(calls), /directory-only/)
})

test('duplicate contacts include clipboard and normalized messenger numbers without exposing existing data', async () => {
  const h = await harness({
    fields: { clientName: 'Анна' },
    clients: [{ tenantId: 'own', whatsapp: 89991112233, email: 'anna@example.com', _id: 'private' }],
  })
  for (const result of [
    await h.prepare('client', 'Создай клиента Анна из буфера', { clientPhone: '79991112233' }),
    await h.prepare('client', 'Создай клиента Анна ANNA@example.com'),
  ]) {
    assert.equal(result.intent, 'question')
    assert.match(result.question, /уже есть/)
    assert.doesNotMatch(JSON.stringify(result), /private|@|7999/)
    assert.equal(result.recordDraft, undefined)
  }
  const fresh = await h.prepare('client', 'Создай клиента Анна из буфера', { clientPhone: '79992223344' })
  assert.equal(fresh.recordDraft.fields.phone, 79992223344)
})

test('assistant questions are never a source of contacts', async () => {
  const h = await harness({ fields: { clientName: 'Ирина', email: 'fake@example.com' } })
  const response = await h.prepare('client', 'Создай клиента\nВопрос помощника: Ирина, fake@example.com?\nУточнение: нет')
  assert.equal(response.intent, 'clarify')
  assert.doesNotMatch(JSON.stringify(h.calls), /fake@example/)
})

test('personal task and event use the personal item validator and ISO timestamps', async () => {
  const task = await harness({ fields: { title: ' Позвонить ', description: 'В офис' } })
  assert.deepEqual(await task.prepare('personalItem', 'Задача позвонить в офис', { kind: 'task' }), {
    intent: 'record', recordDraft: { entity: 'personalItem', fields: {
      kind: 'task', title: 'Позвонить', description: 'В офис', startAt: null, endAt: null, remindAt: null,
    } },
  })
  const event = await harness({ timeZone: 'Asia/Novosibirsk', fields: {
    title: 'Встреча', startAt: '2026-12-19T13:00:00+07:00', endAt: '2026-12-19T14:00:00+07:00',
    remindAt: '2026-12-19T12:30:00+07:00',
  } })
  const result = await event.prepare('personalItem', 'Событие встреча 19 декабря с 13 до 14, напомни за полчаса', { kind: 'event' })
  assert.equal(result.recordDraft.fields.startAt, '2026-12-19T06:00:00.000Z')
  assert.equal(result.recordDraft.fields.remindAt, '2026-12-19T05:30:00.000Z')
  assert.match(event.calls[0][0].content, /Asia\/Novosibirsk/)
  for (const fields of [
    { title: 'Встреча', startAt: null },
    { title: 'Встреча', startAt: '2026-12-19T12:00' },
    { title: 'Встреча', startAt: '2026-12-19T15:00Z', endAt: '2026-12-19T14:00Z' },
    { title: 'Встреча', kind: 'task', startAt: '2026-12-19T15:00Z' },
  ]) {
    const invalid = await harness({ fields })
    assert.equal((await invalid.prepare('personalItem', 'Событие встреча', { kind: 'event' })).intent, 'clarify')
  }
})

const expense = {
  amount: 4000, type: 'expense', category: 'travel', paymentMethod: 'cash',
  date: '2026-12-19T01:20:00+07:00', comment: 'Дорога',
}
const request = 'Запиши расход 4 тысячи на дорогу наличными 19 декабря 2026 в 01:20'

test('only a single standalone transaction matching the user’s amount, direction, method and local date reaches the form', async () => {
  const h = await harness({ fields: expense })
  const result = await h.prepare('transaction', request)
  assert.deepEqual(result, { intent: 'record', recordDraft: { entity: 'transaction', fields: {
    ...expense, date: '2026-12-18T18:20:00.000Z',
  } } })
  for (const patch of [
    { type: 'income', category: 'other' }, { amount: 400 }, { category: 'deposit' },
    { paymentMethod: 'transfer' }, { date: '2026-12-19T20:00:00Z' }, { date: '2026-12-19T01:20' },
    { date: '2026-12-19T01:40:00+07:00' },
    { eventId: 'foreign' }, { clientId: 'foreign' }, { tenantId: 'other' }, { allocations: [] },
  ]) {
    const invalid = await harness({ fields: { ...expense, ...patch } })
    assert.equal((await invalid.prepare('transaction', request)).intent, 'clarify')
  }
})

test('missing or ambiguous payment details ask before the model call, and a reply can complete the request', async () => {
  const h = await harness({ fields: expense })
  for (const text of [
    'Внеси расход 4000', 'Внеси расход 4000 наличными', 'Внеси расход 4000 19 декабря',
    'Внеси расход 4000 наличными или переводом вчера', 'Внеси расход 4000 вчера или сегодня наличными',
    'Внеси две транзакции вчера наличными, доход 5000 и расход 4000',
    'Запиши расход вчера наличными',
  ]) assert.equal((await h.prepare('transaction', text)).intent, 'clarify', text)
  assert.equal(h.calls.length, 0)
  const response = await h.prepare('transaction', 'Внеси расход 4000\nВопрос помощника: Вчера переводом?\nУточнение: 19 декабря 2026 наличными')
  assert.equal(response.intent, 'record')
  const correction = await h.prepare('transaction', 'Внеси расход 4000 вчера переводом\nВопрос помощника: Подтверждаете?\nУточнение: 19 декабря 2026 наличными')
  assert.equal(correction.intent, 'record')
})

test('requires a scoped caller and rejects untrusted identifiers and service fields for every draft', async () => {
  const h = await harness({ fields: { clientName: 'Анна', tenantId: 'foreign' } })
  await assert.rejects(() => h.prepare('client', 'Создай клиента', { tenantId: null }), { status: 401 })
  await assert.rejects(() => h.prepare('client', 'Создай клиента', { userId: null }), { status: 401 })
  await assert.rejects(() => h.prepare('unknown', 'Создай'), { status: 400 })
  assert.equal(h.calls.length, 0)
  assert.equal((await h.prepare('client', 'Создай клиента Анна')).intent, 'clarify')
  const p = await harness({ fields: { title: 'Личное', ownerUserId: 'another' } })
  assert.equal((await p.prepare('personalItem', 'Запиши задачу', { kind: 'task' })).intent, 'clarify')
  const q = await harness({ fields: expense, question: 'Уточните назначение.' })
  assert.deepEqual(await q.prepare('transaction', request), { intent: 'clarify', question: 'Уточните назначение операции.' })
})

test('model clarification uses only fields allowed for the current draft', async () => {
  const question = 'МЕТКА_МОДЕЛИ: сумма 998877 рублей'
  const amount = await harness({ fields: expense, question, questionField: 'amount' })
  assert.deepEqual(await amount.prepare('transaction', request), {
    intent: 'clarify', question: 'Уточните сумму операции в рублях.',
  })
  const unrelated = await harness({ fields: {}, question, questionField: 'paymentMethod' })
  assert.deepEqual(await unrelated.prepare('client', 'Создай клиента Анну'), {
    intent: 'clarify', question: 'Укажите имя или контакт нового клиента.',
  })
})

test('a short reply carries the known field, not the echoed question', async () => {
  const { calls, prepare } = await harness({ fields: { title: 'Встреча', startAt: '2026-12-19T13:00:00+07:00' } })
  const original = 'Назначь личную встречу 19 декабря'
  const question = 'Укажите дату и время начала записи.'
  const result = await prepare('personalItem', `${original}\nВопрос помощника: ${question}\nУточнение: 13:00`, { kind: 'event' })
  assert.equal(result.recordDraft.fields.startAt, '2026-12-19T06:00:00.000Z')
  assert.deepEqual(JSON.parse(calls[0][1].content), { request: `${original}\nУточнение: 13:00`, replyField: 'startAt' })
})
