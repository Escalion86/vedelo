import React, { useState } from 'react'
import { act, fireEvent, render } from '@testing-library/react-native'
import { NumericField, stepValue } from './NumericField'
import { ThemeProvider } from './ThemeProvider'

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))

function Form({ editable = true, duration = false, onChange = () => {} }) {
  const [value, setValue] = useState(duration ? '55' : '25,05')
  return <ThemeProvider storage={null} forcedMode="dark">
    <NumericField kind={duration ? 'duration' : 'price'} editable={editable} label="Тест" value={value}
      min={duration ? 15 : 0} max={duration ? 1440 : undefined}
      onChangeText={v => { onChange(); setValue(v) }} />
  </ThemeProvider>
}

it('сохраняет точный ввод и не заменяет некорректную сумму догадкой', () => {
  expect(stepValue('1 200,50', 500)).toBe('1700,50')
  expect(stepValue('5.07', 1000)).toBe('1005.07')
  expect(stepValue('15,99', -100)).toBe('0')
  expect(stepValue('', 100)).toBe('100')
  expect(stepValue('1..2', 100)).toBeNull()
  const screen = render(<Form />)
  fireEvent.press(screen.getByLabelText('Шаг 500 ₽ · Тест'))
  expect(screen.getByLabelText('Тест').props.value).toBe('25,05')
  fireEvent.press(screen.getByLabelText('Увеличить на 500 ₽ · Тест'))
  expect(screen.getByLabelText('Тест').props.value).toBe('525,05')
  fireEvent.changeText(screen.getByLabelText('Тест'), '123.45')
  expect(screen.getByLabelText('Тест').props.value).toBe('123.45')
})

it('часы и минуты меняются независимо от точного ввода, с границами из настроек', () => {
  const screen = render(<Form duration />)
  const value = () => screen.getByLabelText('Тест').props.value
  fireEvent.press(screen.getByLabelText('Увеличить на 5 мин · Тест'))
  expect(value()).toBe('60')
  fireEvent.press(screen.getByLabelText('Увеличить на 1 ч · Тест'))
  expect(value()).toBe('120')
  fireEvent.changeText(screen.getByLabelText('Тест'), '17')
  fireEvent.press(screen.getByLabelText('Уменьшить на 5 мин · Тест'))
  expect(value()).toBe('15')
  fireEvent.changeText(screen.getByLabelText('Тест'), '1439')
  fireEvent.press(screen.getByLabelText('Увеличить на 5 мин · Тест'))
  expect(value()).toBe('1440')
  expect(screen.getByLabelText('Увеличить на 1 ч · Тест')).toBeDisabled()
})

it('удержание использует актуальное значение и прекращается при прерывании, блокировке и уходе', () => {
  jest.useFakeTimers()
  try {
    const changed = jest.fn()
    const screen = render(<Form onChange={changed} />)
    const target = () => screen.getByLabelText('Увеличить на 100 ₽ · Тест')
    const down = () => fireEvent(target(), 'pressIn', { nativeEvent: { pageX: 40, pageY: 15 } })
    const tick = (ms: number) => act(() => { jest.advanceTimersByTime(ms) })
    down(); tick(449)
    expect(changed).not.toHaveBeenCalled()
    tick(1); tick(115); tick(115)
    expect(screen.getByLabelText('Тест').props.value).toBe('325,05')
    fireEvent(target(), 'pressOut')
    fireEvent.press(target()); tick(600)
    expect(changed).toHaveBeenCalledTimes(3)
    down(); fireEvent(target(), 'touchMove', { nativeEvent: { pageX: 40, pageY: 40 } }); tick(600)
    down(); fireEvent(target(), 'touchCancel'); tick(600)
    down(); screen.rerender(<Form editable={false} onChange={changed} />); tick(600)
    screen.rerender(<Form onChange={changed} />); down(); screen.unmount(); tick(600)
    expect(changed).toHaveBeenCalledTimes(3)
  } finally { jest.useRealTimers() }
})
