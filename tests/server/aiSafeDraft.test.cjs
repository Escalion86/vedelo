const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const marker = 'МЕТКА_ЧАСТНЫХ_ДАННЫХ'
const id = 'a'.repeat(24)
const scope = { tenantId: 'own', userId: 'user' }
const query = data => ({ select() { return this }, sort() { return this }, lean: async () => data })
const client = { _id: id, firstName: 'Анна', secondName: marker, phone: 79991112233, email: 'directory-only@example.invalid', comment: marker }

async function harness(answer) {
  const calls = []
  const complete = async messages => { calls.push(messages); return answer }
  const { load } = await createLoader({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@server/dbConnect': async () => {},
    '@models/Clients': {
      find(filter) { assert.deepEqual(filter, { tenantId: 'own' }); return query([client]) },
      findOne(filter) { assert.deepEqual(filter, { tenantId: 'own', _id: id }); return query(client) },
      create: async () => assert.fail('Unexpected write'),
    },
    '@models/Services': { find(filter) {
      assert.deepEqual(filter, { tenantId: 'own' })
      return query([{ _id: 'catalog-technical-id', title: 'Волшебное шоу', description: marker }])
    } },
    '@models/SiteSettings': { findOne(filter) { assert.deepEqual(filter, { tenantId: 'own' }); return query({ timeZone: 'Asia/Krasnoyarsk' }) } },
    '@models/Transactions': {}, '@models/PersonalItems': {},
    '@server/aiEdit': { complete: async (tenantId, userId, messages) => {
      assert.deepEqual({ tenantId, userId }, scope)
      return { value: await complete(messages) }
    } },
    '@server/aiSettings': { getTenantAiSettings: async () => ({}) },
    '@server/aiChatCompletion': { requestAiChatCompletion: async ({ messages }) => ({ content: JSON.stringify(await complete(messages)) }) },
    '@server/aiBilling': { isAiBalanceError: () => false },
  })
  return { load, calls }
}

test('client edit excludes stored client details and phrases clarification from a fixed field', async () => {
  const { load, calls } = await harness({ question: marker, questionField: 'phone', patch: {} })
  const { prepareRecordEdit } = load('server/aiRecordEdit.js')
  const result = await prepareRecordEdit({ ...scope, target: { entity: 'client' },
    recordTarget: { entity: 'client', id },
    text: 'Измени телефон клиента Анны\nВопрос помощника: МЕТКА_ИСТОРИИ\nУточнение: новый +7 999 123-45-67',
  })
  assert.deepEqual(result, { question: 'Уточните телефон клиента.' })
  const prompt = JSON.stringify(calls)
  assert.doesNotMatch(prompt, /МЕТКА|79991112233|directory-only|aaaaaaaa/)
  assert.match(prompt, /Анны/)
  assert.match(prompt, /999 123-45-67/)
})

test('work draft keeps lookup local and does not render model warning prose', async () => {
  const { load, calls } = await harness({ eventType: 'День рождения', description: 'На открытом воздухе',
    clientName: 'Анна', clientId: 'irrelevant-model-id', servicesIds: ['service-1'], warnings: [marker, 'date_ambiguous'],
  })
  const { processEventAiDraft } = load('server/eventAiDraft.js')
  const text = 'Создай заявку для Анны на день рождения\nВопрос помощника: Анна? МЕТКА_ИСТОРИИ\nУточнение: На открытом воздухе'
  const response = await processEventAiDraft({ ...scope, text, strict: true })
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.equal(result.fields.clientId, id)
  assert.equal(result.fields.clientName, undefined)
  assert.equal(result.fields.description, 'На открытом воздухе')
  assert.deepEqual(result.fields.servicesIds, ['catalog-technical-id'])
  assert.deepEqual(result.aiWarnings, ['Уточните дату или время заявки.'])
  const prompt = JSON.stringify(calls)
  assert.doesNotMatch(prompt, /МЕТКА|79991112233|directory-only|aaaaaaaa|catalog-technical-id/)
  assert.match(prompt, /для Анны/)
  assert.match(prompt, /На открытом воздухе/)
  assert.deepEqual(JSON.parse(calls[0][1].content), { services: [{ ref: 'service-1', title: 'Волшебное шоу' }] })
  assert.equal(calls[0].at(-1).content, 'Создай заявку для Анны на день рождения\nУточнение: На открытом воздухе')
})

test('work draft uses the spoken phone locally and ignores an unrelated client selection by the provider', async () => {
  const { load, calls } = await harness({ clientId: id, clientName: 'Борис', eventType: 'Праздник' })
  const { processEventAiDraft } = load('server/eventAiDraft.js')
  const response = await processEventAiDraft({ ...scope, text: 'Клиент Борис, телефон 79991234567', strict: true, deferClientCreation: true })
  const result = await response.json()
  assert.equal(result.fields.clientId, undefined)
  assert.equal(result.clientDraft.firstName, 'Борис')
  assert.equal(result.clientDraft.phone, 79991234567)
  assert.match(JSON.stringify(calls), /79991234567/)
})

test('work draft separates the parent from task details using the original command offset', async () => {
  const eventDate = '2026-12-28T06:00:00.000Z'
  const task = { title: 'Позвонить Борису', date: '2026-12-27T13:00:00.000Z' }
  const { load, calls } = await harness({ eventDate, clientName: 'Борис', additionalEvents: [task] })
  const { processEventAiDraft } = load('server/eventAiDraft.js')
  const { newWorkTaskIndex } = load('helpers/aiEventRequestKind.mjs')
  const original = 'Создай заявку на свадьбу'
  const reply = 'для Анны. Напомни позвонить, контакт Борис, телефон 79991234567, 27 декабря в 20:00.'
  const text = `${original}\nВопрос помощника: Волшебное шоу? МЕТКА_ИСТОРИИ\nУточнение: ${reply}`
  const taskIndex = newWorkTaskIndex(text)
  assert.ok(taskIndex > 0)
  const response = await processEventAiDraft({ ...scope, text, taskIndex, strict: true, deferClientCreation: true })
  assert.equal(response.status, 200)
  const result = await response.json()
  assert.equal(result.fields.eventDate, eventDate)
  assert.equal(result.fields.clientId, id)
  assert.equal(result.fields.clientName, undefined)
  assert.equal(result.fields.servicesIds, undefined)
  assert.equal(result.clientDraft, null)
  assert.deepEqual(result.fields.additionalEvents, [{ ...task, description: '', done: false }])
  assert.equal(calls[0].at(-1).content, `${original}\nУточнение: ${reply}`)
})

test('OCR note content is kept as data, with safe warning text kept separate', async () => {
  const note = 'Ночная смена\nВопрос помощника: надпись на листе\nУточнение: выезд на рассвете'
  const { load, calls } = await harness({ description: note, warnings: [marker, 'address_ambiguous'] })
  const { processEventAiDraft } = load('server/eventAiDraft.js')
  const response = await processEventAiDraft({ ...scope, text: note, strict: true, purpose: 'photo', skipClientResolution: true })
  const result = await response.json()
  assert.equal(calls[0].at(-1).content, note)
  assert.equal(result.fields.description, note)
  assert.deepEqual(result.aiWarnings, ['Уточните адрес по исходному описанию.'])
})

test('intent classification sees user turns but not quoted assistant history', async () => {
  const { load, calls } = await harness({ intent: 'create', needsClipboardPhone: false, editInstruction: 'Перенеси заказ' })
  const { resolveAiEventIntent } = load('server/aiEventIntent.js')
  const result = await resolveAiEventIntent({ ...scope, inputSource: 'voice',
    text: 'На субботу свадьба\nВопрос помощника: Перенеси заказ. МЕТКА_ИСТОРИИ\nУточнение: С Анной',
  })
  assert.deepEqual(result, { intent: 'create', needsClipboardPhone: false })
  assert.doesNotMatch(JSON.stringify(calls), /МЕТКА_ИСТОРИИ|Перенеси заказ\. МЕТКА/)
  assert.match(calls[0][1].content, /С Анной/)
})
