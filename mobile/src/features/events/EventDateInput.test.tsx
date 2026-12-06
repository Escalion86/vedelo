import { fireEvent, render } from '@testing-library/react-native'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { EventDateInput } from './EventDateInput'

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }))
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }) }))
jest.mock('expo-clipboard', () => ({}))

it('заменяет выбранный день только после подтверждения и сохраняет время начала', () => {
  const onChange = jest.fn()
  const screen = render(<ThemeProvider storage={null} forcedMode="light">
    <EventDateInput kind="start" value="2026-10-15 18:45" onChange={onChange} />
  </ThemeProvider>)
  fireEvent.press(screen.getByRole('button', { name: 'Выбрать дату начала' }))
  expect(screen.getByTestId('single-day-2026-10-15')).toHaveProp('accessibilityState', { selected: true, disabled: false })
  fireEvent.press(screen.getByTestId('single-day-2026-10-22'))
  expect(onChange).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('button', { name: 'Выбрать дату' }))
  expect(onChange).toHaveBeenCalledWith('2026-10-22 18:45')
  expect(screen.queryByRole('header', { name: 'Дата начала' })).toBeNull()
})

it('пустое окончание открывает месяц начала, отмена не меняет поле, ручной ввод доступен', () => {
  const onChange = jest.fn()
  const screen = render(<ThemeProvider storage={null} forcedMode="dark">
    <EventDateInput kind="end" value="" referenceDate="2026-12-10 13:00" onChange={onChange} />
  </ThemeProvider>)
  const open = () => fireEvent.press(screen.getByRole('button', { name: 'Выбрать дату окончания' }))
  open()
  expect(screen.getByTestId('single-day-2026-12-10')).toHaveProp('accessibilityState', { selected: true, disabled: false })
  fireEvent.press(screen.getByTestId('single-day-2026-12-11'))
  fireEvent.press(screen.getByRole('button', { name: 'Закрыть' }))
  expect(onChange).not.toHaveBeenCalled()
  open()
  fireEvent.press(screen.getByTestId('single-day-2026-12-12'))
  fireEvent.press(screen.getByRole('button', { name: 'Выбрать дату' }))
  expect(onChange).toHaveBeenCalledWith('2026-12-12')
  fireEvent.changeText(screen.getByLabelText('Окончание'), '2026-12-12 14:30')
  expect(onChange).toHaveBeenLastCalledWith('2026-12-12 14:30')
})
