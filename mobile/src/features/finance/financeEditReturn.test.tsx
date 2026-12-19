import React from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { Alert } from 'react-native'
import TransactionEditScreen from '../../../app/finance/edit/[id]'
import { prepareAiRecordRoute } from '../events/aiRecordDraft'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'

let mockParams: Record<string, unknown>
const mockReplace = jest.fn()
const mockBack = jest.fn()
const mockSave = jest.fn()
const mockDelete = jest.fn()
const mockInvalidate = jest.fn(async () => undefined)
const mockDispatch = jest.fn()
const mockGet = jest.fn()
const mockOperation = jest.fn()
const mockPendingRows = jest.fn()
const mockSync = jest.fn()
const mockRead = jest.fn()
const mockPut = jest.fn()
const mockPublish = jest.fn()
let mockEpoch = 0
let mockTerms = 'orders'
let mockSupportsDetails = false
let mockSyncListener: ((state: { status: string }) => void) | null = null
let mockClients: any[] = []
let mockEvents: any[] = []
let mockTransactions: any[] = []
let mockPrevented = false
let mockOnRemove: (event: any) => void

jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
jest.mock('expo-router', () => ({
  router: { replace: (path: unknown) => mockReplace(path), back: () => mockBack() },
  useLocalSearchParams: () => mockParams,
  useNavigation: () => ({ dispatch: mockDispatch }),
}))
jest.mock('@react-navigation/native', () => ({ usePreventRemove: (prevent: boolean, handler: (event: any) => void) => { mockPrevented = prevent; mockOnRemove = handler } }))
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }))
jest.mock('expo-crypto', () => ({ randomUUID: () => 'operation' }))
jest.mock('../../shared/api/client', () => ({ api: {
  get: (...args: unknown[]) => mockRead(...args), put: (...args: unknown[]) => mockPut(...args),
} }))
jest.mock('../../shared/auth/tokenStore', () => ({ getAuthSessionEpoch: () => mockEpoch }))
jest.mock('../../shared/storage/database', () => ({ getDatabase: async () => ({ getAllAsync: mockPendingRows }) }))
jest.mock('../../shared/storage/outbox', () => ({ getOutboxOperation: (...args: unknown[]) => mockOperation(...args) }))
jest.mock('../../shared/sync/syncEngine', () => ({ runSync: () => mockSync() }))
jest.mock('../../shared/sync/syncState', () => ({
  subscribeSyncRunState: (listener: typeof mockSyncListener) => {
    mockSyncListener = listener
    return () => { mockSyncListener = null }
  },
}))
jest.mock('../../shared/storage/cache', () => ({
  listCachedEntities: async (kind: string) => kind === 'events' ? mockEvents : kind === 'transactions' ? mockTransactions : mockClients,
  getCachedEntity: (...args: unknown[]) => mockGet(...args),
  publishEntityReadback: (...args: unknown[]) => mockPublish(...args),
}))
jest.mock('../../shared/storage/mutations', () => ({ saveLocalEntity: (...args: unknown[]) => mockSave(...args), deleteLocalEntity: (...args: unknown[]) => mockDelete(...args) }))
jest.mock('../../shared/hooks/useWorkItemTerminology', () => ({ useWorkItemTerminology: () =>
  require('../../shared/domain/workItemTerminology').resolveMobileWorkItemTerminology({ custom: { primaryEntityTerminology: mockTerms } }) }))
jest.mock('../../shared/hooks/useTransactionParticipants', () => ({ useTransactionParticipants: () => mockSupportsDetails }))

const renderScreen = () => render(
  <ThemeProvider storage={null} forcedMode="light">
    <TransactionEditScreen />
  </ThemeProvider>
)

beforeEach(() => {
  jest.clearAllMocks()
  mockTerms = 'orders'
  mockSupportsDetails = false
  mockEpoch = 0
  mockOperation.mockResolvedValue({ entityType: 'transactions', status: 'pending', entityId: 'local-operation' })
  mockSync.mockResolvedValue({})
  mockPendingRows.mockResolvedValue([])
  mockPublish.mockResolvedValue({})
  mockParams = { id: 'new', eventId: 'local-event', returnTo: 'event' }
  mockSave.mockResolvedValue({ _id: 'local-transaction' })
  mockGet.mockResolvedValue(null)
  mockTransactions = []
  mockClients = [{ _id: 'local-client', firstName: 'Анна' }]
  mockEvents = [{ _id: 'local-event', status: 'active', clientId: 'local-client', eventType: 'Съёмка' }]
})

it('из помощника заполняет расход без привязки и ждёт ручной проверки', async () => {
  const date = '2026-12-18T12:20:00.000Z'
  mockParams = prepareAiRecordRoute({ entity: 'transaction', fields: {
    type: 'expense', amount: 4000, category: 'travel', paymentMethod: 'cash', comment: 'Транспорт', date, eventId: 'foreign',
  } }).params
  const screen = renderScreen()
  await screen.findByTestId('transaction-amount')
  expect(screen.getByTestId('transaction-comment').props.value).toBe('Транспорт')
  expect(mockSave).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '4500')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0].values).toMatchObject({
    amount: 4500, type: 'expense', paymentMethod: 'cash', category: 'travel', date, eventId: null, clientId: null,
  })
})

it('не позволяет открыть транзакцию после смены сессии', () => {
  mockParams = prepareAiRecordRoute({ entity: 'transaction', fields: {
    type: 'expense', amount: 4000, category: 'travel', paymentMethod: 'cash', date: '2026-12-18T12:20:00.000Z',
  } }).params
  mockEpoch++
  const screen = renderScreen()
  expect(screen.getByText(/Черновик недоступен/)).toBeTruthy()
  expect(screen.queryByTestId('save-transaction')).toBeNull()
  screen.unmount()
})

it('расход из меню создания и поиск активных работ с группировкой по дате', async () => {
  mockParams = { id: 'new', initialType: 'expense' }
  mockEvents.push({ _id: 'later', status: 'active', eventType: 'Концерт', eventDate: '2099-12-01T10:00:00Z' },
    { _id: 'past', status: 'active', eventType: 'Мастер-класс', eventDate: '2020-12-01T10:00:00Z' },
    { _id: 'closed', status: 'closed', eventType: 'Закрытый заказ' })
  const screen = render(<TransactionEditScreen />)
  await waitFor(() => expect(screen.getByTestId('transaction-event')).toBeTruthy())
  expect(screen.getByText('Возврат клиенту')).toBeTruthy()
  fireEvent.press(screen.getByTestId('transaction-event'))
  for (const title of ['Ближайшие', 'Прошедшие', 'Без даты']) expect(screen.getByRole('header', { name: title })).toBeTruthy()
  expect(screen.queryByText('Закрытый заказ')).toBeNull()
  fireEvent.changeText(screen.getByTestId('transaction-event-search'), 'мастер')
  expect(screen.queryByText('Концерт')).toBeNull()
  fireEvent.press(screen.getByText('Мастер-класс'))
  expect(screen.getByText('Мастер-класс')).toBeTruthy()
})

it.each(['light', 'dark'] as const)('общий платёж с недоступными связями открывается только для чтения в теме %s', async mode => {
  mockParams = { id: 'shared' }
  mockGet.mockResolvedValue({ _id: 'shared', type: 'income', clientId: 'local-client', category: 'other', amount: 100, allocations: [
    { eventId: 'local-event', amount: 20.25, category: 'deposit' }, { eventId: 'missing', amount: 79.75, category: 'final_payment' },
  ] })
  const screen = render(<ThemeProvider storage={null} forcedMode={mode}><TransactionEditScreen /></ThemeProvider>)
  await waitFor(() => expect(screen.getByText('Распределение платежа')).toBeTruthy())
  for (const label of ['+100 ₽', 'Съёмка', 'Задаток · 20,25 ₽', 'Остаток оплаты · 79,75 ₽', 'Связанная запись недоступна']) {
    expect(screen.getByText(label)).toBeTruthy()
  }
  expect(screen.getByText(/Клиент недоступен/)).toBeTruthy()
  expect(screen.queryByTestId('save-transaction')).toBeNull()
  expect(screen.queryByText('Удалить транзакцию')).toBeNull()
  expect(mockSave).not.toHaveBeenCalled()
})

const setupPayment = (edit = false) => {
  const payment = {
    _id: 'payment', clientId: 'client', syncVersion: 4, type: 'income', amount: 30000.05, category: 'other',
    eventId: null, paymentMethod: 'transfer', date: new Date().toISOString(),
    allocations: [
      { eventId: 'first', category: 'final_payment', amount: 25000 },
      { eventId: 'second', category: 'deposit', amount: 5000.05 },
    ],
  }
  const base = { status: 'active', clientId: 'client', contractSum: 30000 }
  mockEvents = [
    { ...base, _id: 'first', eventType: 'Корпоратив' },
    { ...base, _id: 'second', eventType: 'Презентация', waitDeposit: true, depositExpectedAmount: 5000 },
    { ...base, _id: 'third', eventType: 'Обед', contractSum: 10000 },
    { ...base, _id: 'foreign', clientId: 'someone' },
    { ...base, _id: 'closed', status: 'closed' },
    { ...base, _id: 'draft', status: 'draft' },
    { ...base, _id: 'pending', syncStatus: 'pending' },
    { ...base, _id: 'local-event' },
  ]
  mockClients = [{ _id: 'client', firstName: 'Анна' }]
  mockTransactions = [
    { _id: 'old', type: 'income', amount: 6000, allocations: [
      { eventId: 'first', category: 'deposit', amount: 5000 },
      { eventId: 'third', category: 'deposit', amount: 1000 },
    ] },
    { _id: 'promise', eventId: 'second', type: 'income', category: 'deposit', amount: 100, paymentMethod: 'obligation' },
    { _id: 'tips', eventId: 'first', type: 'income', category: 'tips', amount: 900 },
  ]
  if (edit) {
    mockParams = { id: payment._id, eventId: 'second' }
    mockGet.mockResolvedValue(payment)
    mockTransactions.push(payment)
  } else mockParams = { id: 'new', eventId: 'first', returnTo: 'event' }
  return payment
}

const setupParties = (supported = true) => {
  setupPayment()
  mockSupportsDetails = supported
  mockClients.push({ _id: 'extra', firstName: 'Ирина' })
  mockEvents[0].otherContacts = [{ clientId: 'client' }, { clientId: 'extra', comment: 'Организатор' }, { clientId: 'extra' }]
}

it.each(['light', 'dark'] as const)('участник платежа сохраняется отдельно от клиента, назначение отдельно от комментария, тема %s', async mode => {
  setupParties()
  const screen = render(<ThemeProvider storage={null} forcedMode={mode}><TransactionEditScreen /></ThemeProvider>)
  expect(await screen.findByText('Кто заплатил')).toBeTruthy()
  expect(screen.getAllByRole('radio')).toHaveLength(2)
  expect(screen.getByRole('radio', { name: /Анна/, checked: true })).toBeTruthy()
  fireEvent.press(screen.getByRole('radio', { name: 'Ирина, Организатор' }))
  fireEvent.press(screen.getByText('Расход'))
  expect(screen.getByText('Кому заплатили')).toBeTruthy()
  fireEvent.press(screen.getByText('Другое'))
  expect(screen.getByTestId('transaction-custom-purpose').props.maxLength).toBe(80)
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '500')
  fireEvent.changeText(screen.getByTestId('transaction-custom-purpose'), '  Аренда  ')
  fireEvent.changeText(screen.getByTestId('transaction-comment'), 'Зал')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0].values).toMatchObject({
    clientId: 'client', eventId: 'first', partyClientId: 'extra', type: 'expense', category: 'other', customPurpose: 'Аренда', comment: 'Зал',
  })
})

it('не отправляет неподдерживаемые поля и поясняет запись на основного клиента', async () => {
  setupParties(false)
  const screen = renderScreen()
  expect(await screen.findByText(/Операция запишется на основного клиента/)).toBeTruthy()
  expect(screen.queryByRole('radio')).toBeNull()
  fireEvent.press(screen.getByText('Другое'))
  expect(screen.queryByTestId('transaction-custom-purpose')).toBeNull()
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '50')
  fireEvent.changeText(screen.getByTestId('transaction-comment'), 'Доставка')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  const { values } = mockSave.mock.calls[0][0]
  expect(values).toMatchObject({ eventId: 'first', clientId: 'client', comment: 'Доставка' })
  expect(values).not.toHaveProperty('partyClientId')
  expect(values).not.toHaveProperty('customPurpose')
})

it.each(['event', 'contact', 'pending'])('нельзя указать несинхронизированного участника или работу (%s)', async kind => {
  setupParties()
  if (kind === 'event') mockParams.eventId = mockEvents[0]._id = 'local-first'
  if (kind === 'contact') mockClients[1]._id = mockEvents[0].otherContacts[1].clientId = 'local-extra'
  if (kind === 'pending') mockClients[1].syncStatus = 'pending'
  const screen = renderScreen()
  expect(await screen.findByText(/сначала синхронизируйте заказ и клиентов/)).toBeTruthy()
  expect(screen.getByRole('radio', { name: /Ирина/ })).toBeDisabled()
  expect(screen.getByRole('radio', { name: /Анна/ })).toBeEnabled()
})

const setupHistorical = (supported = true) => {
  setupParties(supported)
  mockParams = { id: 'existing' }
  mockGet.mockResolvedValue({
    _id: 'existing', type: 'income', amount: 100, eventId: 'first', clientId: 'client', date: new Date().toISOString(),
    category: 'other', customPurpose: 'Аренда', partyClientId: 'archived',
  })
}

it('сохраняет удалённого из контактов участника при редактировании комментария', async () => {
  setupHistorical()
  const screen = renderScreen()
  expect(await screen.findByRole('radio', { name: /Ранее указан в операции/, checked: true })).toBeTruthy()
  fireEvent.changeText(screen.getByTestId('transaction-comment'), 'Дополнение')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0].values).toMatchObject({ partyClientId: 'archived', customPurpose: 'Аренда', comment: 'Дополнение' })
})

it('показывает сохранённые значения без подтверждённой поддержки и блокирует перезапись', async () => {
  setupHistorical(false)
  const screen = renderScreen()
  expect(await screen.findByText(/Чтобы не потерять данные/)).toBeTruthy()
  expect(screen.getByText(/Кто заплатил · Сохранённый контакт/)).toBeTruthy()
  expect(screen.getByTestId('transaction-custom-purpose').props.value).toBe('Аренда')
  expect(screen.getByTestId('save-transaction')).toBeDisabled()
  expect(mockSave).not.toHaveBeenCalled()
})

it('перед сбросом участника при смене работы просит подтверждение и явно очищает поля', async () => {
  setupHistorical()
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('transaction-event'))
  fireEvent.press(screen.getByTestId('transaction-event-option-second'))
  fireEvent.press(screen.getByText('Задаток'))
  expect(screen.getByTestId('save-transaction')).toBeDisabled()
  fireEvent.press(screen.getByRole('checkbox'))
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0].values).toMatchObject({ eventId: 'second', clientId: 'client', partyClientId: null, customPurpose: '' })
})

it('при распределении подтверждает удаление сохранённых данных и отправляет явный сброс', async () => {
  setupHistorical()
  const screen = renderScreen()
  fireEvent.press(await screen.findByText('Распределить по нескольким заказам'))
  expect(screen.queryByRole('radio')).toBeNull()
  expect(screen.queryByTestId('transaction-custom-purpose')).toBeNull()
  expect(screen.getByText(/назначение «Аренда» будет удалено/)).toBeTruthy()
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '30000')
  fireEvent.press(screen.getByTestId('allocation-2-event'))
  fireEvent.press(screen.getByTestId('allocation-2-event-option-second'))
  expect(screen.getByTestId('save-transaction')).toBeDisabled()
  fireEvent.press(screen.getByRole('checkbox'))
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0].values).toMatchObject({ eventId: null, clientId: 'client', partyClientId: null, customPurpose: '' })
  expect(mockSave.mock.calls[0][0].values.allocations).toHaveLength(2)
})

it('операция с основным клиентом сохраняет прежний формат даже при поддержке новых полей', async () => {
  setupParties()
  const screen = renderScreen()
  fireEvent.press(await screen.findByRole('radio', { name: /Ирина/ }))
  fireEvent.press(screen.getByRole('radio', { name: /Анна/ }))
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '400')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  const { values } = mockSave.mock.calls[0][0]
  expect(values).not.toHaveProperty('partyClientId')
  expect(values).not.toHaveProperty('customPurpose')
})

it('своё назначение работает без заказа, проверка длины не удаляет черновик', async () => {
  mockSupportsDetails = true
  mockParams = { id: 'new', initialType: 'expense' }
  const screen = renderScreen()
  fireEvent.changeText(await screen.findByTestId('transaction-amount'), '1200')
  fireEvent.changeText(screen.getByTestId('transaction-custom-purpose'), 'Я'.repeat(81))
  fireEvent.press(screen.getByTestId('save-transaction'))
  expect(screen.getByText(/до 80 символов/)).toBeTruthy()
  expect(mockSave).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByTestId('transaction-custom-purpose'), 'Я'.repeat(80))
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0].values).toMatchObject({ eventId: null, clientId: null, customPurpose: 'Я'.repeat(80) })
  expect(mockSave.mock.calls[0][0].values).not.toHaveProperty('partyClientId')
})

const setupClosing = (edit = true) => {
  const payment = setupPayment(edit)
  mockEvents[0].syncVersion = 2
  mockEvents[1].syncVersion = 3
  mockEvents[1].contractSum = 5000.05
  mockTransactions = mockTransactions.filter(item => item._id !== 'promise')
  const candidates = [
    { _id: 'first', title: 'Первый зал', syncVersion: 2, eventDate: '2024-01-21T12:00:00Z' },
    { _id: 'second', title: 'Второй зал', syncVersion: 3, eventDate: '2024-01-22T12:00:00Z' },
  ]
  const receipt = { entityId: edit ? 'payment' : 'local-operation', entityType: 'transactions', status: 'synced' }
  const saved = { ...payment, syncVersion: edit ? 5 : 1 }
  mockGet.mockImplementation(async (kind, id) => kind === 'events' ? mockEvents.find(item => item._id === id)
    : mockSave.mock.calls.length && (id === 'payment' || id === receipt.entityId) ? saved : payment)
  mockOperation.mockResolvedValue(receipt)
  mockRead.mockResolvedValue({ data: candidates })
  mockPut.mockImplementation(async (path: string) => ({ data: { _id: path.split('/').pop(), status: 'closed' } }))
  return { candidates, receipt, saved }
}

it.each(['light', 'dark'] as const)('после нового платежа с подтверждением предлагает закрытие ровно один раз, тема %s', async mode => {
  const { receipt } = setupClosing(false)
  mockOperation.mockResolvedValueOnce({ ...receipt, status: 'pending' })
  mockTerms = 'events'
  const screen = render(<ThemeProvider storage={null} forcedMode={mode}><TransactionEditScreen /></ThemeProvider>)
  fireEvent.press(await screen.findByText('Распределить по нескольким мероприятиям'))
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '30000,05')
  fireEvent.press(screen.getByTestId('allocation-2-event'))
  fireEvent.press(screen.getByTestId('allocation-2-event-option-second'))
  fireEvent.changeText(screen.getByTestId('allocation-2-amount'), '5000,05')
  fireEvent.press(screen.getByTestId('save-transaction'))
  expect(await screen.findByText('Можно закрыть 2 из 2')).toBeTruthy()
  expect(screen.getByText('Первый зал')).toBeTruthy()
  expect(screen.getByText('Второй зал')).toBeTruthy()
  expect(screen.getByText(/2024.*Текущее/)).toBeTruthy()
  expect(mockSave.mock.calls[0][0].operationId).toBe('operation')
  expect(mockOperation).toHaveBeenCalledWith('operation')
  expect(mockSync).toHaveBeenCalledTimes(1)
  expect(mockRead).toHaveBeenCalledWith('/mobile/v1/transactions/payment/close-candidates?syncVersion=1', expect.anything())
  expect(mockPut).not.toHaveBeenCalled()
  expect(screen.queryByTestId('save-transaction')).toBeNull()
  expect(screen.getByText('Закрыть все')).toBeTruthy()
  expect(screen.getByText('Только текущее')).toBeTruthy()
  fireEvent.press(screen.getByText(mode === 'light' ? 'Только текущее' : 'Не закрывать'))
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1))
  expect(mockPut).toHaveBeenCalledTimes(mode === 'light' ? 1 : 0)
  if (mode === 'light') expect(mockPut).toHaveBeenCalledWith('/mobile/v1/events/first', {
    status: 'closed', afterPayment: { paymentId: 'payment', paymentSyncVersion: 1, eventSyncVersion: 2 },
  }, expect.anything())
  expect(mockSave).toHaveBeenCalledTimes(1)
})

it('после правки показывает только подходящие записи, в том числе из раздела финансов без текущего заказа', async () => {
  const { saved, candidates } = setupClosing()
  mockParams = { id: 'payment' }
  const extra = { eventId: 'third', amount: 100, category: 'deposit' }
  saved.allocations.push(extra)
  saved.amount += 100
  mockTransactions.find(item => item._id === 'payment').amount += 100
  mockRead.mockResolvedValue({ data: [...candidates, { ...candidates[1], _id: 'foreign', title: 'Чужой зал' }] })
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  expect(await screen.findByText('Можно закрыть 2 из 3')).toBeTruthy()
  expect(screen.queryByText('Обед')).toBeNull()
  expect(screen.queryByText('Чужой зал')).toBeNull()
  expect(screen.queryByText('Только текущий заказ')).toBeNull()
  fireEvent.press(screen.getByText('Закрыть все доступные'))
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
  expect(mockPut.mock.calls.map(([url]) => url)).toEqual(['/mobile/v1/events/first', '/mobile/v1/events/second'])
  expect(mockPut.mock.calls[1][1].afterPayment).toEqual({ paymentId: 'payment', paymentSyncVersion: 5, eventSyncVersion: 3 })
  expect(mockPublish).toHaveBeenCalledTimes(2)
})

it.each(['queue', 'cache', 'draft', 'payment'])('отсекает локальные изменения до предложения (%s)', async kind => {
  setupClosing()
  if (kind === 'queue') mockPendingRows.mockResolvedValue([{ entity_type: 'events', entity_id: 'second' }])
  if (kind === 'draft') mockParams.eventDraft = '1'
  if (kind === 'payment') mockPendingRows.mockResolvedValue([{ entity_type: 'transactions', entity_id: 'other',
    payload: '{}', base_values: JSON.stringify({ allocations: [{ eventId: 'second' }] }) }])
  if (kind === 'cache') mockRead.mockImplementationOnce(async () => {
    mockEvents[1].syncStatus = 'pending'
    return { data: [{ _id: 'first', title: 'Первый зал', syncVersion: 2 }, { _id: 'second', title: 'Второй зал', syncVersion: 3 }] }
  })
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  expect(await screen.findByText('Можно закрыть 1 из 2')).toBeTruthy()
  expect(screen.queryByText('Второй зал')).toBeNull()
  expect(screen.queryByText('Только текущий заказ')).toBeNull()
  fireEvent.press(screen.getByText('Закрыть заказ'))
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
  expect(mockPut).toHaveBeenCalledTimes(1)
  expect(mockPut.mock.calls[0][0]).toBe('/mobile/v1/events/first')
})

it('при частичной ошибке повторяет только неподтверждённое закрытие', async () => {
  setupClosing()
  mockPut.mockResolvedValueOnce({ data: { _id: 'first', status: 'closed' } }).mockRejectedValueOnce(new Error('offline'))
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  fireEvent.press(await screen.findByText('Закрыть все'))
  expect(await screen.findByText('Закрыто — 1 из 2')).toBeTruthy()
  expect(screen.queryByText('Первый зал')).toBeNull()
  expect(screen.getByText('Второй зал')).toBeTruthy()
  expect(screen.queryByTestId('save-transaction')).toBeNull()
  expect(mockReplace).not.toHaveBeenCalled()
  fireEvent.press(screen.getByText('Повторить закрытие'))
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
  expect(mockPut.mock.calls.map(([url]) => url)).toEqual(['/mobile/v1/events/first', '/mobile/v1/events/second', '/mobile/v1/events/second'])
  expect(mockSave).toHaveBeenCalledTimes(1)
})

it('по текущему заказу сверяет потерянный ответ и не отправляет повторный PUT', async () => {
  const { candidates } = setupClosing()
  mockPut.mockRejectedValueOnce(new Error('offline'))
  mockRead.mockResolvedValueOnce({ data: candidates }).mockResolvedValueOnce({ data: { _id: 'second', status: 'closed' } })
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  fireEvent.press(await screen.findByText('Только текущий заказ'))
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
  expect(mockPut).toHaveBeenCalledTimes(1)
  expect(mockRead.mock.calls[1][0]).toBe('/mobile/v1/events/second')
  expect(mockPublish).toHaveBeenCalledTimes(1)
})

it('ожидает синхронизации вне сети и продолжает проверку без повторного платежа', async () => {
  const { receipt } = setupClosing()
  mockOperation.mockResolvedValue({ ...receipt, status: 'pending' })
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  expect(await screen.findByText(/Платёж сохранён на устройстве/)).toBeTruthy()
  expect(screen.getByText('Не закрывать')).toBeEnabled()
  expect(mockPrevented).toBeFalsy()
  expect(mockRead).not.toHaveBeenCalled()
  await act(async () => mockSyncListener?.({ status: 'attention' }))
  expect(mockSync).toHaveBeenCalledTimes(1)
  expect(mockRead).not.toHaveBeenCalled()
  mockOperation.mockResolvedValue(receipt)
  await act(async () => mockSyncListener?.({ status: 'success' }))
  expect(await screen.findByText('Закрыть все')).toBeTruthy()
  expect(mockSave).toHaveBeenCalledTimes(1)
  expect(mockPut).not.toHaveBeenCalled()
})

it('перед PUT повторно проверяет очередь и не берёт новые записи из кэша', async () => {
  setupClosing()
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  const current = await screen.findByText('Только текущий заказ')
  mockPendingRows.mockResolvedValue([{ entity_type: 'events', entity_id: 'second' }])
  fireEvent.press(current)
  expect(await screen.findByText('Закрыто — 0 из 1')).toBeTruthy()
  expect(screen.queryByText('Первый зал')).toBeNull()
  expect(mockPut).not.toHaveBeenCalled()
  fireEvent.press(screen.getByText('Готово'))
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
  expect(mockSave).toHaveBeenCalledTimes(1)
})

it('смена сессии во время закрытия не публикует старый ответ и останавливает остальные PUT', async () => {
  setupClosing()
  mockPut.mockImplementationOnce(async () => {
    mockEpoch++
    return { data: { _id: 'first', status: 'closed' } }
  })
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  fireEvent.press(await screen.findByText('Закрыть все'))
  expect(await screen.findByText(/Не удалось подтвердить это распределение/)).toBeTruthy()
  expect(mockPut).toHaveBeenCalledTimes(1)
  expect(mockPublish).not.toHaveBeenCalled()
})

it('не повторяет подтверждённое закрытие при ошибке обновления кэша', async () => {
  setupClosing()
  mockPublish.mockRejectedValueOnce(new Error('EVENT_HAS_LOCAL_CHANGES'))
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  fireEvent.press(await screen.findByText('Только текущий заказ'))
  expect(await screen.findByText(/не удалось обновить данные/)).toBeTruthy()
  expect(screen.queryByText('Повторить закрытие')).toBeNull()
  expect(mockPut).toHaveBeenCalledTimes(1)
})

it.each(['conflict', 'stale'])('не предлагает закрытия без подтверждения текущей версии (%s)', async state => {
  const { receipt, saved } = setupClosing()
  if (state === 'conflict') mockOperation.mockResolvedValue({ ...receipt, status: 'conflict' })
  else saved.syncVersion++
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  expect(await screen.findByText(/Не удалось подтвердить это распределение/)).toBeTruthy()
  expect(mockRead).not.toHaveBeenCalled()
  expect(mockPut).not.toHaveBeenCalled()
})

it('при ошибке проверки повторяет только чтение, пустой ответ завершает форму', async () => {
  setupClosing()
  mockRead.mockRejectedValueOnce(new Error('offline')).mockResolvedValue({ data: [] })
  const screen = renderScreen()
  fireEvent.press(await screen.findByTestId('save-transaction'))
  fireEvent.press(await screen.findByText('Повторить проверку'))
  await waitFor(() => expect(mockReplace).toHaveBeenCalledTimes(1))
  expect(mockSave).toHaveBeenCalledTimes(1)
  expect(mockPut).not.toHaveBeenCalled()
})

it.each(['light', 'dark'] as const)('создаёт общий платёж без дублей и обязательств, тема %s', async mode => {
  const payment = setupPayment()
  if (mode === 'dark') mockParams = { id: 'new' }
  const screen = render(<ThemeProvider storage={null} forcedMode={mode}><TransactionEditScreen /></ThemeProvider>)
  const press = (id: string) => fireEvent.press(screen.getByTestId(id))
  fireEvent.press(await screen.findByText('Распределить по нескольким заказам'))
  if (mode === 'dark') {
    press('transaction-client')
    press('transaction-client-option-client')
    press('allocation-1-event')
    press('allocation-1-event-option-first')
  } else expect(screen.getByTestId('allocation-1-event')).toBeDisabled()
  expect(screen.getByTestId('allocation-1-amount').props.value).toBe('25000')
  expect(screen.queryByText('Обязательство')).toBeNull()
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '30000,05')
  press('allocation-2-event')
  for (const id of ['first', 'foreign', 'closed', 'draft', 'pending', 'local-event'])
    expect(screen.queryByTestId('allocation-2-event-option-' + id)).toBeNull()
  press('allocation-2-event-option-second')
  expect(screen.getByTestId('allocation-2-amount').props.value).toBe('5000')
  expect(screen.getByText('Осталось распределить — 0,05 ₽')).toBeTruthy()
  expect(screen.getByTestId('save-transaction')).toBeDisabled()
  fireEvent.press(screen.getByText('Добавить заказ'))
  press('allocation-3-event')
  press('allocation-3-event-option-third')
  expect(screen.getByTestId('allocation-3-amount').props.value).toBe('9000')
  expect(screen.getByText(/Сверх суммы платежа/)).toBeTruthy()
  expect(screen.getByTestId('save-transaction')).toBeDisabled()
  press('allocation-3-remove')
  fireEvent.changeText(screen.getByTestId('allocation-2-amount'), '5000,05')
  expect(screen.getByText('Вся сумма распределена')).toBeTruthy()
  press('save-transaction')
  expect(await screen.findByText(/Платёж сохранён на устройстве/)).toBeTruthy()
  expect(mockSave).toHaveBeenCalledTimes(1)
  expect(mockSave.mock.calls[0][0].values).toMatchObject({
    amount: 30000.05, type: 'income', category: 'other', eventId: null,
    clientId: 'client', paymentMethod: 'transfer', allocations: payment.allocations,
  })
})

it('редактирует платёж с исходной версией и исключает его из подсказок', async () => {
  const payment = setupPayment(true)
  const screen = renderScreen()
  const picker = await screen.findByTestId('allocation-1-event')
  for (const id of ['third', 'first']) {
    fireEvent.press(picker)
    fireEvent.press(screen.getByTestId('allocation-1-event-option-' + id))
  }
  expect(screen.getByTestId('allocation-1-amount').props.value).toBe('25000')
  fireEvent.press(screen.getByTestId('allocation-1-deposit'))
  fireEvent.changeText(screen.getByTestId('allocation-1-amount'), '24000')
  fireEvent.changeText(screen.getByTestId('allocation-2-amount'), '6000.05')
  fireEvent.press(screen.getByTestId('save-transaction'))
  expect(await screen.findByText(/Платёж сохранён на устройстве/)).toBeTruthy()
  expect(mockSave).toHaveBeenCalledTimes(1)
  expect(mockSave.mock.calls[0][0]).toMatchObject({
    baseSnapshot: payment, entityId: payment._id,
    values: { eventId: null, allocations: [
      { eventId: 'first', category: 'deposit', amount: 24000 },
      { eventId: 'second', category: 'deposit', amount: 6000.05 },
    ] },
  })
})

it('разрешает заменить отменённую работу и явно вернуть всю сумму на одну', async () => {
  const payment = setupPayment(true)
  mockEvents[0].status = 'canceled'
  const screen = renderScreen()
  expect(await screen.findByText(/Выберите другой вариант/)).toBeTruthy()
  expect(screen.getByTestId('save-transaction')).toBeDisabled()
  fireEvent.press(screen.getByText('Вся сумма по одному заказу'))
  fireEvent.press(screen.getByTestId('allocation-1-event'))
  fireEvent.press(screen.getByTestId('allocation-1-event-option-second'))
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0]).toMatchObject({
    baseSnapshot: payment, values: { eventId: 'second', amount: 30000.05, category: 'deposit', allocations: [] },
  })
})

it('удаляет только весь платёж с явным подтверждением и снимком', async () => {
  const payment = setupPayment(true)
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined)
  const screen = renderScreen()
  fireEvent.press(await screen.findByText('Удалить весь платёж'))
  expect(mockDelete).not.toHaveBeenCalled()
  expect(alert.mock.calls[0][1]).toContain('все его части (2)')
  await act(async () => alert.mock.calls[0][2]?.find(button => button.style === 'destructive')?.onPress?.())
  expect(mockDelete).toHaveBeenCalledWith('transactions', 'payment', payment)
  alert.mockRestore()
})

it.each(['closed', 'pending'])('запрещает правки и удаление общего платежа при %s', async state => {
  const payment = setupPayment(true)
  if (state === 'closed') mockEvents[1].status = 'closed'
  else mockGet.mockResolvedValue({ ...payment, syncStatus: 'pending' })
  const screen = renderScreen()
  expect(await screen.findByText(/закрыта|завершите синхронизацию/)).toBeTruthy()
  expect(screen.queryByTestId('save-transaction')).toBeNull()
  expect(screen.queryByText('Удалить весь платёж')).toBeNull()
})
it('Q: транзакция из редактора работы возвращается в работу, а не в список', async () => {
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-amount')).toBeTruthy())
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '5000')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0]).toMatchObject({ entityType: 'transactions', values: { amount: 5000, eventId: 'local-event' } })
  await waitFor(() => expect(mockBack).toHaveBeenCalledTimes(1))
  expect(mockReplace).not.toHaveBeenCalled()
})

it('U: категории зависят от типа; кнопка налога считает 6% договорённости', async () => {
  mockEvents[0].contractSum = 15000
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-amount')).toBeTruthy())
  expect(screen.queryByText('Налоги')).toBeNull()
  fireEvent.press(screen.getByText('Расход'))
  fireEvent.press(screen.getByText('Налоги'))
  fireEvent.press(screen.getByText('6% от договорённости'))
  expect(screen.getByTestId('transaction-amount').props.value).toBe('900')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  expect(mockSave.mock.calls[0][0].values).toMatchObject({ amount: 900, type: 'expense', category: 'taxes' })
})

it('Q: обычное сохранение транзакции по-прежнему открывает список транзакций', async () => {
  mockParams = { id: 'new', eventId: 'local-event' }
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-amount')).toBeTruthy())
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '5000')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockReplace).toHaveBeenCalledWith('/(tabs)/finance'))
  expect(mockBack).not.toHaveBeenCalled()
})

it('U: отсутствующая транзакция не превращается в пустую форму', async () => {
  mockParams = { id: 'missing' }
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByText('Транзакция не найдена в локальных данных')).toBeTruthy())
  expect(screen.queryByTestId('save-transaction')).toBeNull()
})
it('U: исходный timestamp сохранён при правке только комментария, aliases нормализованы', async () => {
  const date = '2026-10-03T05:20:33.123Z'
  mockParams = { id: 'saved' }
  mockGet.mockResolvedValue({ _id: 'saved', type: 'income', amount: 100, category: 'advance', paymentMethod: 'cash', date })
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-comment')).toBeTruthy())
  fireEvent.changeText(screen.getByTestId('transaction-comment'), 'Заметка')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ values: expect.objectContaining({ date, category: 'deposit', comment: 'Заметка' }) })))
})
it('U: обязательство требует фактического времени, в том числе при оплате в тот же день', async () => {
  mockParams = { id: 'saved' }
  mockGet.mockResolvedValue({ _id: 'saved', type: 'income', amount: 100, paymentMethod: 'obligation', date: new Date(2026, 9, 3, 12, 0).toISOString() })
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-amount')).toBeTruthy())
  fireEvent.press(screen.getByRole('button', { name: 'Наличные' }))
  fireEvent.press(screen.getByTestId('save-transaction'))
  expect(screen.getByText('После исполнения обязательства укажите фактическую дату и время оплаты')).toBeTruthy()
  expect(mockSave).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByLabelText('Время'), '12:01')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ values: expect.objectContaining({ paymentMethod: 'cash', date: new Date(2026, 9, 3, 12, 1).toISOString() }) })))
})
it('U: неизвестная связь и закрытая исходная работа не обходятся прямым route', async () => {
  mockParams = { id: 'new', eventId: 'missing' }
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-amount')).toBeTruthy())
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '100')
  fireEvent.press(screen.getByTestId('save-transaction'))
  expect(screen.getByText('Транзакции можно изменять только у активного заказа')).toBeTruthy()
  expect(mockSave).not.toHaveBeenCalled()
  screen.unmount()
  mockParams = { id: 'closed-t' }
  mockGet.mockResolvedValue({ _id: 'closed-t', eventId: 'local-event', type: 'income', amount: 100, date: '2026-10-03' })
  mockEvents[0].status = 'closed'
  const locked = renderScreen()
  await waitFor(() => expect(locked.getByText('Редактирование недоступно: связанная работа не активна или отсутствует.')).toBeTruthy())
  fireEvent.press(locked.getByLabelText('Очистить: Заказ'))
  fireEvent.press(locked.getByTestId('save-transaction'))
  expect(mockSave).not.toHaveBeenCalled()
})
it('U: ошибка save сохраняет черновик и не отправляет второй запрос', async () => {
  let rejectSave!: (reason: Error) => void
  mockSave.mockImplementationOnce(() => new Promise((_, reject) => { rejectSave = reject }))
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-amount')).toBeTruthy())
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '100,50')
  fireEvent.changeText(screen.getByTestId('transaction-comment'), 'Не потерять')
  fireEvent.press(screen.getByTestId('save-transaction')); fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1))
  await act(async () => rejectSave(new Error('Ошибка очереди')))
  expect(screen.getByTestId('transaction-amount').props.value).toBe('100,50')
  expect(screen.getByTestId('transaction-comment').props.value).toBe('Не потерять')
  expect(screen.getByText('Ошибка очереди')).toBeTruthy()
})
it('U: смена клиента очищает несовместимую работу, local client/event допустимы', async () => {
  mockClients.push({ _id: 'local-b', firstName: 'Борис' })
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-client')).toBeTruthy())
  fireEvent.press(screen.getByTestId('transaction-client'))
  fireEvent.press(screen.getByTestId('transaction-client-option-local-b'))
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '100')
  fireEvent.press(screen.getByTestId('save-transaction'))
  await waitFor(() => expect(mockSave).toHaveBeenCalledWith(expect.objectContaining({ values: expect.objectContaining({ clientId: 'local-b', eventId: null }) })))
})
it('U: невалидные дата/время блокируют запись; выход требует подтверждения', async () => {
  const alert = jest.spyOn(Alert, 'alert')
  const screen = renderScreen()
  await waitFor(() => expect(screen.getByTestId('transaction-amount')).toBeTruthy())
  fireEvent.changeText(screen.getByTestId('transaction-amount'), '100')
  fireEvent.changeText(screen.getByLabelText('Дата'), '2026-02-30')
  fireEvent.changeText(screen.getByLabelText('Время'), '25:00')
  fireEvent.press(screen.getByTestId('save-transaction'))
  expect(screen.getByText('Введите существующую дату ГГГГ-ММ-ДД и время ЧЧ:ММ')).toBeTruthy()
  expect(mockSave).not.toHaveBeenCalled()
  expect(mockPrevented).toBe(true)
  act(() => mockOnRemove({ data: { action: { type: 'GO_BACK' } } }))
  expect(mockDispatch).not.toHaveBeenCalled()
  act(() => alert.mock.calls[0][2]?.find((button) => button.style === 'destructive')?.onPress?.())
  expect(mockDispatch).toHaveBeenCalledWith({ type: 'GO_BACK' })
  alert.mockRestore()
})

