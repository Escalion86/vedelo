let mockEpoch = 1
let mockRevision = 1
const mockToken = jest.fn()
jest.mock('../../shared/auth/tokenStore', () => ({
  getAuthSessionEpoch: () => mockEpoch, getAuthRevision: () => mockRevision,
  getAccessToken: () => mockToken(), getRefreshToken: jest.fn(),
  setAuthSession: jest.fn(), clearAuthSession: jest.fn(),
}))
jest.mock('expo-application', () => ({ getAndroidId: () => 'test-device', nativeApplicationVersion: 'test' }))
jest.mock('expo-device', () => ({ modelName: 'Тестовый Android' }))
jest.mock('../../shared/config/env', () => ({ env: { apiBaseUrl: 'https://vedelo.test/api' } }))
import { DIAGNOSTICS_TIMEOUT_MS, diagnosticsConsentRequest, type DiagnosticsConsent } from './diagnosticsConsentApi'
const consent: DiagnosticsConsent = { available: true, status: 'unknown', version: '1', revision: 'r1', decidedAt: null, audioEligible: false, audioUntil: null }
const response = (status: number, data: unknown) => ({ ok: status === 200, status, json: async () => data }) as Response
beforeEach(() => {
  mockEpoch = 1; mockRevision = 1
  mockToken.mockReset().mockResolvedValue('test-only-token')
  global.fetch = jest.fn(async () => response(200, { success: true, data: consent }))
})
afterEach(() => jest.useRealTimers())
it.each(['allow', 'deny', 'clear', 'audio-on', 'audio-off'] as const)('штатный bearer, точный JSON без ID: %s', async action => {
  await expect(diagnosticsConsentRequest(() => true)).resolves.toEqual(consent)
  await expect(diagnosticsConsentRequest(() => true, action, consent)).resolves.toEqual(consent)
  const calls = jest.mocked(global.fetch).mock.calls
  expect(calls[0][0]).toBe('https://vedelo.test/api/mobile/v1/ai/diagnostics-consent')
  expect(calls[1][1]).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer test-only-token', 'Content-Type': 'application/json' } })
  expect(JSON.parse(calls[1][1]?.body as string)).toEqual({ action, version: '1', revision: 'r1' })
})
it.each([401, 404, 409, 500])('ошибка %s без повтора POST или refresh', async status => {
  jest.mocked(global.fetch).mockResolvedValue(response(status, {success:false}))
  await expect(diagnosticsConsentRequest(() => true, 'deny', consent)).rejects.toMatchObject({status})
  expect(global.fetch).toHaveBeenCalledTimes(1)
})
it('ограничивает зависший fetch и отменяет сеть', async () => {
  jest.useFakeTimers()
  jest.mocked(global.fetch).mockImplementation(() => new Promise(() => undefined))
  const pending = diagnosticsConsentRequest(() => true)
  const rejected = expect(pending).rejects.toThrow('Время ожидания')
  await jest.advanceTimersByTimeAsync(DIAGNOSTICS_TIMEOUT_MS)
  await rejected
  expect(jest.mocked(global.fetch).mock.calls[0][1]?.signal?.aborted).toBe(true)
})
it('смена аккаунта во время получения токена не отправляет старую revision новому владельцу', async () => {
  mockToken.mockImplementation(async () => { mockEpoch++; mockRevision++; return 'next-account' })
  await expect(diagnosticsConsentRequest(() => true, 'allow', consent)).rejects.toThrow('Сессия изменилась')
  expect(global.fetch).not.toHaveBeenCalled()
})
it('смена аккаунта после fetch не публикует его ответ', async () => {
  jest.mocked(global.fetch).mockImplementation(async () => { mockEpoch++; mockRevision++; return response(200, {success:true,data:consent}) })
  await expect(diagnosticsConsentRequest(() => true)).rejects.toThrow('Сессия изменилась')
})
it.each([{...consent, revision:''}, {...consent, version:'2'}, {status:'allowed'}, consent])('не принимает неполный или web-ответ вместо mobileSuccess: %#', async data => {
  jest.mocked(global.fetch).mockResolvedValue(response(200, data))
  await expect(diagnosticsConsentRequest(() => true)).rejects.toThrow()
})
