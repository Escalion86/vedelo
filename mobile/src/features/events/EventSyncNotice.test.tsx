import React from 'react'
import { AccessibilityInfo } from 'react-native'
import { act, fireEvent, render } from '@testing-library/react-native'
import { QueryClient } from '@tanstack/react-query'
import { resolveMobileWorkItemTerminology } from '../../shared/domain/workItemTerminology'
import type { SyncState } from '../../shared/domain/types'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { darkPalette, lightPalette } from '../../shared/ui/theme'
import { rememberEventSave, useEventSaveFeedback } from './eventSaveFeedback'
import { eventSyncMessages } from './EventSyncNotice'

const mockRead = jest.fn()
let mockAuth = 1, mockEpoch = 1, mockId = 'local-new'
let mockRefresh: (() => void) | undefined
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }))
jest.mock('../../shared/auth/tokenStore', () => ({ getAuthSessionEpoch: () => mockAuth }))
jest.mock('../../shared/storage/localEntityCoordination', () => ({ localDataEpoch: () => mockEpoch }))
jest.mock('../../shared/storage/database', () => ({ getDatabase: async () => ({ getFirstAsync: mockRead }) }))
jest.mock('../../shared/storage/localEntityIds', () => ({ resolveLocalEntityId: async () => mockId }))
jest.mock('../../shared/sync/syncState', () => ({
  subscribeSyncRunState: (refresh: () => void) => {
    mockRefresh = refresh
    return () => { mockRefresh = undefined }
  },
}))

let client: QueryClient
beforeEach(() => {
  jest.useFakeTimers()
  jest.spyOn(AccessibilityInfo, 'getRecommendedTimeoutMillis').mockResolvedValue(12000)
  client = new QueryClient()
  mockAuth = 1; mockEpoch = 1; mockId = 'local-new'
  mockRead.mockReset().mockResolvedValue({ status: 'pending' })
})
afterEach(() => {
  jest.restoreAllMocks()
  jest.useRealTimers()
})
const save = () => rememberEventSave(client, 'local-new', 'local-new')
const Screen = ({ dark = false, online = true, id = 'local-new', syncStatus }: {
  dark?: boolean; online?: boolean; id?: string; syncStatus?: SyncState
}) => {
  const feedback = useEventSaveFeedback(client, id)
  const terms = resolveMobileWorkItemTerminology({ _id: 'test', custom: { primaryEntityTerminology: dark ? 'orders' : 'events' } })
  const { notice, toast } = eventSyncMessages({ event: { _id: feedback.id, status: 'active', syncStatus }, feedback, online, terms })
  return <ThemeProvider forcedMode={dark ? 'dark' : 'light'} storage={null}>
    {notice}{toast}
  </ThemeProvider>
}

it.each([false, true])('одна плашка от локального сохранения до подтверждения сервера, dark=%s', async dark => {
  save()
  const screen = render(<Screen dark={dark} online={false} />)
  await act(async () => {})
  const palette = dark ? darkPalette : lightPalette
  const message = () => screen.getByTestId('event-save-feedback')
  expect(screen.getByText(dark ? 'Заказ сохранён на телефоне' : 'Мероприятие сохранено на телефоне')).toBeTruthy()
  expect(message()).toHaveStyle({ backgroundColor: palette.surface })
  expect(message().props.accessibilityLabel).toMatch(/^Информация/)
  expect(message().props.accessibilityLiveRegion).toBe('polite')
  expect(screen.queryByText(/Без сети|Ожидает синхронизации/)).toBeNull()
  screen.rerender(<Screen dark={dark} syncStatus="synced" />)
  expect(screen.queryByText(/и синхронизирован/)).toBeNull()
  mockId = 'server-event'
  mockRead.mockResolvedValue({ status: 'synced' })
  await act(async () => { mockRefresh?.() })
  expect(mockRead).toHaveBeenLastCalledWith(expect.stringContaining("entity_type = 'events'"), 'local-new', 'server-event')
  expect(screen.getAllByTestId('event-save-feedback')).toHaveLength(1)
  expect(screen.getByText(dark ? 'Заказ сохранён и синхронизирован' : 'Мероприятие сохранено и синхронизировано')).toBeTruthy()
  expect(message().props.accessibilityLabel).toMatch(/^Успешно/)
  expect(screen.getByText(/и синхронизирован/)).toHaveStyle({ color: palette.text })
  act(() => jest.advanceTimersByTime(6000))
  expect(message()).toBeTruthy()
  act(() => jest.advanceTimersByTime(6000))
  expect(screen.queryByTestId('event-save-feedback')).toBeNull()
  screen.unmount()
  expect(mockRefresh).toBeUndefined()
  expect(render(<Screen />).queryByTestId('event-save-feedback')).toBeNull()
})

it('закрытие возвращает только предупреждение об отсутствии сети', async () => {
  save()
  const screen = render(<Screen online={false} />)
  await act(async () => {})
  const close = screen.getByRole('button', { name: 'Закрыть уведомление' })
  expect(close).toHaveStyle({ width: 48, height: 48 })
  fireEvent.press(close)
  expect(screen.queryByTestId('event-save-feedback')).toBeNull()
  expect(screen.getAllByText(/Без сети/)).toHaveLength(1)
  expect(screen.queryByText(/Ожидает синхронизации/)).toBeNull()
})

it.each(['failed', 'conflict'])('состояние очереди %s заменяет результат постоянным предупреждением', async status => {
  save()
  mockRead.mockResolvedValue({ status })
  const screen = render(<Screen />)
  await act(async () => {})
  expect(screen.queryByTestId('event-save-feedback')).toBeNull()
  expect(screen.getByRole('alert')).toBeTruthy()
  expect(screen.queryByRole('button')).toBeNull()
  act(() => jest.advanceTimersByTime(15000))
  expect(screen.getByRole('alert')).toBeTruthy()
})

it('ошибка чтения очереди и устаревшие данные не подтверждают синхронизацию', async () => {
  save()
  mockId = 'server-event'
  mockRead.mockRejectedValue(new Error('read error'))
  const screen = render(<Screen syncStatus="synced" />)
  await act(async () => {})
  expect(screen.getByText(/на телефоне/)).toBeTruthy()
  mockAuth++
  screen.rerender(<Screen />)
  expect(screen.queryByTestId('event-save-feedback')).toBeNull()
})

it.each(['direct', 'different', 'expired', 'account', 'reset'])('переход без подходящего результата не показывает успех (%s)', reason => {
  if (reason !== 'direct') save()
  if (reason === 'expired') act(() => jest.advanceTimersByTime(16000))
  if (reason === 'account') mockAuth++
  if (reason === 'reset') mockEpoch++
  const screen = render(<Screen id={reason === 'different' ? 'other-event' : 'local-new'} />)
  expect(screen.queryByTestId('event-save-feedback')).toBeNull()
  expect(mockRead).not.toHaveBeenCalled()
})
