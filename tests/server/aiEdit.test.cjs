const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const net = require('node:net')
const { spawn } = require('node:child_process')
const { once } = require('node:events')
const mongoose = require('mongoose')
const { loadBindings, transformSync } = require('next/dist/build/swc')

function load(file, mocks) {
  const { code } = transformSync(fs.readFileSync(file, 'utf8'), {
    filename: file, jsc: { parser: { syntax: 'ecmascript' }, target: 'es2022' }, module: { type: 'commonjs' },
  })
  const loaded = { exports: {} }
  new Function('require', 'module', 'exports', code)((name) => {
    if (!(name in mocks)) throw new Error(`Unexpected dependency: ${name}`)
    return mocks[name]
  }, loaded, loaded.exports)
  return loaded.exports
}

test('AI editing: real standalone Mongo, tenant isolation, retries and conflict preflight', {
  skip: !process.env.AI_EDIT_TEST_MONGOD, timeout: 90000,
}, async (t) => {
  await loadBindings()
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vedelo-ai-edit-'))
  const probe = net.createServer()
  await new Promise((resolve) => probe.listen(0, '127.0.0.1', resolve))
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  const child = spawn(process.env.AI_EDIT_TEST_MONGOD, ['--dbpath', dir, '--bind_ip', '127.0.0.1', '--port', String(port), '--quiet'], { stdio: 'ignore', windowsHide: true })
  const exited = once(child, 'exit')
  try {
    await mongoose.connect(`mongodb://127.0.0.1:${port}/ai_edit_test`, { serverSelectionTimeoutMS: 30000 })
    const contract = await import('../../helpers/aiEditContract.mjs')
    const base = {
      tenantId: mongoose.Schema.Types.ObjectId, syncVersion: { type: Number, default: 1 },
      aiEditReceipts: { type: [String], select: false, default: undefined },
    }
    const Events = mongoose.model('AiTestEvents', new mongoose.Schema({
      ...base, status: String, eventType: String, clientId: mongoose.Schema.Types.ObjectId,
      eventDate: Date, dateEnd: Date, contractSum: Number, additionalEvents: [mongoose.Schema.Types.Mixed],
    }, { timestamps: true }))
    const Clients = mongoose.model('AiTestClients', new mongoose.Schema({ ...base, firstName: String, phone: Number }, { timestamps: true }))
    const transactionSchema = new mongoose.Schema({
      ...base, eventId: mongoose.Schema.Types.ObjectId, clientId: mongoose.Schema.Types.ObjectId,
      amount: Number, date: Date, type: String, category: String, paymentMethod: String, comment: String,
      aiEditPaymentFingerprint: String,
    }, { timestamps: true })
    transactionSchema.index({ tenantId: 1, aiEditPaymentFingerprint: 1 }, {
      unique: true, partialFilterExpression: { aiEditPaymentFingerprint: { $type: 'string' } },
    })
    const Transactions = mongoose.model('AiTestTransactions', transactionSchema)
    await Transactions.init()
    const Plans = load('models/AiEditPlans.js', { mongoose }).default
    let proposal
    let providerCalls = 0
    let lastProviderRequest
    const service = load('server/aiEdit.js', {
      mongoose, 'node:crypto': require('node:crypto'), '@models/Events': Events, '@models/Clients': Clients, '@models/Transactions': Transactions,
      '@models/AiEditPlans': Plans,
      '@models/Services': { find: () => ({ select: () => ({ limit: () => ({ lean: async () => [] }) }) }) },
      '@models/SiteSettings': { findOne: () => ({ select: () => ({ lean: async () => ({ timeZone: 'Asia/Krasnoyarsk' }) }) }) },
      '@server/aiSettings': { getTenantAiSettings: async () => ({}) },
      '@server/aiChatCompletion': { requestAiChatCompletion: async (args) => { lastProviderRequest = args; providerCalls++; return { content: JSON.stringify(proposal) } } },
      '@server/activityHistory': { recordActivityHistory: async () => {} },
      '@server/googleCalendarSyncRequest': { queueSavedEventCalendarSync: async ({ event }) => event },
      '@server/taskPushNotifications': { notifyTaskCreated: async () => {}, notifyTaskUpdated: async () => {}, notifyTaskCompleted: async () => {} },
      '@helpers/aiEditContract.mjs': contract,
      '@helpers/aiEventReference.mjs': await import('../../helpers/aiEventReference.mjs'),
      '@helpers/aiTransactionRequest.mjs': await import('../../helpers/aiTransactionRequest.mjs'),
      '@helpers/paymentSummary.mjs': await import('../../helpers/paymentSummary.mjs'),
      '@helpers/transactionAllocations.mjs': await import('../../helpers/transactionAllocations.mjs'),
      '@helpers/aiEventDraftContacts.mjs': await import('../../helpers/aiEventDraftContacts.mjs'),
      '@helpers/aiEventRequestKind.mjs': await import('../../helpers/aiEventRequestKind.mjs'),
      '@helpers/clientMessengerAvailability': load('helpers/clientMessengerAvailability.js', {}),
    })
    const tenantId = new mongoose.Types.ObjectId(), other = new mongoose.Types.ObjectId()
    const client = await Clients.create({ tenantId, firstName: 'Анна' })
    const event = await Events.create({ tenantId, clientId: client._id, status: 'active', eventDate: new Date('2026-10-25T10:00Z'), contractSum: 100 })
    const context = { tenantId, user: { _id: tenantId } }
    const prepare = () => service.prepareAiEdit({ tenantId, userId: tenantId, eventId: String(event._id), text: 'Изменить' })
    const apply = (planId, ctx = context) => service.applyAiEdit({ planId, context: ctx, req: {}, access: {} })
    const payment = { entity: 'transaction', operation: 'create', patch: {
      amount: 10000, type: 'income', category: 'deposit', paymentMethod: 'cash', date: '2026-10-20T10:00:00Z',
    } }
    proposal = { actions: [payment, { entity: 'event', operation: 'update', id: String(event._id), patch: { contractSum: 30000 } }] }
    const editRequest = { tenantId, userId: tenantId, eventId: String(event._id), text: 'Подскажи, измени стоимость на 30000 и добавь задаток 10000 наличными 20 октября 2026 года' }
    assert.equal((await service.prepareAiEdit(editRequest)).intent, 'question')
    await assert.rejects(() => service.prepareAiEdit({ ...editRequest, tenantId: other, inputSource: 'voice' }), /не найдена/)
    const plan = await service.prepareAiEdit({ ...editRequest, inputSource: 'voice' })
    const read = (planId, ctx = context) => service.getAiEditPlan({ planId, tenantId: ctx.tenantId, userId: ctx.user._id })
    const storedBeforeRead = await Plans.findById(plan.planId).lean()
    assert.equal((await read(plan.planId)).done, false)
    await assert.rejects(() => read(plan.planId, { tenantId: other, user: { _id: other } }), /не найден/)
    await assert.rejects(() => read(plan.planId, { tenantId, user: { _id: other } }), /не найден/)
    await assert.rejects(() => read('invalid'), /идентификатор/)
    assert.deepEqual(await Plans.findById(plan.planId).lean(), storedBeforeRead, 'recovery read never changes a plan')
    assert.deepEqual(plan.eventPatch, { contractSum: 30000 })
    assert.equal(plan.clientPatch, null)
    assert.equal(await Transactions.countDocuments({ tenantId }), 0, 'preparation never changes business records')
    await assert.rejects(() => apply(plan.planId, { tenantId: other, user: { _id: other } }), /не найден/)
    await assert.rejects(() => apply(plan.planId, { tenantId, user: { _id: other } }), /не найден/)
    const outcomes = await Promise.all([apply(plan.planId), apply(plan.planId)])
    assert.ok(outcomes.some((result) => result.done))
    assert.equal(await Transactions.countDocuments({ tenantId }), 1)
    assert.equal((await Events.findById(event._id)).contractSum, 30000)
    const saved = await Events.findById(event._id).lean()
    assert.equal((await apply(plan.planId)).done, true)
    assert.deepEqual(await Events.findById(event._id).lean(), saved)
    assert.equal(providerCalls, 1, 'apply never calls or charges AI')
    // Simulate a lost progress write after the actual mutations.
    await Plans.updateOne({ _id: plan.planId, tenantId }, { $set: { completed: [] } })
    const recovered = await read(plan.planId)
    assert.equal(recovered.done, true)
    assert.deepEqual(recovered.completed, [0, 1])
    assert.deepEqual((await Plans.findById(plan.planId)).completed, [], 'receipts are reconciled without writes on GET')
    assert.equal(providerCalls, 1, 'recovery read never calls or charges AI')
    assert.equal((await apply(plan.planId)).done, true)
    assert.equal(await Transactions.countDocuments({ tenantId }), 1)
    const old = new Date(0)
    await Plans.updateOne({ _id: plan.planId }, { $set: { completed: [], expiresAt: old }, $unset: { executionStartedAt: 1 } })
    proposal = { actions: [{ entity: 'event', operation: 'update', id: String(event._id), patch: { contractSum: 35000 } }] }
    const abandoned = await prepare()
    await Plans.updateOne({ _id: abandoned.planId }, { $set: { expiresAt: old } })
    assert.equal(await service.pruneAbandonedAiEditPlans(), 1)
    assert.equal(await Plans.exists({ _id: abandoned.planId }), null)
    assert.ok((await Plans.findById(plan.planId)).executionStartedAt, 'cleanup preserves a legacy plan with write receipts')
    proposal = { actions: [
      { entity: 'client', operation: 'update', id: String(client._id), patch: { firstName: 'Мария' } },
      { entity: 'event', operation: 'update', id: String(event._id), patch: { contractSum: 50000 } },
    ] }
    const stale = await prepare()
    await Plans.updateOne({ _id: stale.planId, tenantId }, { $set: { expiresAt: new Date(0) } })
    assert.equal((await read(stale.planId)).expired, true)
    await Plans.updateOne({ _id: stale.planId, tenantId }, { $set: { expiresAt: new Date(Date.now() + 60000) } })
    assert.deepEqual(stale.clientPatch, { _id: String(client._id), firstName: 'Мария' })
    await Events.updateOne({ _id: event._id, tenantId }, { $set: { contractSum: 40000 }, $inc: { syncVersion: 1 } })
    assert.equal((await apply(stale.planId)).conflict, true)
    assert.equal((await Clients.findById(client._id)).firstName, 'Анна', 'preflight prevents partial writes for known conflicts')
    await assert.rejects(() => service.prepareAiEdit({ tenantId: other, userId: other, eventId: String(event._id), text: 'x' }), /не найдена/)
    proposal = { question: 'Каким способом оплата?', actions: [payment] }
    assert.equal((await prepare()).steps.length, 0)
    assert.equal(await Transactions.countDocuments({ tenantId }), 1)
    proposal = { actions: [{ ...payment, patch: { ...payment.patch, amount: 11000 } }] }
    const concurrentPlans = await Promise.all([prepare(), prepare()])
    const paymentResults = await Promise.all(concurrentPlans.map((p) => apply(p.planId)))
    assert.equal(paymentResults.filter((r) => r.done).length, 1)
    assert.equal(paymentResults.filter((r) => r.conflict).length, 1)
    assert.equal(await Transactions.countDocuments({ tenantId, amount: 11000 }), 1)
    const foreignClient = await Clients.create({ tenantId: other, firstName: 'Чужой', phone: 79992222222 })
    const foreignEvent = await Events.create({ tenantId: other, clientId: foreignClient._id, status: 'active' })
    await Clients.updateOne({ _id: client._id, tenantId }, { $set: { phone: 79992222222 } })
    proposal = { ids: [String(event._id), String(foreignEvent._id)] }
    const found = await service.searchAiEditEvents({ tenantId, userId: tenantId, text: 'Найди заказ по телефону из буфера', clientPhone: '79992222222' })
    assert.deepEqual(found.candidates.map(c => c.id), [String(event._id)])
    const sentCandidates = JSON.parse(lastProviderRequest.messages[1].content).candidates
    assert.equal(sentCandidates.length, 1)
    assert.equal(sentCandidates[0].matchesClipboardPhone, true)
    assert.equal(sentCandidates[0].phone, undefined)
    // The spoken date refers to the work item, not the date of either payment.
    const text = 'Создай две транзакции для мероприятия которое прошло 18 декабря 2026 в 19:20. Одна транзакция доход на 20 тысяч рублей, а вторая расход на 4 тысячи рублей'
    const timing = { status: 'active', eventDate: new Date('2026-12-18T12:20:30Z') }
    const selected = await Events.create({ tenantId, clientId: client._id, ...timing })
    await Events.create({ tenantId: other, ...timing })
    await Events.insertMany(Array.from({ length: 205 }, () => ({
      tenantId, status: 'active', eventDate: new Date('2026-12-18T12:21:00Z'),
    })))
    const request = { tenantId, userId: tenantId, inputSource: 'voice', text }
    const callsBefore = providerCalls
    const matches = await service.searchAiEditEvents(request)
    assert.deepEqual(matches.candidates.map(c => c.id), [String(selected._id)])
    assert.match(matches.candidates[0].localDateLabel, /19:20/)
    const second = await Events.create({ tenantId, ...timing })
    assert.equal((await service.searchAiEditEvents(request)).candidates.length, 2)
    const missing = await service.searchAiEditEvents({ ...request, text: text.replace('19:20', '19:22') })
    assert.deepEqual(missing.candidates, [])
    const choose = { ...request, eventId: String(selected._id) }
    await assert.rejects(() => service.prepareAiEdit({ ...choose, tenantId: other }), /не найдена/)
    assert.match((await service.prepareAiEdit({ ...choose, eventId: String(event._id) })).question, /не совпадают/)
    const clarification = await service.prepareAiEdit(choose)
    assert.match(clarification.question, /20\s000.*4\s000.*способ/)
    assert.equal(providerCalls, callsBefore, 'no classifier, directory lookup or model guessing missing details')
    const clarified = { ...choose,
      text: text + '\nВопрос помощника: ' + clarification.question + '\nУточнение: Да. Оплата клиента переводом, за дорогу наличными.' }
    const income = { ...payment, patch: { ...payment.patch, amount: 20000, category: 'final_payment', paymentMethod: 'transfer', date: '2026-12-18T12:00:00+07:00' } }
    const expense = { ...payment, patch: { ...payment.patch, amount: 4000, type: 'expense', category: 'travel', date: income.patch.date } }
    proposal = { actions: [income] }
    assert.ok((await service.prepareAiEdit(clarified)).question)
    proposal = { actions: [income, { ...expense, patch: { ...expense.patch, paymentMethod: 'account' } }] }
    assert.match((await service.prepareAiEdit(clarified)).question, /способ оплаты/)
    proposal = { actions: [income, expense, { entity: 'event', operation: 'update', id: choose.eventId, patch: { contractSum: 4000 } }] }
    assert.match((await service.prepareAiEdit(clarified)).question, /другие изменения/)
    assert.equal(await Plans.countDocuments({ tenantId, eventId: selected._id }), 0)
    proposal = { actions: [income, expense] }
    const pair = await service.prepareAiEdit(clarified)
    assert.deepEqual(pair.transactionSummary, { count: 2, income: 20000, expense: 4000, net: 16000 })
    assert.equal(pair.steps.length, 2)
    assert.equal(await Transactions.countDocuments({ tenantId, eventId: selected._id }), 0)
    await assert.rejects(() => apply(pair.planId, { tenantId: other, user: { _id: other } }), /не найден/)
    assert.equal((await apply(pair.planId)).done, true)
    assert.equal((await apply(pair.planId)).done, true)
    assert.equal(await Transactions.countDocuments({ tenantId, eventId: selected._id, clientId: client._id }), 2)
    assert.equal(await Transactions.countDocuments({ tenantId, eventId: second._id }), 0)
    assert.equal(await Events.countDocuments({ tenantId, ...timing }), 2)
    const query = { ...choose, text: 'Сколько оплачено по мероприятию 18 декабря 2026 в 19:20?' }
    const answer = await service.prepareAiEdit(query)
    assert.equal(answer.intent, 'question')
    assert.match(answer.question, /20\s000.*4\s000.*16\s000/s)
    assert.equal(answer.planId, undefined)
    await assert.rejects(() => service.prepareAiEdit({ ...query, tenantId: other }), /не найдена/)
    assert.equal(providerCalls, callsBefore + 4, 'apply and retry do not invoke the model')
    const later = await service.prepareAiEdit({ ...clarified, eventId: String(second._id) })
    await Transactions.create({ tenantId, eventId: second._id, ...expense.patch })
    assert.equal((await apply(later.planId)).conflict, true)
    assert.equal(await Transactions.countDocuments({ tenantId, eventId: second._id, type: 'income' }), 0,
      'a manually added second operation blocks the entire pending batch before the first write')
    const december = { status: 'active', eventDate: new Date('2026-12-03T00:00Z'), contractSum: 32000 }
    const debtEvent = await Events.create({ tenantId, ...december })
    await Events.create({ tenantId: other, ...december })
    await Events.create({ tenantId, ...december, status: 'draft' })
    await Transactions.create({ tenantId, eventId: debtEvent._id, ...income.patch })
    await Transactions.create({ tenantId, eventId: debtEvent._id, ...income.patch, paymentMethod: 'obligation' })
    const month = await service.searchAiEditEvents({ ...request, text: 'Сколько мне должны за декабрьские мероприятия 2026 года?' })
    assert.equal(month.intent, 'question')
    assert.match(month.question, /12\s000/)
    assert.equal(providerCalls, callsBefore + 5, 'month total is computed by CRM')
    const route = load('app/api/events/ai-edit/route.js', {
      'next/server': { NextResponse: { json: (data, options) => Response.json(data, options) } },
      '@server/getRequestContext': async () => ({ tenantId: null }),
      '@server/getUserTariffAccess': async () => { throw new Error('must not be called') },
      '@server/dbConnect': async () => {}, '@server/aiEdit': service,
      '@server/aiActions': {},
      '@server/aiBilling': { isAiBalanceError: () => false },
      '@server/aiEventIntent': {}, '@server/eventAiDraft': {}, '@server/aiRecordDraft': {},
      '@helpers/aiAssistantClipboard.mjs': await import('../../helpers/aiAssistantClipboard.mjs'),
      '@helpers/aiEventRequestKind.mjs': await import('../../helpers/aiEventRequestKind.mjs'),
    })
    assert.equal((await route.POST(new Request('http://test', { method: 'POST', body: '{}' }))).status, 401)
    assert.equal((await route.GET(new Request(`http://test?planId=${plan.planId}`))).status, 401)
    await Events.deleteOne({ _id: event._id, tenantId })
    await assert.rejects(() => read(plan.planId), /не найден/)

    await t.test('voice start change preserves duration in the preview and saves only after confirmation', async () => {
      const originalDates = { eventDate: new Date('2026-12-28T15:00:00+07:00'), dateEnd: new Date('2026-12-28T16:30:00+07:00') }
      const moved = await Events.create({ tenantId, status: 'active', ...originalDates })
      const foreign = await Events.create({ tenantId: other, status: 'active', ...originalDates })
      const voiceRequest = { tenantId, userId: tenantId, inputSource: 'voice',
        text: 'В мероприятии 28 декабря нужно указать, что оно состоится в 7:00 вечера' }
      proposal = { ids: [String(moved._id), String(foreign._id)] }
      const { candidates } = await service.searchAiEditEvents(voiceRequest)
      assert.deepEqual(candidates.map(c => c.id), [String(moved._id)])
      assert.match(candidates[0].localDateLabel, /15:00/)

      const selectedRequest = { ...voiceRequest, eventId: candidates[0].id }
      const filter = { _id: moved._id, tenantId }
      const before = await Events.findOne(filter).lean()
      proposal = { actions: [{ entity: 'event', operation: 'update', id: selectedRequest.eventId,
        patch: { eventDate: '2026-12-28T19:00:00+07:00' } }] }
      await assert.rejects(() => service.prepareAiEdit({ ...selectedRequest, tenantId: other }), { status: 404 })
      const preview = await service.prepareAiEdit(selectedRequest)
      const expected = { eventDate: '2026-12-28T12:00:00.000Z', dateEnd: '2026-12-28T13:30:00.000Z' }
      assert.deepEqual(preview.eventPatch, expected)
      assert.equal(preview.steps.length, 1)
      assert.deepEqual(preview.steps[0].changes.map(({ field, before, after }) => ({ field, before, after })), [
        { field: 'eventDate', before: originalDates.eventDate.toISOString(), after: expected.eventDate },
        { field: 'dateEnd', before: originalDates.dateEnd.toISOString(), after: expected.dateEnd },
      ])
      assert.deepEqual(await Events.findOne(filter).lean(), before)

      assert.equal((await apply(preview.planId)).done, true)
      const saved = await Events.findOne(filter).lean()
      assert.equal(saved.eventDate.toISOString(), expected.eventDate)
      assert.equal(saved.dateEnd.toISOString(), expected.dateEnd)

      proposal.actions[0].patch = { eventDate: '2026-12-29T19:00:00+07:00', dateEnd: '2026-12-29T16:30:00+07:00' }
      const next = await service.prepareAiEdit({ ...selectedRequest, text: 'Измени дату начала на 29 декабря, 19:00' })
      assert.deepEqual(next.eventPatch, { eventDate: '2026-12-29T12:00:00.000Z', dateEnd: '2026-12-29T13:30:00.000Z' })
      assert.deepEqual(await Events.findOne(filter).lean(), saved)
      assert.equal((await apply(next.planId)).done, true)
      const persisted = await Events.findOne(filter).lean()
      assert.deepEqual([persisted.eventDate.toISOString(), persisted.dateEnd.toISOString()], Object.values(next.eventPatch))
    })

    await t.test('voice start and end changes ignore unrelated bounds proposed by the model', async () => {
      const event = await Events.create({ tenantId, status: 'active',
        eventDate: new Date('2026-12-28T15:00:00+07:00'), dateEnd: new Date('2026-12-28T16:30:00+07:00') })
      const filter = { tenantId, _id: event._id }
      const request = { tenantId, userId: tenantId, eventId: String(event._id), inputSource: 'voice' }
      const propose = patch => { proposal = { actions: [{ entity: 'event', operation: 'update', id: request.eventId, patch }] } }
      const before = await Events.findOne(filter).lean()
      propose({ eventDate: '2026-12-28T19:00:00+07:00', dateEnd: '2026-12-28T09:30:00Z' })
      const start = await service.prepareAiEdit({ ...request, text: 'Перенеси начало на 28 декабря на 7:00 вечера' })
      assert.deepEqual(start.eventPatch, { eventDate: '2026-12-28T12:00:00.000Z', dateEnd: '2026-12-28T13:30:00.000Z' })
      assert.deepEqual(await Events.findOne(filter).lean(), before)
      assert.equal((await apply(start.planId)).done, true)
      const moved = await Events.findOne(filter).lean()
      assert.deepEqual([moved.eventDate.toISOString(), moved.dateEnd.toISOString()], Object.values(start.eventPatch))

      propose({ eventDate: '2026-12-28T19:00:00+07:00', dateEnd: '2026-12-28T21:00:00+07:00' })
      const endRequest = { ...request, text: 'Измени время завершения на 21:00' }
      const echoed = await service.prepareAiEdit(endRequest)
      assert.deepEqual(echoed.eventPatch, { dateEnd: '2026-12-28T14:00:00.000Z' })
      propose({ eventDate: '2026-12-28T19:30:00+07:00', dateEnd: '2026-12-28T21:00:00+07:00' })
      const end = await service.prepareAiEdit(endRequest)
      assert.deepEqual(end.eventPatch, { dateEnd: '2026-12-28T14:00:00.000Z' })
      assert.deepEqual(end.steps[0].changes.map(change => change.field), ['dateEnd'])
      assert.deepEqual(await Events.findOne(filter).lean(), moved)
      assert.equal((await apply(end.planId)).done, true)
      const saved = await Events.findOne(filter).lean()
      assert.equal(saved.eventDate.toISOString(), '2026-12-28T12:00:00.000Z')
      assert.equal(saved.dateEnd.toISOString(), '2026-12-28T14:00:00.000Z')
    })

    await t.test('invalid voice end asks for clarification on the same event without making a plan', async () => {
      const event = await Events.create({ tenantId, status: 'active',
        eventDate: new Date('2026-12-28T19:00:00+07:00'), dateEnd: new Date('2026-12-28T20:30:00+07:00') })
      const filter = { tenantId, _id: event._id }
      const request = { tenantId, userId: tenantId, eventId: String(event._id), inputSource: 'voice',
        text: 'Измени время завершения на 18:00' }
      const propose = dateEnd => { proposal = { actions: [{ entity: 'event', operation: 'update', id: request.eventId, patch: { dateEnd } }] } }
      const before = await Events.findOne(filter).lean()
      propose('2026-12-28T18:00:00+07:00')
      await assert.rejects(() => service.prepareAiEdit({ ...request, inputSource: 'text' }), { status: 400, message: /Начало не может быть позже окончания/ })
      const clarification = await service.prepareAiEdit(request)
      assert.equal(clarification.question, 'Окончание получилось раньше начала. Во сколько мероприятие должно начаться и закончиться?')
      assert.equal(clarification.planId, undefined)
      proposal.actions[0].patch.eventDate = '2026-12-28T16:30:00+07:00'
      assert.deepEqual(await service.prepareAiEdit(request), clarification)
      assert.equal(await Plans.countDocuments({ tenantId, eventId: event._id }), 0)
      assert.deepEqual(await Events.findOne(filter).lean(), before)

      propose('18:00')
      await assert.rejects(() => service.prepareAiEdit(request), { status: 400, message: /Уточните дату, время и часовой пояс/ })
      propose('2026-12-28T21:00:00+07:00')
      const preview = await service.prepareAiEdit({ ...request,
        text: `${request.text}\nВопрос помощника: ${clarification.question}\nУточнение: Нет, окончание в 21:00.` })
      assert.equal(preview.eventId, request.eventId)
      assert.deepEqual(preview.eventPatch, { dateEnd: '2026-12-28T14:00:00.000Z' })
      assert.deepEqual(await Events.findOne(filter).lean(), before)
      assert.equal((await apply(preview.planId)).done, true)
      const saved = await Events.findOne(filter).lean()
      assert.deepEqual(saved.eventDate, before.eventDate)
      assert.equal(saved.dateEnd.toISOString(), '2026-12-28T14:00:00.000Z')
    })
  } finally {
    await mongoose.disconnect()
    child.kill()
    await exited
    const target = path.resolve(dir)
    assert.equal(path.dirname(target), path.resolve(os.tmpdir()))
    assert.ok(path.basename(target).startsWith('vedelo-ai-edit-'))
    fs.rmSync(target, { recursive: true, force: true })
  }
})
