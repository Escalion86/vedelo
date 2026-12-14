import React from 'react'
import { act, fireEvent, render } from '@testing-library/react-native'
import { router } from 'expo-router'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { deviceZone, personalDateIso, type PersonalItem } from '../../shared/domain/personalItems'
import { createWorkItemRoute } from '../events/createOptions'
import { writePersonalItem } from '../../shared/storage/personalItems'
import PersonalEditor from './PersonalEditor'
import TasksScreen from './TasksScreen'

let mockParams: { id: string; kind?: string }
let mockRows: Partial<PersonalItem>[] = []
const mockOwner = { _id: 'owner', tenantId: 'company' }
const mockRefresh = jest.fn(async () => {})
jest.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ user: mockOwner }) }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View, useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) }))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null, FontAwesome5: () => null }))
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => mockParams, useFocusEffect: jest.fn() }))
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: mockRefresh }) }))
jest.mock('../../shared/hooks/useCachedEntities', () => ({
  useCachedEntities: (name: string) => ({ data: name === 'personalItems' ? mockRows : name === 'events' ?
    [{ _id: 'event', status: 'active', additionalEvents: [{ title: 'Отправить смету', _id: 'linked' }] }] : [],
    refresh: mockRefresh, refetch: mockRefresh, isFetching: false }),
}))
jest.mock('../../shared/hooks/useWorkItemTerminology', () => ({ useWorkItemTerminology: () => ({ pluralDative: 'заказам' }) }))
jest.mock('../../shared/storage/personalItems', () => ({ writePersonalItem: jest.fn(async () => ({})) }))
jest.mock('../../shared/sync/syncEngine', () => ({ runSync: jest.fn(async () => {}) }))
jest.mock('../attention/actions', () => ({ postponeActions: () => [], performAttentionAction: jest.fn() }))
beforeEach(() => {
  jest.clearAllMocks()
  mockParams = { id: 'new', kind: 'task' }
  mockRows = []
})

it.each(['light', 'dark'] as const)('задача без даты с явным напоминанием, тема %s', async forcedMode => {
  expect(createWorkItemRoute('task')).toEqual({ pathname: '/tasks/[id]', params: mockParams })
  const screen = render(<ThemeProvider forcedMode={forcedMode} storage={null}><PersonalEditor /></ThemeProvider>)
  expect(screen.getByRole('header', { name: 'Задача' })).toBeTruthy()
  fireEvent.changeText(screen.getByTestId('personal-title'), 'Позвонить в банк')
  expect(screen.queryByText('За час')).toBeNull()
  fireEvent.press(screen.getByText('Указать время'))
  fireEvent.changeText(screen.getAllByPlaceholderText('ГГГГ-ММ-ДД ЧЧ:ММ')[1], '2027-01-15 09:00')
  await act(async () => fireEvent.press(screen.getByTestId('save-personal')))
  expect(writePersonalItem).toHaveBeenCalledWith(undefined, expect.objectContaining({
    title: 'Позвонить в банк', kind: 'task', startAt: null, clientId: null,
    remindAt: personalDateIso('2027-01-15 09:00', deviceZone()),
  }), mockOwner)
  expect(router.replace).toHaveBeenCalledWith('/(tabs)/tasks')
})

it('событие сохраняет интервал и относительное напоминание, ошибка не закрывает редактор', async () => {
  mockParams = { id: 'new', kind: 'event' }
  expect(createWorkItemRoute('event')).toEqual({ pathname: '/tasks/[id]', params: mockParams })
  const screen = render(<PersonalEditor />)
  expect(screen.getByRole('header', { name: 'Событие' })).toBeTruthy()
  fireEvent.changeText(screen.getByTestId('personal-title'), 'Встреча')
  const [start, end] = screen.getAllByPlaceholderText('ГГГГ-ММ-ДД ЧЧ:ММ')
  fireEvent.changeText(start, '2027-01-15 10:00')
  fireEvent.changeText(end, '2027-01-15 11:00')
  fireEvent.press(screen.getByText('За час'))
  jest.mocked(writePersonalItem).mockRejectedValueOnce(new Error('Ошибка записи'))
  await act(async () => fireEvent.press(screen.getByTestId('save-personal')))
  expect(screen.getByText('Ошибка записи')).toBeTruthy()
  expect(router.replace).not.toHaveBeenCalled()
  await act(async () => fireEvent.press(screen.getByTestId('save-personal')))
  expect(writePersonalItem).toHaveBeenCalledWith(undefined, expect.objectContaining({
    kind: 'event', startAt: personalDateIso('2027-01-15 10:00', deviceZone()),
    endAt: personalDateIso('2027-01-15 11:00', deviceZone()), remindAt: personalDateIso('2027-01-15 09:00', deviceZone()),
  }), mockOwner)
})

it('общая лента отбирает записи без привязки и задачи по заказам, выполнение меняет только свою запись', async () => {
  mockRows = [{ _id: 'local-1', title: 'Встреча в банке', status: 'open', kind: 'event', timeZone: 'UTC',
    ownerUserId: mockOwner._id, tenantId: mockOwner.tenantId }]
  const screen = render(<TasksScreen />)
  expect(screen.getByRole('header', { name: 'Задачи и события' })).toBeTruthy()
  expect(screen.getByText('+ Событие')).toBeTruthy()
  fireEvent.press(screen.getByText('По заказам'))
  expect(screen.queryByText('Встреча в банке')).toBeNull()
  expect(screen.getByText('Отправить смету')).toBeTruthy()
  fireEvent.press(screen.getByText('Без привязки'))
  expect(screen.queryByText('Отправить смету')).toBeNull()
  await act(async () => fireEvent.press(screen.getByLabelText('Выполнить Встреча в банке')))
  expect(writePersonalItem).toHaveBeenCalledWith(mockRows[0], expect.objectContaining({ status: 'completed' }), mockOwner)
})
