import React from 'react'
import { fireEvent, render } from '@testing-library/react-native'
import DepositScreen from '../../../app/events/deposit/[id]'
import { receiveDeposit } from './receiveDeposit'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import type { Event, Transaction } from '../../shared/domain/types'

const mockEvent: Event = { _id: 'job', status: 'active', eventType: 'Встреча', depositExpectedAmount: 1500 }
const mockTransactions: Transaction[] = []

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('expo-router', () => ({ router: { replace: jest.fn() }, useLocalSearchParams: () => ({ id: 'job' }) }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View, useSafeAreaInsets: () => ({ top: 24, bottom: 16, left: 0, right: 0 }) }))
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: jest.fn() }) }))
jest.mock('../../shared/hooks/useCachedEntities', () => ({ useCachedEntities: (kind: string) => ({
  data: kind === 'events' ? [mockEvent] : mockTransactions,
}) }))
jest.mock('../../shared/hooks/useWorkItemTerminology', () => ({ useWorkItemTerminology: () => ({ labelCapitalized: 'Заказ' }) }))
jest.mock('./receiveDeposit', () => ({ receiveDeposit: jest.fn(async () => {}) }))

beforeEach(() => {
  jest.mocked(receiveDeposit).mockClear()
  mockEvent.status = 'active'
  mockEvent.eventDate = null
  mockTransactions.length = 0
})

it('показывает связанный заказ, сохраняет способ и подтверждает получение после ответа', async () => {
  const screen = render(<ThemeProvider storage={null} forcedMode="dark"><DepositScreen /></ThemeProvider>)
  expect(screen.getByText('Заказ · Без даты')).toBeTruthy()
  expect(screen.getByText('Встреча')).toBeTruthy()
  expect(screen.getByDisplayValue('1500')).toBeTruthy()
  expect(screen.queryByText('Задаток получен')).toBeNull()
  fireEvent.press(screen.getByText('Наличные'))
  fireEvent.press(screen.getByText('Подтвердить получение'))
  expect(receiveDeposit).toHaveBeenCalledWith('job', { amount: 1500, paymentMethod: 'cash' })
  expect(await screen.findByText('Задаток получен')).toBeTruthy()
})

it('заявку без даты нельзя отправить на подтверждение', () => {
  mockEvent.status = 'draft'
  const screen = render(<ThemeProvider storage={null} forcedMode="light"><DepositScreen /></ThemeProvider>)
  expect(screen.getByText('Сначала укажите дату работы в редакторе заявки.')).toBeTruthy()
  const submit = screen.getByRole('button', { name: 'Подтвердить получение' })
  expect(submit).toBeDisabled()
  fireEvent.press(submit)
  expect(receiveDeposit).not.toHaveBeenCalled()
})

it('после сбоя подтверждает заявку с записанным задатком и повторяет те же сумму и способ', async () => {
  mockEvent.status = 'draft'
  mockEvent.eventDate = '2026-12-24T11:00:00+07:00'
  const payment = { amount: 1250.25, paymentMethod: 'cash' as const }
  mockTransactions.push(
    { _id: 'plan', eventId: 'job', type: 'income', amount: 1500, category: 'deposit', paymentMethod: 'obligation' },
    { _id: 'paid', eventId: 'job', type: 'income', category: 'deposit', ...payment },
  )
  jest.mocked(receiveDeposit).mockRejectedValueOnce(new Error('Связь потеряна'))
  const screen = render(<ThemeProvider storage={null} forcedMode="dark"><DepositScreen /></ThemeProvider>)
  expect(screen.getByRole('radio', { name: 'Наличные', checked: true })).toBeTruthy()
  fireEvent.press(screen.getByText('Подтвердить получение'))
  expect(await screen.findByText('Связь потеряна')).toBeTruthy()
  expect(screen.getByRole('radio', { name: 'Перевод' })).toBeDisabled()
  fireEvent.press(screen.getByText('Повторить ту же попытку'))
  expect(await screen.findByText('Задаток получен')).toBeTruthy()
  expect(jest.mocked(receiveDeposit).mock.calls).toEqual([['job', payment], ['job', payment]])
})
