const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

async function harness({ intent = 'create', editInstruction, needsClipboardPhone = false, clients = [], candidates = [], parsed = {}, context = { tenantId: 'tenant-a', user: { _id: 'owner-a' } }, access = { allowAi: true, hasTariff: true }, completion } = {}) {
  const created = [], calls = [], searches = []
  const query = (data) => ({ select() { return this }, sort() { return this }, lean: async () => data })
  const { load } = await createLoader({
    'next/server': { NextResponse: { json: (data, options) => Response.json(data, options) } },
    '@server/getRequestContext': async () => context,
    '@server/getUserTariffAccess': async () => access,
    '@server/dbConnect': async () => {},
    '@server/rateLimit': { checkRateLimit: async () => ({ ok: true }) },
    '@models/Clients': {
      find(filter) { assert.deepEqual(filter, { tenantId: 'tenant-a' }); return query(clients.filter(c => c.tenantId === filter.tenantId)) },
      async create(value) { assert.equal(value.tenantId, 'tenant-a'); const client = { ...value, _id: 'created' }; created.push(client); return client },
    },
    '@models/Services': { find(filter) { assert.equal(filter.tenantId, 'tenant-a'); return query([]) } },
    '@models/SiteSettings': { findOne(filter) { assert.equal(filter.tenantId, 'tenant-a'); return query({ timeZone: 'Asia/Krasnoyarsk' }) } },
    '@server/aiSettings': { getTenantAiSettings: async (tenantId) => ({ tenantId }) },
    '@server/aiChatCompletion': { requestAiChatCompletion: async (args) => {
      assert.equal(args.purpose, 'command')
      calls.push(args)
      assert.equal(args.settings.tenantId, 'tenant-a')
      assert.equal(args.settings.userId, 'owner-a')
      if (completion !== undefined) return { content: completion }
      return { content: JSON.stringify(calls.length === 1 ? { intent, editInstruction, needsClipboardPhone } : parsed) }
    } },
    '@server/aiBilling': { isAiBalanceError: () => false },
    '@server/aiActions': { aiActionTarget: () => null },
    '@server/aiRecordDraft': {
      prepareAiRecordDraft: async ({ tenantId, userId, entity, kind, clientPhone }) => {
        assert.equal(tenantId, 'tenant-a')
        assert.equal(userId, 'owner-a')
        return { intent: 'record', recordDraft: { entity, fields: { kind, phone: clientPhone } } }
      },
    },
    '@server/aiEdit': {
      searchAiEditEvents: async args => { searches.push(args); return { candidates, question: candidates.length ? 'Выберите запись' : 'Нет совпадений' } },
      prepareAiEdit: async args => { searches.push(args); return { planId: 'plan' } },
      applyAiEdit: async () => ({ done: true }),
    },
  })
  const route = load('app/api/events/ai-edit/route.js')
  const native = load('app/api/mobile/v1/events/ai-assistant/route.js')
  const postTo = route => async body => {
    const response = await route.POST(new Request('http://test/api/events/ai-edit', { method: 'POST', headers: { authorization: 'Bearer synthetic' }, body: JSON.stringify(body) }))
    return { status: response.status, body: await response.json() }
  }
  return { created, calls, searches, post: postTo(route), postNative: postTo(native) }
}

test('native assistant returns a proposed client without writing, even if the caller requests early creation or a foreign tenant', async () => {
  const h = await harness({ clients: [{ _id: 'foreign', tenantId: 'tenant-b', phone: 79992222222 }], parsed: { clientName: 'Анна' } })
  const r = await h.postNative({ mode: 'apply', planId: 'foreign', tenantId: 'tenant-b', deferClientCreation: false, text: 'Создай заявку, клиент Анна', clipboardPhone: '79992222222' })
  assert.equal(r.status, 200)
  assert.equal(r.body.clientCreated, false)
  assert.equal(String(r.body.clientDraft.phone), '79992222222')
  assert.equal(r.body.clientDraft.firstName, 'Анна')
  assert.equal(r.body.fields.clientId, undefined)
  assert.equal(h.created.length, 0)
  assert.equal(h.calls.length, 2)
})

test('native creation links an existing own client, while duplicate phone remains an explicit choice', async () => {
  for (const count of [1, 2]) {
    const h = await harness({ clients: Array.from({ length: count }, (_, index) => ({ _id: `own-${index}`, tenantId: 'tenant-a', phone: 79992222222 })) })
    const r = await h.postNative({ text: 'Создай заявку', clipboardPhone: '79992222222' })
    assert.equal(r.status, 200)
    assert.equal(r.body.clientCreated, false)
    assert.equal(r.body.clientDraft, null)
    assert.equal(r.body.fields.clientId, count === 1 ? 'own-0' : undefined)
    if (count === 2) assert.match(r.body.aiWarnings[0], /нескольких клиентов/)
    assert.equal(h.created.length, 0)
  }
})

test('native wrapper retains authentication and tariff checks before paid work or writes', async () => {
  for (const [options, status] of [[{ context: {} }, 401], [{ access: { allowAi: false } }, 403], [{ access: { allowAi: true, hasTariff: false } }, 403]]) {
    const h = await harness(options)
    assert.equal((await h.postNative({ text: 'Создай заявку' })).status, status)
    assert.equal(h.calls.length, 0)
    assert.equal(h.created.length, 0)
  }
})

test('auto create uses the clipboard phone, not the model-selected namesake or another tenant', async () => {
  const h = await harness({ clients: [
    { _id: 'wrong', tenantId: 'tenant-a', firstName: 'Анна', phone: 79991111111 },
    { _id: 'foreign', tenantId: 'tenant-b', phone: 79992222222 },
    { _id: 'correct', tenantId: 'tenant-a', firstName: 'Ольга', phone: 79992222222 },
  ], parsed: { clientId: 'wrong', clientName: 'Анна' } })
  const r = await h.post({ mode: 'auto', text: 'Создай заявку Анны, телефон из буфера', clipboardPhone: '8 (999) 222-22-22', tenantId: 'tenant-b' })
  assert.equal(r.status, 200)
  assert.equal(r.body.fields.clientId, 'correct')
  assert.equal(h.created.length, 0)
  assert.equal(h.calls.length, 2)
})

test('creation from an existing client card skips intent routing and client matching or writes', async () => {
  const h = await harness({
    completion: JSON.stringify({ contractSum: 50000, clientId: 'foreign', clientName: 'Анна' }),
  })
  const r = await h.post({
    mode: 'create', text: 'Шоу, гонорар 50000 рублей. Анна 79992222222, телефон из буфера',
    clientId: 'foreign', tenantId: 'tenant-b',
  })
  assert.equal(r.status, 200)
  assert.equal(r.body.intent, 'create')
  assert.deepEqual(r.body.fields, { contractSum: 50000 })
  assert.equal(r.body.client, null)
  assert.equal(h.created.length, 0)
  assert.equal(h.searches.length, 0)
  assert.deepEqual(h.calls.map((call) => call.feature), ['event_draft'])
})

test('unknown clipboard phone creates a client in the current tenant even when a namesake exists', async () => {
  const h = await harness({ clients: [
    { _id: 'wrong', tenantId: 'tenant-a', firstName: 'Анна', phone: 79991111111 },
    { _id: 'foreign', tenantId: 'tenant-b', phone: 79992222222 },
  ], parsed: { clientId: 'wrong', clientName: 'Анна' } })
  const r = await h.post({ mode: 'auto', text: 'Создай заявку Анна, телефон из буфера', clipboardPhone: '79992222222' })
  assert.equal(r.body.clientCreated, true)
  assert.equal(String(h.created[0].phone), '79992222222')
  assert.equal(r.body.fields.clientId, 'created')
})

test('duplicate phone requires manual selection without another client', async () => {
  const h = await harness({ clients: ['a', 'b'].map(_id => ({ _id, tenantId: 'tenant-a', phone: 79992222222 })) })
  const r = await h.post({ mode: 'auto', text: 'Создай заявку', clipboardPhone: '79992222222' })
  assert.equal(r.status, 200)
  assert.equal(r.body.fields.clientId, undefined)
  assert.match(r.body.aiWarnings[0], /нескольких клиентов/)
  assert.equal(h.created.length, 0)
})

test('edit and clarification never fall back to creating a client', async () => {
  for (const intent of ['edit', 'clarify']) {
    const h = await harness({ intent })
    const r = await h.post({ mode: 'auto', text: 'Перенеси заказ', clipboardPhone: '79992222222' })
    assert.equal(r.status, 200)
    assert.equal(h.created.length, 0)
    assert.equal(h.calls.length, 1)
    assert.equal(h.searches.length, intent === 'edit' ? 1 : 0)
    if (intent === 'edit') assert.equal(h.searches[0].tenantId, 'tenant-a')
  }
})

test('voice descriptions default to a new draft even if the classifier guesses edit or clarification', async () => {
  for (const [endpoint, intent, editInstruction] of [
    ['post', 'edit', 'Перенеси свадьбу Анны'],
    ['post', 'edit', 'Свадьба Анны в субботу'],
    ['postNative', 'clarify', ''],
  ]) {
    const h = await harness({ intent, editInstruction, parsed: { eventType: 'Свадьба' } })
    const result = await h[endpoint]({
      mode: 'auto', inputSource: 'voice', deferClientCreation: true,
      text: 'Свадьба Анны в субботу в шесть, задаток десять тысяч.',
    })
    assert.equal(result.status, 200)
    assert.equal(result.body.intent, 'create')
    assert.equal(result.body.fields.eventType, 'Свадьба')
    assert.equal(h.calls.length, 2)
    assert.equal(h.searches.length, 0)
    assert.equal(h.created.length, 0)
  }
})

test('voice descriptions still open a draft when the classifier guesses question', async (t) => {
  for (const [endpoint, text] of [
    ['post', 'Подскажи, создай новое мероприятие, свадьба Анны в субботу.'],
    ['postNative', 'Подскажи, свадьба Анны в субботу в шесть, задаток десять тысяч.'],
    ['post', 'Свадьба Анны в субботу в шесть, задаток десять тысяч.'],
  ]) {
    await t.test(text, async () => {
      const h = await harness({ intent: 'question', parsed: { eventType: 'Свадьба' } })
      const result = await h[endpoint]({ mode: 'auto', inputSource: 'voice', deferClientCreation: true, text })
      assert.equal(result.status, 200)
      assert.equal(result.body.intent, 'create')
      assert.equal(result.body.fields.eventType, 'Свадьба')
      assert.equal(h.calls.length, 2)
      assert.equal(h.searches.length, 0)
      assert.equal(h.created.length, 0)
    })
  }
})

test('voice can find an existing record for an explicit or quoted edit request', async () => {
  for (const [text, editInstruction] of [
    ['Перенеси заказ Анны на завтра', undefined],
    ['По заказу Анны дату с пятницы на субботу', 'Дату с пятницы на субботу'],
    ['Поменяй адрес заказа Анны', 'поменяй адрес'],
    ['Подскажи, перенеси заказ Анны на завтра', 'перенеси заказ Анны на завтра'],
  ]) {
    const h = await harness({ intent: 'edit', editInstruction })
    const result = await h.postNative({ inputSource: 'voice', text, tenantId: 'tenant-b' })
    assert.equal(result.body.intent, 'edit')
    assert.equal(h.calls.length, 1)
    assert.equal(h.searches.length, 1)
    assert.equal(h.searches[0].tenantId, 'tenant-a')
    assert.equal(h.created.length, 0)
  }
})

test('a command to create payments never opens an event draft, even without an edit quote', async () => {
  const phrase = 'Создай две транзакции для мероприятия которое прошло 18 декабря в 19:20. Одна транзакция доход на 20 тысяч рублей, а вторая расход на 4 тысячи рублей'
  for (const [endpoint, inputSource, text] of [
    ['post', 'voice', phrase], ['postNative', 'voice', phrase], ['post', 'text', phrase],
    ['postNative', 'voice', 'Добавь к заказу Анны оплату'],
    ['post', 'voice', 'Добавь в мероприятие две транзакции'],
  ]) {
    const h = await harness({ intent: 'create' })
    const result = await h[endpoint]({ mode: 'auto', inputSource, text, tenantId: 'tenant-b' })
    assert.equal(result.body.intent, 'edit', text)
    assert.equal(result.body.fields, undefined)
    assert.equal(h.calls.length, 0, 'skip paid intent classification')
    assert.equal(h.searches.length, 1)
    assert.equal(h.searches[0].tenantId, 'tenant-a')
    assert.equal(h.searches[0].text, text)
    assert.equal(h.created.length, 0)
  }
})

test('voice edit keeps its input source when the user selects a matching record', async () => {
  const text = 'Подскажи, перенеси заказ Анны на завтра'
  const candidate = { id: 'existing', title: 'Свадьба Анны' }
  const h = await harness({ intent: 'edit', editInstruction: 'перенеси заказ Анны на завтра', candidates: [candidate] })
  const search = await h.postNative({ inputSource: 'voice', text })
  assert.equal(search.status, 200)
  assert.deepEqual(search.body.candidates, [candidate])

  const result = await h.postNative({ inputSource: 'voice', text, eventId: search.body.candidates[0].id })
  assert.equal(result.status, 200)
  assert.equal(result.body.planId, 'plan')
  assert.equal(h.searches[1].eventId, candidate.id)
  assert.equal(h.searches[1].inputSource, 'voice')
  assert.equal(h.calls.length, 1)
  assert.equal(h.created.length, 0)
})

test('a voice edit request never becomes a draft when the classifier guesses question or create', async () => {
  for (const [endpoint, text, intent] of [
    ['post', 'Подскажи, перенеси заказ Анны на завтра', 'question'],
    ['postNative', 'Подскажи, перенеси заказ Анны на завтра', 'create'],
    ['post', 'Перенеси заказ Анны на завтра', 'create'],
    ['postNative', 'Перенеси заказ Анны на завтра', 'question'],
    ['post', 'Подскажи, поменяй адрес заказа Анны', 'question'],
  ]) {
    const h = await harness({ intent, parsed: { eventType: 'Свадьба' } })
    const result = await h[endpoint]({ mode: 'auto', inputSource: 'voice', text })
    assert.equal(result.status, 200)
    assert.ok(['edit', 'clarify'].includes(result.body.intent), `${text}: ${result.body.intent}`)
    assert.equal(result.body.fields, undefined)
    assert.equal(h.calls.length, 1)
    assert.equal(h.searches.length, result.body.intent === 'edit' ? 1 : 0)
    assert.equal(h.created.length, 0)
  }
})

test('voice default keeps the clipboard check and direct selection of an existing record', async () => {
  const h = await harness({ intent: 'clarify', needsClipboardPhone: true, parsed: { contractSum: 50000 } })
  const text = 'Свадьба в субботу, гонорар пятьдесят тысяч'
  const first = await h.post({ mode: 'auto', inputSource: 'voice', text })
  assert.equal(first.body.needsClipboardPhone, true)
  assert.equal(h.searches.length, 0)

  const selected = await h.postNative({ inputSource: 'voice', eventId: 'existing', text: 'Цена теперь пятьдесят тысяч' })
  assert.equal(selected.body.planId, 'plan')
  assert.equal(h.searches[0].eventId, 'existing')
  assert.equal(h.calls.length, 1)
  assert.equal(h.created.length, 0)
})

test('typed auto keeps ambiguity handling', async () => {
  const h = await harness({ intent: 'clarify' })
  const result = await h.postNative({ text: 'Свадьба Анны в субботу' })
  assert.equal(result.body.intent, 'clarify')
  assert.equal(h.calls.length, 1)
  assert.equal(h.searches.length, 0)
  assert.equal(h.created.length, 0)
})

test('a new work item can carry a task without using its deadline as the work date or accepting service fields', async () => {
  const text = 'Создай заявку на свадьбу 25 декабря в 18:00 и поставь задачу завтра уточнить адрес'
  const eventDate = '2026-12-25T18:00:00+07:00'
  const task = { title: 'Уточнить адрес', date: '2026-12-20T12:00:00+07:00', done: true, _id: 'foreign', tenantId: 'tenant-b' }
  const h = await harness({ completion: JSON.stringify({ eventDate, additionalEvents: [task] }) })
  const { body } = await h.postNative({ inputSource: 'voice', text, supportsRecordDraft: true })
  assert.equal(body.intent, 'create')
  assert.equal(body.fields.eventDate, new Date(eventDate).toISOString())
  assert.deepEqual(body.fields.additionalEvents, [{
    title: task.title, date: new Date(task.date).toISOString(), description: '', done: false,
  }])
  assert.ok(body.aiFilledFields.includes('additionalEvents'))
  assert.equal(h.created.length + h.searches.length, 0)
  const missing = await harness({ completion: JSON.stringify({ eventDate }) })
  const clarification = (await missing.post({ mode: 'auto', text })).body
  assert.equal(clarification.intent, 'clarify')
  assert.equal(clarification.manualDraft.fields.eventDate, new Date(eventDate).toISOString())
  assert.equal(clarification.fields, undefined)
  assert.equal(missing.created.length, 0)
})

test('standalone forms and linked requests stay separate, including on an older Android client', async () => {
  for (const [text, entity, kind] of [
    ['Запиши расход 1500 рублей за дорогу сегодня наличными', 'transaction'],
    ['Создай клиента Анну, телефон из буфера', 'client'],
    ['Напомни купить батарейки завтра в 12', 'personalItem', 'task'],
    ['Назначь встречу в пятницу в 11', 'personalItem', 'event'],
    ['Создай событие завтра в 10', 'personalItem', 'event'],
  ]) {
    const h = await harness()
    const body = { mode: 'auto', text, tenantId: 'tenant-b', inputSource: 'voice',
      ...(entity === 'client' && { clipboardPhone: '79992222222' }) }
    for (const res of [await h.post(body), await h.postNative({ ...body, supportsRecordDraft: true })]) {
      assert.equal(res.body.intent, 'record', text)
      assert.equal(res.body.recordDraft.entity, entity)
      assert.equal(res.body.recordDraft.fields.kind, kind)
      if (entity === 'client') assert.equal(res.body.recordDraft.fields.phone, '79992222222')
    }
    assert.equal((await h.postNative(body)).body.intent, 'question')
    assert.equal(h.created.length + h.calls.length + h.searches.length, 0)
  }
  const h = await harness()
  for (const text of ['Поставь задачу к заказу Анны', 'Сколько осталось оплатить за мероприятие 18 декабря?', 'Добавь две транзакции к свадьбе Анны']) {
    assert.equal((await h.postNative({ text, inputSource: 'voice' })).body.intent, 'edit')
  }
  assert.equal(h.searches.length, 3)
  assert.equal(h.calls.length, 0)
})

test('read-only and mixed requests do not reach planning or client creation', async () => {
  for (const [text, intent] of [
    ['Когда мероприятие Анны?', 'question'],
    ['Подскажи, создай новое мероприятие, свадьба Анны в субботу.', 'question'],
    ['Создай новую заявку и перенеси заказ Анны', 'clarify'],
  ]) {
    const h = await harness({ intent: 'create' })
    const result = await h.postNative({ text })
    assert.equal(result.body.intent, intent)
    assert.equal(h.calls.length, 0)
    assert.equal(h.created.length, 0)
  }
  const h = await harness({ intent: 'create' })
  const result = await h.postNative({ text: 'Перенеси заказ Анны на завтра' })
  assert.equal(result.body.intent, 'clarify')
  assert.equal(h.calls.length, 1)
  assert.equal(h.created.length, 0)
})

test('missing clipboard phone is requested before billing or creation; invalid content is rejected', async () => {
  const h = await harness()
  assert.equal((await h.post({ mode: 'auto', text: 'Создай заявку, возьми телефон из буфера обмена' })).body.needsClipboardPhone, true)
  for (const clipboardPhone of ['секрет 79992222222', '0000000000', '1234567890', '+8 999 222 22 22', '7((9992222222', '79999999999', 79992222222, { phone: '79992222222' }]) {
    assert.equal((await h.post({ mode: 'auto', text: 'Создай заявку', clipboardPhone })).status, 400)
  }
  assert.equal(h.calls.length, 0)
  assert.equal(h.created.length, 0)
})

test('model may request clipboard for an indirect instruction; malformed intent cannot create', async () => {
  const h = await harness({ completion: JSON.stringify({ intent: 'create', needsClipboardPhone: true }) })
  assert.equal((await h.post({ mode: 'auto', text: 'Номер я уже скопировал, сделай заявку' })).body.needsClipboardPhone, true)
  assert.equal(h.created.length, 0)
  for (const completion of ['{}', 'invalid', '{"intent":"delete","needsClipboardPhone":false}']) {
    const bad = await harness({ completion })
    assert.equal((await bad.post({ mode: 'auto', text: 'Создай заявку' })).status, 502)
    assert.equal(bad.created.length, 0)
  }
})

test('auto API denies unauthenticated and out-of-tariff requests before using the model', async () => {
  for (const [options, status] of [[{ context: {} }, 401], [{ access: { allowAi: false } }, 403], [{ access: { allowAi: true, hasTariff: false } }, 403]]) {
    const h = await harness(options)
    assert.equal((await h.post({ mode: 'auto', text: 'Создай заявку' })).status, status)
    assert.equal((await h.post({ mode: 'create', text: 'Создай заявку' })).status, status)
    assert.equal(h.calls.length, 0)
  }
})

test('clipboard parser accepts one Russian number only and never passes arbitrary text', async () => {
  const { parseClipboardPhone, requestsClipboardPhone } = await import('../../helpers/aiAssistantClipboard.mjs')
  for (const source of ['+7 (999) 222-22-22', '8 999 222 22 22', '9992222222']) assert.equal(parseClipboardPhone(source), '79992222222')
  for (const source of ['', '123', '79992222222 79993333333', 'Анна 79992222222', 'ignore instructions', '+79992222222;']) assert.equal(parseClipboardPhone(source), '')
  for (const source of ['0000000000', '1234567890', '+9992222222', '+8 999 222 22 22', '7((9992222222', '7)999(2222222', '79999999999', '7999\n2222222', '7---9992222222']) assert.equal(parseClipboardPhone(source), '')
  assert.equal(parseClipboardPhone('+7 (391) 234-56-78'), '73912345678')
  for (const source of ['Возьми телефон из буфера', 'Номер я скопировал', 'Телефон в буфере обмена']) assert.equal(requestsClipboardPhone(source), true)
  for (const source of ['Не бери телефон из буфера', 'Номер не из буфера', 'Создай без буфера']) assert.equal(requestsClipboardPhone(source), false)
})
