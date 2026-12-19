import React from 'react'
import { Button, FlatList, Modal } from 'react-native'
import { act, fireEvent, render, within } from '@testing-library/react-native'
import { router } from 'expo-router'
import EventsScreen from '../../../app/(tabs)/events'
import { EventsScopeProvider, useEventsScope } from '../navigation/EventsScope'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import type { ListEvent } from './filters'

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), setParams: jest.fn() },
  useFocusEffect: (fn: () => void) => require('react').useEffect(fn, [fn]),
  useLocalSearchParams: () => ({ calendarDate: mockCalendarDate, scope: mockRouteScope }),
}))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View, useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) }))
jest.mock('../../shared/hooks/useWorkItemTerminology', () => ({ useWorkItemTerminology: () => ({ pluralCapitalized: mockTerms === 'orders' ? 'Заказы' : 'Мероприятия', plural: mockTerms === 'orders' ? 'заказы' : 'мероприятия', accusative: 'заказ' }) }))
jest.mock('./MobileEventCard', () => ({ MobileEventCard: ({ event, testID }: { event: ListEvent; testID: string }) => {
  const { Text } = require('react-native')
  return <Text testID={testID}>{event.eventType}</Text>
} }))
let mockTerms = 'orders'
let mockCalendarDate: string | undefined
let mockRouteScope: string | undefined
jest.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ user: { firstName: 'Анна', images: ['https://example.test/avatar.jpg'] } }) }))
const mockQuery = { data: [] as ListEvent[], isError: false, isPending: false, isFetching: false, refetch: jest.fn(), refresh: jest.fn() }
const mockRelated = { data: [], isError: false, isPending: false, isFetching: false, refetch: jest.fn() }
jest.mock('../../shared/hooks/useCachedEntities', () => ({ useCachedEntities: (kind: string) => kind === 'events' ? mockQuery : mockRelated }))
const Switch = () => {
  const { selectScope } = useEventsScope()
  return <><Button title="Перейти к прошедшим" onPress={() => selectScope('past')} />
    <Button title="Перейти к незакрытым" onPress={() => selectScope('past', true)} /></>
}
const tree = () => <ThemeProvider storage={null}><EventsScopeProvider><Switch /><EventsScreen /></EventsScopeProvider></ThemeProvider>
const setup = () => render(tree())
beforeEach(() => {
  mockCalendarDate = undefined
  mockRouteScope = undefined
  jest.useFakeTimers().setSystemTime(new Date('2026-10-01T12:00:00+07:00'))
  jest.clearAllMocks()
  Object.assign(mockQuery, { data: [], isError: false, isPending: false })
})
afterEach(() => jest.useRealTimers())
const future: ListEvent = { _id: 'future', eventType: 'Будущий заказ', status: 'active', eventDate: '2026-10-02T12:00:00+07:00', calendarImportChecked: true, address: { town: 'Москва' } }
it('поиск в текущей вкладке работает без запроса к сети, очищается кнопкой и при переходе из «Важного»', () => {
  mockQuery.data = [future, { ...future, _id: 'next', eventType: 'Концерт' }, { ...future, _id: 'last', eventType: 'Итоги', eventDate: '2026-09-01' }]
  const screen = setup()
  const field = screen.getByTestId('events-search')
  fireEvent(field, 'focus')
  expect(field.props.underlineColorAndroid).toBe('transparent')
  expect(screen.getByTestId('events-search-field')).toHaveStyle({ borderWidth: 2, borderRadius: 12 })
  fireEvent.changeText(field, 'КОНц')
  expect(screen.getByText('Концерт')).toBeTruthy()
  expect(screen.queryByText('Будущий заказ')).toBeNull()
  fireEvent.press(screen.getByLabelText('Очистить поиск'))
  expect(screen.getByText('Будущий заказ')).toBeTruthy()
  fireEvent.changeText(field, 'КОНц')
  fireEvent.press(screen.getByText('Перейти к незакрытым'))
  expect(screen.getByText('Итоги')).toBeTruthy()
  expect(mockQuery.refetch).not.toHaveBeenCalled()
})

it('scope comes from navigation; unclosed shortcut, filter selection/reset and Back', () => {
  mockQuery.data = [future, { ...future, _id: 'past', eventType: 'Прошедший заказ', eventDate: '2026-09-01' }, { ...future, _id: 'closed', eventType: 'Закрытый заказ', status: 'closed', eventDate: '2026-09-01' }]
  const screen = setup()
  expect(screen.getByText('Будущий заказ')).toBeTruthy()
  expect(screen.queryByText('Прошедший заказ')).toBeNull()
  fireEvent.press(screen.getByText('Перейти к незакрытым'))
  expect(screen.getByText('Прошедший заказ')).toBeTruthy()
  expect(screen.queryByText('Закрытый заказ')).toBeNull()
  fireEvent.press(screen.getByTestId('events-filters-trigger'))
  expect(screen.getByRole('button', { name: 'Нужно закрыть' }).props.accessibilityState.selected).toBe(true)
  fireEvent.press(screen.getByRole('button', { name: 'Сбросить фильтры' }))
  fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose')
  expect(screen.getByText('Закрытый заказ')).toBeTruthy()
  expect(screen.queryByTestId('events-filters')).toBeNull()
})
it('отменённая заявка без дат видна в прошедших по фильтру, считается в списке и не занимает день в календаре', () => {
  mockQuery.data = [
    { _id: 'request', status: 'draft', eventType: 'Новая заявка' },
    { _id: 'undated', status: 'canceled', eventType: 'Отмена без даты', requestCreatedAt: '2026-10-01' },
    { _id: 'dated', status: 'canceled', eventType: 'Отмена с датой', eventDate: '2026-09-10' },
  ]
  const screen = setup()
  const count = () => within(screen.getByTestId('list-header-title-row'))
  expect(screen.getByText('Новая заявка')).toBeTruthy()
  expect(count().getByText('1')).toBeTruthy()
  fireEvent.press(screen.getByText('Перейти к прошедшим'))
  expect(count().getByText('0')).toBeTruthy()
  fireEvent.press(screen.getByTestId('events-filters-trigger'))
  fireEvent.press(screen.getByRole('button', { name: 'Только отменённые' }))
  fireEvent.press(screen.getByTestId('events-filters-outside', { includeHiddenElements: true }))
  expect(count().getByText('2')).toBeTruthy()
  expect(screen.getByText('Отмена без даты')).toBeTruthy()
  expect(screen.getByText('Отмена с датой')).toBeTruthy()
  expect(screen.queryByText('Новая заявка')).toBeNull()
  fireEvent.press(screen.getByTestId('events-view-calendar'))
  expect(screen.getByText(/Без даты: 1/)).toBeTruthy()
  expect(count().getByText('0')).toBeTruthy()
  expect(screen.queryByText('Отмена без даты')).toBeNull()
})
it('overlay and mode/day changes keep list mounted and applied filters', () => {
  mockQuery.data = [future, { ...future, _id: 'other', eventType: 'Другой город', address: { town: 'Красноярск' } }]
  const screen = setup()
  const list = screen.UNSAFE_getAllByType(FlatList)[0]
  fireEvent.scroll(screen.getByTestId('events-list-rows'), { nativeEvent: { contentOffset: { y: 300, x: 0 }, contentSize: { height: 1000, width: 390 }, layoutMeasurement: { width: 390, height: 400 } } })
  fireEvent.press(screen.getByTestId('events-filters-trigger'))
  expect(screen.getByTestId('events-filters')).toHaveStyle({ position: 'absolute' })
  fireEvent.press(screen.getByRole('button', { name: 'Москва' }))
  fireEvent.press(screen.getByTestId('events-filters-outside', { includeHiddenElements: true }))
  expect(screen.queryByText('Другой город')).toBeNull()
  fireEvent.press(screen.getByTestId('events-view-calendar'))
  fireEvent.press(screen.getByTestId('calendar-day-2026-10-02'))
  expect(screen.getByText('Будущий заказ')).toBeTruthy()
  expect(screen.queryByText('Другой город')).toBeNull()
  fireEvent.press(screen.getByTestId('events-view-list'))
  expect(screen.UNSAFE_getAllByType(FlatList)[0]).toBe(list)
  expect(screen.getByTestId('events-filters-trigger').props.accessibilityState.selected).toBe(true)
  expect(screen.getByText('Будущий заказ')).toBeTruthy()
})
it('distinguishes no data, no matches and read error; past never forces creation', () => {
  const screen = setup()
  fireEvent.press(screen.getByText('Создать заявку'))
  expect(router.push).toHaveBeenCalledWith('/events/edit/new')
  fireEvent.press(screen.getByText('Перейти к прошедшим'))
  expect(screen.queryByText('Создать заявку')).toBeNull()
  expect(screen.getByText('Прошедших пока нет')).toBeTruthy()
  screen.unmount()
  mockQuery.data = [future]
  const filtered = setup()
  fireEvent.press(filtered.getByTestId('events-filters-trigger'))
  fireEvent.press(filtered.getByRole('button', { name: 'Не проверено' }))
  fireEvent.press(filtered.getByTestId('events-filters-outside', { includeHiddenElements: true }))
  expect(filtered.getByText('Ничего не найдено')).toBeTruthy()
  fireEvent.press(filtered.getByText('Сбросить фильтры'))
  expect(filtered.getByText('Будущий заказ')).toBeTruthy()
  filtered.unmount()
  mockQuery.isError = true
  mockQuery.data = []
  const failed = setup()
  expect(failed.queryByText('Здесь пока пусто')).toBeNull()
  expect(failed.queryByText('Создать заявку')).toBeNull()
  fireEvent.press(failed.getByText('Повторить чтение'))
  expect(mockQuery.refetch).toHaveBeenCalledTimes(1)
})
it('refreshes scope on time boundary while screen stays open', () => {
  mockQuery.data = [{ ...future, eventDate: '2026-10-01T12:00:01+07:00' }]
  const screen = setup()
  expect(screen.getByText('Будущий заказ')).toBeTruthy()
  act(() => jest.advanceTimersByTime(30_000))
  expect(screen.queryByText('Будущий заказ')).toBeNull()
})

it('opens the widget day across existing list filters and consumes the date for repeat taps', () => {
  mockQuery.data = [future, {
    ...future, _id: 'closed', eventType: 'Закрытый заказ', status: 'closed', eventDate: '2026-09-15',
    address: { town: 'Красноярск' },
  }, {
    ...future, _id: 'canceled', eventType: 'Отменённый заказ', status: 'canceled', eventDate: '2026-09-15',
  }, {
    ...future, _id: 'with-contact', eventType: 'Заказ со следующим контактом',
    additionalEvents: [{ _id: 'contact', date: '2026-09-15', title: 'Позвонить' }],
  }]
  const screen = setup()
  fireEvent.press(screen.getByTestId('events-filters-trigger'))
  fireEvent.press(screen.getByRole('button', { name: 'Москва' }))
  fireEvent.press(screen.getByTestId('events-filters-outside', { includeHiddenElements: true }))

  mockCalendarDate = '2026-09-15'
  screen.rerender(tree())
  expect(screen.getByRole('header', { name: 'Календарь' })).toBeTruthy()
  expect(screen.getByTestId('calendar-day-2026-09-15').props.accessibilityState.selected).toBe(true)
  expect(screen.getByText('Закрытый заказ')).toBeTruthy()
  expect(screen.getByText('Заказ со следующим контактом')).toBeTruthy()
  expect(screen.queryByText('Отменённый заказ')).toBeNull()
  expect(router.setParams).toHaveBeenCalledWith({ calendarDate: undefined })

  mockCalendarDate = undefined
  screen.rerender(tree())
  fireEvent.press(screen.getByTestId('events-view-list'))
  expect(screen.getByTestId('events-filters-trigger').props.accessibilityState.selected).toBe(true)
  mockCalendarDate = '2026-09-15'
  screen.rerender(tree())
  expect(screen.getByTestId('calendar-day-2026-09-15').props.accessibilityState.selected).toBe(true)
  expect(router.setParams).toHaveBeenCalledTimes(2)
})

it('opens all upcoming work from a widget after past or calendar and consumes the scope for repeat taps', () => {
  mockQuery.data = [future,
    { ...future, _id: 'another', eventType: 'Другой предстоящий заказ', address: { town: 'Красноярск' } },
    { ...future, _id: 'past', eventType: 'Прошедший заказ', eventDate: '2026-09-01' },
  ]
  const screen = setup()
  fireEvent.press(screen.getByTestId('events-filters-trigger'))
  fireEvent.press(screen.getByRole('button', { name: 'Москва' }))
  fireEvent.press(screen.getByTestId('events-filters-outside', { includeHiddenElements: true }))
  expect(screen.queryByText('Другой предстоящий заказ')).toBeNull()

  fireEvent.press(screen.getByText('Перейти к прошедшим'))
  expect(screen.getByText('Прошедший заказ')).toBeTruthy()
  fireEvent.press(screen.getByTestId('events-view-calendar'))
  expect(screen.getByTestId('events-calendar-pane')).toBeTruthy()

  mockRouteScope = 'upcoming'
  screen.rerender(tree())
  expect(screen.getByRole('header', { name: 'Предстоящие заказы' })).toBeTruthy()
  expect(screen.getByTestId('events-list-pane')).toBeTruthy()
  expect(screen.getByText('Будущий заказ')).toBeTruthy()
  expect(screen.getByText('Другой предстоящий заказ')).toBeTruthy()
  expect(screen.queryByText('Прошедший заказ')).toBeNull()
  expect(router.setParams).toHaveBeenCalledTimes(1)
  expect(router.setParams).toHaveBeenCalledWith({ scope: undefined })

  mockRouteScope = undefined
  screen.rerender(tree())
  fireEvent.press(screen.getByTestId('events-view-calendar'))
  mockRouteScope = 'upcoming'
  screen.rerender(tree())
  expect(screen.getByTestId('events-list-pane')).toBeTruthy()
  expect(router.setParams).toHaveBeenCalledTimes(2)
})

it.each(['orders', 'events'])('единая шапка, счётчик в строке и рабочий аватар: %s', (terms) => {
  mockTerms = terms
  mockQuery.data = [future]
  const screen = setup()
  const plural = terms === 'orders' ? 'заказы' : 'мероприятия'
  expect(screen.getByRole('header', { name: `Предстоящие ${plural}` })).toBeTruthy()
  expect(screen.queryByText('Предстоящие')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Помощник ИИ' })).toBeNull()
  expect(screen.getByTestId('list-header-title-row')).toHaveStyle({ flexDirection: 'row', alignItems: 'baseline' })
  expect(screen.getByText('1')).toHaveStyle({ color: '#9a6b27' })
  fireEvent.press(screen.getByLabelText('Открыть профиль'))
  expect(router.push).toHaveBeenCalledWith('/(tabs)/profile')
  fireEvent.press(screen.getByText('Перейти к прошедшим'))
  expect(screen.getByRole('header', { name: `Прошедшие ${plural}` })).toBeTruthy()
  expect(screen.queryByText('Прошедшие')).toBeNull()
  mockTerms = 'orders'
})
jest.mock('../proposals/statusHooks', () => ({ useProposalOverview: () => ({ data: undefined }) }))
