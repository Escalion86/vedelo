import * as SecureStore from 'expo-secure-store'
import {
  clearAuthSession, getAuthSession, getAuthRevision, getAuthSessionEpoch, getStoredUser,
  setAuthSession, subscribeAuthSession, syncCallCoachAccess,
} from './tokenStore'
import { clearDeviceSession, activateDeviceSession } from '../native/device'
import { clearLocalData } from '../storage/database'
import { withLocalDataClear, withLocalEntityWrite } from '../storage/localEntityCoordination'
const mockValues = new Map<string, string>()
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async key => mockValues.get(key) || null),
  setItemAsync: jest.fn(async (key, value) => { mockValues.set(key, value) }),
  deleteItemAsync: jest.fn(async key => { mockValues.delete(key) }),
}))
jest.mock('../native/device', () => ({ clearDeviceSession: jest.fn(async () => {}), activateDeviceSession: jest.fn(async () => {}) }))
jest.mock('../storage/database', () => ({ clearLocalData: jest.fn(async () => {}) }))
const session = { accessToken: 'test-access', refreshToken: 'test-refresh', expiresIn: 900, tokenType: 'Bearer' as const,
  user: { _id: 'user', tenantId: 'tenant', role: 'user', firstName: '', secondName: '', phone: '', email: '', tariffId: null } }
const nextSession = { ...session, user: { ...session.user, tenantId: 'next-tenant' } }
beforeEach(async () => { await clearAuthSession(); jest.clearAllMocks() })
it('не восстанавливает право помощника из устаревшего профиля на диске', async () => {
  const cached = { ...session.user, tenantId: 'user', role: 'dev', allowCallCoach: true }
  mockValues.set('artistcrm_mobile_user', JSON.stringify(cached))
  mockValues.set('artistcrm_access_token', session.accessToken)
  expect((await getAuthSession())?.user.allowCallCoach).not.toBe(true)
  expect(jest.mocked(activateDeviceSession).mock.calls.at(-1)?.[0].allowCallCoach).not.toBe(true)
})
it('обновляет право текущей сессии из ответа сервера без записи ключей и очистки кэша', async () => {
  const owner = { ...session.user, tenantId: 'user', allowCallCoach: true }
  await setAuthSession({ ...session, user: owner })
  expect((await getStoredUser())?.allowCallCoach).toBe(true)
  expect(JSON.parse(mockValues.get('artistcrm_mobile_user')!)).not.toHaveProperty('allowCallCoach')
  const listener = jest.fn(), unsubscribe = subscribeAuthSession(listener)
  const revision = getAuthRevision(), epoch = getAuthSessionEpoch()
  jest.clearAllMocks()
  try {
    await syncCallCoachAccess(epoch, false)
    expect(activateDeviceSession).toHaveBeenLastCalledWith({ ...owner, allowCallCoach: false })
    expect(listener).toHaveBeenLastCalledWith({ ...owner, allowCallCoach: false })
    expect((await getAuthSession())?.user.allowCallCoach).not.toBe(true)
    await syncCallCoachAccess(epoch, true)
    expect((await getStoredUser())?.allowCallCoach).toBe(true)
    expect(listener).toHaveBeenLastCalledWith(owner)
    expect(getAuthRevision()).toBe(revision)
    expect(clearLocalData).not.toHaveBeenCalled()
    expect(SecureStore.setItemAsync).not.toHaveBeenCalled()
  } finally { unsubscribe() }
})
it('не применяет право старого владельца к новому аккаунту', async () => {
  await setAuthSession({ ...session, user: { ...session.user, tenantId: 'user', allowCallCoach: true } })
  const old = getAuthSessionEpoch()
  await setAuthSession(nextSession)
  jest.clearAllMocks()
  await syncCallCoachAccess(old, true)
  expect(await getStoredUser()).toEqual(nextSession.user)
  expect(activateDeviceSession).not.toHaveBeenCalled()
})
it('clears the native projection before waiting for credential removal', async () => {
  await setAuthSession(session)
  let release!: () => void
  jest.mocked(SecureStore.deleteItemAsync).mockImplementationOnce(() => new Promise<void>(resolve => { release = resolve }))
  const revision = getAuthRevision(), clearing = clearAuthSession()
  expect(clearDeviceSession).toHaveBeenCalledTimes(1)
  expect(getAuthRevision()).toBeGreaterThan(revision)
  expect(await getAuthSession()).toBeNull()
  while (!release) await Promise.resolve()
  release(); await clearing
})
it('serializes in-flight credential writes before logout so restart cannot restore them', async () => {
  let release!: () => void
  jest.mocked(SecureStore.setItemAsync).mockImplementationOnce((key, value) => new Promise<void>(resolve => {
    release = () => { mockValues.set(key, value); resolve() }
  }))
  const signIn = setAuthSession(session)
  while (!release) await Promise.resolve()
  const signOut = clearAuthSession()
  release(); await Promise.all([signIn, signOut])
  expect(await getAuthSession()).toBeNull()
  expect(mockValues.size).toBe(0)
})
it('initial startup activates only the authenticated stored user', async () => {
  await setAuthSession(session)
  expect((await getAuthSession())?.user._id).toBe('user')
  expect(activateDeviceSession).toHaveBeenLastCalledWith(session.user)
})

it('clears the cache without a React subscriber before a waiting sign-in publishes the new owner', async () => {
  await setAuthSession(session)
  jest.clearAllMocks()
  let release!: () => void
  const cachedWrite = withLocalEntityWrite(async () => {
    await new Promise<void>(resolve => { release = resolve })
    expect(await getStoredUser()).toBeNull()
  })
  await Promise.resolve()
  jest.mocked(clearLocalData).mockImplementationOnce(() => withLocalDataClear(async () => {}))

  const signOut = clearAuthSession()
  const signIn = setAuthSession(nextSession)
  expect(activateDeviceSession).not.toHaveBeenCalled()
  release()
  await Promise.all([cachedWrite, signOut, signIn])

  expect(clearLocalData).toHaveBeenCalledTimes(2)
  expect(activateDeviceSession).toHaveBeenCalledWith(nextSession.user)
  expect(await getStoredUser()).toEqual(nextSession.user)
})

it('removes expired credentials if the cache is unavailable and requires a successful wipe on the next sign-in', async () => {
  await setAuthSession(session)
  jest.mocked(activateDeviceSession).mockClear()
  const error = new Error('Local database unavailable')
  jest.mocked(clearLocalData).mockRejectedValueOnce(error)
  await clearAuthSession()
  expect(mockValues.size).toBe(0)

  jest.mocked(clearLocalData).mockRejectedValueOnce(error)
  await expect(setAuthSession(nextSession)).rejects.toThrow(error)
  expect(activateDeviceSession).not.toHaveBeenCalled()
  expect(await getAuthSession()).toBeNull()
  await setAuthSession(nextSession)
  expect(await getStoredUser()).toEqual(nextSession.user)
})

it('preserves the offline cache during a refresh for the same owner', async () => {
  await setAuthSession(session)
  jest.mocked(clearLocalData).mockClear()
  await setAuthSession({ ...session, accessToken: 'new-access' })
  expect(clearLocalData).not.toHaveBeenCalled()
})
