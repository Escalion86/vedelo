import * as SecureStore from 'expo-secure-store'
import type { AuthSession } from './types'
import { activateDeviceSession, clearDeviceSession } from '../native/device'
import { resetNativeIntents, setNativeIntentIdentity } from '../native/intents'
import { clearLocalData } from '../storage/database'

const ACCESS_TOKEN_KEY = 'artistcrm_access_token'
const REFRESH_TOKEN_KEY = 'artistcrm_refresh_token'
const USER_KEY = 'artistcrm_mobile_user'
const LEGACY_TOKEN_KEY = 'artistcrm_auth_token'
const listeners = new Set<(user: AuthSession['user'] | null) => void>()
let authRevision = 0
let sessionEpoch = 0
let sessionIdentity = ''
// A cached profile can restore login, but only the server can grant the coach
// in this process. A change of owner or logout advances the session epoch.
let coachEpoch: number | null = null
const identityOf = (user: AuthSession['user']) => JSON.stringify([user._id, user.tenantId || user._id])
const setIdentity = (identity: string) => { if (identity !== sessionIdentity) { sessionIdentity = identity; sessionEpoch++ }; setNativeIntentIdentity(identity || null) }
export const getAuthSessionEpoch = () => sessionEpoch
let clearing = false
let authWrites: Promise<unknown> = Promise.resolve()
let credentialWrites: Promise<unknown> = Promise.resolve()
export const getAuthRevision = () => authRevision
const writeAuth = (work: () => Promise<void>) => {
  const result = authWrites.then(work)
  authWrites = result.catch(() => undefined)
  return result
}

const secureOptions: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
}

const writeCredentials = (work: () => Promise<void>) => {
  const result = work()
  credentialWrites = result.catch(() => undefined)
  return result
}

const readCredentials = async <T>(read: () => Promise<T>): Promise<T | null> => {
  const epoch = sessionEpoch
  // Local database writes may look up the user while an auth transition waits to clear the database.
  await credentialWrites
  if (clearing) return null
  const value = await read()
  return !clearing && epoch === sessionEpoch ? value : null
}

export const getAccessToken = () => readCredentials(async () => {
  const current = await SecureStore.getItemAsync(ACCESS_TOKEN_KEY)
  if (current) return current
  return SecureStore.getItemAsync(LEGACY_TOKEN_KEY)
})

export const getRefreshToken = () => readCredentials(() => SecureStore.getItemAsync(REFRESH_TOKEN_KEY))

const readStoredUser = async (): Promise<AuthSession['user'] | null> => {
  const raw = await SecureStore.getItemAsync(USER_KEY)
  if (!raw) return null
  try {
    const user = JSON.parse(raw) as AuthSession['user'] | null
    if (!user || typeof user._id !== 'string' || !user._id) return null
    if (coachEpoch === sessionEpoch && identityOf(user) === sessionIdentity) user.allowCallCoach = true
    else delete user.allowCallCoach
    return user
  } catch {
    return null
  }
}

export const getStoredUser = () => readCredentials(readStoredUser)

// Keep token refresh, logout and account switches serialized with pull results.
// Updating a feature must not rotate credentials or interrupt unrelated requests.
export const syncCallCoachAccess = (epoch: number, allowed: boolean) => {
  const revision = authRevision
  const current = () => !clearing && epoch === sessionEpoch && revision === authRevision
  return writeAuth(async () => {
    if (!current() || (coachEpoch === epoch) === allowed) return
    const user = await readStoredUser()
    if (!current() || !user || identityOf(user) !== sessionIdentity) return
    const next = { ...user, allowCallCoach: allowed }
    await activateDeviceSession(next)
    if (!current()) return
    coachEpoch = allowed ? epoch : null
    listeners.forEach((listener) => listener(next))
  })
}

export const getAuthSession = async (): Promise<AuthSession | null> => {
  const revision = authRevision
  if (clearing) return null
  await authWrites
  if (revision !== authRevision || clearing) return null
  const [accessToken, refreshToken, user] = await Promise.all([
    getAccessToken(),
    getRefreshToken(),
    getStoredUser(),
  ])
  if (revision !== authRevision || clearing) return null
  if (!accessToken || !user) { setIdentity(''); await clearDeviceSession(true); return null }
  setIdentity(identityOf(user))
  await activateDeviceSession(user)
  if (revision !== authRevision || clearing) return null
  return {
    accessToken,
    refreshToken: refreshToken || '',
    expiresIn: 0,
    tokenType: 'Bearer',
    user,
  }
}

export const setAuthSession = async (session: AuthSession) => {
  const revision = ++authRevision
  const identity = identityOf(session.user)
  if (identity !== sessionIdentity) clearing = true
  setIdentity(identity)
  await writeAuth(async () => {
    if (revision !== authRevision) return
    const previous = await readStoredUser()
    if (revision !== authRevision) return
    const changesOwner = !previous || identityOf(previous) !== identity
    if (changesOwner) {
      clearing = true
      await clearLocalData()
      if (revision !== authRevision) return
    }
    await activateDeviceSession(session.user)
    if (revision !== authRevision) return
    await writeCredentials(async () => {
      // Commit the owner last, so an interrupted account switch cannot restore mismatched credentials.
      if (changesOwner && previous) await SecureStore.deleteItemAsync(USER_KEY)
      await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, session.accessToken, secureOptions)
      await SecureStore.setItemAsync(REFRESH_TOKEN_KEY, session.refreshToken, secureOptions)
      await SecureStore.deleteItemAsync(LEGACY_TOKEN_KEY)
      await SecureStore.setItemAsync(USER_KEY, JSON.stringify({ ...session.user, allowCallCoach: undefined }), secureOptions)
    })
    if (revision === authRevision) {
      coachEpoch = session.user.allowCallCoach === true ? sessionEpoch : null
      clearing = false
      listeners.forEach((listener) => listener(session.user))
    }
  })
}

export const clearAuthSession = async () => {
  const revision = ++authRevision
  clearing = true
  sessionIdentity = ''; sessionEpoch++
  resetNativeIntents()
  const nativeCleared = clearDeviceSession().catch(() => undefined)
  await writeAuth(async () => {
    await nativeCleared
    // A later sign-in clears the cache again if no stored owner remains.
    await clearLocalData().catch(() => undefined)
    await writeCredentials(async () => {
      const results = await Promise.allSettled([
        SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
        SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
        SecureStore.deleteItemAsync(USER_KEY),
        SecureStore.deleteItemAsync(LEGACY_TOKEN_KEY),
      ])
      for (const result of results) if (result.status === 'rejected') throw result.reason
    })
    if (revision === authRevision) {
      clearing = false
      listeners.forEach((listener) => listener(null))
    }
  })
}

export const subscribeAuthSession = (
  listener: (user: AuthSession['user'] | null) => void
) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Compatibility exports for the initial scaffold.
export const getAuthToken = getAccessToken
export const setAuthToken = (token: string) =>
  SecureStore.setItemAsync(ACCESS_TOKEN_KEY, token, secureOptions)
export const clearAuthToken = clearAuthSession
