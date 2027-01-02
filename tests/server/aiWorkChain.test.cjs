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

test('chain clarification does not quote model or assistant text and previous steps use a minimal projection', async () => {
  const h = await harness()
  const original = 'Создай клиента Анну, телефон 79991112233, создай заказ на 25 декабря 2026 в 18:00. Поставь задачу 23 декабря подтвердить адрес.'
  const result = await h.prepare({ client, event: { ...event, additionalEvents: [task] },
    question: 'МЕТКА_МОДЕЛИ: сумма 998877', questionField: 'additionalEvents' },
  reply(original, 'МЕТКА_ИСТОРИИ', 'Адрес согласовать с площадкой'), {
    previousSteps: [
      { entity: 'client', id: 'МЕТКА_ID', patch: { firstName: 'Анна', phone: 79991112233, email: 'directory-only@example.invalid' } },
      { entity: 'event', patch: { eventDate: event.eventDate, clientId: 'МЕТКА_ID', servicesIds: ['МЕТКА_ID'],
        address: { town: 'Красноярск', tenantId: 'МЕТКА_ID' }, additionalEvents: [{ ...task, _id: 'МЕТКА_ID' }] } },
    ],
  })
  assert.equal(result.question, 'Уточните названия и сроки задач для новой заявки.')
  assert.equal(result.steps, undefined)
  assert.equal(result.manualDraft.fields.additionalEvents[0].title, task.title)
  assert.equal(result.manualDraft.clientDraft.phone, 79991112233)
  const context = JSON.parse(h.calls[0][1].content)
  assert.doesNotMatch(JSON.stringify(context), /МЕТКА|directory-only|servicesIds|tenantId|clientId/)
  assert.match(context.request, /Анну, телефон 79991112233/)
  assert.match(context.request, /Адрес согласовать с площадкой/)
  assert.equal(context.previousSteps[0].entity, 'event')
  assert.deepEqual(context.previousSteps[0].patch.address, { town: 'Красноярск' })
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

test('цифры контакта после задатка не создают вторую операцию даже после уточнения', async () => {
  const h = await harness()
  const text = 'Создай мероприятие 25 декабря 2026 в 18:00, стоимость 50 000 рублей и добавь задаток 20 000 рублей переводом: клиент: 7 9 9 9 1 1 1 2 2 3 3.'
  const data = { event: { ...event, contractSum: 50000 }, transactions: [{ ...income, category: 'deposit' }] }
  for (const reply of ['', '\nВопрос помощника: Уточните операции.\nУточнение: Транзакция одна, 20 000 рублей переводо — это доход, задаток или аванс.']) {
    const result = await h.prepare(data, text + reply)
    assert.match(result.question || '', /Когда получили 20\s000\s₽|Укажите дату каждой операции/)
    const paid = await h.prepare(data, text + reply + '\nУточнение: Задаток получен 19 декабря 2026 переводом')
    assert.deepEqual(paid.steps?.map(step => step.entity), ['event', 'transaction'], paid.question)
    assert.equal(paid.steps[0].patch.contractSum, 50000)
    assert.equal(paid.steps[1].patch.amount, 20000)
    assert.equal(paid.steps[1].patch.category, 'deposit')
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

const voiceOrder = 'Создай мероприятие 1 января в 16:00, а также дополнительную задачу на 31 декабря в 17:00. Задачу обозначь как репетиция. Стоимость заказа 20 тысяч.'
const oldQuestion = 'Подтвердить заявку? Фактическая оплата не указана.'
const reply = (original, question, answer) => `${original}\nВопрос помощника: ${question}\nУточнение: ${answer}`

test('оплатили и фактическая оплата в ответе — факт, в вопросе помощника или в обещании — нет', async () => {
  const h = await harness()
  for (const phrase of ['Оплатили 5000 рублей', 'Мне оплатили пять тысяч', 'Уже оплатили 5 000 ₽', 'Фактическая оплата — 5 тысяч рублей']) {
    assert.equal(h.isAiWorkChain(`${voiceOrder} ${phrase}`), true, phrase)
    assert.equal(h.isAiWorkChain(reply(voiceOrder, oldQuestion, phrase)), true, phrase)
  }
  for (const phrase of ['Не оплатили 5000 рублей', 'Оплатили ли 5000?', 'Мы оплатили 5000 за аренду', 'Ожидается оплата 5000', 'Фактическая оплата не указана.', 'Уточни, оплатили ли 5000', 'Если оплатили 5000, перезвонить', 'Фактическая оплата 0 рублей', 'Фактическая оплата 5000 рублей?', 'Пока нет'])
    assert.equal(h.isAiWorkChain(reply(voiceOrder, 'Оплатили 5000 рублей?', phrase)), false, phrase)
})

test('голосовое уточнение распознаётся даже без факта оплаты в первой фразе, не требует повторить сумму', async t => {
  const h = await harness()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-20T23:55:00+07:00') })
  const work = { ...event, eventDate: '2027-01-01T16:00:00+07:00', contractSum: 20000,
    additionalEvents: [{ title: 'Репетиция', date: '2026-12-31T17:00:00+07:00' }] }
  const row = { ...income, amount: 5000, date: '2026-12-20T12:00:00+07:00' }
  const model = { event: work, transactions: [row] }
  const clarification = 'Фактическая оплата 5 тысяч рублей'
  for (const start of [voiceOrder, voiceOrder + ' Оплатили 5000 рублей.']) {
    const text = reply(start, oldQuestion, clarification)
    const first = await h.prepare({ question: oldQuestion }, text)
    assert.match(first.question, /5\s?000/u)
    assert.match(first.question, /когда|дат/iu)
    assert.match(first.question, /способ|как/iu)
    assert.equal(first.steps, undefined)
    assert.equal(first.manualDraft.fields.eventDate, new Date(work.eventDate).toISOString())
    assert.equal(first.manualDraft.fields.contractSum, 20000)
    const partial = reply(text, first.question, 'Сегодня')
    const second = await h.prepare(model, partial)
    assert.match(second.question, /способ|как/iu)
    assert.doesNotMatch(second.question, /подтвердить|уточните сумму|когда|дату/iu)
    const full = reply(partial, second.question, 'Переводом')
    const plan = await h.prepare(model, full)
    assert.deepEqual(plan.steps?.map(step => step.entity), ['event', 'transaction'], plan.question)
    assert.equal(plan.steps[0].patch.status, 'active')
    assert.equal(plan.steps[0].patch.contractSum, 20000)
    assert.equal(plan.steps[0].patch.additionalEvents[0].title, 'Репетиция')
    assert.equal(plan.steps[1].patch.amount, 5000)
    for (const bad of [{ amount: 20000 }, { type: 'expense', category: 'travel' }, { date: work.eventDate }, { date: work.additionalEvents[0].date }, { paymentMethod: 'cash' }]) {
      const rejected = await h.prepare({ ...model, transactions: [{ ...row, ...bad }] }, full)
      assert.ok(rejected.question, JSON.stringify(bad))
      assert.equal(rejected.steps, undefined)
    }
  }
})

test('повторная фраза об оплате не возвращает прежний вопрос о статусе заявки', async () => {
  const h = await harness()
  const start = 'Создай клиента Анну, телефон 79991112233, создай заявку на 25 декабря 2026 в 18:00. Стоимость заказа 20 тысяч. Оплатили 5000 рублей.'
  const input = reply(start, oldQuestion, 'Фактическая оплата 5 тысяч рублей')
  const model = { client, event: { ...event, contractSum: 20000 }, transactions: [{ ...income, amount: 5000 }] }
  const missing = await h.prepare(model, input)
  assert.notEqual(missing.question, oldQuestion)
  const result = await h.prepare(model, reply(input, missing.question, '19 декабря 2026 переводом'))
  assert.deepEqual(result.steps?.map(step => step.entity), ['client', 'event', 'transaction'], result.question)
  assert.equal(result.steps.at(-1).patch.amount, 5000)
})

test('если сумма уже известна — уточнить только недостающее, а не просить подтверждение ещё раз', async () => {
  const h = await harness()
  const create = 'Создай заявку на 25 декабря 2026 в 18:00. Оплатили 5000 рублей.'
  const first = await h.prepare({ question: oldQuestion }, create)
  const second = await h.prepare({ question: oldQuestion }, reply(create, first.question, 'Фактическая оплата 5 тысяч рублей'))
  assert.notEqual(first.question, second.question)
  assert.match(second.question, /когда|дат/iu)
  assert.match(second.question, /способ|как/iu)
  const complete = reply(create, oldQuestion, 'Фактическая оплата 5 тысяч рублей 19 декабря 2026 переводом')
  for (const paymentMethod of [undefined, 'obligation']) {
    const result = await h.prepare({ event, transactions: [{ ...income, amount: 5000, paymentMethod }] }, complete)
    assert.notEqual(result.question, oldQuestion)
    assert.ok(result.question)
    assert.equal(result.steps, undefined)
  }
  const exact = await h.prepare({ event: { ...event, contractSum: 20000 }, transactions: [{ ...income, amount: 5000 }] },
    'Создай заявку 25 декабря 2026 в 18:00. Оплатили 5 тысяч 19 декабря 2026 переводом. Стоимость заказа 20 тысяч.')
  assert.equal(exact.steps?.[1].patch.amount, 5000, exact.question)
})

test('незаконченный заказ можно передать в редактор без платежа, автозаписи и полей из вопроса ИИ', async () => {
  const h = await harness()
  const text = 'Создай заявку на свадьбу 25 декабря 2026 в 18:00 и поставь задачу 23 декабря подтвердить адрес. Стоимость заказа 20 тысяч. Оплатили 5000.'
  const raw = { ...event, eventType: 'Свадьба', additionalEvents: [task], contractSum: 20000, _id: 'bad', clientId: 'foreign', tenantId: 'foreign', waitDeposit: true, depositExpectedAmount: 5000 }
  const answer = { event: raw, transactions: [income], question: 'Подтвердить заявку?' }
  const result = await h.prepare(answer, reply(text, 'Вопрос с чужим телефоном 79990000001', 'Фактическая оплата 5 тысяч рублей'))
  assert.ok(result.question)
  assert.equal(result.steps, undefined)
  const draft = result.manualDraft
  assert.ok(draft)
  assert.equal(draft.fields.eventType, 'Свадьба')
  assert.equal(draft.fields.eventDate, new Date(event.eventDate).toISOString())
  assert.equal(draft.fields.contractSum, 20000)
  assert.equal(draft.fields.additionalEvents[0].title, task.title)
  assert.equal(draft.fields.additionalEvents[0].done, false)
  for (const key of ['status', 'waitDeposit', 'depositExpectedAmount', 'clientId', 'tenantId', '_id', 'transactions']) assert.equal(Object.hasOwn(draft.fields, key), false, key)
  assert.equal(draft.clientDraft, undefined)
  assert.equal(draft.transactions, undefined)
  assert.equal(h.calls.length, 1)
  const onlyPayment = await h.prepare({ event: { ...event, contractSum: 5000 } }, 'Создай заказ 25 декабря 2026 в 18:00, оплатили 5000 рублей')
  assert.equal(onlyPayment.manualDraft.fields.contractSum, undefined)
  const bad = await h.prepare({ event: { ...event, eventType: 'Встреча' }, transactions: [{ ...income, amount: 9000 }] },
    'Создай заказ 25 декабря 2026 в 18:00. Внеси доход 20000 переводом 19 декабря 2026')
  assert.equal(bad.manualDraft.fields.eventType, 'Встреча')
  assert.equal(bad.steps, undefined)
  const personal = await h.prepare({ question: 'Во сколько?' }, 'Создай клиента Анну и личную встречу')
  assert.equal(personal.manualDraft, undefined)
})

test('ответ об оплате уточняет безымянную операцию и исключает повтор вопроса о сумме', async () => {
  const h = await harness()
  const start = 'Создай заявку на 25 декабря 2026 в 18:00. Добавь оплату.'
  const answer = reply(start, oldQuestion, 'Фактическая оплата пять тысяч рублей переводом')
  const partial = await h.prepare({ question: oldQuestion }, answer)
  assert.match(partial.question, /когда/iu)
  assert.match(partial.question, /5\s?000/u)
  const full = reply(answer, partial.question, '19 декабря 2026')
  const stale = await h.prepare({ question: oldQuestion }, full)
  assert.notEqual(stale.question, oldQuestion)
  assert.ok(stale.manualDraft)
  const paid = await h.prepare({ event, transactions: [{ ...income, amount: 5000 }] }, full)
  assert.equal(paid.steps?.[1].patch.amount, 5000, paid.question)
  const wrong = await h.prepare({ event, transactions: [{ ...expense, amount: 5000, paymentMethod: 'transfer' }] }, full)
  assert.ok(wrong.question)
  assert.equal(wrong.steps, undefined)
})

test('сумма заказа с двоеточием не становится вторым платежом и не подменяется суммой оплаты', async () => {
  const h = await harness()
  const text = 'Создай заявку на 25 декабря 2026 в 18:00. Оплатили 5000 рублей 19 декабря 2026 переводом. Стоимость заказа: 20 тысяч.'
  const model = { event: { ...event, contractSum: 20000 }, transactions: [{ ...income, amount: 5000 }] }
  const preview = await h.prepare(model, text)
  assert.equal(preview.steps?.[1].patch.amount, 5000, preview.question)
  const bad = await h.prepare({ ...model, event: { ...event, contractSum: 5000 } }, text)
  assert.ok(bad.question)
  assert.equal(bad.manualDraft.fields.contractSum, 20000)
  assert.equal(bad.steps, undefined)
})

test('work dates and task deadlines are not evidence of payment dates', async () => {
  const h = await harness()
  const text = 'Создай подтверждённое мероприятие на 25 декабря 2026 в 18:00. Внеси доход 20000 переводом и поставь задачу 23 декабря подтвердить адрес.'
  const model = { event: { ...event, additionalEvents: [task] }, transactions: [{ ...income, date: event.eventDate }] }
  const first = await h.prepare(model, text)
  assert.match(first.question, /Когда получили 20\s?000/u)
  const whenTask = await h.prepare({ ...model, transactions: [{ ...income, date: task.date }] }, text)
  assert.equal(whenTask.question, first.question)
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
