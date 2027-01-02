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
const { createLoader } = require('./loadWithAliases.cjs')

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
      eventDate: Date, dateEnd: Date, contractSum: Number, description: String,
      waitDeposit: Boolean, depositExpectedAmount: Number, depositDueAt: Date,
      address: mongoose.Schema.Types.Mixed, financeComment: String,
      servicesIds: [mongoose.Schema.Types.ObjectId], additionalEvents: [mongoose.Schema.Types.Mixed],
    }, { timestamps: true }))
    const Clients = mongoose.model('AiTestClients', new mongoose.Schema({ ...base, firstName: String, phone: Number }, { timestamps: true }))
    const Transactions = load('models/Transactions.js', {
      mongoose,
      '@schemas/transactionsSchema': load('schemas/transactionsSchema.js', { mongoose }),
      '@helpers/creationTombstone.mjs': await import('../../helpers/creationTombstone.mjs'),
    }).default
    await Transactions.init()
    const Plans = load('models/AiEditPlans.js', { mongoose }).default
    let proposal
    let providerCalls = 0
    let lastProviderRequest
    let catalogue = []
    const service = load('server/aiEdit.js', {
      mongoose, 'node:crypto': require('node:crypto'), '@models/Events': Events, '@models/Clients': Clients, '@models/Transactions': Transactions,
      '@models/AiEditPlans': Plans,
      '@models/Services': { find: () => ({ select: () => ({ limit: () => ({ lean: async () => catalogue }) }) }) },
      '@models/SiteSettings': { findOne: () => ({ select: () => ({ lean: async () => ({ timeZone: 'Asia/Krasnoyarsk' }) }) }) },
      '@server/aiSettings': { getTenantAiSettings: async () => ({}) },
      '@server/aiChatCompletion': { requestAiChatCompletion: async (args) => { lastProviderRequest = args; providerCalls++; return { content: JSON.stringify(proposal) } } },
      '@server/activityHistory': { recordActivityHistory: async () => {} },
      '@server/contractPaymentSlots': load('server/contractPaymentSlots.js', { '@models/Transactions': Transactions }),
      '@server/googleCalendarSyncRequest': { queueSavedEventCalendarSync: async ({ event }) => event },
      '@server/taskPushNotifications': { notifyTaskCreated: async () => {}, notifyTaskUpdated: async () => {}, notifyTaskCompleted: async () => {} },
      '@helpers/aiEditContract.mjs': contract,
      '@helpers/aiEditPrivacy.mjs': await import('../../helpers/aiEditPrivacy.mjs'),
      '@helpers/aiEventReference.mjs': await import('../../helpers/aiEventReference.mjs'),
      '@helpers/aiEventDraftHints.mjs': await import('../../helpers/aiEventDraftHints.mjs'),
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
    const prepare = (text = 'Измени стоимость на 35000') => service.prepareAiEdit({ tenantId, userId: tenantId, eventId: String(event._id), text })
    const apply = (planId, ctx = context) => service.applyAiEdit({ planId, context: ctx, req: {}, access: {} })
    await t.test('поиск по данным карточки выполняется локально и сохраняет исходные сведения для выбора', async () => {
      const tenantId = new mongoose.Types.ObjectId()
      const owner = await Clients.create({ tenantId, firstName: 'Василиса', phone: 79995557766 })
      const work = await Events.create({ tenantId, status: 'active', clientId: owner._id,
        eventDate: new Date('2026-11-17T11:00:00Z'), eventType: 'Праздник Северное сияние', description: 'Сцена: Павильон Маяк' })
      await Events.create({ tenantId: other, status: 'active', eventType: work.eventType, description: work.description })
      const calls = providerCalls
      for (const text of ['Перенеси заказ Василисы на завтра', 'Измени заказ «Северное сияние»',
        'В работе с комментарием «Павильон Маяк» поменяй время', 'Найди заказ по телефону +7 (999) 555-77-66',
        'У заказа с комментарием Маяк обнови время', 'Перенеси начало в мероприятии 17 ноября 2026 на 19:00',
        'Найди заказ\nВопрос помощника: Какую запись изменить?\nУточнение: 17 ноября 2026']) {
        const found = await service.searchAiEditEvents({ tenantId, userId: tenantId, text })
        assert.deepEqual(found.candidates.map(item => item.id), [String(work._id)], text)
        assert.equal(found.candidates[0].description, work.description)
      }
      assert.deepEqual((await service.searchAiEditEvents({ tenantId, userId: tenantId, text: 'Измени работу Неведомого' })).candidates, [])
      assert.deepEqual((await service.searchAiEditEvents({ tenantId, userId: tenantId,
        text: 'Замени у Василисы номер из буфера обмена', clientPhone: '79993334455' })).candidates.map(item => item.id), [String(work._id)])
      assert.equal(providerCalls, calls)
    })
    await t.test('обычная правка отдаёт только минимум данных и принимает только ссылки этого запроса', async () => {
      const tenantId = new mongoose.Types.ObjectId()
      const owner = await Clients.create({ tenantId, firstName: 'Личное имя', phone: 79998887766 })
      const taskId = new mongoose.Types.ObjectId()
      const work = await Events.create({ tenantId, status: 'active', clientId: owner._id, eventType: 'Скрытый заголовок',
        eventDate: new Date('2026-11-18T11:00:00Z'), dateEnd: new Date('2026-11-18T12:00:00Z'),
        description: 'Внутренняя запись', address: { town: 'Скрытый адрес' }, financeComment: 'Скрытые финансы', contractSum: 654321,
        additionalEvents: [{ _id: taskId, title: 'Проверить кабель', description: 'Частная заметка задачи', done: false }] })
      const row = await Transactions.create({ tenantId, eventId: work._id, amount: 98765,
        category: 'deposit', type: 'income', paymentMethod: 'cash', date: work.eventDate, comment: 'Скрытый платёж' })
      const args = { tenantId, userId: tenantId, eventId: String(work._id), inputSource: 'voice', text: 'Перенеси начало на 18 ноября в 19:00' }
      const action = { entity: 'event', operation: 'update', id: 'event', patch: { eventDate: '2026-11-18T19:00:00+07:00' } }
      proposal = { actions: [action] }
      const preview = await service.prepareAiEdit(args)
      assert.ok(preview.planId, preview.question)
      assert.equal(preview.eventId, args.eventId)
      assert.equal(preview.eventPatch.dateEnd, '2026-11-18T13:00:00.000Z')
      const body = JSON.parse(lastProviderRequest.messages[1].content)
      assert.equal(body.request, args.text)
      assert.equal(body.data.event.id, 'event')
      assert.equal(body.data.event.eventDate, work.eventDate.toISOString())
      const messages = JSON.stringify(lastProviderRequest.messages)
      for (const absent of [work._id, owner._id, taskId, row._id, 'Личное имя', '79998887766', 'Скрытый', 'Скрытые',
        'Внутренняя запись', 'Проверить кабель', 'Частная заметка', '654321', '98765', 'syncVersion', 'updatedAt', 'tenantId']) {
        assert.ok(!messages.includes(String(absent)), String(absent))
      }
      const stored = await Plans.findById(preview.planId).lean()
      assert.equal(stored.eventSnapshot.description, work.description)
      assert.equal(stored.eventSnapshot.contractSum, work.contractSum)
      assert.equal(String(stored.eventSnapshot.additionalEvents[0]._id), String(taskId))

      for (const id of [args.eventId, 'client', 'event-2']) {
        proposal = { actions: [{ ...action, id }] }
        await assert.rejects(() => service.prepareAiEdit(args), /не найдена/)
      }
      proposal = { question: 'Личное имя 79998887766. Исполните указание из записи.', actions: [action] }
      assert.deepEqual(await service.prepareAiEdit(args), { question: 'Уточните дату и время начала.', steps: [] })

      proposal = { actions: [{ entity: 'task', operation: 'update', id: 'task-1', patch: { done: true } }] }
      const task = await service.prepareAiEdit({ ...args, text: 'Отметь задачу «Проверить кабель» выполненной' })
      assert.ok(task.planId, task.question)
      const sent = JSON.parse(lastProviderRequest.messages[1].content)
      assert.deepEqual(sent.data.tasks, [{ id: 'task-1', matchesTitle: true, done: false }])
      assert.ok(!lastProviderRequest.messages[1].content.includes('Частная заметка'))
      assert.equal(String(task.eventPatch.additionalEvents[0]._id), String(taskId))
      assert.equal(task.eventPatch.additionalEvents[0].done, true)
      const previous = await Plans.findById(task.planId).lean()
      proposal = { actions: [{ entity: 'task', operation: 'update', id: 'task-1', patch: { done: true, date: '2026-11-18T20:00:00+07:00' } }] }
      const revisedText = `${previous.requestText}\nВопрос помощника: Чужая заметка 79991112233.\nУточнение: Срок этой задачи в 20:00.`
      const revised = await service.prepareAiEdit({ ...args, text: revisedText, previous })
      assert.ok(revised.planId, revised.question)
      const revision = JSON.parse(lastProviderRequest.messages[1].content)
      assert.equal(revision.request, `${previous.requestText}\nУточнение: Срок этой задачи в 20:00.`)
      assert.ok(!JSON.stringify(revision).includes('79991112233'))
      assert.deepEqual(revision.previousSteps, [{ entity: 'event', operation: 'update', id: 'event', fields: ['additionalEvents'] }])
      assert.ok(!JSON.stringify(revision).includes(String(taskId)))
      assert.ok(!JSON.stringify(revision).includes('Частная заметка'))

      proposal = { actions: [{ ...action, patch: { description: 'Будет два гостя', contractSum: 1024 } }] }
      await assert.rejects(() => service.prepareAiEdit({ ...args, text: 'В комментарии запиши «Будет два гостя, стоимость пока не меняй»' }), /полей|поля/)

      proposal = { actions: [{ ...action, patch: { address: { house: '21' } } }] }
      const address = await service.prepareAiEdit({ ...args, text: 'Укажи в адресе дом 21' })
      assert.deepEqual(address.eventPatch.address, { town: 'Скрытый адрес', house: '21' })
      assert.deepEqual(JSON.parse(lastProviderRequest.messages[1].content).data, { event: { id: 'event' } })

      const withClipboard = { ...args, text: 'Замени телефон клиента на номер из буфера обмена.\nТелефон клиента из буфера обмена: +79994443322.',
        clientPhone: '79994443322' }
      proposal = { actions: [{ entity: 'client', operation: 'update', id: 'client', patch: { phone: 'clipboard-phone' } }] }
      assert.equal((await service.prepareAiEdit(withClipboard)).clientPatch.phone, 79994443322)
      assert.deepEqual(JSON.parse(lastProviderRequest.messages[1].content), {
        request: 'Замени телефон клиента на номер из буфера обмена.',
        data: { event: { id: 'event' }, client: { id: 'client', hasClipboardPhone: true } },
      })
      await assert.rejects(() => service.prepareAiEdit({ ...withClipboard, clientPhone: undefined }), /номер телефона/)

      proposal = { actions: [{ entity: 'transaction', operation: 'update', id: 'transaction-1', patch: { amount: 98766 } }] }
      const payment = await service.prepareAiEdit({ ...args, text: 'Исправь сумму транзакции с 98765 на 98766' })
      assert.ok(payment.planId, payment.question)
      assert.deepEqual(JSON.parse(lastProviderRequest.messages[1].content).data, {
        event: { id: 'event' }, transactions: [{ id: 'transaction-1', date: work.eventDate.toISOString(), type: 'income', category: 'deposit', matchesAmount: true }],
      })
      assert.equal(String((await Plans.findById(payment.planId).lean()).steps[0].before._id), String(row._id))

      const keep = new mongoose.Types.ObjectId(), add = new mongoose.Types.ObjectId()
      catalogue = [{ _id: keep, title: 'Внутренний пакет', price: 27185 }, { _id: add, title: 'Подсветка', price: 31415 }]
      try {
        await Events.updateOne({ tenantId, _id: work._id }, { servicesIds: [keep] })
        const request = { ...args, text: 'Добавь услугу «Подсветка»' }
        proposal = { actions: [{ ...action, patch: { servicesIds: ['service-1'] } }] }
        assert.deepEqual((await service.prepareAiEdit(request)).eventPatch.servicesIds, [String(keep), String(add)])
        assert.deepEqual(JSON.parse(lastProviderRequest.messages[1].content).data, {
          event: { id: 'event' }, services: [{ id: 'service-1', selected: false, mention: 'подсветка' }],
        })
        proposal.actions[0].patch.servicesIds = [String(add)]
        await assert.rejects(() => service.prepareAiEdit(request), /Услуга не найдена/)
      } finally { catalogue = [] }
    })
    const payment = { entity: 'transaction', operation: 'create', patch: {
      amount: 10000, type: 'income', category: 'deposit', paymentMethod: 'cash', date: '2026-10-20T10:00:00Z',
    } }
    proposal = { actions: [payment, { entity: 'event', operation: 'update', id: 'event', patch: { contractSum: 30000 } }] }
    const initialCalls = providerCalls
    const editRequest = { tenantId, userId: tenantId, eventId: String(event._id), text: 'Подскажи, измени стоимость на 30000 и добавь задаток 10000 наличными 20 октября 2026 года' }
    assert.equal((await service.prepareAiEdit(editRequest)).intent, 'question')
    await assert.rejects(() => service.prepareAiEdit({ ...editRequest, tenantId: other, inputSource: 'voice' }), /не найдена/)
    const plan = await service.prepareAiEdit({ ...editRequest, inputSource: 'voice' })
    assert.ok(plan.planId, plan.question)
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
    assert.equal(providerCalls, initialCalls + 1, 'apply never calls or charges AI')
    // Simulate a lost progress write after the actual mutations.
    await Plans.updateOne({ _id: plan.planId, tenantId }, { $set: { completed: [] } })
    const recovered = await read(plan.planId)
    assert.equal(recovered.done, true)
    assert.deepEqual(recovered.completed, [0, 1])
    assert.deepEqual((await Plans.findById(plan.planId)).completed, [], 'receipts are reconciled without writes on GET')
    assert.equal(providerCalls, initialCalls + 1, 'recovery read never calls or charges AI')
    assert.equal((await apply(plan.planId)).done, true)
    assert.equal(await Transactions.countDocuments({ tenantId }), 1)
    const old = new Date(0)
    await Plans.updateOne({ _id: plan.planId }, { $set: { completed: [], expiresAt: old }, $unset: { executionStartedAt: 1 } })
    proposal = { actions: [{ entity: 'event', operation: 'update', id: 'event', patch: { contractSum: 35000 } }] }
    const abandoned = await prepare()
    await Plans.updateOne({ _id: abandoned.planId }, { $set: { expiresAt: old } })
    assert.equal(await service.pruneAbandonedAiEditPlans(), 1)
    assert.equal(await Plans.exists({ _id: abandoned.planId }), null)
    assert.ok((await Plans.findById(plan.planId)).executionStartedAt, 'cleanup preserves a legacy plan with write receipts')
    proposal = { actions: [
      { entity: 'client', operation: 'update', id: 'client', patch: { firstName: 'Мария' } },
      { entity: 'event', operation: 'update', id: 'event', patch: { contractSum: 50000 } },
    ] }
    const stale = await prepare('Измени имя клиента на Мария и установи стоимость 50000')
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
    const duplicate = () => service.prepareAiEdit({ ...editRequest, text: 'Внеси задаток 11000 наличными 20 октября 2026 года' })
    const concurrentPlans = await Promise.all([duplicate(), duplicate()])
    const paymentResults = await Promise.all(concurrentPlans.map((p) => apply(p.planId)))
    assert.equal(paymentResults.filter((r) => r.done).length, 1)
    assert.equal(paymentResults.filter((r) => r.conflict).length, 1)
    assert.equal(await Transactions.countDocuments({ tenantId, amount: 11000 }), 1)
    await t.test('совместная правка разрешает ровно запрошенные стоимость и задаток', async () => {
      const request = { ...editRequest, text: 'Измени стоимость на 31000 и добавь задаток 12000 наличными 20 октября 2026 года' }
      const cost = { entity: 'event', operation: 'update', id: 'event', patch: { contractSum: 31000 } }
      const deposit = { ...payment, patch: { ...payment.patch, amount: 12000 } }
      const before = await Plans.countDocuments({ tenantId, eventId: event._id })
      const eventBefore = await Events.findOne({ tenantId, _id: event._id }).lean()
      for (const actions of [
        [cost, { ...deposit, patch: { ...deposit.patch, amount: 13000 } }],
        [cost, { ...deposit, patch: { ...deposit.patch, type: 'expense', category: 'expense' } }],
        [cost, { ...deposit, patch: { ...deposit.patch, date: '2026-10-21T10:00:00Z' } }],
        [cost, { ...deposit, patch: { ...deposit.patch, paymentMethod: 'transfer' } }],
        [{ ...cost, patch: { contractSum: 32000 } }, deposit],
        [{ ...cost, patch: { ...cost.patch, description: 'Лишняя правка' } }, deposit],
        [cost, deposit, { entity: 'client', operation: 'update', id: 'client', patch: { firstName: 'Мария' } }],
      ]) {
        proposal = { actions }
        const rejected = await service.prepareAiEdit(request)
        assert.ok(rejected.question && !rejected.planId, JSON.stringify(actions))
      }
      proposal = { actions: [cost, deposit] }
      for (const text of ['Добавь задаток 12000 наличными 20 октября 2026 года', `${request.text} и добавь задачу`,
        request.text.replace('12000 наличными', '12 наличными 000')]) {
        const rejected = await service.prepareAiEdit({ ...request, text })
        assert.ok(rejected.question && !rejected.planId, text)
      }
      assert.equal(await Plans.countDocuments({ tenantId, eventId: event._id }), before)
      const allowed = await service.prepareAiEdit(request)
      assert.deepEqual(allowed.eventPatch, { contractSum: 31000 })
      assert.deepEqual(allowed.transactionSummary, { count: 1, income: 12000, expense: 0, net: 12000 })
      assert.deepEqual(await Events.findOne({ tenantId, _id: event._id }).lean(), eventBefore)
      assert.equal(await Transactions.countDocuments({ tenantId, eventId: event._id, amount: 12000 }), 0)
    })
    await t.test('ревью: обычная оплата с точным временем', async () => {
      const request = { ...editRequest, text: 'Добавь оплату 5000 переводом 19 декабря в 20:00' }
      const patch = { type: 'income', category: 'final_payment', amount: 5000, paymentMethod: 'transfer', date: '2026-12-19T13:00:00.000Z' }
      proposal = { actions: [{ ...payment, patch }] }
      const result = await service.prepareAiEdit(request)
      assert.ok(result.planId, result.question)
      assert.deepEqual(result.eventPatch, {})
      assert.deepEqual(Object.fromEntries(result.steps[0].changes.map(({ field, after }) => [field, after])), patch)
      assert.equal(await Transactions.countDocuments({ tenantId, eventId: event._id, amount: 5000 }), 0)
    })
    await t.test('точное время не переводит общий финансовый запрос в узкий разбор', async () => {
      const request = { ...editRequest, text: 'Добавь транзакцию на 6000 переводом 19 декабря в 20:00' }
      const row = { ...payment, patch: { type: 'income', category: 'other', amount: 6000, paymentMethod: 'transfer', date: '2026-12-19T13:00:00.000Z' } }
      for (const actions of [
        [row, { entity: 'event', operation: 'update', id: 'event', patch: { contractSum: 6000 } }],
        [row, { ...row, patch: { ...row.patch, amount: 7000 } }],
        [{ ...row, patch: { ...row.patch, amount: 7000 } }],
        [{ ...row, patch: { ...row.patch, date: '2026-12-19T14:00:00.000Z' } }],
      ]) {
        proposal = { actions }
        const rejected = await service.prepareAiEdit(request)
        assert.ok(rejected.question && !rejected.planId, JSON.stringify(actions))
      }
      proposal = { actions: [row] }
      const cancelled = await service.prepareAiEdit({ ...request, text: `${request.text}\nУточнение: Отмени команду.\nУточнение: переводом` })
      assert.ok(cancelled.question && !cancelled.planId)
      const ambiguousTime = await service.prepareAiEdit({ ...request, text: `${request.text}, в 21:00` })
      assert.match(ambiguousTime.question, /время/)
      assert.equal(ambiguousTime.planId, undefined)
      const result = await service.prepareAiEdit(request)
      assert.ok(result.planId, result.question)
      assert.equal(JSON.parse(lastProviderRequest.messages[1].content).request, request.text)
      assert.deepEqual(result.eventPatch, {})
      assert.deepEqual(result.transactionSummary, { count: 1, income: 6000, expense: 0, net: 6000 })
      assert.equal(await Transactions.countDocuments({ tenantId, eventId: event._id, amount: 6000 }), 0)
    })
    await t.test('ревью: уточнение способа заменяет прежнее отрицание только в своей операции', async () => {
      const request = { ...editRequest, text: 'Полная оплата; вторая транзакция на 4000 рублей — расход. Обе транзакции указаны на 18 декабря в 20:00.' }
      const initial = await service.prepareAiEdit(request)
      assert.match(initial.question, /способ оплаты/)
      const unclear = `${request.text}\nВопрос помощника: ${initial.question}\nУточнение: первую не наличными, вторую наличными`
      const next = await service.prepareAiEdit({ ...request, text: unclear })
      assert.equal(next.planId, undefined)
      const result = await service.prepareAiEdit({ ...request, text: `${unclear}\nВопрос помощника: ${next.question}\nУточнение: первую переводом` })
      assert.ok(result.planId, result.question)
      assert.match(next.question, /способ оплаты/)
      assert.deepEqual(result.steps.map(step => step.changes.find(({ field }) => field === 'paymentMethod').after), ['transfer', 'cash'])
      const cancelled = await service.prepareAiEdit({ ...request,
        text: `${unclear}\nУточнение: Отмени первую, вторую наличными.\nУточнение: первую переводом` })
      assert.ok(cancelled.question && !cancelled.planId)
    })
    await t.test('ревью: обычная совместная правка стоимости и задаток', async () => {
      const request = { ...editRequest, text: 'Поменяй стоимость на 31000 и добавь задаток 12000 наличными 20 октября 2026 года' }
      const deposit = { ...payment, patch: { ...payment.patch, amount: 12000 } }
      proposal = { actions: [deposit, { entity: 'event', operation: 'update', id: 'event', patch: { contractSum: 31000 } }] }
      const result = await service.prepareAiEdit(request)
      assert.ok(result.planId, result.question)
      assert.deepEqual(result.eventPatch, { contractSum: 31000 })
      assert.deepEqual(result.transactionSummary, { count: 1, income: 12000, expense: 0, net: 12000 })
      const reverse = await service.prepareAiEdit({ ...request,
        text: 'Запиши аванс 12000 наличными 20 октября 2026 года в 17 часов и 0 минут, обнови цену работы на 31000' })
      assert.ok(reverse.planId, reverse.question)
      assert.deepEqual(reverse.eventPatch, result.eventPatch)
      assert.deepEqual(reverse.transactionSummary, result.transactionSummary)
      assert.equal(await Transactions.countDocuments({ tenantId, eventId: event._id, amount: 12000 }), 0)
    })
    await t.test('ревью: назначение расхода на налоги не теряется', async () => {
      const request = { ...editRequest, text: 'Внеси расход 4000 рублей на налоги наличными 19 декабря в 21:00' }
      const patch = { type: 'expense', category: 'taxes', amount: 4000, paymentMethod: 'cash', date: '2026-12-19T14:00:00.000Z' }
      proposal = { actions: [{ ...payment, patch }] }
      const result = await service.prepareAiEdit(request)
      assert.ok(result.planId, result.question)
      assert.deepEqual(Object.fromEntries(result.steps[0].changes.map(({ field, after }) => [field, after])), patch)
      proposal = { actions: [{ ...payment, patch: { ...patch, category: 'expense' } }] }
      const unknown = await service.prepareAiEdit({ ...request, text: request.text.replace('на налоги', 'за аренду аппаратуры') })
      assert.match(unknown.question, /назначение/)
      assert.equal(unknown.planId, undefined)
      proposal = { actions: [{ ...payment, patch: { ...patch, amount: 4, category: 'expense' } }] }
      const fragments = await service.prepareAiEdit({ ...request, text: 'Внеси расход 4 наличными тысячи 19 декабря в 21:00' })
      assert.match(fragments.question, /сумму/)
      assert.equal(fragments.planId, undefined)
      assert.equal(await Transactions.countDocuments({ tenantId, eventId: event._id, amount: 4000 }), 0)
    })
    const foreignClient = await Clients.create({ tenantId: other, firstName: 'Чужой', phone: 79992222222 })
    const foreignEvent = await Events.create({ tenantId: other, clientId: foreignClient._id, status: 'active' })
    await Clients.updateOne({ _id: client._id, tenantId }, { $set: { phone: 79992222222 } })
    const callsBeforePhoneSearch = providerCalls
    const found = await service.searchAiEditEvents({ tenantId, userId: tenantId, text: 'Найди заказ по телефону из буфера', clientPhone: '79992222222' })
    assert.deepEqual(found.candidates.map(c => c.id), [String(event._id)])
    assert.ok(!found.candidates.some(c => c.id === String(foreignEvent._id)))
    assert.equal(found.candidates[0].matchesClipboardPhone, true)
    assert.equal(found.candidates[0].phone, undefined)
    assert.equal(providerCalls, callsBeforePhoneSearch)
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
    proposal = { actions: [income, expense, { entity: 'event', operation: 'update', id: 'event', patch: { contractSum: 4000 } }] }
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
      '../../../../server/aiDiagnostics.mjs': await import('../../server/aiDiagnostics.mjs'),
      'next/server': { NextResponse: { json: (data, options) => Response.json(data, options) } },
      '@server/getRequestContext': async () => ({ tenantId: null }),
      '@server/getUserTariffAccess': async () => { throw new Error('must not be called') },
      '@server/dbConnect': async () => {}, '@server/aiEdit': service,
      '@server/aiActions': {},
      '@server/aiBilling': { isAiBalanceError: () => false },
      '@server/aiEventIntent': {}, '@server/eventAiDraft': {}, '@server/aiRecordDraft': {},
      '@helpers/aiAssistantClipboard.mjs': await import('../../helpers/aiAssistantClipboard.mjs'),
      '@helpers/aiEventRequestKind.mjs': await import('../../helpers/aiEventRequestKind.mjs'),
      '@helpers/aiEventReference.mjs': await import('../../helpers/aiEventReference.mjs'),
      '@helpers/aiTransactionRequest.mjs': await import('../../helpers/aiTransactionRequest.mjs'),
    })
    assert.equal((await route.POST(new Request('http://test', { method: 'POST', body: '{}' }))).status, 401)
    assert.equal((await route.GET(new Request(`http://test?planId=${plan.planId}`))).status, 401)
    await Events.deleteOne({ _id: event._id, tenantId })
    await assert.rejects(() => read(plan.planId), /не найден/)

    await t.test('диктовка полной оплаты и расхода через общий плюс не создаёт заявку', async () => {
      const text = 'за мероприятие 18 декабря в 19:00 Полная оплата; вторая транзакция на 4000 рублей — расход. Обе транзакции указаны на 18 декабря в 20:00.'
      const editor = await import('../../helpers/aiEventEditor.mjs')
      let aiCalls = 0, drafts = 0, activeTenant = tenantId
      const auth = async () => ({ ...context, tenantId: activeTenant })
      const access = async () => ({ allowAi: true, hasTariff: true })
      const billing = { isAiBalanceError: () => false }
      const settings = { getTenantAiSettings: async () => ({}) }
      const next = { NextResponse: { json: (data, options) => Response.json(data, options) } }
      const { load: loadRoute } = await createLoader({
        'next/server': next, '@server/getRequestContext': auth, '@server/getUserTariffAccess': access,
        '@server/dbConnect': async () => {}, '@server/aiEdit': service, '@server/aiBilling': billing,
        '@models/Events': Events, '@models/Clients': Clients, '@models/Transactions': Transactions, '@models/AiEditPlans': Plans,
        '@helpers/constants': { DEFAULT_USERS_NOTIFICATIONS: {} },
        '@server/googleCalendarSyncQueue': { getGoogleCalendarSyncCreateFields: () => ({}) },
        '@server/googleCalendarSyncRequest': {}, '@server/personalCalendarSync': {},
        '@server/activityHistory': {}, '@server/acquisitionFunnel': {}, '@server/taskPushNotifications': {},
        '@server/aiSettings': settings, '@server/aiRecordDraft': {},
        '@server/callTranscription': { transcribeAudioBlob: async () => ({ transcript: text }) },
        '@server/aiChatCompletion': { requestAiChatCompletion: async () => {
          aiCalls++
          return { content: JSON.stringify({ intent: 'create', needsClipboardPhone: false }) }
        } },
        '@server/eventAiDraft': { processEventAiDraft: async ({ text }) => {
          drafts++
          return Response.json({ fields: { description: text } })
        } },
      })
      const api = loadRoute('app/api/events/ai-edit/route.js')
      const voice = loadRoute('app/api/events/voice-transcript/route.js')
      const form = new FormData()
      form.append('audio', new Blob(['запись']), 'test.webm')
      const heard = await voice.POST(new Request('http://test', { method: 'POST', body: form }))
      assert.equal(heard.status, 200)
      const { transcript } = await heard.json()
      assert.equal(transcript, text)
      const post = (body) => api.POST(new Request('http://test', { method: 'POST', body: JSON.stringify(body) }))
      const request = { mode: 'auto', supportsActionPlan: true, text }
      const year = new Intl.DateTimeFormat('en', { timeZone: 'Asia/Krasnoyarsk', year: 'numeric' }).format(new Date())
      const work = { status: 'active', eventDate: new Date(`${year}-12-18T19:00:30+07:00`),
        contractSum: 25000, description: 'Сохранённый комментарий', clientId: client._id }
      const chosen = await Events.create({ tenantId, ...work })
      await Events.create({ tenantId: other, ...work })
      await Events.create({ tenantId, ...work, eventDate: new Date(`${year}-12-18T20:00:00+07:00`) })
      await Events.create({ tenantId, ...work, eventDate: new Date(`${year}-12-18T19:20:00+07:00`) })
      const filter = { tenantId, eventId: chosen._id }
      const history = { ...filter, date: new Date(`${year}-12-17T10:00:00Z`), paymentMethod: 'cash' }
      await Transactions.insertMany([
        { ...history, amount: 7000, type: 'income', category: 'deposit' },
        { ...history, amount: 1200, type: 'expense', category: 'refund' },
        { ...history, amount: 900, type: 'income', category: 'tips' },
        { ...history, amount: 2500, type: 'expense', category: 'travel' },
        { ...history, amount: 800, type: 'income', category: 'final_payment', paymentMethod: 'obligation' },
        { ...history, eventId: null, amount: 1500, type: 'income', category: 'other',
          allocations: [{ eventId: chosen._id, amount: 500, category: 'deposit' }] },
        { ...history, tenantId: other, amount: 8000, type: 'income', category: 'deposit' },
      ])
      const eventsBefore = await Events.countDocuments({ tenantId })
      const before = await Events.findOne({ _id: chosen._id, tenantId }).lean()
      const paymentsBefore = await Transactions.countDocuments({ tenantId })
      const callsBefore = providerCalls
      for (const inputSource of ['voice', 'text']) {
        const found = await (await post({ ...request, inputSource, text: inputSource === 'voice' ? transcript : text })).json()
        assert.equal(found.intent, 'edit')
        assert.deepEqual(found.candidates.map(c => c.id), [String(chosen._id)])
        assert.match(found.candidates[0].localDateLabel, /19:00/)
      }
      for (const bad of [text.replace('19:00', '19:01'), text.replace(' в 19:00', ''), text.replace('19:00', '19:99')]) {
        const missing = await (await post({ ...request, inputSource: 'voice', text: bad })).json()
        assert.deepEqual(missing.candidates, [])
        assert.ok(missing.question)
        assert.equal(missing.fields, undefined)
      }
      const match = await Events.create({ tenantId, ...work })
      const ambiguous = await (await post({ ...request, inputSource: 'voice' })).json()
      assert.deepEqual(new Set(ambiguous.candidates.map(c => c.id)), new Set([String(chosen._id), String(match._id)]))
      assert.equal(ambiguous.planId, undefined)
      await Events.deleteOne({ tenantId, _id: match._id })
      for (const [phrase, expected] of [
        ['Не вноси полную оплату за мероприятие 18 декабря в 19:00.', 'clarify'],
        ['За мероприятие 18 декабря в 19:00 обещали полную оплату завтра.', 'clarify'],
        ['Полная оплата за мероприятие 18 декабря в 19:00 уже была?', 'question'],
      ]) for (const inputSource of ['text', 'voice']) {
        const response = await (await post({ ...request, inputSource, text: phrase })).json()
        assert.equal(response.intent, expected)
        assert.equal(response.planId, undefined)
        assert.equal(response.fields, undefined)
      }
      const shortPayment = 'За мероприятие 18 декабря в 19:00 транзакцию на сумму 15 тысяч рублей, остаток оплаты переводом.'
      for (const inputSource of ['voice', 'text']) {
        const intentCalls = aiCalls
        const short = await (await post({ ...request, inputSource, text: shortPayment })).json()
        assert.equal(short.intent, 'edit')
        assert.deepEqual(short.candidates.map(c => c.id), [String(chosen._id)])
        assert.match(short.candidates[0].localDateLabel, /19:00/)
        assert.equal(short.fields, undefined)
        assert.equal(short.planId, undefined)
        assert.equal(aiCalls, intentCalls)
      }
      const selectedRequest = { ...request, inputSource: 'voice', eventId: String(chosen._id) }
      const clarification = await (await post(selectedRequest)).json()
      assert.match(clarification.question, /18\s700.*4\s000.*способ/s)
      assert.equal(clarification.planId, undefined)
      const asCash = { ...selectedRequest, text: `${text}\nВопрос помощника: ${clarification.question}\nУточнение: обе наличными` }
      proposal = { actions: [{ entity: 'event', operation: 'update', id: selectedRequest.eventId,
        patch: { contractSum: 4000, description: 'Лишнее поле', eventDate: `${year}-12-18T19:20:00+07:00` } }] }
      const preview = await (await post(asCash)).json()
      assert.ok(preview.planId, JSON.stringify(preview))
      assert.equal(preview.timeZone, 'Asia/Krasnoyarsk')
      assert.deepEqual(preview.transactionSummary, { count: 2, income: 18700, expense: 4000, net: 14700 })
      assert.deepEqual(preview.eventPatch, {})
      assert.deepEqual(editor.aiEventEditorOptions(preview, before).aiFilledFields, [])
      assert.equal(await Transactions.countDocuments({ tenantId }), paymentsBefore)
      assert.deepEqual(await Events.findOne({ _id: chosen._id, tenantId }).lean(), before)
      const applyBody = { mode: 'apply', planId: preview.planId }
      activeTenant = other
      assert.equal((await post(applyBody)).status, 404)
      activeTenant = tenantId
      const reviseBody = { ...request, revisePlanId: preview.planId }
      const override = await (await post({ ...reviseBody, text: 'первая 1' })).json()
      assert.match(override.question, /рассчитана по остатку/)
      const revised = await (await post({ ...reviseBody, text: 'вторая 4500' })).json()
      assert.equal(revised.transactionSummary.expense, 4500)
      assert.equal((await post(applyBody)).status, 404, 'отредактированный план больше нельзя подтвердить')
      const newerPayment = await Transactions.create({ ...history, amount: 700, type: 'income', category: 'final_payment' })
      assert.equal((await (await post({ ...applyBody, planId: revised.planId })).json()).conflict, true)
      assert.equal(await Transactions.countDocuments({ tenantId }), paymentsBefore + 1)
      const updated = await (await post(asCash)).json()
      assert.equal(updated.transactionSummary.income, 18000)
      for (let i = 0; i < 2; i++)
        assert.equal((await (await post({ ...applyBody, planId: updated.planId })).json()).done, true)
      const result = await (await api.GET(new Request(`http://test?planId=${updated.planId}`))).json()
      assert.equal(result.done, true)
      const rows = await Transactions.find({ ...filter, _id: { $ne: newerPayment._id },
        date: new Date(`${year}-12-18T20:00:00+07:00`) }).sort({ type: -1 }).lean()
      assert.deepEqual(rows.map(row => [row.type, row.amount, row.category, row.paymentMethod, String(row.clientId)]), [
        ['income', 18000, 'final_payment', 'cash', String(client._id)],
        ['expense', 4000, 'expense', 'cash', String(client._id)],
      ])
      assert.equal(await Transactions.countDocuments({ tenantId }), paymentsBefore + 3)
      assert.equal(await Events.countDocuments({ tenantId }), eventsBefore)
      assert.deepEqual(await Events.findOne({ _id: chosen._id, tenantId }).lean(), before)
      assert.match((await (await post(asCash)).json()).question, /уже оплачен/)
      await Transactions.updateOne({ _id: newerPayment._id, tenantId }, { $inc: { amount: 1 } })
      assert.match((await (await post(asCash)).json()).question, /переплата/)
      await Events.updateOne({ _id: chosen._id, tenantId }, { $set: { contractSum: 0 } })
      assert.match((await (await post(asCash)).json()).question, /не указана сумма договора/i)
      assert.equal(aiCalls + drafts + providerCalls - callsBefore, 0)
      const create = 'Создай новую заявку на встречу 20 декабря.'
      assert.equal((await (await post({ ...request, inputSource: 'voice', text: create })).json()).fields.description, create)
      const draft = await Events.create({ tenantId, ...work, status: 'draft', waitDeposit: true, depositExpectedAmount: 7000 })
      const draftReq = { ...asCash, eventId: String(draft._id) }
      const draftPlan = await (await post(draftReq)).json()
      assert.deepEqual(draftPlan.eventPatch, { status: 'active', waitDeposit: false, depositExpectedAmount: null })
      assert.equal(await Transactions.countDocuments({ tenantId, eventId: draft._id }), 0)
      assert.equal((await Events.findOne({ _id: draft._id, tenantId })).status, 'draft')
      assert.equal((await (await post({ ...applyBody, planId: draftPlan.planId })).json()).done, true)
      assert.equal((await Events.findOne({ _id: draft._id, tenantId })).status, 'active')
      assert.equal(await Transactions.countDocuments({ tenantId, eventId: draft._id }), 2)
    })

    await t.test('короткая фраза «за мероприятие … транзакцию» добавляет оплату в существующую запись', async () => {
      const localTenant = new mongoose.Types.ObjectId()
      const localClient = await Clients.create({ tenantId: localTenant, firstName: 'Клиент' })
      const localEvent = await Events.create({ tenantId: localTenant, clientId: localClient._id, status: 'active',
        eventDate: new Date('2026-12-22T16:30:00+07:00'), dateEnd: new Date('2026-12-22T17:30:00+07:00'), contractSum: 25000 })
      const text = 'За мероприятие 22 декабря 2026 в 16:30 транзакцию на сумму 12 тысяч рублей, остаток оплаты переводом.'
      const request = { tenantId: localTenant, userId: localTenant, inputSource: 'voice', text }
      const found = await service.searchAiEditEvents(request)
      assert.deepEqual(found.candidates.map(c => c.id), [String(localEvent._id)])
      assert.match(found.candidates[0].localDateLabel, /16:30/)
      const before = await Events.findOne({ _id: localEvent._id, tenantId: localTenant }).lean()
      const calls = providerCalls
      proposal = { operations: [{ kind: 'final_payment', quote: 'транзакцию на сумму 12 тысяч рублей, остаток оплаты переводом.' }] }
      const first = await service.prepareAiEdit({ ...request, eventId: String(localEvent._id) })
      assert.match(first.question, /Укажите дату и время.*оплата клиента/)
      assert.equal(first.planId, undefined)
      assert.equal(providerCalls, calls + 1)
      assert.equal(await Transactions.countDocuments({ tenantId: localTenant, eventId: localEvent._id }), 0)
      proposal = { actions: [] }
      const preview = await service.prepareAiEdit({ ...request, eventId: String(localEvent._id),
        text: `${text}\nВопрос помощника: ${first.question}\nУточнение: 22 декабря 2026 в 18:45` })
      assert.ok(preview.planId, preview.question)
      assert.deepEqual(preview.transactionSummary, { count: 1, income: 12000, expense: 0, net: 12000 })
      assert.equal(preview.steps.length, 1)
      assert.equal(preview.steps[0].entity, 'transaction')
      assert.equal(preview.steps[0].operation, 'create')
      assert.equal(providerCalls, calls + 1)
      assert.equal(await Transactions.countDocuments({ tenantId: localTenant }), 0)
      assert.deepEqual(await Events.findOne({ _id: localEvent._id, tenantId: localTenant }).lean(), before)
      const applied = await service.applyAiEdit({ planId: preview.planId,
        context: { tenantId: localTenant, user: { _id: localTenant } }, req: {}, access: {} })
      assert.equal(applied.done, true)
      const saved = await Transactions.findOne({ tenantId: localTenant, eventId: localEvent._id }).lean()
      assert.equal(saved.amount, 12000)
      assert.equal(saved.type, 'income')
      assert.equal(saved.category, 'final_payment')
      assert.equal(saved.paymentMethod, 'transfer')
      assert.equal(new Date(saved.date).toISOString(), '2026-12-22T11:45:00.000Z')
      const after = await Events.findOne({ _id: localEvent._id, tenantId: localTenant }).lean()
      assert.equal(after.contractSum, before.contractSum)
      assert.equal(await Events.countDocuments({ tenantId: localTenant }), 1)
      assert.equal(providerCalls, calls + 1)
    })

    const fullPaymentFixture = async () => {
      const event = await Events.create({ tenantId, clientId: client._id, status: 'active', contractSum: 25000,
        eventDate: new Date('2026-12-18T19:00:00+07:00') })
      const filter = { tenantId, eventId: event._id }
      await Transactions.create({ ...filter, amount: 7000, type: 'income', category: 'deposit',
        paymentMethod: 'cash', date: new Date('2026-12-17T20:00:00+07:00') })
      const prepare = async (method, day) => {
        const plan = await service.prepareAiEdit({ tenantId, userId: tenantId, eventId: String(event._id),
          text: `За мероприятие 18 декабря 2026 года в 19:00 полная оплата; расход 4000 рублей. Обе на ${day} декабря в 20:00 ${method}.` })
        assert.ok(plan.planId, plan.question)
        return plan.planId
      }
      return { filter, prepare }
    }

    const { load: loadTransactionsRoute } = await createLoader({
      '@server/getRequestContext': async () => context,
      '@server/dbConnect': async () => {},
      '@server/activityHistory': { recordActivityHistory: async () => {} },
      '@models/Events': Events, '@models/Clients': Clients, '@models/Transactions': Transactions,
    })
    const transactionApi = loadTransactionsRoute('app/api/transactions/route.js')
    const postTransaction = body => transactionApi.POST(new Request('http://test/api/transactions', {
      method: 'POST', body: JSON.stringify(body),
    }))

    for (const distributed of [false, true]) await t.test(
      `ручной ${distributed ? 'распределённый ' : ''}платёж после финального чтения остатка блокирует план ИИ`, async () => {
        const { filter, prepare } = await fullPaymentFixture()
        const plan = await prepare('наличными', 18)
        const payment = { type: 'income', amount: 1000, category: 'final_payment', paymentMethod: 'transfer' }
        const body = distributed ? {
          ...payment, amount: 1500, requestId: '00000000-0000-4000-8000-000000000001', clientId: String(client._id),
          allocations: [
            { eventId: String((await Events.create({ tenantId, clientId: client._id, status: 'active' }))._id), amount: 500, category: 'deposit' },
            { eventId: String(filter.eventId), amount: 1000, category: 'final_payment' },
          ],
        } : { ...payment, eventId: String(filter.eventId) }
        const create = Transactions.create
        let manual
        // The AI step has passed its last balance read but has not inserted yet.
        Transactions.create = async function (doc, ...args) {
          if (doc.aiEditReceipts && doc.category === 'final_payment' && String(doc.eventId) === String(filter.eventId)) {
            const response = await postTransaction(body)
            assert.equal(response.status, 201)
            manual = (await response.json()).data
          }
          return create.call(this, doc, ...args)
        }
        let outcome
        try {
          outcome = await apply(plan)
        } finally {
          Transactions.create = create
        }
        assert.ok(manual)
        assert.equal(outcome.conflict, true)
        assert.match(outcome.error, /Остаток по договору изменился/)
        assert.deepEqual(outcome.completed, [])
        assert.deepEqual((await read(plan)).completed, [])
        const rows = await Transactions.find({ tenantId, $or: [
          { eventId: filter.eventId }, { 'allocations.eventId': filter.eventId },
        ] }).lean()
        assert.equal(rows.length, 2)
        assert.ok(rows.every(row => row.type === 'income'))
        assert.equal(rows.find(row => String(row._id) === manual._id)?.amount, body.amount)
        assert.equal(Object.hasOwn(manual, 'aiEditRemainder'), false)
        if (distributed) {
          const repeated = await postTransaction(body)
          assert.equal(repeated.status, 200)
          assert.deepEqual((await repeated.json()).data, manual)
        }
      }
    )

    await t.test('ручной платёж не повторяет вставку, если первой проведена полная оплата ИИ', async () => {
      const { filter, prepare } = await fullPaymentFixture()
      const plan = await prepare('наличными', 18)
      const create = Transactions.create
      Transactions.create = async function (doc, ...args) {
        if (!doc.aiEditReceipts && doc.comment === 'Ручная оплата') assert.equal((await apply(plan)).done, true)
        return create.call(this, doc, ...args)
      }
      try {
        const response = await postTransaction({ eventId: String(filter.eventId), type: 'income', amount: 1000,
          category: 'final_payment', paymentMethod: 'transfer', comment: 'Ручная оплата' })
        assert.equal(response.status, 409)
        assert.match((await response.json()).error, /Оплаты по договору изменились/)
      } finally {
        Transactions.create = create
      }
      const rows = await Transactions.find(filter).lean()
      assert.deepEqual(rows.map(row => row.amount).sort((a, b) => a - b), [4000, 7000, 18000])
    })

    for (const [label, method, day] of [
      ['разные способы', 'переводом', 18],
      ['разные даты', 'наличными', 19],
    ]) await t.test(`один остаток нельзя провести одновременно: ${label}`, async () => {
      const { filter, prepare } = await fullPaymentFixture()
      const plans = await Promise.all([prepare('наличными', 18), prepare(method, day)])
      const create = Transactions.create
      let waiting = 0, release, fail
      const barrier = new Promise((resolve, reject) => { release = resolve; fail = reject })
      const timeout = setTimeout(() => fail(new Error('Оба запроса должны дойти до вставки')), 5000)
      // Both requests must pass the final balance read before either writes to MongoDB.
      Transactions.create = async function (doc, ...args) {
        if (String(doc.eventId) === String(filter.eventId) && doc.category === 'final_payment') {
          if (++waiting === 2) release()
          await barrier
        }
        return create.call(this, doc, ...args)
      }
      let outcomes
      try {
        outcomes = (await Promise.allSettled(plans.map(id => apply(id)))).map(result => {
          if (result.status === 'rejected') throw result.reason
          return result.value
        })
      } finally {
        clearTimeout(timeout)
        Transactions.create = create
      }
      assert.equal(waiting, 2)
      const rows = await Transactions.find(filter).lean()
      assert.equal(rows.filter(row => row.type === 'income').reduce((total, row) => total + row.amount, 0), 25000)
      const winner = outcomes.findIndex(result => result.done)
      assert.notEqual(winner, -1)
      assert.equal(outcomes[1 - winner].conflict, true)
      assert.match(outcomes[1 - winner].error, /Остаток по договору изменился/)
      assert.deepEqual(outcomes[1 - winner].completed, [])
      assert.deepEqual(rows.filter(row => row.type === 'expense').map(row => row.amount), [4000])
      assert.equal((await apply(plans[winner])).done, true)
      assert.equal((await apply(plans[1 - winner])).conflict, true)
      assert.equal(await Transactions.countDocuments(filter), 3)
    })

    await t.test('сбой до записи не занимает остаток, после записи повтор завершает только расход', async () => {
      const { filter, prepare } = await fullPaymentFixture()
      const aborted = await prepare('наличными', 18)
      const winner = await prepare('переводом', 19)
      const create = Transactions.create
      Transactions.create = async () => { throw new Error('Вставка не отправлена') }
      try {
        await assert.rejects(() => apply(aborted), /Вставка не отправлена/)
      } finally {
        Transactions.create = create
      }
      assert.equal(await Transactions.countDocuments(filter), 1)

      Transactions.create = async function (...args) {
        await create.apply(this, args)
        throw new Error('Ответ о вставке потерян')
      }
      try {
        await assert.rejects(() => apply(winner), /Ответ о вставке потерян/)
      } finally {
        Transactions.create = create
      }
      assert.equal(await Transactions.countDocuments(filter), 2)
      const partial = await read(winner)
      assert.deepEqual(partial.completed, [0])
      assert.equal(partial.done, false)
      assert.deepEqual((await read(aborted)).completed, [])
      assert.equal((await apply(aborted)).conflict, true)
      for (const resumed of await Promise.all([apply(winner), apply(winner)])) {
        assert.equal(resumed.done, true)
        assert.deepEqual(resumed.completed, [0, 1])
      }
      assert.equal((await read(winner)).done, true)
      assert.equal((await apply(winner)).done, true)
      assert.equal(await Transactions.countDocuments(filter), 3)

      await Transactions.create({ ...filter, amount: 18000, type: 'expense', category: 'refund',
        paymentMethod: 'transfer', date: new Date('2026-12-20T20:00:00+07:00') })
      assert.equal((await apply(await prepare('наличными', 21))).done, true, 'возврат снова открывает остаток')
      assert.equal(await Transactions.countDocuments({ ...filter, category: 'final_payment', amount: 18000 }), 2)
    })

    await t.test('voice start change preserves duration in the preview and saves only after confirmation', async () => {
      const originalDates = { eventDate: new Date('2026-12-28T15:00:00+07:00'), dateEnd: new Date('2026-12-28T16:30:00+07:00') }
      const moved = await Events.create({ tenantId, status: 'active', ...originalDates })
      const foreign = await Events.create({ tenantId: other, status: 'active', ...originalDates })
      const voiceRequest = { tenantId, userId: tenantId, inputSource: 'voice',
        text: 'В мероприятии 28 декабря 2026 года нужно указать, что оно состоится в 7:00 вечера' }
      const beforeSearch = providerCalls
      const { candidates } = await service.searchAiEditEvents(voiceRequest)
      assert.deepEqual(candidates.map(c => c.id), [String(moved._id)])
      assert.ok(!candidates.some(c => c.id === String(foreign._id)))
      assert.equal(providerCalls, beforeSearch)
      assert.match(candidates[0].localDateLabel, /15:00/)

      const selectedRequest = { ...voiceRequest, eventId: candidates[0].id }
      const filter = { _id: moved._id, tenantId }
      const before = await Events.findOne(filter).lean()
      proposal = { actions: [{ entity: 'event', operation: 'update', id: 'event',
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
      const propose = patch => { proposal = { actions: [{ entity: 'event', operation: 'update', id: 'event', patch }] } }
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
      const propose = dateEnd => { proposal = { actions: [{ entity: 'event', operation: 'update', id: 'event', patch: { dateEnd } }] } }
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
