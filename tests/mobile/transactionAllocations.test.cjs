const assert = require('node:assert/strict')
const fs = require('node:fs')
const test = require('node:test')
const { loadBindings, transformSync } = require('next/dist/build/swc')
const { hasAllocations } = require('../../helpers/transactionAllocations.mjs')

test.before(() => loadBindings())

const payment = {
  _id: '65b100000000000000000001', tenantId: 'owner', amount: 100, syncVersion: 2,
  allocations: [{ eventId: 'one', amount: 40 }, { eventId: 'two', amount: 60 }],
}

const requestId = 'c6303120-7da1-40f3-af26-ca31b3f84b16'

function load(file, mocks) {
  const { code } = transformSync(fs.readFileSync(file, 'utf8'), {
    filename: file, module: { type: 'commonjs' }, jsc: { target: 'es2022' },
  })
  const mod = { exports: {} }
  new Function('require', 'module', 'exports', code)(name => mocks[name] || {}, mod, mod.exports)
  return mod.exports
}

function push(tenantId, method, { operation = {}, write, current = payment, replay, decision, resourceModel, creation } = {}) {
  const mocks = {
    '@helpers/transactionAllocations.mjs': { hasAllocations },
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async () => ({ tenantId, user: { _id: 'user' } }),
    '@server/mobile/routeHelpers': { mobileSuccess: data => data },
    '@server/mobile/syncOperations': { validateSyncOperation: () => null },
    '@server/mobile/syncOperationStore': {
      reserveSyncOperation: async () => decision || (replay ? { state: 'replay', response: replay } : { state: 'claimed' }),
      markSyncOperationApplying: async () => {},
      persistSyncOperationResult: async () => {},
    },
    '@server/idempotentResourceCreation': creation,
    '@models/Transactions': resourceModel || {
      findOne: filter => ({
        lean: async () => {
          assert.deepEqual(filter, { _id: payment._id, tenantId })
          return filter.tenantId === payment.tenantId ? current : null
        },
      }),
    },
    '../../../../transactions/route': { POST: write },
    '../../../../transactions/[id]/route': { PUT: write, DELETE: write },
  }
  return load('app/api/mobile/v1/sync/push/route.js', mocks).POST(new Request('http://localhost/api/mobile/v1/sync/allocations?syncVersion=98', {
    method: 'POST',
    body: JSON.stringify({ operations: [{
      operationId: requestId, method, entityType: 'transactions', entityId: payment._id,
      baseVersion: 1, payload: { tenantId: payment.tenantId, amount: 50 }, baseValues: { amount: 100 },
      ...operation,
    }] }),
  }))
}

for (const method of ['update', 'delete']) {
  test(`sync ${method} не меняет распределение из старой офлайн-копии`, async () => {
    const { results: [result] } = await push('owner', method)
    assert.equal(result.status, 'conflict')
    assert.equal(result.remoteVersion, 2)
    assert.deepEqual(result.conflicts.map(row => row.path), ['allocations'])
  })
}

test('запрос из другого пространства не видит факт распределения и сумму', async () => {
  const { results: [result] } = await push('other', 'update')
  assert.equal(result.status, 'failed')
  assert.equal(result.error.code, 'ENTITY_NOT_FOUND')
  assert.equal(result.conflicts, undefined)
})

test('создание использует идентификатор очереди и не доверяет tenant, версии и requestId из payload', async () => {
  let received
  const { results: [result] } = await push('owner', 'create', {
    operation: { entityId: 'local-payment', payload: { ...payment, requestId: 'ignored' } },
    write: async req => {
      received = await req.json()
      return Response.json({ data: payment }, { status: 201 })
    },
  })
  assert.equal(result.status, 'applied')
  assert.deepEqual(received, { requestId, allocations: payment.allocations, amount: payment.amount })
  assert.equal(result.localEntityId, 'local-payment')
})

for (const [action, current, allocations] of [
  ['обычный → общий', { ...payment, allocations: undefined }, payment.allocations],
  ['общий → общий', payment, payment.allocations],
  ['общий → обычный', payment, []],
]) {
  test(`sync ${action} передаёт серверу всю операцию и версию открытого платежа`, async () => {
    let received
    const { results: [result] } = await push('owner', 'update', {
      current, operation: { baseVersion: '2', payload: { allocations, amount: 100, syncVersion: 44 } },
      write: async req => {
        received = await req.json()
        return Response.json({ data: { ...current, syncVersion: 3 } })
      },
    })
    assert.equal(result.status, 'applied')
    assert.equal(result.entity.syncVersion, 3)
    assert.deepEqual(received, { allocations, amount: 100, syncVersion: 2 })
  })
}

test('только явное удаление всего распределения передаёт ожидаемую версию в DELETE', async () => {
  let version
  const { results: [result] } = await push('owner', 'delete', {
    operation: { baseVersion: '2', payload: { allocations: payment.allocations } },
    write: async req => {
      version = new URL(req.url).searchParams.get('syncVersion')
      return Response.json({ success: true })
    },
  })
  assert.equal(result.status, 'applied')
  assert.equal(version, '2')
  const legacy = await push('owner', 'delete', { operation: { baseVersion: '2', payload: {} } })
  assert.equal(legacy.results[0].status, 'conflict')
})

for (const method of ['update', 'delete']) {
  test(`устаревший ${method} не может перезаписать платёж, даже если изменилось другое поле`, async () => {
    for (const baseVersion of ['1', null, [], {}, true]) {
      const { results: [result] } = await push('owner', method, {
        operation: { baseVersion, payload: { allocations: payment.allocations, syncVersion: 2 } },
      })
      assert.equal(result.status, 'conflict')
      assert.deepEqual(result.entity, payment)
    }
  })
}

test('конфликт при проверке закрытой работы возвращает актуальную запись для отката удаления', async () => {
  const { results: [result] } = await push('owner', 'delete', {
    operation: { baseVersion: '2', payload: { allocations: payment.allocations } },
    write: async () => Response.json({ error: 'Работа закрыта.' }, { status: 409 }),
  })
  assert.equal(result.status, 'conflict')
  assert.equal(result.conflicts[0].remote, 'Работа закрыта.')
  assert.deepEqual(result.entity, payment)
})

test('повтор после потери ответа читает текущую запись и не восстанавливает удалённый платёж', async () => {
  const operation = { payload: { allocations: payment.allocations } }
  const replay = { operationId: requestId, status: 'applied', entity: { ...payment, syncVersion: 1 } }
  const fresh = await push('owner', 'create', { replay, operation })
  assert.deepEqual(fresh.results[0].entity, payment)
  const deleted = await push('owner', 'create', { replay, operation, current: null })
  assert.equal(deleted.results[0].status, 'conflict')
  assert.equal(deleted.results[0].entity, null)
  const foreign = await push('other', 'update', { operation })
  assert.equal(foreign.results[0].entity, null)
  assert.equal(foreign.results[0].conflicts[0].remote, 'Платёж недоступен')
})

test('обычный платёж успели распределить в вебе после потери ответа', async () => {
  const replay = { operationId: requestId, status: 'applied', entity: { _id: payment._id, syncVersion: 1 } }
  const fresh = await push('owner', 'update', { replay })
  assert.deepEqual(fresh.results[0].entity, payment)
})

test('после сбоя квитанции сверяет UUID и отпечаток создания без второго POST', async () => {
  const creation = load('server/idempotentResourceCreation.js', { 'node:crypto': require('node:crypto') })
  let saved
  let creates = 0
  const resourceModel = {
    findOne: filter => ({
      setOptions() { return this }, select() { return this },
      lean: async () => saved?._id === filter._id && saved.tenantId === filter.tenantId ? saved : null,
    }),
    create: async item => { creates += 1; saved = item; return item },
  }
  const payload = { amount: 100, allocations: payment.allocations }
  const reservation = await creation.prepareResourceCreation({
    model: resourceModel, context: { tenantId: 'owner', user: { _id: 'user' } },
    kind: 'transaction-allocation', body: { ...payload, requestId },
  })
  await reservation.create({ ...payment, syncVersion: 3 })
  const operation = { entityId: 'local-payment', payload: { ...payload, tenantId: 'ignored', syncVersion: 9, _id: 'ignored' } }
  for (const decision of [
    { state: 'unknown' },
    { state: 'replay', response: { status: 'failed', error: { code: 'OPERATION_APPLY_FAILED' } } },
  ]) {
    const options = { operation, resourceModel, creation, decision }
    const { results: [restored] } = await push('owner', 'create', options)
    assert.equal(restored.status, 'applied')
    assert.equal(restored.localEntityId, 'local-payment')
    assert.equal(restored.entity._id, saved._id)
    assert.equal(restored.entity.syncVersion, 3)
    assert.equal(restored.entity.creationRequest, undefined)
    assert.equal((await push('other', 'create', options)).results[0].status, 'failed')
    const changed = await push('owner', 'create', {
      ...options, operation: { ...operation, payload: { ...payload, amount: 101 } },
    })
    assert.equal(changed.results[0].status, 'conflict')
    saved.creationDeletedAt = new Date()
    const deleted = await push('owner', 'create', options)
    assert.equal(deleted.results[0].status, 'conflict')
    assert.equal(deleted.results[0].entity, null)
    delete saved.creationDeletedAt
  }
  assert.equal(creates, 1)
})

test('pull исключает копию ожидающего платежа только для текущего пользователя в его tenant', async () => {
  const queries = {}
  const model = name => ({ find: query => {
    queries[name] = query
    return { sort() { return this }, limit() { return this }, lean: async () => [] }
  } })
  const mocks = {
    '@server/dbConnect': async () => {},
    '@server/getRequestContext': async () => ({ tenantId: 'owner', user: { _id: 'user' } }),
    '@server/callCoachAccess': { hasCallCoachAccess: async () => false },
    '@server/mobile/routeHelpers': { mobileSuccess: data => data },
    '@server/mobile/syncCursor': load('server/mobile/syncCursor.js', {}),
    '@helpers/eventImportantNote.mjs': require('../../helpers/eventImportantNote.mjs'),
  }
  for (const name of ['Events', 'Clients', 'Transactions', 'Services', 'ServiceGroups', 'MobileSyncTombstones']) {
    mocks[`@models/${name}`] = model(name)
  }
  const { GET } = load('app/api/mobile/v1/sync/pull/route.js', mocks)
  await GET(new Request('http://localhost/api/mobile/v1/sync/pull?tenantId=foreign', {
    headers: { 'x-pending-allocation-ids': `${requestId},invalid` },
  }))
  assert.equal(queries.Transactions.tenantId, 'owner')
  assert.deepEqual(queries.Transactions.$nor, [{
    'creationRequest.userId': 'user', 'creationRequest.requestId': { $in: [requestId] },
  }])
  await GET(new Request('http://localhost/api/mobile/v1/sync/pull'))
  assert.equal(queries.Transactions.$nor, undefined)
})
