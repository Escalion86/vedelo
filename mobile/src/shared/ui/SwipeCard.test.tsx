import React from 'react'
import { act, render } from '@testing-library/react-native'
import { AppState, Text } from 'react-native'
import { SwipeCard } from './SwipeCard'

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
const point = (pageX: number, pageY = 100, count = 1) => ({
  nativeEvent: { identifier: 'finger', pageX, pageY, touches: Array(count).fill({}) },
})
const draw = () => {
  const edit = jest.fn(), right = jest.fn()
  const screen = render(<SwipeCard id="row" edit={edit} right={right}><Text>Строка</Text></SwipeCard>)
  const row = () => screen.getByTestId('swipe-row').props
  const start = (x = 160) => act(() => row().onTouchStart(point(x)))
  const drag = (x: number, y = 100) => act(() => {
    const event = point(x, y)
    if (row().onMoveShouldSetResponderCapture(event)) row().onResponderGrant(event)
  })
  const end = (x: number, y = 100) => act(() => row().onResponderRelease(point(x, y, 0)))
  return { edit, right, ...screen, row, start, drag, end }
}
afterEach(() => jest.restoreAllMocks())

it('только отпускание на пороге вызывает одно действие в выбранном направлении', () => {
  const { start, drag, end, edit, right } = draw()
  start(); drag(80)
  expect(edit).not.toHaveBeenCalled()
  end(97)
  expect(edit).not.toHaveBeenCalled()
  start(); drag(96); end(96); end(96)
  expect(edit).toHaveBeenCalledTimes(1)
  start(); drag(224); end(224)
  expect(right).toHaveBeenCalledTimes(1)
})

it('отдаёт обе кромки системе, отклоняет вертикальную прокрутку, разворот и диагональ при отпускании', () => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({ width: 360, height: 800, scale: 1, fontScale: 1 })
  const { start, drag, end, edit, right } = draw()
  start(5); drag(110); end(110)
  start(356); drag(190); end(190)
  start(); drag(170, 140); drag(270); end(270)
  start(); drag(230); end(70)
  start(); drag(250); end(250, 190)
  expect(edit).not.toHaveBeenCalled()
  expect(right).not.toHaveBeenCalled()
})

it('прерывание, второй палец, фон и смена доступности отменяют начатый жест', () => {
  const listener = jest.spyOn(AppState, 'addEventListener')
  const { start, drag, end, edit, right, row, rerender } = draw()
  start(); drag(240); act(() => row().onResponderTerminate()); end(240)
  start(); drag(240); act(() => row().onResponderStart(point(240, 100, 2))); end(240)
  start(); drag(240); act(() => listener.mock.calls.at(-1)?.[1]('background')); end(240)
  start(); drag(240)
  rerender(<SwipeCard id="row" edit={edit}><Text>Строка</Text></SwipeCard>)
  end(240)
  expect(edit).not.toHaveBeenCalled()
  expect(right).not.toHaveBeenCalled()
})
