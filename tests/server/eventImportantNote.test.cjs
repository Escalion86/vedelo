const test = require('node:test')
const assert = require('node:assert/strict')
const { createLoader } = require('./loadWithAliases.cjs')

const mine = '111111111111111111111111'
const other = '222222222222222222222222'
const user = { _id: '333333333333333333333333', tenantId: mine }
const note = 'Не публиковать\nВажная деталь'
const query = (rows) => ({
  sort() { return this },
  skip() { return this },
  limit() { return this },
  lean: async () => rows,
})

// Настоящие маршруты, схема и журнал с изолированным хранилищем без MongoDB.
async function fixture() {
  const rows = new Map()
  const history = []
  const empty = { find: () => query([]) }
  const matching = (filter) => {
    assert.ok(filter.tenantId)
    return [...rows.values()].filter((row) =>
      String(row.tenantId) === String(filter.tenantId) &&
      (!filter._id || (filter._id.$in || [filter._id]).some(id => String(id) === String(row._id)))
    )
  }
  const save = async (data) => {
    const doc = new Event({ ...data, updatedAt: new Date() })
    await doc.validate()
    rows.set(String(doc._id), JSON.parse(JSON.stringify(doc)))
    return doc
  }
  const events = {
    create: save,
    find: filter => query(matching(filter)),
    findOne: filter => query(matching(filter)[0] || null),
    findOneAndUpdate: (filter, update) => {
      const current = matching(filter)[0]
      assert.equal(current?.syncVersion, filter.syncVersion)
      return current ? save({ ...current, ...update.$set }) : null
    },
    countDocuments: async filter => matching(filter).length,
    aggregate: async pipeline => matching(pipeline[0].$match).map(({ _id }) => ({ _id, sortDate: new Date(0) })),
  }
  const { load } = await createLoader({
    '@server/dbConnect': async () => {},
    '@server/getTenantContext': async () => ({ user, tenantId: mine }),
    '@server/mobile/auth': { getMobileUser: async () => ({ user }) },
    '@server/getUserTariffAccess': async () => ({ hasTariff: true }),
    '@server/tenantTerminology': { getTenantWorkItemTerminology: async () => ({ labelCapitalized: 'Заказ' }) },
    '@server/acquisitionFunnel': { recordCrmItemCreated: async () => {} },
    '@server/documentPaymentLinks': { validateDocumentPaymentLinks: async () => true },
    '@server/googleCalendarSyncQueue': {
      getGoogleCalendarSyncCreateFields: () => ({}),
      getGoogleCalendarSyncUpdate: () => ({}),
    },
    '@server/taskPushNotifications': {},
    './historyAudit': async entry => history.push(entry),
    '@models/Events': events,
    '@models/Clients': empty,
    '@models/Services': empty,
    '@models/ServiceGroups': empty,
    '@models/Transactions': empty,
    '@models/PersonalItems': empty,
    '@models/SiteSettings': { findOne: () => query(null) },
    '@models/MobileSyncOperations': {},
    '@models/MobileSyncTombstones': empty,
    '@server/personalItems': {},
    '@server/callCoachAccess': { hasCallCoachAccess: async () => false },
    '@server/mobile/syncOperationStore': {
      reserveSyncOperation: async () => ({ state: 'claimed' }),
      markSyncOperationApplying: async () => {},
      persistSyncOperationResult: async () => {},
    },
    ...Object.fromEntries(['clients', 'service-groups', 'services', 'transactions'].flatMap(
      name => ['', '/[id]'].map(suffix => ['../../../../' + name + suffix + '/route', {}])
    )),
  })
  const Event = load('models/Events.js').default
  async function call(path, method = 'GET', body, id) {
    const target = path.split('?')[0]
    const route = load('app/api/' + target + (id ? '/[id]' : '') + '/route.js')
    const req = new Request('https://vedelo.test/api/' + path + (id ? '/' + id : ''), {
      method,
      headers: path.startsWith('mobile/') ? { authorization: 'Bearer fixture' } : {},
      body: body && JSON.stringify(body),
    })
    const response = await route[method](req, { params: Promise.resolve({ id }) })
    return { status: response.status, ...(await response.json()) }
  }
  let sequence = 0
  const push = async (method, entityId, payload, extra) => {
    const operation = { entityType: 'events', operationId: 'offline-' + ++sequence, method, entityId, payload, ...extra }
    const result = await call('mobile/v1/sync/push', 'POST', { operations: [operation] })
    assert.equal(result.status, 200)
    return result.data.results[0]
  }
  return { Event, rows, history, call, push }
}

for (const path of ['events', 'mobile/v1/events']) {
  test(path + ' — создание, просмотр, правка, старый клиент, очистка и журнал заметки', async () => {
    const { call, history } = await fixture()
    const created = await call(path, 'POST', { tenantId: other, importantNote: '  ' + note + '  ' })
    assert.equal(created.status, 201)
    assert.equal(created.data.tenantId, mine)
    assert.equal(created.data.importantNote, note)
    const id = created.data._id
    const read = () => call(path, 'GET', undefined, id)
    const edit = body => call(path, 'PUT', body, id)
    assert.equal((await read()).data.importantNote, note)
    assert.equal((await edit({ description: 'Комментарий' })).data.importantNote, note)
    const max = 'я'.repeat(500)
    assert.equal((await edit({ importantNote: ' ' + max + ' ' })).data.importantNote, max)
    for (const importantNote of [max + 'а', 123, null, ['текст'], { $set: '' }]) {
      assert.equal((await call(path, 'POST', { importantNote })).status, 400)
      assert.equal((await edit({ importantNote })).status, 400)
    }
    assert.equal((await read()).data.importantNote, max)
    const literal = '2026-12-19T13:00:00+07:00'
    assert.equal((await edit({ importantNote: literal })).data.importantNote, literal)
    assert.equal((await edit({ importantNote: '  ' })).data.importantNote, '')
    assert.equal((await read()).data.importantNote, '')
    const changes = history.flatMap(item => {
      assert.equal(item.tenantId, mine)
      assert.equal(item.source, path === 'events' ? 'web' : 'android')
      return item.changes.filter(change => change.field === 'importantNote')
    })
    assert.deepEqual(changes.map(item => [item.label, item.oldValue, item.newValue]), [
      ['Важная заметка', null, note], ['Важная заметка', note, max],
      ['Важная заметка', max, literal], ['Важная заметка', literal, ''],
    ])
  })
}

test('старые записи, списки, bootstrap и pull не смешивают кабинеты', async () => {
  const { call, Event, rows, history, push } = await fixture()
  assert.equal(new Event().importantNote, '')
  assert.equal(new Event({ importantNote: '  abc  ' }).importantNote, 'abc')
  await assert.rejects(new Event({ importantNote: 'а'.repeat(501) }).validate(), /importantNote/)
  const first = await call('events', 'POST', { status: 'draft' })
  assert.equal(first.data.importantNote, '')
  const id = first.data._id
  delete rows.get(id).importantNote
  assert.equal((await call('events', 'GET', undefined, id)).data.importantNote, '')
  const second = await call('events', 'POST', { status: 'draft', importantNote: note })
  for (const resource of ['event', 'request']) {
    const resolved = await call('v1/' + resource + '?id=' + second.data._id)
    assert.equal(resolved.data._id, second.data._id)
    assert.equal(Object.hasOwn(resolved.data, 'importantNote'), false)
  }
  rows.set(other, { _id: other, tenantId: other, importantNote: 'Чужая заметка' })
  for (const path of ['events', 'mobile/v1/events']) {
    assert.equal((await call(path, 'GET', undefined, other)).status, 404)
    assert.equal((await call(path, 'PUT', { importantNote: 'замена' }, other)).status, 404)
    for (const scope of ['', '?scope=upcoming', '?scope=drafts', '?scope=past', '?clientId=' + mine]) {
      const result = await call(path + scope)
      assert.deepEqual(result.data.map(row => row.importantNote), ['', note])
    }
  }
  assert.equal((await push('update', other, { importantNote: 'замена' })).error.code, 'ENTITY_NOT_FOUND')
  assert.equal(rows.get(other).importantNote, 'Чужая заметка')
  for (const path of ['mobile/events', 'mobile/v1/bootstrap', 'mobile/v1/sync/pull']) {
    const result = await call(path)
    const events = result.data.entities?.events || result.data
    assert.deepEqual(events.map(row => row.importantNote), ['', note])
  }
  await call('events', 'PUT', { eventType: 'Урок' }, id)
  assert.equal(history.at(-1).changes.some(change => change.field === 'importantNote'), false)
})

test('синхронизация заметки сохраняет параллельные правки и обнаруживает конфликт', async () => {
  const { call, push, rows } = await fixture()
  const created = await push('create', 'local-1', { importantNote: '  ' + note })
  assert.equal(created.status, 'applied')
  assert.equal(created.entity.importantNote, note)
  const id = created.entity._id
  const oldClient = await push('update', id, { description: 'Правка с телефона' })
  assert.equal(oldClient.entity.importantNote, note)
  const updated = await push('update', id, { importantNote: '  перенос  ' })
  assert.equal(updated.entity.importantNote, 'перенос')
  const base = { baseVersion: 1, baseValues: { importantNote: note } }
  const conflict = await push('update', id, { importantNote: '' }, base)
  assert.equal(conflict.status, 'conflict')
  assert.deepEqual(conflict.conflicts, [{ path: 'importantNote', base: note, local: '', remote: 'перенос' }])
  assert.equal((await push('update', id, { importantNote: 'я'.repeat(501) })).status, 'failed')
  const pulled = await call('mobile/v1/sync/pull')
  assert.equal(pulled.data.entities.events[0].importantNote, 'перенос')
  assert.equal((await push('update', id, { importantNote: '' })).entity.importantNote, '')
  delete rows.get(id).importantNote
  const merged = await push('update', id, { importantNote: note }, { baseVersion: 1, baseValues: { importantNote: '' } })
  assert.equal(merged.entity.importantNote, note)
})

test('внутренняя заметка не попадает в Google, задачи, push, КП и переменные документов', async () => {
  const syncSettings = { showDescription: true, showFinanceComment: true, showAdditionalEvents: true }
  const { load } = await createLoader({
    '@models/Clients': {}, '@models/Services': {}, '@models/Transactions': {}, '@models/SiteSettings': {},
    '@server/googleUserCalendarClient': { normalizeCalendarSettings: () => ({ syncSettings }) },
    '@helpers/constants': { TRANSACTION_CATEGORIES: [] },
    '@server/dbConnect': async () => {},
    '@server/expoPushNotifications': {},
  })
  const event = { _id: '1', tenantId: mine, eventType: 'Урок', description: 'Комментарий', importantNote: note }
  const task = { title: 'Связаться' }
  const google = load('server/googleEventDescription.js')
  const description = await google.buildGoogleEventDescription(event, syncSettings)
  assert.match(description.preparedText, /Комментарий/)
  const context = await google.buildGoogleTaskContext(event, user, {})
  const proposal = load('server/proposals.js').buildProposalSnapshot({ event, client: {}, artist: {}, services: [] })
  assert.equal(proposal.eventSnapshot.eventType, event.eventType)
  const outputs = [
    description, google.buildGoogleTaskNotes(task, context, 'task'),
    load('server/taskPushNotifications.js').buildTaskPushPayload({ event, task, triggerType: 'task_created' }),
    proposal,
    load('helpers/generateActTemplate.js').getActTemplateVariablesMap({ event, client: {} }),
    load('helpers/generateContractTemplate.js').getContractTemplateVariablesMap({ event, client: {} }),
  ]
  for (const output of outputs) {
    assert.doesNotMatch(JSON.stringify(output), /importantNote|Не публиковать|Важная деталь/)
  }
})
