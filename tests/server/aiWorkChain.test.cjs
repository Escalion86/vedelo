const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const request = 'Создай клиента Анну, телефон 79991112233, создай подтверждённое мероприятие на 25 декабря 2026 в 18:00, стоимость 30000. Внеси две транзакции 19 декабря 2026, доход 20 тысяч переводом и расход 4 тысячи наличными. Поставь задачу 23 декабря подтвердить адрес.'
const client = { clientName: 'Анна', phone: '79991112233' }
const task = { title: 'Подтвердить адрес', date: '2026-12-23T12:00:00+07:00' }
const event = { eventType: 'Встреча', eventDate: '2026-12-25T18:00:00+07:00', status: 'active' }
const income = { type: 'income', amount: 20000, category: 'final_payment', paymentMethod: 'transfer', date: '2026-12-19T13:00:00+07:00' }
const expense = { type: 'expense', amount: 4000, category: 'travel', paymentMethod: 'cash', date: '2026-12-19T15:00:00+07:00' }
const proposal = { question: '', client, event: { ...event, contractSum: 30000, additionalEvents: [task] }, transactions: [income, expense] }

async function harness(clients = []) {
  const calls = []
  let answer
  const { load } = await createLoader({
    '@models/SiteSettings': { findOne(filter) {
      assert.deepEqual(filter, { tenantId: 'own' })
      return { select: () => ({ lean: async () => ({ timeZone: 'Asia/Krasnoyarsk' }) }) }
    } },
    '@models/Clients': { find(filter) {
      assert.deepEqual(filter, { tenantId: 'own' })
      return { select: () => ({ lean: async () => clients.filter(row => row.tenantId === filter.tenantId) }) }
    } },
    '@server/aiSettings': { getTenantAiSettings: async (id, context) => {
      assert.equal(id, 'own')
      assert.deepEqual(context, { userId: 'owner' })
      return {}
    } },
    '@server/aiChatCompletion': { requestAiChatCompletion: async (args) => {
      assert.equal(args.feature, 'event_draft')
      assert.equal(args.purpose, 'command')
      assert.deepEqual(args.settings, { tenantId: 'own', userId: 'owner' })
      calls.push(args.messages)
      return { content: JSON.stringify(answer) }
    } },
  })
  const { isAiWorkChain, prepareAiWorkChain } = load('server/aiWorkChain.js')
  const prepare = (model = proposal, text = request, options = {}) => {
    answer = model
    return prepareAiWorkChain({ text, userId: 'owner', tenantId: 'own', ...options })
  }
  return { calls, prepare, isAiWorkChain }
}

test('only explicit creation of a work and client or transactions enters chain preparation', async () => {
  const { isAiWorkChain } = await harness()
  for (const text of [
    request, 'Заведи клиента Анну и заказ на пятницу',
    'Заведи клиента, создай подтверждённое мероприятие, внеси оплату и напомни позвонить',
    'Создай заказ и добавь две транзакции', 'Создай заявку на свадьбу, сегодня получил задаток 5000 наличными',
  ]) assert.equal(isAiWorkChain(text), true, text)
  for (const text of [
    'Создай две транзакции для мероприятия, которое прошло 18 декабря в 19:20',
    'Создай заявку на юбилей 25-го и поставь задачу завтра согласовать адрес',
    'Создай клиента Анну', 'Свадьба Анны 25 декабря, цена 30000, задаток 5000',
    'Перенеси заказ и добавь оплату', 'Как добавить клиента и создать заказ?',
    'Добавь две транзакции к заказу\nВопрос помощника: Создать клиента и заказ?',
  ]) assert.equal(isAiWorkChain(text), false, text)
})

test('a single billed extraction produces ordered, unlinked drafts and never sends the directory', async () => {
  const h = await harness([
    { tenantId: 'foreign', _id: 'foreign', firstName: 'Анна', phone: 79991112233 },
    { tenantId: 'own', _id: 'local', firstName: 'Павел', email: 'directory-only@example.com' },
  ])
  const result = await h.prepare()
  assert.deepEqual(result.steps?.map(step => step.entity), ['client', 'event', 'transaction', 'transaction'], result.question)
  assert.equal(result.existingClientId, undefined)
  assert.equal(result.steps[0].patch.firstName, 'Анна')
  assert.equal(result.steps[0].patch.phone, 79991112233)
  assert.equal(result.steps[1].patch.status, 'active')
  assert.equal(result.steps[1].patch.eventDate, '2026-12-25T11:00:00.000Z')
  assert.deepEqual(result.steps[1].patch.additionalEvents, [{ ...task, date: '2026-12-23T05:00:00.000Z', description: '', done: false }])
  assert.equal(result.steps[2].patch.amount, 20000)
  assert.equal(result.steps[3].patch.amount, 4000)
  assert.ok(result.steps.every(step => step.operation === 'create'))
  assert.doesNotMatch(JSON.stringify(result), /tenantId|eventId|clientId|_id|syncVersion/)
  assert.equal(h.calls.length, 1)
  assert.doesNotMatch(JSON.stringify(h.calls), /directory-only|Павел/)
})

test('tenant-local contacts and grammatical name lookup can link existing clients without creating duplicates', async () => {
  const first = { tenantId: 'own', _id: 'existing', firstName: 'Анна', whatsapp: 89991112233 }
  const h = await harness([first])
  const existing = await h.prepare()
  assert.equal(existing.existingClientId, 'existing', existing.question)
  assert.equal(existing.steps[0].entity, 'event')
  const byName = await h.prepare({ client: { clientName: 'Анны' }, event, transactions: [income] },
    'Создай подтверждённое мероприятие для клиента Анны на 25 декабря 2026, внеси доход 20000 переводом 19 декабря 2026')
  assert.equal(byName.existingClientId, 'existing', byName.question)
  const ambiguous = await harness([first, { ...first, _id: 'second' }])
  assert.match((await ambiguous.prepare()).question, /несколько клиент/)
  const clipboard = await h.prepare({ client: { clientName: 'Анна' }, event: { status: 'draft' } },
    'Создай клиента Анну с телефоном из буфера и заявку', { clientPhone: '79991112233' })
  assert.equal(clipboard.existingClientId, 'existing', clipboard.question)
  const withName = { client: { clientName: 'Анна' }, event: { status: 'draft' } }
  const create = 'Создай клиента Анну и заявку'
  const sameName = await h.prepare(withName, create)
  assert.match(sameName.question, /таким именем/)
  const confirmed = await h.prepare(withName, create + '\nВопрос помощника: ' + sameName.question + '\nУточнение: да')
  assert.equal(confirmed.existingClientId, 'existing', confirmed.question)
})

test('a correction can change the second payment while preserving the original request and tasks', async () => {
  const h = await harness()
  const { steps } = await h.prepare()
  const original = structuredClone(steps)
  const text = request + '\nВопрос помощника: Расход 4000?\nУточнение: вторая — 4 500'
  const result = await h.prepare({ ...proposal, transactions: [income, { ...expense, amount: 4500 }] }, text, { previousSteps: steps })
  assert.equal(result.steps?.[3]?.patch.amount, 4500, result.question)
  assert.deepEqual(result.steps.slice(0, 3), original.slice(0, 3))
  assert.deepEqual(steps, original)
  assert.match((await h.prepare(proposal, text, { previousSteps: steps })).question, /расходятся/)
})

test('a new client can have one personal meeting or task without creating a work item', async () => {
  const h = await harness()
  const text = 'Создай клиента Анну, а встречу поставь на пятницу'
  assert.equal(h.isAiWorkChain(text), true)
  assert.equal(h.isAiWorkChain('Создай клиента Анну и поставь задачу к существующему заказу'), false)
  assert.equal(h.isAiWorkChain('Создай клиента Анну и напомни перезвонить'), true)
  const personalItem = { kind: 'event', title: 'Встреча', startAt: '2026-12-25T13:00:00+07:00' }
  assert.match((await h.prepare({ client: { clientName: 'Анна' }, personalItem }, text)).question, /время/)
  const result = await h.prepare({ client: { clientName: 'Анна' }, personalItem }, text + ' в 13:00')
  assert.deepEqual(result.steps?.map(step => step.entity), ['client', 'personalItem'], result.question)
  assert.deepEqual(result.steps[1].patch, {
    kind: 'event', title: 'Встреча', description: '', status: 'open', timeZone: 'Asia/Krasnoyarsk',
    startAt: '2026-12-25T06:00:00.000Z', endAt: null, remindAt: null,
  })
  const todo = await h.prepare({ client: { clientName: 'Анна' }, personalItem: { title: 'Перезвонить' } },
    'Создай клиента Анну и поставь задачу перезвонить')
  assert.equal(todo.steps?.[1].patch.kind, 'task', todo.question)
  for (const invalid of [{ startAt: null }, { kind: 'task' }, { ownerUserId: 'foreign' }, { clientId: 'other' }])
    assert.ok((await h.prepare({ client: { clientName: 'Анна' }, personalItem: { ...personalItem, ...invalid } }, text)).question)
  assert.ok((await h.prepare(proposal, text)).question)
})

test('incomplete or inconsistent chains never return any steps, even on a model question', async () => {
  const h = await harness()
  for (const change of [
    { question: 'Уточните способ оплаты.' }, { client: null, event: {} },
    { client: { ...client, phone: '79990000001' } }, { client: { ...client, clientName: 'Юлия' } },
    { client: { ...client, _id: 'foreign' } }, { event: { ...proposal.event, tenantId: 'other' } },
    { event: { ...proposal.event, clientId: 'other' } }, { event: { ...proposal.event, status: 'closed' } },
    { event: { ...proposal.event, eventDate: null } }, { event: { ...proposal.event, dateEnd: '2026-01-01T10:00:00Z' } },
    { event: { ...proposal.event, additionalEvents: [{ ...task, done: true }] } },
    { event }, { transactions: [income] }, { transactions: [income, expense, income] },
    { transactions: [income, { ...expense, amount: 400 }] }, { transactions: [income, { ...expense, clientId: 'foreign' }] },
    { transactions: [income, { ...expense, paymentMethod: 'account' }] },
  ]) {
    const result = await h.prepare({ ...proposal, ...change })
    assert.ok(result.question, JSON.stringify(change))
    assert.equal(result.steps, undefined)
  }
})

test('фактическая операция подтверждает заявку, обещанный задаток не считается полученным', async () => {
  const h = await harness()
  const deposit = { ...income, category: 'deposit' }
  const withIncome = await h.prepare({ event, transactions: [income] },
    'Создай заявку на 25 декабря 2026, внеси доход 20000 переводом 19 декабря 2026')
  assert.equal(withIncome.steps?.[0].patch.status, 'active', withIncome.question)
  const promised = await h.prepare({ client, event, transactions: [deposit] },
    'Создай клиента Анну и заказ на 25 декабря 2026. Обещала внести задаток 20 тысяч переводом 19 декабря 2026')
  assert.ok(promised.question)
  const paid = await h.prepare({ event: { ...event, waitDeposit: true }, transactions: [deposit] },
    'Создай заявку на 25 декабря 2026, получил задаток 20 тысяч переводом 19 декабря 2026')
  assert.deepEqual(paid.steps?.map(step => step.entity), ['event', 'transaction'], paid.question)
  assert.equal(paid.steps[0].patch.status, 'active')
  assert.equal(paid.steps[0].patch.waitDeposit, false)
  const duplicate = await h.prepare({ event, transactions: [income, income] },
    'Создай подтверждённый заказ на 25 декабря 2026 и внеси два платежа по 20000 переводом 19 декабря 2026')
  assert.match(duplicate.question, /одинаковые транзакции/)
})

test('связанная операция не теряется из-за формулировки или статуса от модели', async () => {
  const h = await harness()
  const draft = { ...event, status: 'draft', contractSum: 50000, waitDeposit: true, depositExpectedAmount: 20000 }
  const start = 'Создай мероприятие 25 декабря 2026 в 18:00, договорная сумма 50 тысяч'
  for (const [phrase, category] of [
    ['. Создай в нём транзакцию на 20000 переводом 19 декабря 2026', 'final_payment'],
    [' и добавь к нему оплату 20 тысяч переводом 19 декабря 2026', 'final_payment'],
    [' и транзакцию на 20000 переводом 19 декабря 2026', 'final_payment'],
    [', клиент внёс предоплату 20000 переводом 19 декабря 2026', 'deposit'],
    [', предоплата 20 тысяч получена переводом 19 декабря 2026', 'deposit'],
    [', получил оплату 20 тысяч переводом 19 декабря 2026', 'final_payment'],
    [', клиент оплатил 20000 переводом 19 декабря 2026', 'final_payment'],
    ['.\nДобавь в него транзакцию на сумму 20000 переводом 19 декабря 2026', 'final_payment'],
  ]) {
    const text = start + phrase
    assert.equal(h.isAiWorkChain(text), true, text)
    const preview = await h.prepare({ event: draft, transactions: [{ ...income, category }] }, text)
    assert.deepEqual(preview.steps?.map(step => step.entity), ['event', 'transaction'], phrase + ': ' + preview.question)
    assert.equal(preview.steps[0].patch.status, 'active')
    assert.equal(preview.steps[0].patch.contractSum, 50000)
    assert.equal(preview.steps[1].patch.amount, 20000)
    if (category === 'deposit') {
      assert.equal(preview.steps[0].patch.waitDeposit, false)
      assert.equal(preview.steps[0].patch.depositExpectedAmount, null)
    }
  }
})

test('нельзя сохранить только мероприятие, принять обещание за деньги или придумать реквизиты платежа', async () => {
  const h = await harness()
  const draft = { ...event, status: 'draft' }
  const start = 'Создай мероприятие 25 декабря 2026. '
  const instruction = 'Добавь в него оплату 20000 переводом 19 декабря 2026'
  for (const [text, work, rows] of [
    [instruction, draft, []], [instruction, { ...draft, eventDate: null }, [income]],
    [instruction, draft, [{ ...income, amount: 50000 }]],
    ['Внеси оплату 20000 переводом', draft, [{ ...income, date: event.eventDate }]],
    ['и добавь в него транзакцию на 20000 переводом', draft, [{ ...income, date: event.eventDate }]],
    ['Внеси оплату 20000 переводом 19 декабря 2026, но не подтверждай заявку', draft, [income]],
    ['Добавь обязательство, клиент обещал перевод 20000 19 декабря 2026', draft, [income]],
    ['Внеси транзакцию на 20000 в долг 19 декабря 2026', draft, [{ ...income, paymentMethod: 'obligation' }]],
  ]) {
    const preview = await h.prepare({ event: work, transactions: rows }, start + text)
    assert.ok(preview.question, text)
    assert.equal(preview.steps, undefined)
  }
  for (const text of ['Стоимость 20 тысяч, жду предоплату', 'Клиент ещё не внёс предоплату 20000', 'Не добавляй транзакцию', 'Поставь задачу получить аванс'])
    assert.equal(h.isAiWorkChain(start + text), false, text)
})

test('сумма операции не становится ценой, а обязательство не подтверждает работу', async () => {
  const h = await harness()
  const start = 'Создай мероприятие 25 декабря 2026 в 18:00 и '
  const text = start + 'добавь в него транзакцию на сумму 20000 переводом 19 декабря 2026'
  for (const [command, work, row] of [
    [text, { ...event, contractSum: 20000 }, income],
    [start + 'внеси транзакцию на 20000 в долг 19 декабря 2026', event, { ...income, paymentMethod: 'obligation' }],
    [start + 'клиент оплатил 20000 переводом 19 декабря 2026', event, { ...expense, amount: 20000, paymentMethod: 'transfer' }],
    [start + 'внеси в него оплату 20000 переводом', event, { ...income, date: event.eventDate }],
  ]) {
    const result = await h.prepare({ event: work, transactions: [row] }, command)
    assert.ok(result.question, command)
    assert.equal(result.steps, undefined)
  }
})

test('work dates and task deadlines are not evidence of payment dates', async () => {
  const h = await harness()
  const text = 'Создай подтверждённое мероприятие на 25 декабря 2026 в 18:00. Внеси доход 20000 переводом и поставь задачу 23 декабря подтвердить адрес.'
  const model = { event: { ...event, additionalEvents: [task] }, transactions: [{ ...income, date: event.eventDate }] }
  const first = await h.prepare(model, text)
  assert.match(first.question, /дату каждой операции/)
  const whenTask = await h.prepare({ ...model, transactions: [{ ...income, date: task.date }] }, text)
  assert.match(whenTask.question, /дату каждой операции/)
  const clarified = await h.prepare(model, text + '\nВопрос помощника: ' + first.question + '\nУточнение: в день мероприятия')
  assert.equal(clarified.steps?.length, 2, clarified.question)
})

test('a stated contract sum is recognized as the work cost, not the payment amount', async () => {
  const h = await harness()
  const text = 'Создай мероприятие 28 декабря 2026 в 16:00. Создай в нем задачу перезвонить 24 декабря 2026 в 15:00, а также создай транзакцию 20 декабря 2026 на 5 тысяч рублей переводом. Номер телефона клиента 71111111111, договорная сумма 20 тысяч рублей.'
  const model = {
    question: '',
    client: { phone: '71111111111' },
    event: {
      eventType: 'Свадьба', status: 'active', eventDate: '2026-12-28T16:00:00+07:00',
      contractSum: 20000, additionalEvents: [{ title: 'Перезвонить', date: '2026-12-24T15:00:00+07:00' }],
    },
    transactions: [{
      type: 'income', amount: 5000, category: 'final_payment', paymentMethod: 'transfer',
      date: '2026-12-20T12:00:00+07:00',
    }],
  }
  const result = await h.prepare(model, text)
  assert.equal(result.question, undefined)
  assert.deepEqual(result.steps?.map(step => step.entity), ['client', 'event', 'transaction'])
  assert.equal(result.steps[1].patch.contractSum, 20000)
  assert.equal(result.steps[2].patch.amount, 5000)

  for (const phrasing of [
    'сумма по договору 20 тысяч рублей',
    'договорную сумму 20 тысяч рублей',
    'сумма договора 20 тысяч рублей',
  ]) {
    const variant = await h.prepare(
      { ...model, event: { ...model.event, additionalEvents: [] } },
      `Создай подтверждённое мероприятие 28 декабря 2026 в 16:00, ${phrasing}. Создай транзакцию 20 декабря 2026 на 5 тысяч рублей переводом. Номер телефона клиента 71111111111.`
    )
    assert.equal(variant.question, undefined, phrasing)
    assert.equal(variant.steps?.[1].patch.contractSum, 20000, phrasing)
  }
})

test('a work cost guessed without a stated amount still requires clarification', async () => {
  const h = await harness()
  const text = 'Создай подтверждённое мероприятие 28 декабря 2026 в 16:00, внеси доход 5000 переводом 20 декабря 2026'
  const model = {
    client: null,
    event: { ...event, eventDate: '2026-12-28T16:00:00+07:00', contractSum: 20000 },
    transactions: [{ ...income, amount: 5000 }],
  }
  const result = await h.prepare(model, text)
  assert.match(result.question, /стоимость работы/)
})

test('missing tenant and user fail before calling the model', async () => {
  const h = await harness()
  for (const options of [{ userId: null }, { tenantId: null }])
    await assert.rejects(() => h.prepare(proposal, request, options), { status: 401 })
  assert.equal(h.calls.length, 0)
})
