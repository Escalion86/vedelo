import React from 'react'
import { fireEvent, render, within } from '@testing-library/react-native'
import { CreateWorkItemMenu } from './CreateWorkItemMenu'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { darkPalette, lightPalette } from '../../shared/ui/theme'
let mockAllow = true, mockOnline = true, mockEntity = 'заказ'
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('../events/useAiDraftAccess', () => ({ useAiDraftAccess: () => ({ allowAi: mockAllow, online: mockOnline }) }))
jest.mock('../../shared/hooks/useWorkItemTerminology', () => ({ useWorkItemTerminology: () => ({ label: mockEntity }) }))
it.each(['light', 'dark'] as const)('порядок как в PWA и метки только у действий с ИИ, тема %s', mode => {
  mockAllow = true; mockOnline = true; mockEntity = 'заказ'
  const screen = render(<ThemeProvider storage={null} forcedMode={mode}><CreateWorkItemMenu onSelect={jest.fn()} /></ThemeProvider>)
  const work = within(screen.getByTestId('create-work-group'))
  const personal = within(screen.getByTestId('create-personal-group'))
  const palette = mode === 'dark' ? darkPalette : lightPalette
  expect(screen.getAllByRole('header')).toHaveLength(3)
  expect(work.getByRole('header', { name: 'Заявка или заказ' })).toHaveStyle({ color: palette.cardTitle })
  expect(personal.getByRole('header', { name: 'Задачи и события' })).toHaveStyle({ color: palette.cardTitle })
  expect(screen.getByTestId('create-personal-group')).toHaveStyle({ borderTopColor: palette.border, borderTopWidth: 1 })
  const rows = work.getAllByRole('button')
  expect(rows.map(row => row.props.accessibilityLabel)).toEqual([
    'Форма', 'Создать/Ред. голосом', 'Из фотографии', 'Создать/Ред. свободным текстом',
  ])
  expect(personal.getAllByRole('button').map(row => row.props.accessibilityLabel)).toEqual(['Задачи', 'События'])
  expect(personal.queryByTestId('ai-badge', { includeHiddenElements: true })).toBeNull()
  expect(within(rows[0]).queryByTestId('ai-badge', { includeHiddenElements: true })).toBeNull()
  for (const row of rows.slice(1)) {
    expect(row.props.accessibilityHint).toBe('Использует искусственный интеллект')
    expect(within(row).getByText('ИИ', { includeHiddenElements: true })).toBeTruthy()
  }
})
it.each(['заказ', 'мероприятие'])('фото доступно по тарифу и при наличии сети, терминология %s', entity => {
  mockEntity = entity; mockAllow = true; mockOnline = true
  const select = jest.fn(), screen = render(<CreateWorkItemMenu onSelect={select} />)
  expect(screen.getByRole('header', { name: `Заявка или ${entity}` })).toBeTruthy()
  fireEvent.press(screen.getByText('Из фотографии')); expect(select).toHaveBeenCalledWith('photo')
  select.mockClear(); mockOnline = false; screen.rerender(<CreateWorkItemMenu onSelect={select} />)
  fireEvent.press(screen.getByText('Из фотографии')); expect(select).not.toHaveBeenCalled()
  expect(within(screen.getByTestId('create-work-group')).getByText(/Для ИИ нужен интернет/)).toBeTruthy()
  mockAllow = false
  screen.rerender(<CreateWorkItemMenu onSelect={select} />)
  expect(screen.getAllByRole('button').map(row => row.props.accessibilityLabel)).toEqual(['Форма', 'Задачи', 'События', 'Доход', 'Расход'])
  fireEvent.press(screen.getByText('Задачи')); expect(select).toHaveBeenCalledWith('task')
  fireEvent.press(screen.getByText('События')); expect(select).toHaveBeenCalledWith('event')
})
