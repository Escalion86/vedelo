import React from 'react'
import { Modal, ScrollView, Text } from 'react-native'
import { fireEvent, render, within } from '@testing-library/react-native'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { darkPalette, lightPalette } from '../../shared/ui/theme'
import { AppUpdateSheet } from './AppUpdateSheet'

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }),
}))

const release = { versionName: '1.1.17', versionCode: 43, downloadUrl: 'https://vedelo.ru/app.apk' }
const draw = (options: Partial<React.ComponentProps<typeof AppUpdateSheet>> = {}, dark = false) => {
  const props = {
    release, busy: false, actionLabel: 'Скачать обновление',
    onUpdate: jest.fn(), onLater: jest.fn(), ...options,
  }
  const view = render(
    <ThemeProvider forcedMode={dark ? 'dark' : 'light'} storage={null}>
      <AppUpdateSheet {...props} />
    </ThemeProvider>
  )
  return { ...view, ...props }
}

afterEach(() => { jest.restoreAllMocks() })

it.each([false, true])('показывает версию, размер и изменения, ждёт нажатия (тёмная тема %s)', dark => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({
    width: 320, height: 640, fontScale: 1, scale: 1,
  })
  const releaseNotes = 'Улучшили поиск.\nОбновили карточку звонка.'
  const screen = draw({ release: { ...release, sizeBytes: 93210406, releaseNotes } }, dark)
  const palette = dark ? darkPalette : lightPalette
  expect(screen.getByTestId('app-update-sheet')).toHaveStyle({ backgroundColor: palette.surface })
  expect(screen.getByRole('header', { name: 'Доступно обновление Ведело' })).toHaveStyle({ color: palette.text })
  expect(screen.getByText('Версия 1.1.17 · 93,2 МБ')).toBeTruthy()
  expect(screen.getByText('Что нового')).toBeTruthy()
  expect(screen.getByText(/Улучшили поиск.+Обновили карточку звонка/s)).toBeTruthy()
  expect(screen.onUpdate).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('button', { name: 'Скачать обновление' }))
  expect(screen.onUpdate).toHaveBeenCalledTimes(1)
  expect(screen.onLater).not.toHaveBeenCalled()
})

it('позволяет отложить обычное обновление кнопкой, тапом по фону или кнопкой «Назад»', () => {
  const screen = draw({ actionLabel: 'Установить обновление' })
  expect(screen.getByText('Версия 1.1.17')).toBeTruthy()
  expect(screen.queryByText('Что нового')).toBeNull()
  fireEvent.press(screen.getByRole('button', { name: 'Напомнить позже' }))
  fireEvent.press(screen.getByTestId('app-update-backdrop', { includeHiddenElements: true }))
  fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose')
  expect(screen.onLater).toHaveBeenCalledTimes(3)
  expect(screen.onUpdate).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('button', { name: 'Установить обновление' }))
  expect(screen.onUpdate).toHaveBeenCalledTimes(1)
})

it('обязательное обновление нельзя закрыть, после ошибки можно проверить его повторно', () => {
  const onRefresh = jest.fn()
  const screen = draw({
    release: { ...release, mandatory: true }, onRefresh, status: <Text>Не удалось скачать</Text>,
  })
  expect(screen.getByText('Чтобы продолжить работу, установите новую версию.')).toBeTruthy()
  expect(screen.getByText('Не удалось скачать')).toBeTruthy()
  expect(screen.queryByText('Напомнить позже')).toBeNull()
  fireEvent.press(screen.getByTestId('app-update-backdrop', { includeHiddenElements: true }))
  fireEvent(screen.UNSAFE_getByType(Modal), 'requestClose')
  expect(screen.onLater).not.toHaveBeenCalled()
  fireEvent.press(screen.getByRole('button', { name: 'Проверить ещё раз' }))
  expect(onRefresh).toHaveBeenCalledTimes(1)
})

it('на низком экране кнопки прокручиваются, повторное скачивание запрещено, отложить можно', () => {
  jest.spyOn(require('react-native'), 'useWindowDimensions').mockReturnValue({
    width: 600, height: 320, fontScale: 1.4, scale: 1,
  })
  const screen = draw({
    release: { ...release, releaseNotes: 'Длинное описание.\n'.repeat(50) },
    actionLabel: 'Скачиваем обновление…', busy: true, status: <Text>25%</Text>,
  })
  const scroller = within(screen.UNSAFE_getByType(ScrollView))
  expect(scroller.getByText('25%')).toBeTruthy()
  const primary = scroller.getByRole('button', { name: 'Скачиваем обновление…' })
  expect(primary).toBeDisabled()
  fireEvent.press(primary)
  expect(screen.onUpdate).not.toHaveBeenCalled()
  fireEvent.press(scroller.getByRole('button', { name: 'Напомнить позже' }))
  expect(screen.onLater).toHaveBeenCalledTimes(1)
})
