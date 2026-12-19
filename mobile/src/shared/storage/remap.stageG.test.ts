import { getCachedEntity, upsertEntities, removeCachedEntity } from './cache'
import { getOutboxOperation, retryOutboxOperationNow } from './outbox'
import { listConflicts, resolveConflict } from './conflicts'
import { beginCreationAttempt, readCreationAttempt, recordCreatedId, finishCreationAttempt } from '../../features/proposals/creationStore'
import { localDataEpoch } from './localEntityCoordination'
import { checkAllocationClosing, closeAfterPayment, prepareAllocationCheck } from '../../features/finance/allocationClosing'
import type { BoundProposalOperation } from '../../features/proposals/identity'
import { deleteLocalEntity, saveLocalEntity } from './mutations'
import { runSync } from '../sync/syncEngine'
import { clearLocalData, getDatabase } from './database'
import { writePersonalItem } from './personalItems'
import type { PersonalItem, PersonalValues } from '../domain/personalItems'
import { ApiError } from '../api/errors'
const mockPost = jest.fn()
const mockPersonalDelete = jest.fn()
const mockCandidates = jest.fn()
const mockClose = jest.fn()
const mockPull = jest.fn(async (_url: string, _options: unknown) => ({ data: { cursor: 'cursor', entities: {}, tombstones: [] } }))
let mockUser = { _id: 'u1', tenantId: 'tenant' }, mockOnline = false, mockFailRead = false
let mockDeletionProbe: (() => Promise<void>) | null = null
let mockFailEnqueue = false
const sqlite = process.getBuiltinModule('node:sqlite') as any
let mockDb: any, mockUUID = 0
let mockSessionListener: any
let mockAuthEpoch = 0
const setMockSession = (user: typeof mockUser) => {
 if (mockUser._id !== user._id || mockUser.tenantId !== user.tenantId) mockAuthEpoch += 1
 mockUser = user
 mockSessionListener?.(user)
}
jest.mock('expo-crypto', () => ({ randomUUID: () => `synthetic-${++mockUUID}` }))
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => 'synthetic-key', WHEN_UNLOCKED_THIS_DEVICE_ONLY: 1 }))
jest.mock('expo-file-system', () => ({ Directory: class { exists = false }, Paths: { document: 'unused' } }))
jest.mock('expo-sqlite', () => ({ openDatabaseAsync: async () => mockDb }))
jest.mock('../auth/tokenStore', () => ({
 getAuthSessionEpoch: () => mockAuthEpoch,
 syncCallCoachAccess: async () => undefined,
 getStoredUser: async () => mockUser,
 subscribeAuthSession: (listener: any) => { mockSessionListener = listener; return () => {} },
}))
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true, default: { fetch: async () => ({ isConnected: mockOnline }) } }))
jest.mock('../api/client', () => ({ api: {
 post: (...a: any[]) => mockPost(...a),
 delete: (...a: any[]) => mockPersonalDelete(...a),
 put: (...a: any[]) => mockClose(...a),
 get: (url: string, options: unknown) => url.includes('/close-candidates?') ? mockCandidates(url, options) : mockPull(url, options),
} }))
jest.mock('./encryptedFiles', () => ({ syncFileQueue: async () => {} }))
beforeAll(async () => {
 const db = new sqlite.DatabaseSync(':memory:')
 mockDb = {
  execAsync: async (sql: string) => { if (!sql.startsWith('PRAGMA key')) db.exec(sql) },
  getFirstAsync: async (sql: string, ...args: any[]) => {
   if (sql === 'PRAGMA cipher_version') return { cipher_version: 'synthetic-cipher-for-test' }
   if (mockFailRead && sql.includes('FROM entity_cache')) { mockFailRead = false; throw Error('readback failed') }
   return db.prepare(sql).get(...args) || null
  },
  getAllAsync: async (sql: string, ...args: any[]) => db.prepare(sql).all(...args),
  runAsync: async (sql: string, ...args: any[]) => {
   if (mockFailEnqueue && sql.includes('INSERT INTO outbox')) { mockFailEnqueue = false; throw Error('interrupted before enqueue') }
   const result = db.prepare(sql).run(...args)
   if (sql === 'DELETE FROM entity_cache WHERE entity_type = ? AND entity_id = ?' && mockDeletionProbe) {
    const probe = mockDeletionProbe; mockDeletionProbe = null; await probe()
   }
   return result
  },
  withTransactionAsync: async (fn: () => Promise<void>) => { db.exec('BEGIN'); try { await fn(); db.exec('COMMIT') } catch (e) { db.exec('ROLLBACK'); throw e } },
 }
 await getDatabase()
})
beforeEach(async () => { mockFailEnqueue = false; mockDeletionProbe = null; mockFailRead = false; mockOnline = false; setMockSession({ _id: 'u1', tenantId: 'tenant' }); mockPost.mockReset(); await clearLocalData() })
const payment = {
  type: 'income', amount: 100, eventId: null, clientId: 'client', paymentMethod: 'transfer', category: 'other',
  allocations: [{ eventId: 'one', amount: 30, category: 'deposit' }, { eventId: 'two', amount: 70, category: 'final_payment' }],
}
const setupPayment = async () => {
  await upsertEntities('events', ['one', 'two'].map(_id => ({ _id, status: 'active', clientId: 'client' })))
  await upsertEntities('clients', [{ _id: 'client' }])
}
it('платёж с участником не теряет поля в офлайне и не отправляется через устаревший push', async () => {
  const guest = '2'.repeat(24)
  await upsertEntities('events', [{ _id: 'one', status: 'active', clientId: 'client', otherContacts: [{ clientId: guest }] }])
  await upsertEntities('clients', [{ _id: 'client' }, { _id: guest }])
  const values = {
    amount: 1200, type: 'income', category: 'other', eventId: 'one', clientId: 'client',
    partyClientId: guest, customPurpose: 'Аренда', comment: 'Второй зал',
  }
  const local = await saveLocalEntity({ entityType: 'transactions', values })
  await runSync()
  expect(await getCachedEntity('transactions', local._id)).toMatchObject(values)
  mockOnline = true
  mockPost.mockRejectedValueOnce(new ApiError('Сервер не поддерживает участников', 404))
  await runSync()
  expect(mockPost).toHaveBeenCalledTimes(1)
  const [url, { operations: [first] }] = mockPost.mock.calls[0]
  expect(url).toBe('/mobile/v1/sync/participants')
  expect(first.payload).toMatchObject(values)
  expect((await getOutboxOperation(first.operationId))?.status).toBe('failed')
  await retryOutboxOperationNow(first.operationId)
  mockPost.mockImplementationOnce(async (_url, { operations: [op] }) => ({
    data: { results: [{ operationId: op.operationId, status: 'applied', entityType: op.entityType,
      localEntityId: op.entityId, entity: { ...op.payload, _id: 'confirmed', syncVersion: 1 } }] },
  }))
  await runSync()
  expect(mockPost.mock.calls[1][0]).toBe(url)
  expect(mockPost.mock.calls[1][1].operations[0].operationId).toBe(first.operationId)
  expect(await getCachedEntity('transactions', 'confirmed')).toMatchObject(values)
})
it('после офлайна сверяет квитанцию SQLite и закрывает только выбранную работу без второго платежа', async () => {
  await setupPayment()
  const check = prepareAllocationCheck(['one', 'two'], null)
  const signal = new AbortController().signal
  await saveLocalEntity({ entityType: 'transactions', values: payment, operationId: check.operationId })
  expect(await checkAllocationClosing(check, signal, true)).toEqual({ status: 'pending' })
  expect(mockCandidates).not.toHaveBeenCalled()
  mockPost.mockImplementationOnce(async (_url, { operations: [op] }) => ({
    data: { results: [{ operationId: op.operationId, status: 'applied', entityType: op.entityType, localEntityId: op.entityId,
      entity: { ...op.payload, _id: 'confirmed', syncVersion: 1 } }] },
  }))
  mockOnline = true
  await runSync()
  const candidates = ['one', 'two'].map(_id => ({ _id, title: _id, syncVersion: 1 }))
  mockCandidates.mockResolvedValueOnce({ data: candidates })
  const result = await checkAllocationClosing(check, signal, false)
  expect(mockCandidates).toHaveBeenCalledWith('/mobile/v1/transactions/confirmed/close-candidates?syncVersion=1', expect.anything())
  if (result.status !== 'confirmed') throw new Error('Платёж не подтверждён')
  expect(result.candidates).toEqual(candidates)
  expect(mockClose).not.toHaveBeenCalled()
  mockClose.mockResolvedValueOnce({ data: { _id: 'two', status: 'closed', syncVersion: 2 } })
  expect(await closeAfterPayment(result.payment, result.candidates[1], signal)).toBe(true)
  expect(await getCachedEntity('events', 'two')).toMatchObject({ status: 'closed', syncVersion: 2, clientId: 'client' })
  expect(await getCachedEntity('events', 'one')).toMatchObject({ status: 'active' })
  expect(mockPost).toHaveBeenCalledTimes(1)
  expect(await (await getDatabase()).getAllAsync('SELECT status FROM outbox')).toEqual([{ status: 'synced' }])
})
it('платёж и очередь сохраняются атомарно, повтор после потери ответа использует прежний operationId', async () => {
  await setupPayment()
  const db = await getDatabase()
  const input = { entityType: 'transactions', values: payment }
  mockFailEnqueue = true
  await expect(saveLocalEntity(input)).rejects.toThrow('interrupted before enqueue')
  expect(await db.getAllAsync("SELECT * FROM entity_cache WHERE entity_type = 'transactions'")).toHaveLength(0)
  const local = await saveLocalEntity(input)
  await runSync()
  await expect(deleteLocalEntity('transactions', local._id, local)).rejects.toThrow('синхронизацию')
  mockPost.mockRejectedValueOnce(new Error('network')).mockImplementation(async (_url, { operations: [op] }) => ({
    data: { results: [{ operationId: op.operationId, status: 'applied', entityType: op.entityType, localEntityId: op.entityId,
      entity: { ...op.payload, _id: 'payment', syncVersion: 1 } }] },
  }))
  mockOnline = true
  await runSync()
  const [url, { operations: [first] }] = mockPost.mock.calls[0]
  expect(url).toBe('/mobile/v1/sync/allocations')
  expect(first).toMatchObject({ method: 'create', payload: payment })
  expect(mockPull).toHaveBeenLastCalledWith('/mobile/v1/sync/pull?personalItems=1', expect.objectContaining({
    headers: { 'x-pending-allocation-ids': first.operationId },
  }))
  await retryOutboxOperationNow(first.operationId)
  await runSync()
  expect(mockPost.mock.calls[1][1].operations[0].operationId).toBe(first.operationId)
  expect(await getCachedEntity('transactions', local._id)).toMatchObject({ _id: 'payment', ...payment })
  expect(await db.getAllAsync("SELECT * FROM entity_cache WHERE entity_type = 'transactions'")).toHaveLength(1)
  expect((await getOutboxOperation(first.operationId))?.status).toBe('synced')
})
it('сбой между вставкой серверного платежа и удалением local не оставляет два дохода', async () => {
  await setupPayment()
  const db = await getDatabase()
  const local = await saveLocalEntity({ entityType: 'transactions', values: payment })
  await runSync()
  mockPost.mockImplementation(async (_url, { operations: [op] }) => ({
    data: { results: [{ operationId: op.operationId, status: 'applied', entityType: op.entityType, localEntityId: op.entityId,
      entity: { ...op.payload, _id: 'payment', syncVersion: 1 } }] },
  }))
  mockDeletionProbe = async () => { throw Error('SQLite interrupted before commit') }
  mockOnline = true
  await runSync()
  expect(mockDeletionProbe).toBeNull()
  expect(await getCachedEntity('transactions', 'payment')).toBeNull()
  expect(await getCachedEntity('transactions', local._id)).toMatchObject({ _id: local._id, ...payment })
  const first = mockPost.mock.calls[0][1].operations[0]
  await retryOutboxOperationNow(first.operationId)
  await runSync()
  expect(await db.getAllAsync("SELECT * FROM entity_cache WHERE entity_type = 'transactions'")).toHaveLength(1)
  expect(await getCachedEntity('transactions', local._id)).toMatchObject({ _id: 'payment', ...payment })
})
it('изменение, возврат к одной работе и новое распределение синхронизируют каждую версию один раз', async () => {
  await setupPayment()
  const original = { _id: 'payment', ...payment, syncVersion: 3 }
  await upsertEntities('transactions', [original])
  const write = async (version: number, values: object) => {
    const source = await getCachedEntity('transactions', original._id)
    const input = { entityType: 'transactions', entityId: original._id, values: { ...values }, baseSnapshot: { ...source } }
    mockOnline = false
    await saveLocalEntity(input)
    await runSync()
    await expect(saveLocalEntity(input)).rejects.toThrow()
    mockPost.mockImplementationOnce(async (_url, { operations: [op] }) => ({
      data: { results: [{ operationId: op.operationId, status: 'applied', entityType: op.entityType, localEntityId: op.entityId,
        entity: { ...op.payload, _id: op.entityId, syncVersion: version + 1, allocations: op.payload.allocations.length ? op.payload.allocations : undefined } }] },
    }))
    mockOnline = true
    await runSync()
    expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/sync/allocations', { operations: [expect.objectContaining({
      method: 'update', baseVersion: String(version), payload: values,
    })] }, expect.anything())
  }
  await write(3, { ...payment, comment: 'Вместе' })
  await write(4, { ...payment, eventId: 'one', category: 'deposit', allocations: [] })
  expect(await getCachedEntity('transactions', 'payment')).not.toHaveProperty('allocations')
  await write(5, payment)
  expect(await getCachedEntity('transactions', 'payment')).toMatchObject({ ...payment, syncVersion: 6 })
  await expect(deleteLocalEntity('transactions', 'payment', original)).rejects.toThrow('Откройте его заново')
})
it('удаление и очередь атомарны, при конфликте восстанавливается запись с сервера без повтора', async () => {
  await setupPayment()
  const original = { ...payment, _id: 'payment', syncVersion: 5 }
  await upsertEntities('transactions', [original])
  mockFailEnqueue = true
  await expect(deleteLocalEntity('transactions', 'payment', original)).rejects.toThrow('interrupted before enqueue')
  expect(await getCachedEntity('transactions', 'payment')).toEqual(original)
  await deleteLocalEntity('transactions', 'payment', original)
  await runSync()
  expect(await getCachedEntity('transactions', 'payment')).toBeNull()
  const remote = { ...original, syncVersion: 6, comment: 'Изменили на сервере' }
  mockPost.mockImplementation(async (_url, { operations: [op] }) => ({ data: { results: [{
    operationId: op.operationId, status: 'conflict', entityType: op.entityType, entityId: op.entityId, entity: remote, remoteVersion: 6,
    conflicts: [{ path: 'allocations', base: 'Платёж', local: 'Удаление', remote: 'Платёж изменился' }],
  }] } }))
  mockOnline = true
  await runSync()
  expect(mockPost.mock.calls[0][1].operations[0]).toMatchObject({ method: 'delete', baseVersion: '5', payload: { allocations: original.allocations } })
  expect(await getCachedEntity('transactions', 'payment')).toEqual(remote)
  const [conflict] = await listConflicts()
  await resolveConflict(conflict, 'remote')
  await runSync()
  expect(await listConflicts()).toHaveLength(0)
  expect(mockPost).toHaveBeenCalledTimes(1)
})
it('закрытую работу, чужого клиента и несинхронизированные ссылки не пропускает даже прямой save', async () => {
  await setupPayment()
  const save = () => saveLocalEntity({ entityType: 'transactions', values: payment })
  for (const [changes, text] of [[{ status: 'closed' }, 'закрыта'], [{ clientId: 'other' }, 'одного клиента'], [{ syncStatus: 'pending' }, 'синхронизируйте']] as const) {
    await upsertEntities('events', [Object.assign({ _id: 'one', status: 'active', clientId: 'client' }, changes)])
    await expect(save()).rejects.toThrow(text)
  }
  const db = await getDatabase()
  expect(await db.getAllAsync('SELECT * FROM outbox')).toHaveLength(0)
})
it('durable AI manual edit commits cache and outbox together, survives retry and never overwrites a later edit', async () => {
 const original = { _id: 'server', eventType: 'AI preview', syncVersion: 3, syncStatus: 'synced' }
 await upsertEntities('events', [original])
 const input = { entityType: 'events', entityId: 'server', values: { eventType: 'Manual correction' }, baseSnapshot: original, operationId: 'stable-review' }
 mockFailEnqueue = true
 await expect(saveLocalEntity(input)).rejects.toThrow('interrupted before enqueue')
 expect(await getCachedEntity('events', 'server')).toEqual(original)
 const db = await getDatabase()
 expect(await db.getAllAsync('SELECT * FROM outbox')).toHaveLength(0)
 await saveLocalEntity(input); await runSync()
 expect(await db.getAllAsync('SELECT * FROM outbox')).toHaveLength(1)
 expect(await getCachedEntity('events', 'server')).toMatchObject({ eventType: 'Manual correction', syncStatus: 'pending' })
 await upsertEntities('events', [{ ...original, eventType: 'Later local edit' }])
 await saveLocalEntity(input); await runSync()
 expect(await db.getAllAsync('SELECT * FROM outbox')).toHaveLength(1)
 expect(await getCachedEntity('events', 'server')).toMatchObject({ eventType: 'Later local edit' })
})
it('A-LOCAL-ID-01 save/readback failure/applied real sync/remap/retry updates one server work with user input', async () => {
 const local = await saveLocalEntity({ entityType: 'events', values: { title: 'Первый ввод' } }); await runSync()
 mockFailRead = true; await expect(getCachedEntity('events', local._id)).rejects.toThrow('readback failed')
 mockPost.mockImplementation(async (_path, { operations }) => {
  const op = operations[0]
  return { data: { results: [{ operationId: op.operationId, status: 'applied', entityType: 'events', localEntityId: op.entityId, entity: { _id: 'server', title: op.payload.title, syncVersion: 2 } }] } }
 })
 mockDeletionProbe = async () => {
  // Real cache lookup in the removal window, not a fabricated getCachedEntity return.
  expect(await getCachedEntity('events', local._id)).toMatchObject({ _id: 'server', title: 'Первый ввод' })
 }
 mockOnline = true; await runSync()
 expect(mockDeletionProbe).toBeNull()
 mockSessionListener(mockUser)
 expect(await getCachedEntity('events', local._id)).toMatchObject({ _id: 'server' })
 await saveLocalEntity({ entityType: 'events', entityId: local._id, values: { title: 'Исправленный ввод' } }); await runSync()
 const operations = mockPost.mock.calls.map(c => c[1].operations[0])
 expect(operations.map(o => o.method)).toEqual(['create', 'update'])
 expect(operations[1]).toMatchObject({ entityId: 'server', payload: { title: 'Исправленный ввод' } })
 expect(await getCachedEntity('events', 'server')).toMatchObject({ title: 'Исправленный ввод' })
 setMockSession({ _id: 'u2', tenantId: 'tenant' })
 expect(await getCachedEntity('events', local._id)).toBeNull()
 const cleared = await getDatabase()
 expect(await cleared.getAllAsync("SELECT * FROM entity_cache WHERE entity_type LIKE '__local_id_map:%'")).toHaveLength(0)
 await clearLocalData(); setMockSession({ _id: 'u1', tenantId: 'tenant' })
 expect(await getCachedEntity('events', local._id)).toBeNull()
 const db = await getDatabase(); expect(await db.getAllAsync('SELECT * FROM entity_cache')).toHaveLength(0)
})
it('durable creation rolls back interrupted enqueue and repeat confirmation creates one row', async () => {
 const input = { entityType: 'clients', values: { firstName: 'Confirmed' }, operationId: 'stable-create' }
 mockFailEnqueue = true
 await expect(saveLocalEntity(input)).rejects.toThrow('interrupted before enqueue')
 expect(await getCachedEntity('clients', 'local-stable-create')).toBeNull()
 expect(await getOutboxOperation('stable-create')).toBeNull()
 await Promise.all([saveLocalEntity(input), saveLocalEntity(input)]); await runSync()
 const db = await getDatabase()
 expect(await db.getAllAsync('SELECT * FROM outbox')).toHaveLength(1)
 expect(await getCachedEntity('clients', 'local-stable-create')).toMatchObject({ firstName: 'Confirmed' })
})
it('confirmed creation survives real server remap, resolves late event references, and does not resurrect deleted records', async () => {
 const input = { entityType: 'clients', values: { firstName: 'Confirmed' }, operationId: 'stable-create' }
 await saveLocalEntity(input); await runSync()
 mockPost.mockImplementation(async (_path, { operations }) => ({ data: { results: operations.map((op: any) => ({ operationId: op.operationId, status: 'applied', entityType: op.entityType, localEntityId: op.entityId, entity: { ...op.payload, _id: 'server-client', syncVersion: 2 } })) } }))
 mockOnline = true; await runSync(); mockOnline = false
 await upsertEntities('clients', [{ _id: 'server-client', firstName: 'Later PWA edit' }])
 expect(await saveLocalEntity(input)).toMatchObject({ _id: 'server-client', firstName: 'Later PWA edit' })
 // The client synchronized before the work was confirmed. Its old form ID must be resolved on enqueue.
 await saveLocalEntity({ entityType: 'events', operationId: 'stable-event', values: { clientId: 'local-stable-create', otherContacts: [{ clientId: 'local-stable-create' }] } }); await runSync()
 expect((await getOutboxOperation('stable-event'))!.payload).toEqual({ clientId: 'server-client', otherContacts: [{ clientId: 'server-client' }] })
 await removeCachedEntity('clients', 'server-client')
 await expect(saveLocalEntity(input)).rejects.toThrow('удалена')
 const db = await getDatabase(); expect(await db.getAllAsync('SELECT * FROM outbox')).toHaveLength(2)
})
it('A-LOCAL-ID-01 missing local ID fails closed rather than enqueueing a second create', async () => {
 await expect(saveLocalEntity({ entityType: 'events', entityId: 'local-missing', values: { title: 'Сохранить ввод' } })).rejects.toThrow()
 const db = await getDatabase(); expect(await db.getAllAsync('SELECT * FROM outbox')).toHaveLength(0)
})
it('proposal creation persists in real SQLite, resumes through a new owner and cannot publish an old-session receipt', async () => {
 const identity = JSON.stringify([mockUser._id, mockUser.tenantId])
 const check = Object.assign(async () => { if (identity !== JSON.stringify([mockUser._id, mockUser.tenantId])) throw Error('SESSION_CHANGED') }, { identity }) as BoundProposalOperation
 const owner = { identity, epoch: localDataEpoch() }
 const attempt = await beginCreationAttempt(check, 'create-template', 'new', { name: 'Confirmed name', blocks: [{ contentHtml: '<p>Keep exactly</p>' }] })
 await expect(beginCreationAttempt(check, 'create-template', 'new', { name: 'Changed' })).rejects.toThrow('CREATE_OUTCOME_PENDING')
 const freshOwner = Object.assign(async () => {}, { identity }) as BoundProposalOperation
 expect((await readCreationAttempt(freshOwner, 'create-template', 'new'))!.input).toEqual(attempt.input)
 await recordCreatedId(owner, attempt, 'server-template')
 expect((await readCreationAttempt(freshOwner, 'create-template', 'new'))!.resultId).toBe('server-template')
 await finishCreationAttempt(freshOwner, attempt)
 expect(await readCreationAttempt(freshOwner, 'create-template', 'new')).toBeNull()
 const delayed = await beginCreationAttempt(check, 'create-template', 'new', { name: 'Old user' })
 setMockSession({ _id: 'u2', tenantId: 'other' })
 await clearLocalData()
 await expect(recordCreatedId(owner, delayed, 'late-template')).rejects.toThrow()
 const db = await getDatabase(); expect(await db.getAllAsync("SELECT * FROM entity_cache WHERE entity_type = '__proposal_creation'")).toHaveLength(0)
})
it('A-LOCAL-ID-01 delayed applied result cannot publish a mapping under a replacement session', async () => {
 const local = await saveLocalEntity({ entityType: 'events', values: { title: 'Старый tenant' } }); await runSync()
 let finish!: (v: any) => void, operation: any
 mockPost.mockImplementation(async (_path, body) => { operation = body.operations[0]; return new Promise(r => { finish = r }) })
 mockOnline = true; const abandoned = expect(runSync()).rejects.toThrow('SESSION_CHANGED')
 // Wait for the real sync POST to enter the platform seam.
 for (let i = 0; !finish && i < 100; i++) await new Promise(r => setTimeout(r, 1))
 expect(finish).toBeDefined()
 setMockSession({ _id: 'u2', tenantId: 'other' })
 await clearLocalData()
 finish({ data: { results: [{ operationId: operation.operationId, status: 'applied', entityType: 'events', localEntityId: local._id, entity: { _id: 'old-server', title: 'Старый tenant' } }] } })
 await abandoned
 expect(await getCachedEntity('events', local._id)).toBeNull()
 expect(await getCachedEntity('events', 'old-server')).toBeNull()
 const db = await getDatabase(); expect(await db.getAllAsync("SELECT * FROM entity_cache WHERE entity_type LIKE '__local_id_map:%'")).toHaveLength(0)
})

const task: PersonalValues = {
  kind: 'task', title: 'Проверить остатки', description: '', status: 'open', timeZone: 'Asia/Krasnoyarsk',
  startAt: null, endAt: null, remindAt: null, clientId: null,
}
const serverTask: PersonalItem = {
  ...task, _id: 'task-server', requestId: 'original', ownerUserId: 'u1', tenantId: 'tenant', syncVersion: 1, completedAt: null,
}
it('личная запись и очередь атомарны, офлайн-правка и удаление до первого POST не выходят в сеть', async () => {
  mockFailEnqueue = true
  await expect(writePersonalItem(undefined, task, mockUser)).rejects.toThrow('interrupted before enqueue')
  expect(await mockDb.getAllAsync("SELECT * FROM entity_cache WHERE entity_type = 'personalItems'")).toHaveLength(0)
  const first = await writePersonalItem(undefined, task, mockUser)
  const second = await writePersonalItem(first!, { ...task, title: 'Исправлено' }, mockUser)
  expect(await getCachedEntity('personalItems', first!._id)).toMatchObject({ title: 'Исправлено' })
  await writePersonalItem(second!, 'delete', mockUser)
  mockOnline = true
  await runSync()
  expect(mockPost).not.toHaveBeenCalled()
  expect(await getCachedEntity('personalItems', first!._id)).toBeNull()
})
it('после потери ответа личная задача не дублируется, последующая правка получает ID и версию сервера', async () => {
  const local = (await writePersonalItem(undefined, task, mockUser))!
  const server = { ...serverTask, requestId: local.requestId }
  mockPost.mockRejectedValueOnce(new Error('response lost')).mockResolvedValueOnce({ data: server })
  mockPull.mockResolvedValueOnce({ data: { cursor: 'next', entities: { personalItems: [server] }, tombstones: [] } })
  mockOnline = true
  await runSync()
  expect(await getCachedEntity('personalItems', server._id)).toBeNull()
  const done = { ...task, status: 'completed' as const }
  await writePersonalItem(local, done, mockUser)
  mockClose.mockResolvedValueOnce({ data: { ...server, ...done, syncVersion: 2 } })
  await retryOutboxOperationNow(local.revision!)
  await runSync()
  expect(mockPost.mock.calls.map(call => call[1])).toEqual([1, 2].map(() => ({ ...task, requestId: local.requestId })))
  expect(mockClose).toHaveBeenLastCalledWith('/personal-items/task-server', { ...done, syncVersion: 1 }, expect.anything())
  const current = (await getCachedEntity<PersonalItem>('personalItems', local._id))!
  expect(current).toMatchObject({ status: 'completed', syncVersion: 2, _id: server._id })
  await writePersonalItem(current, 'delete', mockUser)
  mockPersonalDelete.mockResolvedValueOnce({ data: { ...current, syncVersion: 3, deletedAt: new Date().toISOString() } })
  await runSync()
  expect(mockPersonalDelete).toHaveBeenCalledWith('/personal-items/task-server', { syncVersion: 2 }, expect.anything())
  expect(await getCachedEntity('personalItems', local._id)).toBeNull()
})
it('смена владельца или организации запрещает изменение, отправку и чтение чужой записи через pull', async () => {
  await upsertEntities('personalItems', [serverTask])
  await writePersonalItem(serverTask, task, mockUser)
  const other = { ...serverTask, _id: 'foreign', requestId: 'other' }
  setMockSession({ _id: 'u2', tenantId: 'tenant' })
  await expect(writePersonalItem(serverTask, task, mockUser)).rejects.toThrow('Запись изменилась')
  mockOnline = true
  mockClose.mockClear()
  mockPull.mockResolvedValueOnce({ data: { cursor: 'next', entities: { personalItems: [other] }, tombstones: [] } })
  await runSync()
  expect(mockClose).not.toHaveBeenCalled()
  expect(await getCachedEntity('personalItems', other._id)).toBeNull()
  setMockSession({ _id: 'u1', tenantId: 'other' })
  await expect(writePersonalItem(serverTask, task, mockUser)).rejects.toThrow('Запись изменилась')
})
it('конфликт версии оставляет обе копии до явного выбора, tombstone убирает синхронизированную запись', async () => {
  await upsertEntities('personalItems', [serverTask])
  const remote = { ...serverTask, title: 'Правка с компьютера', syncVersion: 2 }
  await writePersonalItem(serverTask, { ...task, title: 'Правка с телефона' }, mockUser)
  mockClose.mockRejectedValueOnce(Object.assign(new ApiError('Конфликт', 409), { conflictData: remote }))
  mockPull.mockResolvedValueOnce({ data: { cursor: 'next', entities: { personalItems: [remote] }, tombstones: [] } })
  mockOnline = true
  await runSync()
  const conflict = (await getCachedEntity<PersonalItem>('personalItems', serverTask._id))!
  expect(conflict).toMatchObject({ title: 'Правка с телефона', conflict: { remote } })
  await writePersonalItem(conflict, 'useServer', mockUser)
  expect(await getCachedEntity('personalItems', serverTask._id)).toEqual(remote)
  mockPull.mockResolvedValueOnce({ data: { cursor: 'next', entities: {}, tombstones: [
    { entityType: 'personalItems', entityId: serverTask._id, deletedAt: new Date().toISOString() } as never,
  ] } })
  await runSync()
  expect(await getCachedEntity('personalItems', serverTask._id)).toBeNull()
})
