import React from 'react'
import { fireEvent, render, within } from '@testing-library/react-native'
import { CreateWorkItemMenu } from './CreateWorkItemMenu'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
let mockAllow = true, mockOnline = true, mockEntity = 'заказ'
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('../events/useAiDraftAccess', () => ({ useAiDraftAccess: () => ({ allowAi: mockAllow, online: mockOnline }) }))
jest.mock('../../shared/hooks/useWorkItemTerminology', () => ({ useWorkItemTerminology: () => ({ accusative: mockEntity }) }))
it.each(['light', 'dark'] as const)('порядок как в PWA и метки только у действий с ИИ, тема %s', mode => {
  mockAllow = true; mockOnline = true
  const screen = render(<ThemeProvider storage={null} forcedMode={mode}><CreateWorkItemMenu onSelect={jest.fn()} /></ThemeProvider>)
  const [form, ...ai] = screen.getAllByRole('button')
  expect([form, ...ai].map(row => row.props.accessibilityLabel)).toEqual([
    'Форма', 'Создать/Ред. голосом', 'Из фотографии', 'Создать/Ред. свободным текстом',
  ])
  expect(within(form).queryByTestId('ai-badge', { includeHiddenElements: true })).toBeNull()
  for (const row of ai) {
    expect(row.props.accessibilityHint).toBe('Использует искусственный интеллект')
    expect(within(row).getByText('ИИ', { includeHiddenElements: true })).toBeTruthy()
  }
})
it.each(['заказ', 'мероприятие'])('фото доступно по тарифу и при наличии сети, терминология %s', entity => {
  mockEntity = entity; mockAllow = true; mockOnline = true
  const select = jest.fn(), screen = render(<CreateWorkItemMenu onSelect={select} />)
  expect(screen.getByRole('header', { name: `Создать / редактировать ${entity}` })).toBeTruthy()
  fireEvent.press(screen.getByText('Из фотографии')); expect(select).toHaveBeenCalledWith('photo')
  select.mockClear(); mockOnline = false; screen.rerender(<CreateWorkItemMenu onSelect={select} />)
  fireEvent.press(screen.getByText('Из фотографии')); expect(select).not.toHaveBeenCalled()
  mockAllow = false
  screen.rerender(<CreateWorkItemMenu onSelect={select} />)
  expect(screen.getAllByRole('button').map(row => row.props.accessibilityLabel)).toEqual(['Форма'])
})
