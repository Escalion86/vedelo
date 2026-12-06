import * as SecureStore from 'expo-secure-store'
import { clearAuthSession, getAuthSession, getAuthRevision, getStoredUser, setAuthSession } from './tokenStore'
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
