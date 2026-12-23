const test = require('node:test')
const assert = require('node:assert/strict')
const mongoose = require('mongoose')
const { createLoader } = require('./loadWithAliases.cjs')
const { startTestMongo } = require('./startTestMongo.cjs')

test('assistant action plans on isolated standalone MongoDB', {
  skip: !process.env.AI_EDIT_TEST_MONGOD, timeout: 120000,
}, async t => {
  await startTestMongo(t, process.env.AI_EDIT_TEST_MONGOD)
  const id = () => new mongoose.Types.ObjectId().toString()
  const tenantId = id(), owner = id(), other = id(), foreign = id()
  let context = { tenantId, user: { _id: owner } }, answer
  const access = { allowAi: true, hasTariff: true, eventsPerMonth: 10 }
  const calls = [], history = [], notifications = []
  const { load } = await createLoader({
    'next/server': { NextResponse: Response },
    '@helpers/constants': { DEFAULT_USERS_NOTIFICATIONS: {} },
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async () => context,
    '@server/getUserTariffAccess': async () => access,
    '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    '@server/aiBilling': { isAiBalanceError: () => false },
    '@server/aiSettings': { getTenantAiSettings: async () => ({}) },
    '@server/aiChatCompletion': { requestAiChatCompletion: async input => {
      assert.equal(input.purpose, 'command')
      calls.push(input.messages)
      return { content: typeof answer === 'string' ? answer : JSON.stringify(answer) }
    } },
    '@server/activityHistory': { recordActivityHistory: async input => history.push(input.entityType) },
    '@server/googleCalendarSyncRequest': { queueSavedEventCalendarSync: async () => {} },
    '@server/googleCalendarSyncQueue': { getGoogleCalendarSyncCreateFields: () => ({}) },
    '@server/acquisitionFunnel': { recordCrmItemCreated: async () => {} },
    '@server/personalCalendarSync': { personalCalendarJob: async () => null, schedulePersonalCalendarSync() {} },
    '@server/taskPushNotifications': { notifyTaskCreated: async input => notifications.push(input.task.title) },
    '@models/SiteSettings': { findOne: () => ({ select: () => ({ lean: async () => ({ timeZone: 'Asia/Krasnoyarsk' }) }) }) },
  })
  const route = load('app/api/events/ai-edit/route.js')
  const native = load('app/api/mobile/v1/events/ai-assistant/route.js')
  const Clients = load('models/Clients.js').default
  const Events = load('models/Events.js').default
  const Transactions = load('models/Transactions.js').default
  const Personal = load('models/PersonalItems.js').default
  const Plans = load('models/AiActionPlans.js').default
  const post = async (input, expected = 200, handler = route) => {
    const response = await handler.POST(new Request('http://test/api/events/ai-edit', {
      method: 'POST', body: JSON.stringify({ mode: 'auto', supportsActionPlan: true, ...input }),
    }))
    const body = await response.json()
    assert.equal(response.status, expected, JSON.stringify(body))
    return body
  }
  const pending = async () => (await (await route.GET(new Request('http://test?pendingActions=1'))).json()).plans
  const apply = (plan, expected) => post({ mode: 'apply', planId: plan.planId, actionPlan: Boolean(plan.actionPlan), steps: [], tenantId: foreign }, expected)
  const revise = (plan, text, expected) => post({ revisePlanId: plan.planId, actionPlan: Boolean(plan.actionPlan), text }, expected, native)
  const income = { type: 'income', amount: 20000, category: 'final_payment', paymentMethod: 'transfer', date: '2026-12-19T13:00:00+07:00' }
  const expense = { type: 'expense', amount: 4000, category: 'travel', paymentMethod: 'cash', date: '2026-12-19T15:00:00+07:00' }
  const request = 'Создай клиента Анну, телефон 79991112233, создай подтверждённое мероприятие на 25 декабря 2026 в 18:00. Внеси две транзакции 19 декабря 2026, доход 20 тысяч переводом и расход 4 тысячи наличными. Поставь задачу 23 декабря подтвердить адрес.'
  const chain = {
    client: { clientName: 'Анна', phone: '79991112233' },
    event: { eventType: 'Встреча', eventDate: '2026-12-25T18:00:00+07:00', status: 'active',
      additionalEvents: [{ title: 'Подтвердить адрес', date: '2026-12-23T12:00:00+07:00' }] },
    transactions: [income, expense],
  }

  await t.test('voice chain, no writes before confirmation, ownership, failure at step four, lost progress and retry', async () => {
    answer = chain
    const plan = await post({ text: request, inputSource: 'voice' }, 200, native)
    assert.equal(plan.actionPlan, true, JSON.stringify(plan))
    assert.deepEqual(plan.steps.map(step => step.entity), ['client', 'event', 'transaction', 'transaction'])
    assert.equal(plan.transactionSummary.net, 16000)
    assert.equal(await Clients.countDocuments({ tenantId }), 0)
    assert.equal(await Events.countDocuments({ tenantId }), 0)
    assert.equal(await Transactions.countDocuments({ tenantId }), 0)
    assert.deepEqual(await pending(), [])
    context.user._id = other
    await apply(plan, 404)
    await revise(plan, 'второй расход 5000', 409)
    context.user._id = owner
    context.tenantId = foreign
    await apply(plan, 404)
    context.tenantId = tenantId
    assert.equal(calls.length, 1)
    const create = Transactions.create
    Transactions.create = async function (fields) {
      if (fields.type === 'expense') throw new Error('injected loss')
      return create.call(this, fields)
    }
    const partial = await apply(plan)
    Transactions.create = create
    assert.equal(partial.done, false)
    assert.deepEqual(partial.completed, [0, 1, 2])
    await Plans.updateOne({ _id: plan.planId, tenantId }, { $pull: { completed: 2 } })
    assert.deepEqual((await pending())[0].completed, [0, 1, 2])
    context.user._id = other
    assert.deepEqual(await pending(), [])
    context.user._id = owner
    await revise(plan, 'отмени', 409)
    const finished = await apply(plan)
    assert.equal(finished.done, true, JSON.stringify(finished))
    assert.equal((await apply(plan)).done, true)
    assert.equal(calls.length, 1)
    assert.deepEqual(await pending(), [])
    assert.deepEqual(history, ['client', 'event', 'transaction', 'transaction'])
    assert.deepEqual(notifications, ['Подтвердить адрес'])
    const event = await Events.findOne({ tenantId })
    assert.equal(event.additionalEvents.length, 1)
    assert.equal(await Clients.countDocuments({ tenantId }), 1)
    assert.equal(await Transactions.countDocuments({ tenantId, eventId: event._id, clientId: event.clientId }), 2)
  })

  await t.test('вложенная транзакция: предварительный просмотр, создание без клиента и повтор без дубля', async () => {
    const eventType = 'Праздник'
    answer = { event: { eventType, eventDate: '2026-12-27T18:00:00+07:00', status: 'draft', contractSum: 50000 }, transactions: [income] }
    const text = 'Создай мероприятие Праздник 27 декабря 2026 в 18:00, стоимость 50 тысяч. Создай в нём транзакцию на 20 тысяч переводом 19 декабря 2026.'
    const preview = await post({ text })
    assert.equal(preview.actionPlan, true, JSON.stringify(preview))
    assert.deepEqual(preview.steps.map(step => step.entity), ['event', 'transaction'])
    assert.equal(preview.steps[0].changes.find(c => c.field === 'status').after, 'active')
    assert.equal(preview.transactionSummary.income, 20000)
    assert.equal(await Events.countDocuments({ tenantId, eventType }), 0)
    assert.equal((await apply(preview)).done, true)
    assert.equal((await apply(preview)).done, true)
    const saved = await Events.find({ tenantId, eventType })
    assert.equal(saved.length, 1)
    assert.equal(saved[0].status, 'active')
    assert.equal(saved[0].contractSum, 50000)
    const rows = await Transactions.find({ tenantId, eventId: saved[0]._id })
    assert.deepEqual(rows.map(row => row.amount), [20000])
  })

  await t.test('голос: повтор суммы в уточнении, репетиция, одно поступление и сохранение только после проверки', async () => {
    const text = 'Создай мероприятие 1 января 2027 в 16:00, а также дополнительную задачу на 31 декабря 2026 в 17:00. Задачу обозначь как репетиция. Стоимость заказа 20 тысяч. Оплатили 5000 рублей.'
    const eventType = 'Праздничное шоу'
    const model = {
      event: { eventType, status: 'draft', eventDate: '2027-01-01T16:00:00+07:00', contractSum: 20000,
        additionalEvents: [{ title: 'Репетиция', date: '2026-12-31T17:00:00+07:00' }] },
      transactions: [{ ...income, amount: 5000 }],
    }
    answer = { question: 'Подтвердить заявку? Фактическая оплата не указана.' }
    const ask = await post({ text, inputSource: 'voice' })
    assert.equal(ask.intent, 'clarify')
    assert.match(ask.question, /5\s?000/u)
    assert.ok(!ask.planId)
    assert.equal(ask.manualDraft.fields.contractSum, 20000)
    assert.equal(ask.manualDraft.fields.eventDate, new Date(model.event.eventDate).toISOString())
    assert.equal(ask.manualDraft.transactions, undefined)
    const clarified = `${text}\nВопрос помощника: ${ask.question}\nУточнение: Фактическая оплата 5 тысяч рублей, переводом.`
    const day = await post({ text: clarified, inputSource: 'voice' })
    assert.match(day.question, /дату|когда/iu)
    assert.doesNotMatch(day.question, /каким способом|не указана/iu)
    answer = model
    const plan = await post({ text: `${clarified}\nВопрос помощника: ${day.question}\nУточнение: 19 декабря 2026`, inputSource: 'voice' }, 200, native)
    assert.deepEqual(plan.steps?.map(step => step.entity), ['event', 'transaction'], plan.question)
    assert.equal(plan.transactionSummary.income, 5000)
    assert.equal(await Events.countDocuments({ tenantId, eventType }), 0)
    assert.equal((await apply(plan)).done, true)
    assert.equal((await apply(plan)).done, true)
    const saved = await Events.find({ tenantId, eventType }).lean()
    assert.equal(saved.length, 1)
    assert.equal(saved[0].contractSum, 20000)
    assert.equal(saved[0].status, 'active')
    assert.equal(saved[0].eventDate.toISOString(), '2027-01-01T09:00:00.000Z')
    assert.deepEqual(saved[0].additionalEvents.map(task => [task.title, task.date.toISOString()]), [['Репетиция', '2026-12-31T10:00:00.000Z']])
    const rows = await Transactions.find({ tenantId, eventId: saved[0]._id }).lean()
    assert.deepEqual(rows.map(row => [row.type, row.amount, row.paymentMethod]), [['income', 5000, 'transfer']])
  })

  await t.test('оплата существующей заявки: выбор, подтверждение после записи денег и восстановление после сбоя', async () => {
    const fields = { status: 'draft', eventDate: '2026-12-26T17:00:00+07:00', waitDeposit: true, depositExpectedAmount: 20000 }
    const work = await Events.create({ tenantId, ...fields })
    await Events.create({ tenantId: foreign, ...fields })
    const text = 'Внеси задаток 20000 переводом 19 декабря 2026 к заявке на 26 декабря 2026 в 17:00'
    const matches = await post({ text, inputSource: 'voice' }, 200, native)
    assert.deepEqual(matches.candidates.map(item => item.id), [String(work._id)])
    const args = { text, eventId: String(work._id) }
    const row = { ...income, category: 'deposit' }
    answer = { actions: [{ entity: 'transaction', operation: 'create', patch: row }] }
    const preview = await post(args)
    assert.ok(preview.planId, JSON.stringify(preview))
    assert.deepEqual(preview.steps.map(step => step.entity), ['transaction', 'event'])
    assert.equal(preview.eventPatch.status, 'active')
    assert.equal(preview.steps[1].changes.find(c => c.field === 'status').label, 'Статус')
    const filter = { tenantId, eventId: work._id }
    const status = async () => (await Events.findOne({ tenantId, _id: work._id })).status
    assert.equal(await status(), 'draft')
    assert.equal(await Transactions.countDocuments(filter), 0)
    context.tenantId = foreign
    await apply(preview, 404)
    context.tenantId = tenantId
    const update = Events.findOneAndUpdate
    try {
      Events.findOneAndUpdate = () => { throw new Error('injected loss') }
      await apply(preview, 502)
    } finally { Events.findOneAndUpdate = update }
    assert.equal(await status(), 'draft')
    assert.equal(await Transactions.countDocuments(filter), 1)
    assert.equal((await apply(preview)).done, true)
    assert.equal((await apply(preview)).done, true)
    assert.equal(await status(), 'active')
    assert.equal(await Transactions.countDocuments(filter), 1)
    assert.equal((await Events.findOne({ tenantId, _id: work._id })).waitDeposit, false)
  })

  await t.test('отдельная форма клиента не должна открывать черновик без запрошенной транзакции', async () => {
    const reply = await post({ mode: 'create', text: 'Создай мероприятие на 25 декабря и добавь к нему транзакцию 5000 сегодня наличными' })
    assert.equal(reply.intent, 'question')
    assert.match(reply.question, /«\+»/)
    assert.equal(reply.fields, undefined)
  })

  await t.test('без фактической операции и её собственной даты заявка остаётся заявкой', async () => {
    const noDate = await Events.create({ tenantId, status: 'draft', eventDate: null })
    const text = 'Внеси оплату 20000 переводом 19 декабря 2026'
    assert.match((await post({ eventId: String(noDate._id), text })).question, /дат/)
    const draft = await Events.create({ tenantId, status: 'draft', eventDate: income.date })
    const eventId = String(draft._id)
    const setRow = patch => { answer = { actions: [{ entity: 'transaction', operation: 'create', patch }] } }
    setRow(income)
    const noPaymentDate = 'Внеси оплату 20000 переводом к Заявке на 19 декабря 2026'
    assert.match((await post({ text: noPaymentDate, eventId })).question, /дату каждой операции/)
    setRow({ ...income, paymentMethod: 'obligation' })
    assert.ok((await post({ text: 'Внеси транзакцию на 20000 в долг 19 декабря 2026', eventId })).question)
    setRow({ ...income, amount: 50000 })
    assert.ok((await post({ text, eventId })).question)
    assert.equal((await Events.findOne({ tenantId, _id: draft._id })).status, 'draft')
    assert.equal(await Transactions.countDocuments({ tenantId, eventId }), 0)
  })

  await t.test('existing work revision keeps selected event, new amount, invalidates the first plan', async () => {
    const work = await Events.create({ tenantId, eventType: 'Концерт', status: 'active', eventDate: '2026-12-18T19:20:00+07:00' })
    const action = patch => ({ operation: 'create', entity: 'transaction', patch })
    answer = { actions: [action(income), action(expense)] }
    const original = 'Создай две транзакции для мероприятия которое прошло 18 декабря 2026 в 19:20. Одна транзакция доход на 20 тысяч рублей, а вторая расход на 4 тысячи рублей'
    const spoken = { text: original, inputSource: 'voice', supportsRecordDraft: true }
    const matches = await post(spoken, 200, native)
    assert.deepEqual(matches.candidates.map(item => item.id), [String(work._id)])
    const selected = { ...spoken, eventId: matches.candidates[0].id }
    const clarification = await post(selected, 200, native)
    assert.match(clarification.question, /способ оплаты/)
    const plan = await post({ ...selected, text: original + '\nВопрос помощника: ' + clarification.question +
      '\nУточнение: 19 декабря, оплата клиента переводом и дорога наличными.' }, 200, native)
    assert.equal(plan.canRevise, true, JSON.stringify(plan))
    const callsBefore = calls.length
    answer = { question: 'Provider must not be used' }
    assert.ok((await revise(plan, 'третья 1000')).question)
    const corrected = await revise(plan, 'Вторая 4500')
    assert.equal(calls.length, callsBefore)
    assert.deepEqual(corrected.steps[0], plan.steps[0])
    assert.equal(corrected.eventId, plan.eventId, JSON.stringify(corrected))
    assert.equal(corrected.transactionSummary.net, 15500)
    await apply(plan, 404)
    assert.equal((await apply(corrected)).done, true)
    assert.equal(await Transactions.countDocuments({ tenantId, eventId: work._id }), 2)
    assert.equal(await Events.countDocuments({ tenantId, eventDate: work.eventDate }), 1)
  })

  await t.test('plan revisions and quota recheck occur before creating even the client', async () => {
    const text = request.replace('Анну', 'Веру').replace('79991112233', '79992223344')
    answer = { ...chain, client: { clientName: 'Вера', phone: '79992223344' } }
    const preview = await post({ text })
    assert.ok(preview.actionPlan, JSON.stringify(preview))
    const callsBefore = calls.length
    answer = { ...answer, transactions: [income, { ...expense, amount: 4500 }] }
    const corrected = await revise(preview, 'Вторая — 4 500')
    assert.equal(calls.length, callsBefore)
    assert.equal(corrected.transactionSummary.net, 15500)
    await apply(preview, 404)
    access.eventsPerMonth = 1
    await apply(corrected, 403)
    access.eventsPerMonth = 10
    assert.equal(await Clients.countDocuments({ tenantId, phone: 79992223344 }), 0)
    await Plans.updateOne({ _id: corrected.planId, tenantId }, { $set: { expiresAt: new Date(0) } })
    await apply(corrected, 409)
    assert.deepEqual(await pending(), [])
  })

  await t.test('standalone transactions, a new preview after clarification and stale version rejection', async () => {
    const text = 'Исправь расход на такси с 900 на 1200'
    const row = await Transactions.create({ tenantId, ...expense, comment: 'Такси', amount: 900 })
    const hidden = await Transactions.create({ tenantId: foreign, ...expense, amount: 900 })
    await Transactions.create({ tenantId, ...expense, eventId: id(), amount: 900 })
    const options = await post({ text })
    assert.deepEqual(options.recordCandidates.map(r => r.id), [String(row._id)])
    const recordTarget = { entity: 'transaction', id: String(row._id) }
    await post({ text, recordTarget: { ...recordTarget, id: String(hidden._id) } }, 409)
    answer = { patch: { amount: 9999 } }
    assert.ok((await post({ text, recordTarget })).question)
    answer = { patch: { amount: 1200 } }
    const plan = await post({ text, recordTarget }, 200, native)
    assert.deepEqual(plan.steps[0].changes[0], { field: 'amount', label: 'Сумма', before: 900, after: 1200 })
    answer = { question: 'Уточните новую сумму.' }
    assert.ok((await revise(plan, 'Исправь сумму')).question)
    answer = { patch: { amount: 1300 } }
    const next = await revise(plan, 'Всё же 1300')
    await apply(plan, 404)
    await Transactions.updateOne({ tenantId, _id: row._id }, { $inc: { syncVersion: 1 } })
    assert.equal((await apply(next)).conflict, true)
    assert.equal((await Transactions.findOne({ tenantId, _id: row._id })).amount, 900)
  })

  await t.test('client contact edit is grounded and service fields are forbidden', async () => {
    const text = 'У Анны поменялся телефон на 79993334455'
    const recordTarget = (await post({ text })).recordCandidates[0]
    answer = { patch: { tenantId: foreign } }
    await post({ text, recordTarget }, 400)
    answer = { patch: { phone: 79998888888 } }
    assert.ok((await post({ text, recordTarget })).question)
    answer = { patch: { phone: 79993334455 } }
    const plan = await post({ text, recordTarget })
    assert.equal((await apply(plan)).done, true)
    assert.equal((await Clients.findOne({ tenantId, _id: recordTarget.id })).phone, 79993334455)
  })

  await t.test('a selected task can be completed only by the owner and only once', async () => {
    const task = await Personal.create({ tenantId, ownerUserId: owner, requestId: id(),
      creationFingerprint: id(), kind: 'task', title: 'Купить батарейки' })
    const text = 'Отметь задачу купить батарейки выполненной'
    const recordTarget = (await post({ text })).recordCandidates[0]
    answer = { patch: { status: 'completed' } }
    const plan = await post({ text, recordTarget })
    assert.equal(plan.steps[0].kind, 'task')
    context.user._id = other
    await apply(plan, 404)
    context.user._id = owner
    assert.equal((await apply(plan)).done, true)
    assert.equal((await apply(plan)).done, true)
    const updated = await Personal.findOne({ tenantId, ownerUserId: owner, _id: task._id })
    assert.ok(updated.completedAt)
    assert.equal(updated.status, 'completed')
    assert.equal(updated.syncVersion, 2)
  })

  await t.test('personal creation and move respect owner, duration and reminder offset', async () => {
    const start = '2026-12-25T18:00:00+07:00'
    answer = { client: { clientName: 'Ольга', phone: '79995555555' },
      personalItem: { kind: 'event', title: 'Встреча с Ольгой', startAt: start, endAt: '2026-12-25T19:00:00+07:00', remindAt: '2026-12-25T17:45:00+07:00' } }
    const plan = await post({ text: 'Создай клиента Ольгу 79995555555, а встречу поставь на 25 декабря 2026 в 18:00 на час и напомни за 15 минут' })
    assert.ok(plan.actionPlan, JSON.stringify(plan))
    assert.equal((await apply(plan)).done, true)
    assert.equal((await apply(plan)).done, true)
    const text = 'Перенеси встречу с Ольгой на 20:00'
    const recordTarget = (await post({ text })).recordCandidates[0]
    context.user._id = other
    assert.deepEqual((await post({ text })).recordCandidates, [])
    await post({ text, recordTarget }, 409)
    context.user._id = owner
    answer = { patch: { startAt: '2026-12-25T20:00:00+07:00' } }
    const move = await post({ text, recordTarget })
    assert.equal((await apply(move)).done, true)
    const updated = await Personal.findOne({ tenantId, ownerUserId: owner, kind: 'event' })
    assert.ok(updated.clientId)
    assert.equal(updated.endAt - updated.startAt, 3600000)
    assert.equal(updated.startAt - updated.remindAt, 900000)
    assert.equal(updated.syncVersion, 2)
  })

  await t.test('голос из общего плюса: полная оплата и расход по существующему мероприятию', async t => {
    const workspace = id(), foreignWorkspace = id()
    const previousContext = context
    context = { tenantId: workspace, user: { _id: owner } }
    t.after(() => { context = previousContext })

    const year = new Intl.DateTimeFormat('ru-RU', { year: 'numeric', timeZone: 'Asia/Krasnoyarsk' }).format(new Date())
    const start = `${year}-12-18T19:00:00+07:00`
    const paidAt = `${year}-12-18T20:00:00+07:00`
    const paidAtIso = new Date(paidAt).toISOString()
    const client = await Clients.create({ tenantId: workspace, firstName: 'Ирина' })
    const fields = { eventType: 'Концерт', status: 'active', eventDate: start, contractSum: 40000 }
    const work = await Events.create({ ...fields, tenantId: workspace, clientId: client._id })
    await Events.create({ ...fields, tenantId: workspace, eventDate: paidAt, contractSum: 60000 })
    await Events.create({ ...fields, tenantId: foreignWorkspace, contractSum: 70000 })
    const eventId = String(work._id)
    const advance = await Transactions.create({ tenantId: workspace, eventId, clientId: client._id,
      type: 'income', amount: 10000, category: 'deposit', paymentMethod: 'transfer', date: `${year}-12-17T15:00:00+07:00` })
    const scope = { tenantId: { $in: [workspace, foreignWorkspace] } }
    const readEvents = () => Events.find(scope).sort('_id').lean()
    const readPayments = () => Transactions.find(scope).sort('_id').lean()
    const originalEvents = await readEvents()
    const originalPayments = await readPayments()
    const assertNoWrites = async () => {
      assert.deepEqual(await readEvents(), originalEvents)
      assert.deepEqual(await readPayments(), originalPayments)
      assert.equal(await Clients.countDocuments(scope), 1)
    }

    const text = 'за мероприятие 18 декабря в 19:00 Полная оплата; вторая транзакция на 4000 рублей — расход. Обе транзакции указаны на 18 декабря в 20:00.'
    const voice = { text, inputSource: 'voice' }
    answer = { intent: 'create', needsClipboardPhone: false, editInstruction: '', eventType: 'Концерт', eventDate: start }
    const selection = await post({ ...voice, eventId: null, deferClientCreation: true })
    assert.notEqual(selection.intent, 'create', `Помощник предложил новую заявку вместо выбора существующей: ${JSON.stringify(selection)}`)
    assert.deepEqual(selection.candidates?.map(candidate => candidate.id), [eventId], JSON.stringify(selection))
    assert.equal(selection.candidates[0].date, work.eventDate.toISOString())
    assert.ok(selection.question && !selection.planId, JSON.stringify(selection))
    await assertNoWrites()

    const selected = { ...voice, eventId: selection.candidates[0].id, mode: undefined }
    const clarification = await post(selected)
    assert.match(clarification.question, /способ(?:ом)? оплаты|каким способом/iu)
    assert.ok(!clarification.planId)
    await assertNoWrites()

    // Провайдер не знает остаток: он предложил всю сумму договора, а не сумму к доплате.
    answer = { actions: [
      { entity: 'transaction', operation: 'create', patch: { type: 'income', category: 'final_payment', amount: 40000, paymentMethod: 'cash', date: paidAt } },
      { entity: 'transaction', operation: 'create', patch: { type: 'expense', category: 'expense', amount: 4000, paymentMethod: 'cash', date: paidAt } },
    ] }
    const plan = await post({ ...selected, text: `${text}\nВопрос помощника: ${clarification.question}\nУточнение: обе наличными` })
    assert.ok(plan.planId, JSON.stringify(plan))
    assert.equal(plan.eventId, eventId)
    assert.deepEqual(plan.steps.map(step => [step.entity, step.operation]), [['transaction', 'create'], ['transaction', 'create']])
    assert.deepEqual(plan.transactionSummary, { count: 2, income: 30000, expense: 4000, net: 26000 })
    const paymentFields = ({ type, amount, paymentMethod, date }) => [type, amount, paymentMethod, new Date(date).toISOString()]
    const expected = [['income', 30000, 'cash', paidAtIso], ['expense', 4000, 'cash', paidAtIso]]
    assert.deepEqual(plan.steps.map(step => paymentFields(Object.fromEntries(step.changes.map(({ field, after }) => [field, after])))), expected)
    assert.deepEqual(plan.eventPatch, {})
    await assertNoWrites()

    const confirm = () => post({ mode: 'apply', planId: plan.planId, ...(plan.actionPlan ? { actionPlan: true } : {}) })
    assert.equal((await confirm()).done, true)
    const saved = await readPayments()
    assert.deepEqual(saved.filter(row => row._id.equals(advance._id)), originalPayments)
    const added = saved.filter(row => !row._id.equals(advance._id))
    assert.deepEqual(added.map(paymentFields).sort(), [...expected].sort())
    assert.equal(added.find(row => row.type === 'income').category, 'final_payment')
    for (const row of added) {
      assert.equal(String(row.tenantId), workspace)
      assert.equal(String(row.eventId), eventId)
      assert.equal(String(row.clientId), String(client._id))
    }
    assert.equal((await confirm()).done, true)
    assert.deepEqual(await readPayments(), saved)
    assert.deepEqual(await readEvents(), originalEvents)
    assert.equal(await Clients.countDocuments(scope), 1)
  })

  await t.test('общее меню: оговорка, время операций и подтверждение через POST', async t => {
    const workspace = id()
    const { load: loadWeb } = await createLoader({
      '@server/dbConnect': async () => mongoose.connection, './dbConnect': async () => mongoose.connection,
      'next-auth': { getServerSession: async () => ({ user: { _id: workspace } }) },
      '../app/api/auth/[...nextauth]/_options': {},
      '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    })
    const web = loadWeb('app/api/events/ai-edit/route.js')
    const Tariffs = loadWeb('models/Tariffs.js').default
    const Users = loadWeb('models/Users.js').default
    const SiteSettings = loadWeb('models/SiteSettings.js').default
    const tariff = await Tariffs.create({ title: 'Проверка операций', allowAi: true })
    await Users.collection.insertOne({ _id: new mongoose.Types.ObjectId(workspace), tariffId: tariff._id })
    await SiteSettings.create({ tenantId: workspace, timeZone: 'Asia/Krasnoyarsk', custom: {
      aiAnalysisProvider: 'aitunnel', aitunnelKey: 'fixture-only', aiAnalysisModel: 'test-model',
    } })
    const webPost = (input, expected) => post(input, expected, web)
    const providerCalls = []
    const now = new Date()
    let year = Number(new Intl.DateTimeFormat('ru-RU', { year: 'numeric', timeZone: 'Asia/Krasnoyarsk' }).format(now))
    if (new Date(`${year}-12-18T19:20:00+07:00`) > now) year--
    const workAt = `${year}-12-18T19:20:00+07:00`
    const paidAt = `${year}-12-18T20:00:00+07:00`
    const text = 'Создай в мероприятии 18 декабря, которое было в 19 часов 20 минут, две транзакции. Первая транзакция — полная оплата 20 тысяч, ой, прошу прощения, 40 тысяч рублей. А вторая транзакция — расход 4 тысячи рублей за рекомендацию. Обе транзакции переводом.'
    const modelRows = [
      { kind: 'full', quote: 'Первая транзакция — полная оплата 20 тысяч, ой, прошу прощения, 40 тысяч рублей.' },
      { kind: 'referral_out', quote: 'А вторая транзакция — расход 4 тысячи рублей за рекомендацию.' },
    ]
    let responseRows = modelRows
    t.mock.method(globalThis, 'fetch', async (url, init) => {
      assert.equal(url, 'https://api.aitunnel.ru/v1/chat/completions')
      const body = JSON.parse(init.body)
      assert.equal(body.model, 'test-model')
      assert.deepEqual(body.response_format, { type: 'json_object' })
      assert.deepEqual(Object.keys(JSON.parse(body.messages[1].content)), ['request'])
      assert.doesNotMatch(body.messages[1].content, /19:20|19 часов 20 минут|Вопрос помощника/iu)
      providerCalls.push(body)
      return Response.json({ choices: [{ message: { content: JSON.stringify({ operations: responseRows }) } }] })
    })
    const work = await Events.create({ tenantId: workspace, eventType: 'Концерт', status: 'active', eventDate: workAt, contractSum: 40000 })
    await Events.create({ tenantId: workspace, status: 'active', eventDate: paidAt, contractSum: 90000 })
    const scope = { tenantId: workspace, eventId: work._id }
    await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowAi: false } })
    await webPost({ text, inputSource: 'voice' }, 403)
    assert.equal(providerCalls.length, 0)
    await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowAi: true } })
    const mixed = await webPost({ text: `${text} Создай новую заявку на встречу 20 декабря.`, inputSource: 'voice' })
    assert.equal(mixed.intent, 'clarify')
    assert.equal(mixed.planId, undefined)
    assert.equal(mixed.fields, undefined)
    assert.equal(providerCalls.length, 0)
    for (const inputSource of ['voice', 'text']) {
      const request = { text, inputSource }
      const callsBefore = providerCalls.length
      const selection = await webPost(request)
      assert.deepEqual(selection.candidates?.map(item => item.id), [String(work._id)])
      assert.equal(providerCalls.length, callsBefore)
      const selected = { ...request, eventId: selection.candidates[0].id, mode: undefined }
      const ask = await webPost(selected)
      assert.match(ask.question, /когда|дату и время/iu)
      assert.doesNotMatch(ask.question, /способ|назначение|сумму|начните|20\s*000/iu)
      assert.equal(ask.eventId, selected.eventId)
      assert.equal(ask.planId, undefined)
      assert.equal(providerCalls.length, callsBefore + 1)
      assert.equal(await Transactions.countDocuments(scope), 0)
      const preview = await webPost({ ...selected, text: `${text}\nВопрос помощника: ${ask.question}\nУточнение: 18 декабря в 20:00` })
      assert.equal(preview.eventId, selected.eventId)
      assert.ok(preview.planId, JSON.stringify(preview))
      assert.deepEqual(preview.transactionSummary, { count: 2, income: 40000, expense: 4000, net: 36000 })
      assert.deepEqual(preview.eventPatch, {})
      assert.equal(await Transactions.countDocuments(scope), 0)
      if (inputSource === 'voice') {
        const statusUrl = `http://test/api/events/ai-edit?planId=${preview.planId}`
        const beforeRevocation = providerCalls.length
        await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowAi: false } })
        const status = await web.GET(new Request(statusUrl))
        assert.equal(status.status, 200)
        assert.equal((await status.json()).done, false)
        await webPost({ mode: 'apply', planId: preview.planId, role: 'dev' }, 403)
        assert.equal(await Transactions.countDocuments(scope), 0)
        assert.equal(providerCalls.length, beforeRevocation)
        await Tariffs.updateOne({ _id: tariff._id }, { $set: { allowAi: true } })
      }
      assert.equal((await webPost({ mode: 'apply', planId: preview.planId })).done, true)
      assert.equal((await webPost({ mode: 'apply', planId: preview.planId })).done, true)
      const state = await (await web.GET(new Request(`http://test/api/events/ai-edit?planId=${preview.planId}`))).json()
      assert.equal(state.done, true)
      const rows = await Transactions.find(scope).sort({ type: -1 }).lean()
      assert.deepEqual(rows.map(row => [row.type, row.amount, row.category, row.paymentMethod, row.date.toISOString()]), [
        ['income', 40000, 'final_payment', 'transfer', new Date(paidAt).toISOString()],
        ['expense', 4000, 'referral_out', 'transfer', new Date(paidAt).toISOString()],
      ])
      // Exercise the same phrase in both modes without a prior payment changing the balance.
      if (inputSource === 'voice') assert.equal((await Transactions.deleteMany(scope)).deletedCount, 2)
    }
    await Transactions.deleteMany(scope)
    const calendarYear = new Intl.DateTimeFormat('ru-RU', { year: 'numeric', timeZone: 'Asia/Krasnoyarsk' }).format(now)
    const remainderStart = `${calendarYear}-12-18T19:20:00+07:00`
    const remainderPaidAt = `${calendarYear}-12-18T20:00:00+07:00`
    await Events.updateOne({ _id: work._id, tenantId: workspace }, { $set: { contractSum: 90000, eventDate: remainderStart } })
    const first = 'Первая транзакция — это остаток оплаты на 40 тысяч рублей переводом,'
    const second = 'а вторая транзакция — это рекомендация за процент расход 4 тысячи рублей, тоже переводом.'
    const remainder = `Добавь для мероприятия от 18 декабря в 19 часов 20 минут две транзакции. ${first} ${second} Обе транзакции сделаны 18 декабря в 20:00.`
    responseRows = [{ kind: 'final_payment', type: 'income', quote: first }, { kind: 'referral_out', type: 'expense', quote: second }]
    const foreignWork = await Events.create({ tenantId: id(), status: 'active', eventDate: remainderStart })
    const sameTenantWrong = await Events.findOne({ tenantId: workspace, eventDate: paidAt }).lean()
    for (const inputSource of ['voice', 'text']) {
      const request = { text: remainder, inputSource }
      const before = providerCalls.length
      assert.deepEqual((await webPost(request)).candidates?.map(item => item.id), [String(work._id)])
      assert.equal(providerCalls.length, before)
      await webPost({ ...request, eventId: String(foreignWork._id) }, 404)
      assert.equal((await webPost({ ...request, eventId: String(sameTenantWrong._id) })).planId, undefined)
      const preview = await webPost({ ...request, eventId: String(work._id) })
      assert.ok(preview.planId, JSON.stringify(preview))
      assert.equal(providerCalls.length, before + 1)
      assert.deepEqual(preview.steps.map(step => [step.entity, step.operation]), [['transaction', 'create'], ['transaction', 'create']])
      assert.deepEqual(preview.transactionSummary, { count: 2, income: 40000, expense: 4000, net: 36000 })
      const fields = row => [row.type, row.amount, row.category, row.paymentMethod, new Date(row.date).toISOString()]
      const expected = [
        ['income', 40000, 'final_payment', 'transfer', new Date(remainderPaidAt).toISOString()],
        ['expense', 4000, 'referral_out', 'transfer', new Date(remainderPaidAt).toISOString()],
      ]
      assert.deepEqual(preview.steps.map(step => fields(Object.fromEntries(step.changes.map(change => [change.field, change.after])))), expected)
      for (const short of ['Остаток оплаты 40 тысяч рублей переводом.', 'Сорок тысяч рублей, остаток оплаты.']) {
        const history = `${remainder}\nВопрос помощника: Какую операцию добавить первой? Укажите её назначение и сумму.\nУточнение: ${short}`
        const restored = await webPost({ ...request, eventId: String(work._id), text: history })
        assert.deepEqual(restored.transactionSummary, preview.transactionSummary, JSON.stringify(restored))
        assert.deepEqual(restored.steps.map(step => fields(Object.fromEntries(step.changes.map(change => [change.field, change.after])))), expected)
      }
      assert.equal(providerCalls.length, before + 1)
      assert.equal(await Transactions.countDocuments({ tenantId: workspace }), 0)
      const confirm = () => webPost({ mode: 'apply', planId: preview.planId })
      assert.equal((await confirm()).done, true)
      assert.equal((await confirm()).done, true)
      assert.deepEqual((await Transactions.find(scope).sort({ type: -1 }).lean()).map(fields), expected)
      assert.equal(await Transactions.countDocuments({ tenantId: workspace }), 2)
      if (inputSource === 'voice') await Transactions.deleteMany(scope)
    }
    const fee = 'расход за рекомендацию четыре тысячи рублей переводом'
    const rest = 'остаток оплаты сорок тысяч рублей, тоже.'
    const reversed = `Добавь к мероприятию от 18 декабря в 19:20 ${fee}; ${rest} Платежи проведены 19 декабря в 20:00.`
    responseRows = [{ kind: 'referral_out', quote: fee }, { kind: 'final_payment', quote: rest }]
    assert.deepEqual((await webPost({ text: reversed })).candidates?.map(item => item.id), [String(work._id)])
    const reversedPlan = await webPost({ text: reversed, eventId: String(work._id) })
    assert.deepEqual(reversedPlan.steps?.map(step => step.changes.find(change => change.field === 'category')?.after),
      ['referral_out', 'final_payment'], JSON.stringify(reversedPlan))
    assert.equal(await Transactions.countDocuments({ tenantId: workspace }), 2)
    assert.equal(await Events.countDocuments({ tenantId: workspace }), 2)
    assert.equal((await Events.findOne({ tenantId: workspace, _id: work._id })).eventDate.toISOString(), new Date(remainderStart).toISOString())

    await Transactions.deleteMany(scope)
    const row = (kind, type, quote, amount, paymentMethod = 'transfer', dateText = '18 декабря', timeText = '20:00') =>
      ({ kind, type, quote, amount, paymentMethod, dateText, timeText })
    const structured = [row('final_payment', 'income', first, 40000), row('referral_out', 'expense', second, 4000)]
    const prepare = (text, inputSource = 'text') => webPost({ text, inputSource, eventId: String(work._id) })
    const reply = (text, question, answer) => `${text}\nВопрос помощника: ${question}\nУточнение: ${answer}`
    const verify = (plan, expected) => {
      assert.ok(plan.planId, JSON.stringify(plan))
      assert.deepEqual(plan.steps.map(step => {
        const { type, category, amount, paymentMethod, date } = Object.fromEntries(step.changes.map(({ field, after }) => [field, after]))
        return [type, category, amount, paymentMethod, date]
      }), expected)
    }
    const instant = new Date(remainderPaidAt).toISOString()
    const expected = [['income', 'final_payment', 40000, 'transfer', instant], ['expense', 'referral_out', 4000, 'transfer', instant]]
    responseRows = structured
    for (const inputSource of ['voice', 'text']) {
      const before = providerCalls.length
      assert.deepEqual((await webPost({ text: remainder, inputSource })).candidates.map(item => item.id), [String(work._id)])
      verify(await prepare(remainder, inputSource), expected)
      assert.equal(providerCalls.length, before + 1)
      for (const key of ['amount', 'paymentMethod', 'dateText', 'timeText'])
        assert.ok(providerCalls.at(-1).messages[0].content.includes(`"${key}":null`))
    }
    const cashFirst = 'наличными четыре тысячи рублей — расход за рекомендацию'
    const transferSecond = 'сорок тысяч рублей переводом — остаток оплаты.'
    const reordered = `Добавь к мероприятию от 18 декабря в 19:20 ${cashFirst}; ${transferSecond} Обе транзакции сделаны 18 декабря в 20:00.`
    const reorderedRows = [row('referral_out', 'expense', cashFirst, 4000, 'cash'),
      row('final_payment', 'income', transferSecond, 40000)]
    const reorderedExpected = [['expense', 'referral_out', 4000, 'cash', instant], expected[0]]
    responseRows = reorderedRows
    verify(await prepare(reordered), reorderedExpected)

    for (const [patch, question, short] of [
      [{ amount: 4900 }, /за рекомендацию.*№ 2/iu, 'Четыре тысячи'],
      [{ amount: null }, /за рекомендацию.*№ 2/iu, 'Четыре тысячи'],
      [{ paymentMethod: 'cash' }, /способ оплаты.*№ 2/iu, 'Переводом'],
      [{ dateText: '19 декабря' }, /дату.*№ 2/iu, '18 декабря'],
      [{ timeText: '19:20' }, /время.*№ 2/iu, 'В 20:00'],
    ]) {
      responseRows = [structured[0], { ...structured[1], ...patch }]
      const before = providerCalls.length
      const ask = await prepare(remainder)
      assert.equal(ask.planId, undefined)
      assert.match(ask.question, question)
      verify(await prepare(reply(remainder, ask.question, short)), expected)
      assert.equal(providerCalls.length, before + 1)
    }

    // Let the cache expire between real POSTs without moving the calendar day.
    const nowMs = Date.now.bind(Date)
    let elapsed = 0
    const clock = t.mock.method(Date, 'now', () => nowMs() + elapsed)
    const expire = () => { elapsed += 16 * 60 * 1000 }
    try {
      await t.test('без кэша короткая сумма ждёт адреса и не меняет первую операцию', async () => {
        for (const [amount, address] of [[null, 'Операция № 2'], [4900, 'Расход за рекомендацию']]) {
          responseRows = [structured[0], { ...structured[1], amount }]
          const ask = await prepare(remainder)
          assert.match(ask.question, /за рекомендацию.*№ 2/iu)
          expire()
          const before = providerCalls.length
          const question = amount === null ? ask.question : `${ask.question} 99999 ₽ наличными 25 декабря в 22:30?`
          const short = reply(remainder, question, '4 тысячи')
          const identify = await prepare(short)
          assert.equal(identify.planId, undefined, JSON.stringify(identify))
          assert.match(identify.question, /номер|назначение/iu)
          const wrongNumber = reply(short, identify.question, 'Операция № 3')
          const retry = await prepare(wrongNumber)
          assert.equal(retry.planId, undefined)
          assert.equal((await prepare(reply(short, identify.question, 'Операция № 1 — расход за рекомендацию'))).planId, undefined)
          if (amount === 4900) expire()
          verify(await prepare(reply(wrongNumber, retry.question, address)), expected)
          assert.equal(providerCalls.length, before)
        }
      })

      await t.test('без кэша адресное исправление сохраняется до ответа по другой строке', async () => {
        const unclear = second.replace('4 тысячи рублей', 'не знаю сколько')
        const text = remainder.replace(second, unclear)
        responseRows = [{ ...structured[0], amount: null }, { ...structured[1], quote: unclear, amount: null }]
        const ask = await prepare(text)
        assert.match(ask.question, /клиент.*№ 1/iu)
        expire()
        const corrected = reply(text, ask.question, 'Остаток оплаты 50 тысяч рублей переводом.')
        const askFee = await prepare(corrected)
        assert.equal(askFee.planId, undefined)
        assert.match(askFee.question, /за рекомендацию.*№ 2/iu)
        const revisedExpected = [['income', 'final_payment', 50000, 'transfer', instant], expected[1]]
        const wrongQuestion = await prepare(reply(corrected, 'Сколько заплатил клиент (операция № 1)?', '4 тысячи'))
        assert.equal(wrongQuestion.planId, undefined)
        assert.match(wrongQuestion.question, /номер|назначение/iu)
        verify(await prepare(reply(corrected, askFee.question, '4 тысячи')), revisedExpected)
        expire()
        verify(await prepare(reply(corrected, askFee.question, 'Вторая операция — 4 тысячи')), revisedExpected)
        assert.equal(await Transactions.countDocuments({ tenantId: workspace }), 0)
      })
    } finally {
      clock.mock.restore()
    }

    for (const amount of ['4 или 5', '4 или 5 тысяч рублей', '4 процента']) {
      const unclear = second.replace('4 тысячи рублей', amount)
      responseRows = [structured[0], { ...structured[1], amount: amount.startsWith('4 или') ? 4000 : 4, quote: unclear }]
      const text = remainder.replace(second, unclear)
      const ask = await prepare(text)
      assert.equal(ask.planId, undefined)
      assert.match(ask.question, /за рекомендацию.*№ 2/iu)
      verify(await prepare(reply(text, ask.question, 'Четыре тысячи')), expected)
    }
    responseRows = [reorderedRows[0]]
    const incomplete = await prepare(reordered)
    assert.equal(incomplete.planId, undefined)
    assert.match(incomplete.question, /клиент.*№ 2/iu)
    const preview = await prepare(reply(reordered, incomplete.question, 'Сорок тысяч рублей, остаток оплаты.'))
    verify(preview, reorderedExpected)
    assert.equal(await Transactions.countDocuments({ tenantId: workspace }), 0)
    assert.equal((await webPost({ mode: 'apply', planId: preview.planId })).done, true)
    assert.equal((await webPost({ mode: 'apply', planId: preview.planId })).done, true)
    const stored = await Transactions.find(scope).sort({ amount: 1 }).lean()
    assert.deepEqual(stored.map(({ type, category, amount, paymentMethod, date }) =>
      [type, category, amount, paymentMethod, date.toISOString()]), reorderedExpected)
  })

  await t.test('короткие уточнения сумм не переносятся между строками, ошибки модели не дают плана', async t => {
    const workspace = id(), previousContext = context
    context = { tenantId: workspace, user: { _id: owner } }
    t.after(() => { context = previousContext })
    const year = new Intl.DateTimeFormat('ru-RU', { year: 'numeric', timeZone: 'Asia/Krasnoyarsk' }).format(new Date())
    const workAt = `${year}-12-18T19:20:00+07:00`
    const work = await Events.create({ tenantId: workspace, status: 'active', eventDate: workAt, contractSum: 40000 })
    const eventId = String(work._id)
    const main = 'Первая транзакция — полная оплата 20 или 40 тысяч рублей.'
    const fee = 'Вторая транзакция — расход за рекомендацию, не знаю сколько.'
    const text = `Создай в мероприятии 18 декабря в 19:20 две транзакции. ${main} ${fee} Обе транзакции переводом 19 декабря.`
    const scope = { tenantId: workspace, eventId }
    const request = { inputSource: 'voice', text }
    assert.deepEqual((await post(request)).candidates.map(row => row.id), [eventId])
    const choose = { ...request, eventId, mode: undefined }
    const rows = [{ kind: 'full', quote: main }, { kind: 'referral_out', quote: fee }]
    for (const bad of [
      'сломанный ответ',
      { operations: [rows[0]] },
      { operations: [...rows].reverse() },
      { operations: [rows[0], { ...rows[1], quote: fee.replace('не знаю сколько', '4000') }] },
      { operations: [rows[0], { ...rows[1], kind: 'expense' }] },
      { operations: [rows[0], { ...rows[1], type: 'income' }] },
      { operations: [rows[0], { ...rows[1], date: workAt }] },
      { operations: rows, actions: [{ entity: 'event', patch: { contractSum: 1 } }] },
    ]) {
      answer = bad
      const failed = await post(choose)
      assert.equal(failed.eventId, eventId)
      assert.match(failed.question, /Сколько заплатил клиент/iu)
      assert.equal(failed.planId, undefined)
      assert.equal(await Transactions.countDocuments(scope), 0)
    }
    answer = { operations: rows }
    const beforeReview = calls.length
    const review = await post(choose)
    assert.match(review.question, /Сколько заплатил клиент.*20\s000 или 40\s000/iu)
    const reply = (previous, question, text) => `${previous}\nВопрос помощника: ${question}\nУточнение: ${text}`
    const fixedIncome = reply(text, review.question, '40 тысяч')
    answer = { operations: [{ kind: 'income', quote: 'Доход 99999' }] }
    const askFee = await post({ ...choose, text: fixedIncome })
    assert.match(askFee.question, /Сколько вы .*за рекомендацию.*№ 2/iu)
    assert.doesNotMatch(askFee.question, /начните|клиент/iu)
    assert.equal(calls.length, beforeReview + 1)
    const ambiguous = reply(fixedIncome, askFee.question, '4 или 5 тысяч')
    const retry = await post({ ...choose, text: ambiguous })
    assert.match(retry.question, /за рекомендацию/iu)
    let pending = ambiguous, question = retry.question
    for (const amount of ['4 тысячи с чем-то', '4 процента', 'около четырех тысяч', 'приблизительно 4000', '4%']) {
      pending = reply(pending, question, amount)
      const next = await post({ ...choose, text: pending })
      assert.equal(next.planId, undefined)
      assert.match(next.question, /за рекомендацию.*№ 2/iu)
      question = next.question
    }
    const fixedFee = reply(pending, `${question} 999999 ₽ наличными 25 декабря в 22:30?`, '4 тысячи')
    const askTime = await post({ ...choose, text: fixedFee })
    assert.match(askTime.question, /Укажите время/iu)
    assert.doesNotMatch(askTime.question, /дату|способ|сумму/iu)
    assert.equal(await Transactions.countDocuments(scope), 0)
    const timed = reply(fixedFee, askTime.question, 'в 20:00')
    const plan = await post({ ...choose, text: timed })
    assert.ok(plan.planId, JSON.stringify(plan))
    assert.deepEqual(plan.transactionSummary, { count: 2, income: 40000, expense: 4000, net: 36000 })
    assert.ok(plan.steps[1].changes.some(({ field, after }) => field === 'category' && after === 'referral_out'))
    assert.equal(await Transactions.countDocuments(scope), 0)
    const advance = await Transactions.create({ ...scope, type: 'income', amount: 10000, category: 'deposit', date: workAt, paymentMethod: 'cash' })
    assert.equal((await apply(plan)).conflict, true)
    const conflict = await post({ ...choose, text: timed })
    assert.match(conflict.question, /40\s000.*30\s000/iu)
    assert.equal(conflict.planId, undefined)
    assert.equal(await Transactions.countDocuments(scope), 1)
    await Transactions.deleteOne({ ...scope, _id: advance._id })
    assert.equal((await apply(plan)).done, true)
    const saved = await Transactions.find(scope).sort({ amount: -1 }).lean()
    assert.deepEqual(saved.map(row => [row.amount, row.paymentMethod, row.date.toISOString()]), [
      [40000, 'transfer', `${year}-12-19T13:00:00.000Z`], [4000, 'transfer', `${year}-12-19T13:00:00.000Z`],
    ])
  })

  await t.test('кэш черновика не зависит от нового ответа модели и не разделяется с другим пользователем', async t => {
    const workspace = id(), previousContext = context
    context = { tenantId: workspace, user: { _id: owner } }
    t.after(() => { context = previousContext })
    const work = await Events.create({ tenantId: workspace, status: 'active', eventDate: '2026-12-18T19:20:00+07:00' })
    const first = 'остаток оплаты 20 или 40 тысяч рублей переводом'
    const second = 'расход за рекомендацию 3 или 4 тысячи рублей наличными'
    const request = { inputSource: 'voice', eventId: String(work._id), text: `Запиши две транзакции: ${first} ${second}. Обе 19 декабря в 20:00.` }
    answer = { operations: [{ kind: 'final_payment', type: 'income', quote: first }, { kind: 'referral_out', type: 'expense', quote: second }] }
    const callsBefore = calls.length
    const initial = await post(request)
    assert.match(initial.question, /клиент.*№ 1/iu)
    assert.equal(calls.length, callsBefore + 1)
    answer = { operations: [{ kind: 'income', quote: 'Доход 99999' }] }
    const append = (text, question, reply) => `${text}\nВопрос помощника: ${question}\nУточнение: ${reply}`
    const continued = append(request.text, initial.question, 'Остаток оплаты 40 тысяч рублей переводом.')
    context.user._id = other
    assert.match((await post({ ...request, text: continued })).question, /в новом запросе/iu)
    assert.equal(calls.length, callsBefore + 1)
    context.user._id = owner
    const changedQuestion = append(request.text, `${initial.question} 99999 ₽`, '40 тысяч')
    assert.match((await post({ ...request, text: changedQuestion })).question, /в новом запросе/iu)
    assert.equal(calls.length, callsBefore + 1)
    const fee = await post({ ...request, text: continued })
    assert.match(fee.question, /за рекомендацию.*№ 2/iu)
    const preview = await post({ ...request, text: append(continued, fee.question, 'Четыре тысячи') })
    assert.deepEqual(preview.transactionSummary, { count: 2, income: 40000, expense: 4000, net: 36000 }, JSON.stringify(preview))
    assert.equal(calls.length, callsBefore + 1)
    assert.equal(await Transactions.countDocuments({ tenantId: workspace }), 0)
  })

  await t.test('расход: приблизительная сумма и проценты требуют точного ответа на той же карточке', async t => {
    const workspace = id(), previousContext = context
    context = { tenantId: workspace, user: { _id: owner } }
    t.after(() => { context = previousContext })
    const work = await Events.create({ tenantId: workspace, status: 'active', eventDate: '2026-12-18T19:20:00+07:00' })
    const eventId = String(work._id)
    const reply = (previous, question, text) => `${previous}\nВопрос помощника: ${question}\nУточнение: ${text}`
    for (const amount of ['4 тысячи с чем-то', '4 процента', 'около четырех тысяч', 'приблизительно 4000', '4%']) for (const time of [' в 21:00', '']) {
      const text = `Внеси расход ${amount} наличными 19 декабря${time}`
      answer = { actions: [{ entity: 'transaction', operation: 'create', patch: {
        type: 'expense', category: 'expense', amount: 4000, paymentMethod: 'cash', date: '2026-12-19T14:00:00.000Z',
      } }] }
      const prepare = text => post({ text, eventId, mode: 'edit' })
      const first = await prepare(text)
      assert.equal(first.planId, undefined, text)
      assert.equal(first.eventId, eventId, text)
      assert.match(first.question || '', /сумма|сколько/iu, text)
      const ambiguous = reply(text, first.question, amount)
      const retry = await prepare(ambiguous)
      assert.equal(retry.planId, undefined, ambiguous)
      assert.match(retry.question || '', /сумма|сколько/iu, ambiguous)
      const fixed = reply(ambiguous, retry.question, '4 тысячи')
      const next = await prepare(fixed)
      if (!time) {
        assert.equal(next.planId, undefined, fixed)
        assert.match(next.question || '', /укажите время/iu, fixed)
      }
      const preview = time ? next : await prepare(reply(fixed, next.question, 'в 21:00'))
      assert.equal(preview.eventId, eventId, fixed)
      assert.deepEqual(preview.transactionSummary, { count: 1, income: 0, expense: 4000, net: -4000 }, fixed)
      const fields = Object.fromEntries(preview.steps[0].changes.map(({ field, after }) => [field, after]))
      assert.equal(fields.date, '2026-12-19T14:00:00.000Z')
      assert.equal(fields.paymentMethod, 'cash')
    }
    const initial = 'Внеси расход 5000 наличными 19 декабря в 21:00'
    const approximate = reply(initial, 'Что исправить в операции?', '4%')
    const retry = await post({ text: approximate, eventId, mode: 'edit' })
    assert.equal(retry.planId, undefined)
    assert.match(retry.question || '', /точная сумма/iu)
    const corrected = await post({ text: reply(approximate, retry.question, '4 тысячи'), eventId, mode: 'edit' })
    assert.deepEqual(corrected.transactionSummary, { count: 1, income: 0, expense: 4000, net: -4000 })
    assert.equal(await Transactions.countDocuments({ tenantId: workspace }), 0)
  })

  await t.test('обычный доход и расход: спрашивает каждую неясную сумму отдельно, простой расход без модели', async t => {
    const workspace = id(), previousContext = context
    context = { tenantId: workspace, user: { _id: owner } }
    t.after(() => { context = previousContext })
    const year = new Intl.DateTimeFormat('ru-RU', { year: 'numeric', timeZone: 'Asia/Krasnoyarsk' }).format(new Date())
    const work = await Events.create({ tenantId: workspace, status: 'active', eventDate: `${year}-12-18T19:20:00+07:00` })
    const eventId = String(work._id)
    const callsBefore = calls.length
    const simple = await post({ text: 'Внеси расход 500 рублей наличными 19 декабря в 21:00', eventId })
    assert.deepEqual(simple.transactionSummary, { count: 1, income: 0, expense: 500, net: -500 })
    assert.equal(calls.length, callsBefore)
    const income = 'Доход 8 или 9 тысяч рублей переводом.'
    const fee = 'Расход 3 или 4 тысячи рублей наличными.'
    const text = `Создай две транзакции в мероприятии 18 декабря в 19:20. ${income} ${fee} Обе на 19 декабря в 20:00.`
    answer = { operations: [{ kind: 'income', quote: income }, { kind: 'expense', quote: fee }] }
    const found = await post({ text })
    assert.deepEqual(found.candidates?.map(item => item.id), [eventId])
    const request = { eventId, text, mode: 'edit' }
    const first = await post(request)
    assert.match(first.question, /доход.*8\s000 или 9\s000/iu)
    const withIncome = `${text}\nВопрос помощника: ${first.question}\nУточнение: 9 тысяч`
    const second = await post({ ...request, text: withIncome })
    assert.match(second.question, /расход.*3\s000 или 4\s000/iu)
    const preview = await post({ ...request, text: `${withIncome}\nВопрос помощника: ${second.question}\nУточнение: 4 тысячи` })
    assert.ok(preview.planId, JSON.stringify(preview))
    assert.deepEqual(preview.transactionSummary, { count: 2, income: 9000, expense: 4000, net: 5000 })
    assert.equal(await Transactions.countDocuments({ tenantId: workspace }), 0)
  })
})
