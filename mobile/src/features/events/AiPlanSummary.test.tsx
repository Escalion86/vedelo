import React from 'react'
import { render } from '@testing-library/react-native'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import type { AiPlan } from './aiReview'
import { AiPlanSummary } from './AiPlanSummary'

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }))

function payment(type: string, amount: number, category: string, paymentMethod: string): AiPlan['steps'][number] {
  const fields = { type, amount, category, paymentMethod, date: '2026-12-18T12:20:00.000Z' }
  return {
    entity: 'transaction', operation: 'create', description: '',
    changes: Object.entries(fields).map(([field, after]) => ({ field, label: field, before: null, after })),
  }
}
const plan: AiPlan = {
  planId: 'plan', eventId: 'event', eventTitle: 'Юбилей', clientName: 'Анна', eventPatch: {}, clientPatch: null,
  steps: [payment('income', 20000, 'final_payment', 'transfer'), payment('expense', 4000, 'travel', 'cash')],
  transactionSummary: { count: 2, income: 20000, expense: 4000, net: 16000 },
  completed: [], expiresAt: '2026-12-19T13:00:00Z',
}
it.each(['light', 'dark'] as const)('показывает две операции, выбранную работу и итог по новым операциям (%s)', mode => {
  const screen = render(<ThemeProvider forcedMode={mode} storage={null}><AiPlanSummary plan={plan} /></ThemeProvider>)
  expect(screen.getByText('Юбилей · Анна')).toBeTruthy()
  expect(screen.getByText('Новых транзакций: 2')).toBeTruthy()
  expect(screen.getByText(/Доход \+20\s000 ₽/)).toBeTruthy()
  expect(screen.getByText(/Расход −4\s?000 ₽/)).toBeTruthy()
  expect(screen.getByText(/Остаток оплаты · Перевод/)).toBeTruthy()
  expect(screen.getByText(/Дорога · Наличные/)).toBeTruthy()
  expect(screen.getByText(/Итог новых операций без обязательств: \+16\s000 ₽/)).toBeTruthy()
})
it('показывает частичное сохранение и не прибавляет обещанную сумму к фактическому итогу', () => {
  const screen = render(<AiPlanSummary started plan={{
    ...plan, completed: [0], steps: [...plan.steps, payment('income', 9000, 'deposit', 'obligation')],
    transactionSummary: { count: 3, income: 20000, expense: 4000, net: 16000 },
  }} />)
  expect(screen.getByText('Подтверждено транзакций: 1 из 3')).toBeTruthy()
  expect(screen.getByText(/Доход \+20\s000 ₽ · выполнено/)).toBeTruthy()
  expect(screen.getByText(/Задаток · Обязательство/)).toBeTruthy()
  expect(screen.getByText(/Итог новых операций без обязательств: \+16\s000 ₽/)).toBeTruthy()
})
it('показывает вид личной записи, её статус и способы связи понятными подписями', () => {
  const screen = render(<AiPlanSummary assistant plan={{
    actionPlan: true, planId: 'plan', title: 'Проверка', completed: [],
    steps: [
      { entity: 'personalItem', kind: 'task', operation: 'update', description: 'Позвонить', changes: [
        { field: 'status', label: 'Статус', before: 'open', after: 'completed' },
      ] },
      { entity: 'client', operation: 'update', description: 'Анна', changes: [
        { field: 'preferredContactChannel', label: 'Канал связи', before: 'phone', after: 'telegram' },
      ] },
      { entity: 'client', operation: 'update', description: 'Светлана', changes: [
        { field: 'preferredContactChannel', label: 'Канал связи', before: 'whatsapp', after: 'other' },
      ] },
    ],
  }} />)
  expect(screen.getByText(/Личная задача · изменение/)).toBeTruthy()
  expect(screen.getByText('Статус: Открыто → Выполнено')).toBeTruthy()
  expect(screen.getByText('Канал связи: Телефон → Telegram')).toBeTruthy()
  expect(screen.getByText('Канал связи: WhatsApp → Другое')).toBeTruthy()
})
