import type { Client, Event, MobileSettings } from '../domain/types'
import { getAuthRevision, getStoredUser } from '../auth/tokenStore'
import { readCallerScript } from './callerScriptStore'
import { listCachedEntities } from '../storage/cache'
import { localDataEpoch } from '../storage/localEntityCoordination'
import { getSyncRunState } from '../sync/syncState'
import { device, deviceSession } from './device'
import { publishDeviceProjection } from './publishDeviceProjection'

jest.mock('../storage/cache', () => ({ listCachedEntities: jest.fn() }))
jest.mock('../auth/tokenStore', () => ({ getAuthRevision: jest.fn(), getStoredUser: jest.fn() }))
jest.mock('./callerScriptStore', () => ({ readCallerScript: jest.fn() }))
jest.mock('../storage/localEntityCoordination', () => ({ localDataEpoch: jest.fn() }))
jest.mock('../sync/syncState', () => ({ getSyncRunState: jest.fn() }))
jest.mock('./device', () => ({
  device: { reserveProjectionRevision: jest.fn(), publishProjection: jest.fn() },
  deviceSession: jest.fn(),
}))

const session = { identity: '["user","tenant"]', generation: 'generation' }
const ownSession = { ...session, identity: '["owner","owner"]' }
const owner = {
  _id: 'owner', tenantId: 'owner', role: 'user', allowCallCoach: true, firstName: '', secondName: '',
  email: '', phone: '', tariffId: null,
}
const cache = jest.mocked(listCachedEntities)
const epoch = jest.mocked(localDataEpoch)
const activeSession = jest.mocked(deviceSession)
const syncState = jest.mocked(getSyncRunState)
const native = jest.mocked(device!)
const client: Client = { _id: 'client', firstName: 'Клиент из CRM', phone: 79990000000 }
const event: Event = { _id: 'event', clientId: client._id, status: 'active', eventDate: '2026-12-10' }
const settings = { _id: 'siteSettings', custom: { primaryEntityTerminology: 'orders' } } satisfies MobileSettings & { _id: string }
const completedAt = '2026-12-06T09:00:00.000Z'

beforeEach(() => {
  jest.resetAllMocks()
  jest.mocked(getStoredUser).mockResolvedValue(null)
  jest.mocked(getAuthRevision).mockReturnValue(5)
  activeSession.mockReturnValue(session)
  epoch.mockReturnValue(1)
  native.reserveProjectionRevision.mockReturnValue(8)
  native.publishProjection.mockResolvedValue(true)
  cache.mockResolvedValueOnce([client]).mockResolvedValueOnce([event]).mockResolvedValueOnce([settings])
  syncState.mockResolvedValue({
    status: 'attention',
    lastCompletedAt: completedAt,
    lastSuccessAt: '2026-12-01T10:00:00.000Z',
    issueCount: 1,
    consecutiveFailures: 0,
  })
})

it('публикует загруженного клиента, его работу и время завершённого получения данных без интерфейса', async () => {
  await expect(publishDeviceProjection(session)).resolves.toBe(true)

  expect(cache.mock.calls).toEqual([['clients'], ['events'], ['siteSettings']])
  expect(native.reserveProjectionRevision).toHaveBeenCalledWith(session.generation)
  const [generation, revision, json] = native.publishProjection.mock.calls[0]
  expect([generation, revision]).toEqual([session.generation, 8])
  expect(JSON.parse(json)).toMatchObject({
    syncedAt: Date.parse(completedAt),
    workItemMode: 'orders',
    clients: [{ id: 'client', phones: ['79990000000'] }],
    events: [{ id: 'event', clientIds: ['client'] }],
  })
})

it('сохраняет прежнее время завершения, если текущая попытка была без сети', async () => {
  syncState.mockResolvedValue({ status: 'offline', lastCompletedAt: completedAt, issueCount: 0, consecutiveFailures: 0 })

  await publishDeviceProjection(session)

  expect(JSON.parse(native.publishProjection.mock.calls[0][2]).syncedAt).toBe(Date.parse(completedAt))
})

it('использует актуальную серверную терминологию при сборке фоновой копии', async () => {
  await publishDeviceProjection(session, {
    getSettings: async () => ({ _id: settings._id, custom: { primaryEntityTerminology: 'events' } }),
  })

  expect(JSON.parse(native.publishProjection.mock.calls[0][2]).workItemMode).toBe('events')
})

it('пропускает запись при смене аккаунта во время чтения кеша', async () => {
  const pending = publishDeviceProjection(session)
  activeSession.mockReturnValue({ identity: '["user","another-tenant"]', generation: 'another-generation' })

  await expect(pending).resolves.toBe(false)
  expect(native.publishProjection).not.toHaveBeenCalled()
})

it('пропускает запись при сбросе локальных данных во время чтения кеша', async () => {
  const pending = publishDeviceProjection(session)
  epoch.mockReturnValue(2)

  await expect(pending).resolves.toBe(false)
  expect(native.publishProjection).not.toHaveBeenCalled()
})

it('передаёт в карточку только владельца и шаги сценария при включённой опции', async () => {
  activeSession.mockReturnValue(ownSession)
  jest.mocked(getStoredUser).mockResolvedValue(owner)
  jest.mocked(readCallerScript).mockResolvedValue('  Уточнить сроки  \n\nСогласовать цену')
  await publishDeviceProjection(ownSession)
  expect(readCallerScript).toHaveBeenCalledWith(owner._id)
  expect(JSON.parse(native.publishProjection.mock.calls[0][2]).coach).toEqual({
    owner: owner._id, steps: ['Уточнить сроки', 'Согласовать цену'],
  })
})

it.each([
  { ...owner, role: 'dev', allowCallCoach: undefined },
  { ...owner, role: 'admin', allowCallCoach: false },
  { ...owner, registrationType: 'demo' },
  { ...owner, tenantId: 'other' },
  { ...owner, _id: 'other', tenantId: 'other' },
  { ...owner, impersonation: { active: true } },
  { ...owner, archive: true },
])('не читает сценарий при отсутствии прав или смене владельца %#', async user => {
  activeSession.mockReturnValue(ownSession)
  jest.mocked(getStoredUser).mockResolvedValue(user)
  await publishDeviceProjection(ownSession)
  expect(readCallerScript).not.toHaveBeenCalled()
  expect(JSON.parse(native.publishProjection.mock.calls[0][2])).not.toHaveProperty('coach')
})

it('отбрасывает шаги при смене сессии во время загрузки сценария', async () => {
  activeSession.mockReturnValue(ownSession)
  jest.mocked(getStoredUser).mockResolvedValue(owner)
  jest.mocked(readCallerScript).mockImplementation(async () => {
    jest.mocked(getAuthRevision).mockReturnValue(6)
    return 'Уточнить сроки'
  })
  await publishDeviceProjection(ownSession)
  expect(JSON.parse(native.publishProjection.mock.calls[0][2])).not.toHaveProperty('coach')
})
