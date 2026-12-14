import { isUpdateCallActive, subscribeUpdateCallState } from './updateCallGuard'

const mockActive = jest.fn()
const mockSubscribe = jest.fn()

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }))
jest.mock('expo-modules-core', () => ({
  requireOptionalNativeModule: () => ({
    isUpdateCallActive: () => mockActive(),
    addListener: (...args: unknown[]) => mockSubscribe(...args),
  }),
}))

beforeEach(() => {
  mockActive.mockReset()
  mockSubscribe.mockReset()
})

test('Звонок до получения первого снимка состояния не теряется', async () => {
  const changed = jest.fn()
  const remove = jest.fn()
  mockSubscribe.mockReturnValue({ remove })
  mockActive.mockResolvedValue(false)
  const stop = subscribeUpdateCallState(changed)
  const [name, emit] = mockSubscribe.mock.calls[0]
  expect(name).toBe('updateCallState')
  emit({ active: true })
  await Promise.resolve()
  await Promise.resolve()
  emit({ active: true })
  emit({ active: false })
  stop()
  stop()
  emit({ active: true })
  expect(changed.mock.calls).toEqual([[true], [false]])
  expect(remove).toHaveBeenCalledTimes(1)
})

test('Сбой проверки не блокирует приложение, отписка отменяет отложенный результат', async () => {
  mockActive.mockRejectedValue(new Error('unavailable'))
  mockSubscribe.mockImplementation(() => { throw new Error('unavailable') })
  expect(await isUpdateCallActive()).toBe(false)
  const closed = jest.fn()
  const opened = jest.fn()
  subscribeUpdateCallState(closed)()
  const stop = subscribeUpdateCallState(opened)
  await Promise.resolve()
  await Promise.resolve()
  expect(closed).not.toHaveBeenCalled()
  expect(opened).toHaveBeenCalledWith(false)
  stop()
})
