import React from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { IntegrationsSection } from './IntegrationsSection'
import { lineError, prepareLine, readCoachLine } from './callCoachLine'

const mockGet = jest.fn()
const mockPut = jest.fn()
let mockUser: Record<string, unknown> | null
let mockFocus = true
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  useFocusEffect: (fn: () => void) => require('react').useEffect(() => mockFocus ? fn() : undefined, [fn, mockFocus]),
}))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }))
jest.mock('../../shared/auth/AuthProvider', () => ({
  useAuth: () => ({ user: mockUser, authenticated: !!mockUser, loading: false }),
}))
jest.mock('../../shared/api/client', () => ({
  api: { get: (...args: unknown[]) => mockGet(...args), put: (...args: unknown[]) => mockPut(...args) },
}))
jest.mock('./GoogleCalendarForm', () => ({ GoogleCalendarForm: () => null }))
jest.mock('./ManagedIntegrationsSection', () => ({ ManagedIntegrationsSection: () => null }))
jest.mock('./CredentialIntegrationForm', () => ({ CredentialIntegrationForm: () => null }))
jest.mock('./TelegramSection', () => ({ TelegramSection: () => null }))

const endpoint = '/calls/coach/line'
const owner = { _id: 'owner-a', tenantId: 'owner-a', role: 'user', tariffId: 'plan', allowCallCoach: true }
const empty = { did: '', mobile: '', callerId: '', displayMode: 'company', enabled: false, status: 'off' }
const fields = { did: '70000000001', mobile: '70000000002', callerId: '70000000001', displayMode: 'caller' as const }
const pending = { ...fields, enabled: true, status: 'pending' }
const label = 'Настроить Помощник разговора'
const incoming = 'Входящий номер Novofon'
const mobile = 'Мобильный для переадресации'
const ok = (line: unknown) => ({ success: true, line })
const draw = (mode: 'light' | 'dark' = 'light') =>
  <ThemeProvider forcedMode={mode} storage={null}><IntegrationsSection /></ThemeProvider>
const expectedRequest = (id = owner._id) => expect.objectContaining({ headers: { 'X-Coach-Owner': id } })

beforeEach(() => {
  jest.resetAllMocks()
  mockUser = owner
  mockFocus = true
  mockGet.mockImplementation(async (path: string) => {
    if (path === endpoint) return ok(empty)
    if (path === '/mobile/v1/integrations/status') return { success: true, data: {} }
    return { success: true, data: { provider: 'ai', available: false, status: 'disabled', configured: false, enabled: false } }
  })
})

test('Без опции тарифа, в демо, архиве, при подмене и в чужом tenant нет строки и запроса линии', async () => {
  for (const blocked of [
    { allowCallCoach: undefined }, { role: 'dev', allowCallCoach: false }, { allowCallCoach: 'true' },
    { registrationType: 'demo' }, { archive: true },
    { impersonation: { active: true } }, { tenantId: 'another' }, { tenantId: undefined },
  ]) {
    mockUser = { ...owner, ...blocked }
    const screen = render(draw())
    await screen.findByTestId('integrations-list')
    expect(screen.queryByLabelText(label)).toBeNull()
    screen.unmount()
  }
  expect(mockGet.mock.calls.some(([path]) => path === endpoint)).toBe(false)
  expect(mockPut).not.toHaveBeenCalled()
})

test.each(['light', 'dark'] as const)('Личная линия владельца с опцией помощника, подтверждение и отключение (%s)', async mode => {
  const screen = render(draw(mode))
  const row = await screen.findByLabelText(label)
  expect(mockGet.mock.calls.some(([path]) => path === endpoint)).toBe(false)
  fireEvent.press(row)
  await screen.findByLabelText(incoming)
  expect(mockGet).toHaveBeenCalledWith(endpoint, expectedRequest())
  fireEvent.changeText(screen.getByLabelText(incoming), '+7 (000) 000-00-01')
  fireEvent.changeText(screen.getByLabelText(mobile), '80000000002')
  fireEvent.press(screen.getByText('Номер клиента'))
  mockPut.mockResolvedValueOnce(ok(pending))
  fireEvent.press(screen.getByText('Включить помощника'))
  await screen.findByText(/Линия ждёт подтверждения/)
  expect(mockPut).toHaveBeenCalledWith(endpoint, { enabled: true, ...fields }, expectedRequest())
  expect(screen.getByLabelText('Номер компании (АОН)').props.value).toBe('')
  mockGet.mockResolvedValueOnce(ok({ ...pending, status: 'ready' }))
  fireEvent.press(screen.getByText('Проверить статус'))
  await screen.findByText(/Маршрут подтверждён/)
  fireEvent.press(screen.getByText('Отключить помощника'))
  expect(screen.getByText(/Переадресация Novofon продолжит работать/)).toBeTruthy()
  fireEvent.press(screen.getByText('Отмена'))
  expect(mockPut).toHaveBeenCalledTimes(1)
  mockPut.mockResolvedValueOnce(ok({ ...pending, enabled: false, status: 'off' }))
  fireEvent.press(screen.getByText('Отключить помощника'))
  fireEvent.press(screen.getByText('Подтвердить отключение'))
  await screen.findByText('Включить помощника')
  expect(mockPut).toHaveBeenLastCalledWith(endpoint, { enabled: false }, expectedRequest())
  expect(screen.getByLabelText(incoming).props.value).toBe(fields.did)
})

test('Не отображает содержимое ошибок и не считает неподтверждённую запись подключением', async () => {
  const screen = render(draw())
  const row = await screen.findByLabelText(label)
  mockGet.mockRejectedValueOnce(new Error('private data'))
  fireEvent.press(row)
  fireEvent.press(await screen.findByText('Повторить загрузку линии'))
  await screen.findByLabelText(incoming)
  fireEvent.changeText(screen.getByLabelText(incoming), fields.did)
  fireEvent.changeText(screen.getByLabelText(mobile), fields.did)
  fireEvent.press(screen.getByText('Включить помощника'))
  expect(screen.getByText(/Мобильный должен отличаться/)).toBeTruthy()
  expect(mockPut).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByLabelText(mobile), fields.mobile)
  mockPut.mockResolvedValueOnce(ok(empty))
  fireEvent.press(screen.getByText('Включить помощника'))
  await screen.findByText(/Сохранение не подтверждено/)
  expect(screen.queryByLabelText(mobile)).toBeNull()
  expect(screen.queryByText(/private data/)).toBeNull()
  fireEvent.press(screen.getByText('Проверить статус'))
  await screen.findByLabelText(incoming)
})

test('Отзыв опции при том же владельце скрывает уже раскрытые номера и форму', async () => {
  const screen = render(draw())
  fireEvent.press(await screen.findByLabelText(label))
  await screen.findByLabelText(incoming)
  mockUser = { ...owner, allowCallCoach: false }
  screen.rerender(draw())
  await screen.findByTestId('integrations-list')
  expect(screen.queryByLabelText(incoming)).toBeNull()
  expect(screen.queryByLabelText(label)).toBeNull()
})

test('Смена пользователя прерывает сохранение и исключает показ старых номеров и статуса', async () => {
  const screen = render(draw())
  fireEvent.press(await screen.findByLabelText(label))
  await screen.findByLabelText(incoming)
  fireEvent.changeText(screen.getByLabelText(incoming), fields.did)
  fireEvent.changeText(screen.getByLabelText(mobile), fields.mobile)
  let resolve!: (value: unknown) => void
  mockPut.mockImplementationOnce(() => new Promise(yes => { resolve = yes }))
  fireEvent.press(screen.getByText('Включить помощника'))
  mockUser = { ...owner, _id: 'owner-b', tenantId: 'owner-b' }
  screen.rerender(draw())
  expect(mockPut.mock.calls[0][2].signal.aborted).toBe(true)
  fireEvent.press(await screen.findByLabelText(label))
  await screen.findByLabelText(incoming)
  expect(mockGet).toHaveBeenCalledWith(endpoint, expectedRequest('owner-b'))
  await act(async () => resolve(ok({ ...pending, status: 'ready', displayMode: 'company' })))
  expect(screen.getByLabelText(incoming).props.value).toBe('')
  expect(screen.queryByText(/Маршрут подтверждён/)).toBeNull()
  mockFocus = false
  screen.rerender(draw())
  await waitFor(() => expect(screen.queryByLabelText(incoming)).toBeNull())
})

test('Отказ в доступе предлагает проверить тариф и, при включении линии, настройки ИИ', () => {
  expect(lineError({ status: 403 }, false)).toMatch(/в тарифе включён «Помощник разговора»/)
  expect(lineError({ status: 403 }, true)).toMatch(/в тарифе и ИИ в интеграциях/)
})

test('Ответ не переносит секреты или неизвестные статусы в форму', () => {
  expect(readCoachLine(ok({ ...pending, lineKey: 'secret' }))).toEqual(pending)
  expect(() => readCoachLine(ok({ ...pending, status: 'unknown' }))).toThrow()
  expect(() => readCoachLine(ok({ ...pending, enabled: false }))).toThrow()
  expect(prepareLine({ ...fields, callerId: '70000000003' })).toMatchObject({ callerId: '70000000003' })
})
