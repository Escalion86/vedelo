let mockRevision = 0
const mockNativeFetch = jest.fn()
jest.mock('expo/fetch', () => ({ fetch: (...args: unknown[]) => mockNativeFetch(...args) }))
jest.mock('expo-application', () => ({
  getAndroidId: jest.fn(() => 'test-device'),
  nativeApplicationVersion: 'test',
}))
jest.mock('expo-device', () => ({ modelName: 'Jest Android' }))
jest.mock('react-native', () => ({ Platform: { OS: 'android' } }))
jest.mock('../config/env', () => ({
  env: { apiBaseUrl: 'https://artistcrm.test/api' },
}))
jest.mock('../auth/tokenStore', () => ({
  getAuthRevision: () => mockRevision,
  clearAuthSession: jest.fn(),
  getAccessToken: jest.fn(),
  getRefreshToken: jest.fn(),
  setAuthSession: jest.fn(),
}))

import {
  clearAuthSession,
  getAccessToken,
  getRefreshToken,
  setAuthSession,
} from '../auth/tokenStore'
import type { AuthSession } from '../auth/types'
import { createApiClient } from './client'

const access = getAccessToken as jest.MockedFunction<typeof getAccessToken>
const refresh = getRefreshToken as jest.MockedFunction<typeof getRefreshToken>
const clear = clearAuthSession as jest.MockedFunction<typeof clearAuthSession>
const save = setAuthSession as jest.MockedFunction<typeof setAuthSession>

const response = (status: number, body: unknown) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn(async () => body),
  }) as unknown as Response

const session: AuthSession = {
  accessToken: 'next-access',
  refreshToken: 'next-refresh',
  expiresIn: 900,
  tokenType: 'Bearer',
  user: {
    _id: 'user-id',
    tenantId: 'tenant-id',
    firstName: 'Анна',
    secondName: 'Иванова',
    phone: '79000000000',
    email: '',
    role: 'user',
    tariffId: null,
  },
}

describe('mobile api refresh policy', () => {
  beforeEach(() => {
    jest.clearAllMocks()
    mockNativeFetch.mockReset()
    mockRevision = 0
    save.mockImplementation(async value => { mockRevision++; access.mockResolvedValue(value.accessToken) })
    access.mockResolvedValue('expired-access')
    refresh.mockResolvedValue('current-refresh')
    global.fetch = jest.fn()
  })

  it('загрузка сохраняет UUID при обновлении токена, не подменяя авторизацию', async () => {
    const form = new FormData()
    const headers = { 'X-Vedelo-Dialog': '11111111-1111-4111-8111-111111111111' }
    jest.mocked(global.fetch).mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(200, { success: true, data: session }))
      .mockResolvedValueOnce(response(200, { transcript: 'Текст' }))
    await expect(createApiClient().upload('/mobile/v1/events/voice-transcript', form, { headers, assertCurrent: jest.fn() })).resolves.toEqual({ transcript: 'Текст' })
    const calls = jest.mocked(global.fetch).mock.calls
    expect(calls).toHaveLength(3)
    expect(calls[0][1]).toMatchObject({ body: form, headers: { ...headers, Authorization: 'Bearer expired-access' } })
    expect(calls[2][1]).toMatchObject({ body: form, headers: { ...headers, Authorization: 'Bearer next-access' } })
    expect(calls[0][1]?.headers).not.toHaveProperty('Content-Type')
    expect(calls[1][1]?.headers).not.toHaveProperty('X-Vedelo-Dialog')
  })

  it('не отправляет запись повторно при 401 и возвращает частичный результат только по запросу', async () => {
    const data = { transcript: 'Текст' }
    const signal = new AbortController().signal
    const upload = createApiClient().upload
    const fetch = global.fetch as jest.Mock
    fetch.mockResolvedValue(response(401, { success: false, data }))
    await expect(upload('/audio', {} as FormData, { signal, skipRefresh: true, includeErrorData: true })).rejects.toMatchObject({ status: 401, responseData: data })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0][1].signal).toBe(signal)
    expect(refresh).not.toHaveBeenCalled()
    fetch.mockResolvedValue(response(502, { success: false, data }))
    await expect(upload('/file', {} as FormData)).rejects.not.toHaveProperty('responseData', data)
  })

  it('возвращает ответ помощнику поверх звонка без JS-таймера, включая обновление сессии', async () => {
    jest.useFakeTimers()
    try {
      const current = jest.fn()
      const signal = new AbortController().signal
      const waiting = { success: true, source: 'pbx', active: false, issue: 'waiting' }
      mockNativeFetch
        .mockResolvedValueOnce(response(401, {}))
        .mockResolvedValueOnce(response(200, { success: true, data: session }))
        .mockResolvedValueOnce(response(200, waiting))
      const result = await createApiClient().post('/calls/coach/live', { action: 'read' }, {
        nativeFetch: true, signal, assertCurrent: current, headers: { 'X-Coach-Owner': 'user-id' },
      })
      expect(result).toEqual(waiting)
      expect(global.fetch).not.toHaveBeenCalled()
      expect(mockNativeFetch).toHaveBeenCalledTimes(3)
      expect(mockNativeFetch.mock.calls[1][0]).toMatch(/\/auth\/refresh$/)
      expect(mockNativeFetch.mock.calls[2][1]).toMatchObject({
        headers: { Authorization: 'Bearer next-access', 'X-Coach-Owner': 'user-id' },
        credentials: 'omit', redirect: 'error',
      })
      expect(mockNativeFetch.mock.calls[2][1].signal).toBe(signal)
      expect(current).toHaveBeenCalled()
    } finally {
      jest.useRealTimers()
    }
  })

  it('не отдаёт ответ фонового запроса после смены аккаунта', async () => {
    mockNativeFetch.mockImplementationOnce(async () => {
      mockRevision++
      return response(200, { success: true, active: true })
    })
    await expect(createApiClient().post('/calls/coach/live', { action: 'read' }, {
      nativeFetch: true,
    })).rejects.toMatchObject({ status: 401 })
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('сохраняет сессию и outbox при временной ошибке refresh', async () => {
    ;(global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        response(401, { error: { message: 'Access истёк' } })
      )
      .mockResolvedValueOnce(
        response(500, { error: { message: 'Сервер недоступен' } })
      )

    await expect(
      createApiClient().get('/mobile/v1/bootstrap')
    ).rejects.toMatchObject({
      status: 500,
      message: 'Сервер недоступен',
    })
    expect(clear).not.toHaveBeenCalled()
  })

  it('очищает отозванную сессию после подтверждённого 401 refresh', async () => {
    ;(global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        response(401, { error: { message: 'Access истёк' } })
      )
      .mockResolvedValueOnce(
        response(401, { error: { message: 'Сессия отозвана' } })
      )

    await expect(
      createApiClient().get('/mobile/v1/bootstrap')
    ).rejects.toMatchObject({
      status: 401,
    })
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('выходит из повреждённой локальной сессии без refresh token', async () => {
    refresh.mockResolvedValue(null)
    ;(global.fetch as jest.Mock).mockResolvedValueOnce(
      response(401, { error: { message: 'Access истёк' } })
    )

    await expect(
      createApiClient().get('/mobile/v1/bootstrap')
    ).rejects.toMatchObject({
      status: 401,
    })
    expect(clear).toHaveBeenCalledTimes(1)
  })

  it('не отменяет вход при 401 на запрос без access token', async () => {
    access.mockResolvedValue(null)
    refresh.mockResolvedValue(null)
    jest.mocked(global.fetch).mockResolvedValueOnce(response(401, {}))

    await expect(createApiClient().get('/mobile/v1/bootstrap')).rejects.toMatchObject({ status: 401 })
    expect(refresh).not.toHaveBeenCalled()
    expect(clear).not.toHaveBeenCalled()
  })

  it('вращает токены и повторяет исходный запрос один раз', async () => {
    ;(global.fetch as jest.Mock)
      .mockResolvedValueOnce(
        response(401, { error: { message: 'Access истёк' } })
      )
      .mockResolvedValueOnce(response(200, { success: true, data: session }))
      .mockResolvedValueOnce(
        response(200, { success: true, data: { ready: true } })
      )

    await expect(
      createApiClient().get('/mobile/v1/bootstrap')
    ).resolves.toEqual({
      success: true,
      data: { ready: true },
    })
    expect(save).toHaveBeenCalledWith(session)
    expect(global.fetch).toHaveBeenCalledTimes(3)
  })

  it.each(['post', 'upload'] as const)('не повторяет %s, если обновление токена сменило аккаунт', async (method) => {
    let active = true
    save.mockImplementationOnce(async value => {
      mockRevision++
      access.mockResolvedValue(value.accessToken)
      active = false
    })
    jest.mocked(global.fetch)
      .mockResolvedValueOnce(response(401, {}))
      .mockResolvedValueOnce(response(200, { success: true, data: session }))

    const api = createApiClient()
    const options = { assertCurrent: () => { if (!active) throw new Error('SESSION_CHANGED') } }
    const result = method === 'post'
      ? api.post('/mobile/v1/sync/push', { operations: [] }, options)
      : api.upload('/mobile/v1/files', new FormData(), options)
    await expect(result).rejects.toThrow('SESSION_CHANGED')
    expect(global.fetch).toHaveBeenCalledTimes(2)
  })

  it('объединяет конкурентные 401 в один refresh-запрос', async () => {
    let resourceCalls = 0
    let refreshCalls = 0
    global.fetch = jest.fn(async (input: string | URL | Request) => {
      const url = String(input)
      if (url.endsWith('/mobile/v1/auth/refresh')) {
        refreshCalls += 1
        await Promise.resolve()
        return response(200, { success: true, data: session })
      }
      resourceCalls += 1
      return resourceCalls <= 2
        ? response(401, { error: { message: 'Access истёк' } })
        : response(200, { success: true, data: { ready: true } })
    }) as typeof fetch

    const api = createApiClient()
    await expect(
      Promise.all([
        api.get('/mobile/v1/bootstrap'),
        api.get('/mobile/v1/tasks'),
      ])
    ).resolves.toHaveLength(2)
    expect(refreshCalls).toBe(1)
    expect(resourceCalls).toBe(4)
    expect(save).toHaveBeenCalledTimes(1)
  })
})

it('платный photo POST с skipRefresh не повторяется после 401', async () => {
  jest.clearAllMocks()
  access.mockResolvedValue('expired-access')
  global.fetch = jest.fn().mockResolvedValue(response(401, { error: 'Не авторизован' }))
  await expect(createApiClient().post('/mobile/v1/events/ai-photo-draft', { image: 'data:image/png;base64,test' }, { skipRefresh: true })).rejects.toMatchObject({ status: 401 })
  expect(global.fetch).toHaveBeenCalledTimes(1)
  expect(refresh).not.toHaveBeenCalled()
})

it('late refresh after logout cannot restore the old session', async () => {
  jest.clearAllMocks(); mockRevision = 0; access.mockResolvedValue('old'); refresh.mockResolvedValue('old-refresh')
  let finish!: (value: Response) => void
  global.fetch = jest.fn().mockResolvedValueOnce(response(401, {})).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const pending = createApiClient().get('/mobile/v1/bootstrap')
  while (!finish) await Promise.resolve()
  mockRevision++; access.mockResolvedValue(null)
  finish(response(200, { success: true, data: session }))
  await expect(pending).rejects.toMatchObject({ status: 401 })
  expect(save).not.toHaveBeenCalled()
})

it('late data from another account cannot reach the cache consumer', async () => {
  jest.clearAllMocks(); mockRevision = 0; access.mockResolvedValue('old')
  let finish!: (value: Response) => void
  global.fetch = jest.fn(() => new Promise(resolve => { finish = resolve })) as typeof fetch
  const pending = createApiClient().get('/mobile/v1/clients')
  while (!finish) await Promise.resolve()
  mockRevision++; access.mockResolvedValue('new-account')
  finish(response(200, { success: true, data: [{ _id: 'old-client' }] }))
  await expect(pending).rejects.toMatchObject({ status: 401 })
  expect(refresh).not.toHaveBeenCalled()
})
