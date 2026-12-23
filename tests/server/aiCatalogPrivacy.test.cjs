const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const tenantId = 'synthetic-tenant'
const client = { _id: 'private-client-id', firstName: 'Анна', secondName: 'Соколова', phone: 79000000011, email: 'private@example.test', description: 'Приватная заметка' }
const service = { _id: 'private-service-id', title: 'Выездное шоу', description: 'Внутреннее описание услуги', price: 987654 }

async function run({ text, clients = [client], services = [service], parsed = {}, options, unavailable = false }) {
  const requests = [], writes = []
  const query = value => ({ select() { return this }, sort() { return this }, lean: async () => value })
  const own = value => filter => { assert.deepEqual(filter, { tenantId }); return query(value) }
  const { load } = await createLoader({
    'next/server': { NextResponse: { json: (body, options) => Response.json(body, options) } },
    '@server/dbConnect': async () => {},
    '@models/Clients': { find: own(clients), create: async value => { writes.push(value); return { ...value, _id: 'new-client' } } },
    '@models/Services': { find: own(services) },
    '@models/SiteSettings': { findOne: own({ timeZone: 'Asia/Krasnoyarsk' }) },
    '@server/aiSettings': { getTenantAiSettings: async () => ({}) },
    '@server/aiChatCompletion': { requestAiChatCompletion: async request => {
      requests.push(request)
      return unavailable ? null : { content: JSON.stringify(parsed) }
    } },
    '@server/aiBilling': { isAiBalanceError: () => false },
  })
  const response = await load('server/eventAiDraft.js').processEventAiDraft({ text, tenantId, strict: !unavailable, ...options })
  assert.equal(response.status, 200)
  return { body: await response.json(), messages: requests[0].messages, writes }
}

test('new draft sends the unchanged command plus an isolated title-only service catalogue with local references', async () => {
  const text = 'Создай заявку на свадьбу завтра, пригласи иллюзиониста, бюджет 40 тысяч.'
  const otherTitle = 'Вариант\nописание для команды'
  const { body, messages } = await run({ text, services: [service, { _id: 'another-service-id', title: otherTitle },
    { _id: 'malformed-service-id', title: { description: 'Вложенные служебные данные' } }],
    parsed: { eventType: 'Свадьба', contractSum: 40000, servicesIds: ['service-1', 'service-1', 'private-service-id', 'unknown'] } })
  assert.deepEqual(messages.at(-1), { role: 'user', content: text })
  assert.deepEqual(messages.map(message => message.role), ['system', 'user', 'user'])
  assert.deepEqual(JSON.parse(messages[1].content), { services: [{ ref: 'service-1', title: service.title }, { ref: 'service-2', title: otherTitle }] })
  const sent = JSON.stringify(messages)
  for (const hidden of [client._id, client.firstName, client.secondName, client.email, client.description, String(client.phone), service._id, service.description, String(service.price), 'another-service-id', 'malformed-service-id', 'Вложенные служебные данные']) assert.ok(!sent.includes(hidden), hidden)
  assert.ok(!messages[0].content.includes(otherTitle) && !messages[0].content.includes(service.title))
  assert.equal(body.fields.contractSum, 40000)
  assert.deepEqual(body.fields.servicesIds, [service._id])
})

test('model client identifiers and unconfirmed name/contacts never return a stored client or create one', async () => {
  for (const clientId of [client._id, 'fictional-id']) {
    const { body, writes } = await run({ text: 'Юбилей в субботу. Общались с Аннабель. Звонок в 09:00, дом 11.',
      parsed: { clientId, clientName: 'Анна', clientPhone: client.phone, clientEmail: client.email, warnings: ['Свободный ответ модели'] } })
    assert.equal(body.fields.clientId, undefined)
    assert.equal(body.fields.clientName, undefined)
    assert.equal(body.client, null)
    assert.deepEqual(body.aiWarnings, [])
    assert.deepEqual(writes, [])
    assert.ok(!JSON.stringify(body).includes(client.email))
  }
})

test('a local reference is required even if a model returns a real service identifier', async () => {
  const { body } = await run({ text: 'Нужна заявка на свадьбу.', parsed: { servicesIds: [service._id, 'service-42'] } })
  assert.equal(body.fields.servicesIds, undefined)
})

test('a surname in the venue is not evidence that the stored client placed the order', async () => {
  const { body, writes } = await run({ text: 'Работа в зале Соколова в субботу.', parsed: { clientId: client._id } })
  assert.equal(body.fields.clientId, undefined)
  assert.equal(body.client, null)
  assert.deepEqual(writes, [])
})

test('local name, contact and literal service matching work without a model client identifier', async () => {
  const byName = await run({ text: 'Свадьба Анны Соколовой, закажите выездное шоу.', parsed: { clientId: 'irrelevant' } })
  assert.equal(byName.body.fields.clientId, client._id)
  assert.deepEqual(byName.body.fields.servicesIds, [service._id])
  const byPhone = await run({ text: 'На субботу заказ, телефон клиента +7 (900) 000-00-11.', parsed: { clientPhone: '79990002040', clientId: 'irrelevant' } })
  assert.equal(byPhone.body.client._id, client._id)
  const offline = await run({ text: 'Юбилей от Анны Соколовой.', unavailable: true })
  assert.equal(offline.body.fields.clientId, client._id)
})

test('shared phone, two different numbers or ambiguous name cannot pick a client or create a duplicate', async () => {
  const other = { ...client, _id: 'other-client', secondName: 'Иванова' }
  const cases = [
    { text: 'Для Анны, телефон +7 900 000-00-11.', clients: [client, other] },
    { text: 'Заявка на юбилей, телефоны +7 900 000-00-11 и +7 900 000-00-12.', clients: [client] },
    { text: 'Свадьба для Анны, телефон +7 900 000-00-14.', clients: [client, { ...other, phone: 79000000012 }] },
    { text: 'Свадьба для Анны.', clients: [client, { ...other, phone: 79000000012 }], unavailable: true },
    { text: 'Заказ для Анны Соколовой или для Веры.', clients: [client, { ...other, firstName: 'Вера' }] },
    { text: 'Телефон в описании +7 900 000-00-11, но возьми телефон из буфера.', options: { clientPhone: '79000000014' } },
    { text: 'Заявка на субботу. Telegram @verastage, либо t.me/other_stage.', clients: [] },
  ]
  for (const fixture of cases) {
    const { body, writes } = await run({ ...fixture, parsed: { clientId: client._id } })
    assert.equal(body.fields.clientId, undefined, fixture.text)
    assert.equal(body.client, null)
    assert.ok(body.aiWarnings.some(warning => /Выберите клиента вручную|Уточните.*контакт/.test(warning)), fixture.text)
    assert.deepEqual(writes, [])
  }
})

test('confirmed new contacts create only a local proposal for deferred creation', async () => {
  const { body, writes } = await run({ text: 'Создай заявку на четверг или пятницу: клиент Вера, телефон клиента 900 000-00-14, телеграм @vera_stage.',
    options: { deferClientCreation: true }, parsed: { clientId: client._id, clientName: 'Вера', clientTelegram: '@fabricated', warnings: ['date_ambiguous', 'Произвольное предупреждение'] } })
  assert.equal(body.fields.clientId, undefined)
  assert.equal(body.clientDraft.firstName, 'Вера')
  assert.equal(body.clientDraft.phone, 79000000014)
  assert.equal(body.clientDraft.telegram, 'vera_stage')
  assert.deepEqual(body.aiWarnings, ['Уточните дату или время заявки.'])
  assert.deepEqual(writes, [])
})
