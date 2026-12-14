import { renderHook } from '@testing-library/react-native'
import type { MobileUser } from '../auth/types'
import { ApiError } from '../api/errors'
import { useCallerCoach } from './useCallerCoach'

const mockRead = jest.fn()
const mockReceive = jest.fn().mockResolvedValue(undefined)
const mockSubscribe = jest.fn()
const mockSession = jest.fn()
const mockCurrent = jest.fn()
const mockRemove = jest.fn()

jest.mock('../api/client', () => ({ api: { post: (...args: unknown[]) => mockRead(...args) } }))
jest.mock('./device', () => ({
  device: {
    addListener: (...args: unknown[]) => mockSubscribe(...args),
    receiveCallerCoachTip: (...args: unknown[]) => mockReceive(...args),
    isCallerCoachRequestCurrent: (...args: unknown[]) => mockCurrent(...args),
  },
  deviceSession: () => mockSession(),
}))

const user = { _id: 'owner', tenantId: 'owner', role: 'user', allowCallCoach: true } as MobileUser
const session = { generation: 'current', identity: JSON.stringify(['owner', 'owner']) }
const listenerId = 'c0d0a599-526b-4eab-a17a-45b920c8477c'
const request = { action: 'read', listenerId, phone: '79000000000', script: 'Уточните дату\nУточните время' }
const poll = (generation = 'current', fields = {}) =>
  mockSubscribe.mock.calls[0][1]({ ...request, id: 'poll', generation, ...fields })
const detach = (id = listenerId) => mockSubscribe.mock.calls[0][1]({ generation: 'current', action: 'detach', listenerId: id })

beforeEach(() => {
  jest.clearAllMocks()
  mockSession.mockReturnValue(session)
  mockCurrent.mockReturnValue(true)
  mockSubscribe.mockReturnValue({ remove: mockRemove })
  mockRead.mockResolvedValue({ success: true, active: true, tip: 'Уточните дату', expiresInMs: 12000 })
})

it('не подписывается без разрешения тарифа, в демо, архиве, при подмене или в чужом пространстве', () => {
  for (const actor of [null, { ...user, allowCallCoach: false }, { ...user, role: 'dev', allowCallCoach: undefined },
    { ...user, registrationType: 'demo' }, { ...user, archive: true }, { ...user, impersonation: { active: true } },
    { ...user, tenantId: 'other' }]) {
    renderHook(() => useCallerCoach(actor))
  }
  expect(mockSubscribe).not.toHaveBeenCalled()
})

it('прерывает чтение и отключает помощника при отзыве опции у текущего владельца', async () => {
  const { rerender } = renderHook((actor: MobileUser) => useCallerCoach(actor), { initialProps: user })
  const pending = poll()
  rerender({ ...user, allowCallCoach: false })
  await pending
  expect(mockRemove).toHaveBeenCalledTimes(1)
  expect(mockRead.mock.calls[0][2].signal.aborted).toBe(true)
  expect(mockRead).toHaveBeenLastCalledWith('/calls/coach/live', { action: 'detach', listenerId }, expect.anything())
  expect(mockReceive).not.toHaveBeenCalled()
})

it('only reads the current owner’s advice on an explicit native poll', async () => {
  renderHook(() => useCallerCoach(user))
  expect(mockSubscribe).toHaveBeenCalledWith('callerCoachPoll', expect.any(Function))
  await poll('old')
  mockSession.mockReturnValue({ ...session, identity: JSON.stringify(['owner', 'foreign']) })
  await poll()
  expect(mockRead).not.toHaveBeenCalled()
  mockSession.mockReturnValue(session)
  await poll()
  expect(mockRead).toHaveBeenCalledWith('/calls/coach/live', request,
    expect.objectContaining({ nativeFetch: true, headers: { 'X-Coach-Owner': 'owner' } }))
  expect(mockReceive).toHaveBeenCalledWith('poll', 'active', 'Уточните дату', 12000)
})

it('не запрашивает чужие советы при неизвестном номере или запоздалом событии закрытого окна', async () => {
  renderHook(() => useCallerCoach(user))
  await poll('current', { phone: '' })
  await poll('current', { phone: '*100#' })
  await poll('current', { script: '' })
  mockCurrent.mockReturnValue(false)
  await poll()
  expect(mockRead).not.toHaveBeenCalled()
  expect(mockReceive).not.toHaveBeenCalled()
})

it('передаёт стабильный listenerId и отключает только активный звонок без номера и сценария', async () => {
  const { unmount } = renderHook(() => useCallerCoach(user))
  await poll()
  await poll()
  await detach('another')
  expect(mockRead).toHaveBeenCalledTimes(2)
  expect(mockRead.mock.calls[0][1]).toEqual(request)
  expect(mockRead.mock.calls[1][1]).toEqual(request)
  await detach()
  expect(mockRead).toHaveBeenLastCalledWith('/calls/coach/live', { action: 'detach', listenerId },
    expect.objectContaining({ nativeFetch: true, skipRefresh: true, headers: { 'X-Coach-Owner': 'owner' } }))
  unmount()
  expect(mockRead).toHaveBeenCalledTimes(3)
})

it('отменяет текущий запрос при отключении ИИ и игнорирует запоздалый результат', async () => {
  renderHook(() => useCallerCoach(user))
  const read = poll()
  await detach()
  await read
  expect(mockRead.mock.calls[0][2].signal.aborted).toBe(true)
  expect(mockReceive).not.toHaveBeenCalled()
})

it('показывает только актуальную подсказку АТС и статус ожидания совпадения номера', async () => {
  renderHook(() => useCallerCoach(user))
  mockRead.mockResolvedValueOnce({ success: true, source: 'pbx', active: false, tip: 'Чужой звонок' })
  await poll()
  expect(mockReceive).toHaveBeenLastCalledWith('poll', 'pbxWaiting', '', 0)
  mockRead.mockResolvedValueOnce({ success: true, source: 'pbx', active: true, tip: 'Спросите время', expiresInMs: 1800 })
  await poll()
  expect(mockReceive).toHaveBeenLastCalledWith('poll', 'pbx', 'Спросите время', 1800)
})

it.each([
  ['transcribe', 'transcribe'], ['advice', 'advice'], ['busy', 'busy'],
  ['waiting', 'pbxWaiting'], ['offline', 'pbxOffline'], ['ended', 'ended'],
])('вместо старой подсказки показывает состояние АТС %s', async (issue, state) => {
  renderHook(() => useCallerCoach(user))
  mockRead.mockResolvedValueOnce({ success: true, source: 'pbx', active: true, tip: 'Старая подсказка', issue })
  await poll()
  expect(mockReceive).toHaveBeenLastCalledWith('poll', state, '', 0)
})

it('ignores a delayed response after changing session or closing the app', async () => {
  const { unmount } = renderHook(() => useCallerCoach(user))
  const first = poll()
  mockSession.mockReturnValue(null)
  await first
  mockSession.mockReturnValue(session)
  const second = poll()
  unmount()
  await second
  expect(mockRemove).toHaveBeenCalled()
  expect(mockReceive).not.toHaveBeenCalled()
})

it('clears advice when the web session stops or the server refuses access', async () => {
  renderHook(() => useCallerCoach(user))
  mockRead.mockResolvedValueOnce({ success: true, active: false, tip: 'stale' })
  await poll()
  expect(mockReceive).toHaveBeenLastCalledWith('poll', 'waiting', '', 0)
  mockRead.mockRejectedValueOnce(new ApiError('Forbidden', 403))
  await poll()
  expect(mockReceive).toHaveBeenLastCalledWith('poll', 'denied', '', 0)
})
