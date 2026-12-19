import React from 'react'
import { act, fireEvent, render } from '@testing-library/react-native'
import { router } from 'expo-router'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { darkPalette, lightPalette } from '../../shared/ui/theme'
import { deviceZone, personalDateIso, type PersonalItem } from '../../shared/domain/personalItems'
import { createWorkItemRoute } from '../events/createOptions'
import { prepareAiRecordRoute } from '../events/aiRecordDraft'
import { writePersonalItem } from '../../shared/storage/personalItems'
import PersonalEditor from './PersonalEditor'
import TasksScreen from './TasksScreen'

let mockParams: { id: string; kind?: string; aiRecord?: string }
let mockRows: Partial<PersonalItem>[] = []
const mockOwner = { _id: 'owner', tenantId: 'company' }
const mockRefresh = jest.fn(async () => {})
const mockQuery = { invalidateQueries: mockRefresh }
jest.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ user: mockOwner }) }))
jest.mock('expo-crypto', () => ({ randomUUID: () => 'personal-reference' }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View, useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) }))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null, FontAwesome5: () => null }))
jest.mock('expo-router', () => ({ router: { push: jest.fn(), replace: jest.fn(), back: jest.fn(), canGoBack: () => true },
  useLocalSearchParams: () => mockParams, useFocusEffect: (fn: () => void) => require('react').useEffect(fn, [fn]) }))
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => mockQuery }))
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

it.each(['task', 'event'] as const)('ИИ открывает личную запись %s в редакторе и ждёт сохранения', async kind => {
  const startAt = kind === 'event' ? '2027-01-15T10:00:00.000Z' : null
  const remindAt = '2027-01-15T09:00:00.000Z'
  mockParams = prepareAiRecordRoute({ entity: 'personalItem', fields: {
    kind, title: 'Встреча в банке', description: 'Документы', startAt, endAt: null, remindAt, ownerUserId: 'foreign',
  } }).params
  const screen = render(<PersonalEditor />)
  expect(screen.getByTestId('personal-title').props.value).toBe('Встреча в банке')
  expect(writePersonalItem).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByTestId('personal-title'), 'Подготовиться к встрече')
  await act(async () => fireEvent.press(screen.getByTestId('save-personal')))
  expect(writePersonalItem).toHaveBeenCalledWith(undefined, expect.objectContaining({
    kind, title: 'Подготовиться к встрече', description: 'Документы', startAt, endAt: null, remindAt, clientId: null,
  }), mockOwner)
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
  expect(screen.queryByText('+ Задача')).toBeNull()
  expect(screen.queryByText('+ Событие')).toBeNull()
  expect(screen.queryByText('По заказам')).toBeNull()
  expect(screen.queryByText('Все статусы')).toBeNull()
  const filters = () => screen.getByTestId('tasks-filters-trigger')
  expect(filters().props.accessibilityState).toMatchObject({ selected: false, expanded: false })
  fireEvent.press(filters())
  fireEvent.press(screen.getByText('По заказам'))
  fireEvent.press(screen.getByRole('button', { name: 'Закрыть фильтры' }))
  expect(filters().props.accessibilityState).toMatchObject({ selected: true, expanded: false })
  expect(screen.queryByText('Встреча в банке')).toBeNull()
  expect(screen.getByText('Отправить смету')).toBeTruthy()
  fireEvent.press(filters())
  expect(screen.getByRole('button', { name: 'По заказам' }).props.accessibilityState.selected).toBe(true)
  fireEvent.press(screen.getByText('Без привязки'))
  fireEvent.press(screen.getByRole('button', { name: 'Выполненные' }))
  fireEvent.press(screen.getByRole('button', { name: 'Закрыть фильтры' }))
  expect(screen.getByText('Задач и событий нет')).toBeTruthy()
  fireEvent.press(filters())
  fireEvent.press(screen.getByText('Сбросить фильтры'))
  fireEvent.press(screen.getByTestId('tasks-filters-outside', { includeHiddenElements: true }))
  expect(filters().props.accessibilityState).toMatchObject({ selected: false, expanded: false })
  expect(screen.getByText('Отправить смету')).toBeTruthy()
  fireEvent.press(filters())
  fireEvent.press(screen.getByText('Без привязки'))
  fireEvent.press(screen.getByText('Открытые'))
  fireEvent.press(screen.getByRole('button', { name: 'Закрыть фильтры' }))
  expect(screen.queryByText('Отправить смету')).toBeNull()
  await act(async () => fireEvent.press(screen.getByLabelText('Выполнить Встреча в банке')))
  expect(writePersonalItem).toHaveBeenCalledWith(mockRows[0], expect.objectContaining({ status: 'completed' }), mockOwner)
})

it.each([lightPalette, darkPalette])('группы и цвета общего списка совпадают с «Важным», тема $mode', palette => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 15, 12))
  try {
    mockRows = [14, 15, 15, 16, 17, 18].map((day, i) => ({
      _id: String(i), title: 'Встреча ' + i, kind: 'event', timeZone: 'UTC',
      status: i === 5 ? 'completed' : 'open', startAt: new Date(2026, 11, day, 13 + i).toISOString(),
      ownerUserId: mockOwner._id, tenantId: mockOwner.tenantId,
    }))
    const screen = render(<ThemeProvider forcedMode={palette.mode} storage={null}><TasksScreen /></ThemeProvider>)
    expect(screen.getAllByRole('header').map(el => el.props.children)).toEqual([
      'Задачи и события', 'Просрочено', 'Сегодня', 'Завтра', 'Позднее', 'Без даты', 'Выполненные',
    ])
    for (const group of ['overdue', 'today', 'tomorrow'] as const) {
      expect(screen.getByTestId('attention-section-' + group)).toHaveStyle({
        backgroundColor: palette.attentionSurface.section, borderLeftColor: palette.sectionAccent[group],
      })
      expect(screen.getByTestId('attention-count-' + group)).toHaveStyle({
        borderColor: palette.status[group].border, backgroundColor: palette.status[group].background,
      })
    }
    expect(screen.getByTestId('attention-count-today')).toHaveTextContent('2')
    expect(screen.getByText('Сегодня')).toHaveStyle({ color: palette.attentionTodayTitle })
    expect(screen.getByTestId('personal-card-2')).toHaveStyle({ backgroundColor: palette.attentionSurface.card })
    expect(screen.getByTestId('personal-card-5')).toHaveStyle({ backgroundColor: palette.notice.success.background })
    expect(screen.getByTestId('attention-item-event:task:linked')).toBeTruthy()
    screen.unmount()
  } finally { jest.useRealTimers() }
})

it('при смене дня сроки пересчитываются без повторного входа в список', () => {
  jest.useFakeTimers().setSystemTime(new Date(2026, 11, 15, 23, 59, 30))
  try {
    mockRows = [new Date(2026, 11, 15, 23, 59, 50), new Date(2026, 11, 16, 8)].map((date, i) => ({
      _id: String(i), title: 'Звонок ' + i, kind: 'task', timeZone: 'UTC', status: 'open', startAt: date.toISOString(),
      ownerUserId: mockOwner._id, tenantId: mockOwner.tenantId,
    }))
    const screen = render(<TasksScreen />)
    expect(screen.queryByText('Просрочено')).toBeNull()
    expect(screen.getByText('Завтра')).toBeTruthy()
    act(() => { jest.advanceTimersByTime(60_000) })
    expect(screen.queryByText('Завтра')).toBeNull()
    expect(screen.getByTestId('attention-count-overdue')).toHaveTextContent('1')
    expect(screen.getByTestId('attention-count-today')).toHaveTextContent('1')
    screen.unmount()
  } finally { jest.useRealTimers() }
})
