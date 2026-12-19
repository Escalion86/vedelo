import React from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { Share, StyleSheet } from 'react-native'
import * as Clipboard from 'expo-clipboard'
import { StatisticsSection } from './StatisticsSection'
import { ReferralsSection } from '../referrals/ReferralsSection'
import { shareStatisticsCsv } from './exportCsv'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { darkPalette, lightPalette } from '../../shared/ui/theme'
const mockGet = jest.fn(); const mockPush = jest.fn()
let mockFocus = true; let mockUser = { _id: 'a'.repeat(24), tenantId: 'tenant-a', role: 'dev' }
jest.mock('expo-router', () => ({ router: { push: (...args: any[]) => mockPush(...args) }, useFocusEffect: (fn: any) => require('react').useEffect(() => mockFocus ? fn() : undefined, [fn, mockFocus]) }))
jest.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ user: mockUser }) }))
jest.mock('../../shared/api/client', () => ({ api: { get: (...args: any[]) => mockGet(...args) } }))
jest.mock('../../shared/config/env', () => ({ env: { apiBaseUrl: 'https://current.example/api' } }))
jest.mock('../../shared/hooks/useWorkItemTerminology', () => ({ useWorkItemTerminology: () => ({ mode: 'orders', label: 'заказ', labelCapitalized: 'Заказ', plural: 'заказы', pluralCapitalized: 'Заказы' }) }))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }))
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context'),
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}))
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }))
jest.mock('./exportCsv', () => ({ shareStatisticsCsv: jest.fn() }))
const draw = (kind: 'statistics' | 'referrals' = 'statistics', mode: 'light' | 'dark' = 'light') => <ThemeProvider forcedMode={mode} storage={null}>{kind === 'statistics' ? <StatisticsSection /> : <ReferralsSection />}</ThemeProvider>
function deferred() { let resolve!: (value: any) => void; let reject!: (value: any) => void; const promise = new Promise<any>((yes, no) => { resolve = yes; reject = no }); return { promise, resolve, reject } }
const statistics = (path: string, amount = 123) => { const query = new URL(`https://local.example${path}`).searchParams; return { success: true, data: { events: [], clients: [], transactions: amount ? [{ _id: 'tx-1', clientId: null, eventId: null, amount, type: 'income', paymentMethod: 'cash', category: '', date: null, comment: 'Кириллица; "внутри"\nновая строка' }] : [], filters: { year: query.has('year') ? Number(query.get('year')) : null, town: query.get('town') || '', status: query.get('status') || 'all' } } } }
const referralData = (name = 'Анна') => ({ success: true, data: { referralsCount: 1, rewardsCount: 2, rewardsTotal: 50, referrals: [{ user: { _id: 'c'.repeat(24), firstName: name, secondName: 'Фамилия '.repeat(15), thirdName: '', registrationType: '', createdAt: '2026-10-01T00:00:00Z' }, rewardsCount: 2, rewardsTotal: 50, lastRewardAt: '2026-10-02T00:00:00Z' }] } })
beforeEach(() => { jest.resetAllMocks(); global.fetch=jest.fn().mockResolvedValue({ok:true,headers:{get:()=> 'image/png'},arrayBuffer:async()=>new Uint8Array([137,80,78,71,13,10,26,10]).buffer}); mockFocus = true; mockUser = { _id: 'a'.repeat(24), tenantId: 'tenant-a', role: 'dev' }; mockGet.mockImplementation(async (path: string) => path.includes('/referrals') ? referralData() : statistics(path)); (Clipboard.setStringAsync as jest.Mock).mockResolvedValue(true); (shareStatisticsCsv as jest.Mock).mockResolvedValue(undefined) })
it.each(['light', 'dark'] as const)('статистика %s с financial hierarchy/terms, подтверждённые данные для CSV', async (mode) => {
  const screen = render(draw('statistics', mode)); const net = await screen.findByTestId('statistics-net')
  expect(StyleSheet.flatten(net.props.style).color).toBe((mode === 'dark' ? darkPalette : lightPalette).text)
  expect(screen.getByText('Доходы: 123 ₽')).toBeTruthy(); expect(screen.getByText(/Заказы: 0/)).toBeTruthy()
  fireEvent.press(screen.getByText('Экспортировать CSV')); await waitFor(() => expect(shareStatisticsCsv).toHaveBeenCalledTimes(1)); expect((shareStatisticsCsv as jest.Mock).mock.calls[0][0]).toContain('\ufeffТип;ID;')
})
it.each(['light', 'dark'] as const)('статистика %s: заявки добавляются к работам, проведённые суммы по отменам остаются в CSV', async mode => {
  const work = (id: string, status: string) => ({ _id: id, clientId: null, status, eventType: '', description: id, eventDate: '2020-06-01T12:00:00Z', dateEnd: null, contractSum: 1000, address: { town: 'Город', street: '', house: '' } })
  mockGet.mockImplementation(async (path: string) => ({ success: true, data: {
    ...statistics(path, 0).data,
    events: [work('confirmed', 'active'), work('request', 'draft'), work('canceled', 'canceled')],
    transactions: [100, 200, 300].map((amount, index) => ({ _id: `money-${index}`, eventId: ['confirmed', 'request', 'canceled'][index], clientId: null, amount, type: 'income', paymentMethod: 'cash', category: '', date: '2019-01-01T12:00:00Z', comment: '' })),
  } }))
  const screen = render(draw('statistics', mode))
  await screen.findByText('Доходы: 400 ₽')
  expect(mockGet.mock.calls.every(([path]) => path === '/mobile/v1/statistics?status=all')).toBe(true)
  fireEvent.press(screen.getByText(/^Фильтры:/))
  expect(screen.getByText('2020')).toBeTruthy()
  fireEvent.press(screen.getByText('Учитывать заявки'))
  await screen.findByText('Доходы: 600 ₽')
  expect(screen.getByRole('tab', { name: 'Январь–июнь' }).props.accessibilityState.selected).toBe(true)
  fireEvent.press(screen.getByText('Июль–декабрь'))
  expect(screen.queryByTestId('statistics-month-2020-06')).toBeNull()
  expect(screen.getByText('дек')).toBeTruthy()
  fireEvent.press(screen.getByText('Январь–июнь'))
  fireEvent.press(screen.getByTestId('statistics-month-2020-06'))
  expect(screen.getByText(/^Ожидаемая прибыль:/)).toBeTruthy()
  fireEvent.press(screen.getByRole('tab', { name: 'Оплаты' }))
  expect(screen.getByTestId('statistics-received-2020-06')).toBeTruthy()
  expect(screen.getByTestId('statistics-month-received')).toHaveTextContent(/^Получено:/)
  expect(screen.getByTestId('statistics-month-2020-06').props.accessibilityState.selected).toBe(true)
  fireEvent.press(screen.getByRole('tab', { name: 'Прибыль' }))
  expect(screen.getByTestId('statistics-profit-2020-06')).toBeTruthy()
  fireEvent.press(screen.getByText('Открыть статистику за месяц'))
  expect(screen.getByText('Выручка: 600 ₽')).toBeTruthy()
  expect(screen.getByText(/^Доход · 100 ₽/)).toBeTruthy()
  expect(screen.getByText(/^Доход · 200 ₽/)).toBeTruthy()
  expect(screen.getByText(/^Доход · 300 ₽/)).toBeTruthy()
  fireEvent.press(screen.getByLabelText('Закрыть'))
  fireEvent.press(screen.getByText('Экспортировать CSV'))
  await waitFor(() => expect(shareStatisticsCsv).toHaveBeenCalledTimes(1))
  const csv = (shareStatisticsCsv as jest.Mock).mock.calls[0][0]
  expect(csv).toContain('confirmed')
  expect(csv).toContain('request')
  expect(csv).toContain('canceled')
  expect(csv).toContain('money-2')
})
it.each(['statistics', 'referrals'] as const)('%s не рисует нули до ответа, 403 и invalid/success:false имеют retry', async (kind) => {
  const pending = deferred(); mockGet.mockReturnValueOnce(pending.promise)
  const screen = render(draw(kind)); expect(screen.queryByTestId('statistics-net')).toBeNull(); expect(screen.queryByText(/Начислено: 0/)).toBeNull()
  fireEvent.press(screen.queryByText('Экспортировать CSV') || screen.getByText('Обновить')); expect(shareStatisticsCsv).not.toHaveBeenCalled()
  await act(async () => pending.reject({ status: 403, message: 'SECRET PII' }))
  expect(screen.getByText(/Нет доступа/)).toBeTruthy(); expect(screen.queryByText('SECRET PII')).toBeNull()
  mockGet.mockResolvedValueOnce({ success: false }); fireEvent.press(screen.getByText('Повторить загрузку')); await screen.findByText(/Не удалось загрузить данные/)
  fireEvent.press(screen.getByText('Повторить загрузку')); await screen.findByText(kind === 'statistics' ? 'Финансовый результат' : 'Ваша реферальная ссылка')
})
it('статистика меняет фильтр, не показывает/не экспортирует ответ прежнего фильтра', async () => {
  const pending = deferred(); mockGet.mockReturnValueOnce(pending.promise); const screen = render(draw())
  fireEvent.press(screen.getByText(/^Фильтры:/)); fireEvent.press(screen.getByText('Все годы'))
  await screen.findByTestId('statistics-net'); await act(async () => pending.resolve(statistics('/mobile/v1/statistics?status=all&year=2026', 999)))
  expect(screen.queryByText('Доходы: 999 ₽')).toBeNull(); fireEvent.press(screen.getByText('Экспортировать CSV'))
  await waitFor(() => expect(shareStatisticsCsv).toHaveBeenCalledTimes(1)); expect((shareStatisticsCsv as jest.Mock).mock.calls[0][0]).not.toContain('999')
})
it('экспорт до подтверждения нового города и при ошибке запрещён', async () => {
  const screen = render(draw()); await screen.findByTestId('statistics-net'); fireEvent.press(screen.getByText(/^Фильтры:/)); fireEvent.changeText(screen.getByLabelText('Город'), 'Красноярск')
  const pending = deferred(); mockGet.mockReturnValueOnce(pending.promise); fireEvent.press(screen.getByText('Применить город')); fireEvent.press(screen.getByText('Экспортировать CSV'))
  expect(shareStatisticsCsv).not.toHaveBeenCalled(); await act(async () => pending.reject(new Error('network'))); fireEvent.press(screen.getByText('Экспортировать CSV')); expect(shareStatisticsCsv).not.toHaveBeenCalled()
})
it('экспорт блокирует двойной share, поздняя ошибка после смены фильтра скрыта', async () => {
  const pending = deferred(); (shareStatisticsCsv as jest.Mock).mockReturnValueOnce(pending.promise); const screen = render(draw()); await screen.findByTestId('statistics-net')
  fireEvent.press(screen.getByText('Экспортировать CSV')); fireEvent.press(screen.getByText('Экспортировать CSV')); expect(shareStatisticsCsv).toHaveBeenCalledTimes(1)
  fireEvent.press(screen.getByText(/^Фильтры:/)); fireEvent.press(screen.getByText('Все годы')); await screen.findByTestId('statistics-net')
  expect((shareStatisticsCsv as jest.Mock).mock.calls[0][1]()).toBe(false)
  await act(async () => pending.reject(new Error('native'))); expect(screen.queryByText(/Не удалось экспортировать/)).toBeNull()
  fireEvent.press(screen.getByText('Экспортировать CSV')); await waitFor(() => expect(shareStatisticsCsv).toHaveBeenCalledTimes(2))
})
it.each(['statistics', 'referrals'] as const)('%s session change, blur и unmount игнорируют поздние ответы', async (kind) => {
  const pending = deferred(); mockGet.mockReturnValueOnce(pending.promise); const screen = render(draw(kind))
  mockUser = { _id: 'b'.repeat(24), tenantId: 'tenant-b', role: 'user' }; screen.rerender(draw(kind)); await screen.findByText(kind === 'statistics' ? 'Финансовый результат' : 'Ваша реферальная ссылка')
  await act(async () => pending.resolve(kind === 'statistics' ? statistics('/mobile/v1/statistics?status=all', 999) : referralData('Старый')))
  expect(screen.queryByText(/Старый|Доходы: 999/)).toBeNull()
  if (kind === 'referrals') expect(screen.getByText(`https://current.example/register?ref=${mockUser._id}`)).toBeTruthy()
  const late = deferred(); mockGet.mockReturnValueOnce(late.promise); fireEvent.press(screen.getByText('Обновить')); mockFocus = false; screen.rerender(draw(kind)); await act(async () => late.resolve({ success: false }))
  expect(screen.queryByText(/Не удалось загрузить данные/)).toBeNull(); screen.unmount()
})
it.each(['light', 'dark'] as const)('рефералы %s: scope=mine для dev, правильные строки и безопасная ссылка', async (mode) => {
  const screen = render(draw('referrals', mode)); await screen.findByText('Ваша реферальная ссылка')
  expect(mockGet.mock.calls.every(([path]) => path === '/mobile/v1/referrals?scope=mine')).toBe(true)
  expect(screen.getByText('50 ₽ · Начислений: 2')).toBeTruthy(); expect(screen.getByText(/Последнее начисление:/)).toBeTruthy()
  const link = screen.getByText(`https://current.example/register?ref=${mockUser._id}`)
  expect(StyleSheet.flatten(link.props.style).color).toBe((mode === 'dark' ? darkPalette : lightPalette).text)
  expect(screen.getByText('Поделитесь ссылкой с новым пользователем.')).toBeTruthy()
  expect(screen.queryByText(/%|Выручка/)).toBeNull()
})
it.each(['light', 'dark'] as const)('рефералы %s показывают актуальный процент владельца ссылки после обновления', async (mode) => {
  const { data } = referralData()
  mockGet.mockResolvedValueOnce({ success: true, data: { ...data, percent: 7.5 } })
    .mockResolvedValueOnce({ success: true, data: { ...data, percent: 0 } })
  const screen = render(draw('referrals', mode))
  const rate = await screen.findByText(/7,5\s% от пополнений баланса/)
  expect(StyleSheet.flatten(rate.props.style).color).toBe((mode === 'dark' ? darkPalette : lightPalette).text)
  fireEvent.press(screen.getByText('Обновить'))
  await screen.findByText(/не начисляются \(0\s%\)/)
  expect(screen.queryByText(/7,5\s%/)).toBeNull()
  expect(screen.getByText('50 ₽ · Начислений: 2')).toBeTruthy()
})
it('clipboard false/rejection, repeat guard, share отмена и поздний результат', async () => {
  const pending = deferred(); (Clipboard.setStringAsync as jest.Mock).mockReturnValueOnce(pending.promise)
  const screen = render(draw('referrals')); await screen.findByText('Ваша реферальная ссылка')
  fireEvent.press(screen.getByText('Скопировать ссылку')); fireEvent.press(screen.getByText('Скопировать ссылку')); expect(Clipboard.setStringAsync).toHaveBeenCalledTimes(1)
  await act(async () => pending.resolve(false)); expect(screen.getByText(/Не удалось скопировать/)).toBeTruthy()
  fireEvent.press(screen.getByText('Скопировать ссылку')); await screen.findByText('Реферальная ссылка скопирована')
  const share = jest.spyOn(Share, 'share').mockResolvedValue({ action: Share.dismissedAction }); fireEvent.press(screen.getByText('Поделиться ссылкой')); await waitFor(() => expect(share).toHaveBeenCalledTimes(1)); share.mockRestore()
  const late = deferred(); (Clipboard.setStringAsync as jest.Mock).mockReturnValueOnce(late.promise); fireEvent.press(screen.getByText('Скопировать ссылку')); mockFocus = false; screen.rerender(draw('referrals')); await act(async () => late.resolve(true)); expect(screen.queryByText('Реферальная ссылка скопирована')).toBeNull()
})
it('empty для статистики и рефералов отделён от ошибок', async () => {
  mockGet.mockImplementation(async (path: string) => statistics(path, 0)); const stats = render(draw()); await stats.findByText('За выбранный период данных нет'); stats.unmount()
  mockGet.mockResolvedValue({ success: true, data: { referrals: [], referralsCount: 0, rewardsCount: 0, rewardsTotal: 0 } }); const screen = render(draw('referrals')); await screen.findByText('Рефералов пока нет')
})

it.each(['statistics', 'referrals'] as const)('%s unmount инвалидирует незавершённый запрос', async (kind) => {
  const pending = deferred(); mockGet.mockReturnValueOnce(pending.promise); const screen = render(draw(kind)); await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(1)); screen.unmount()
  await act(async () => pending.resolve(kind === 'statistics' ? statistics('/mobile/v1/statistics?status=all') : referralData('Поздний')))
  expect(shareStatisticsCsv).not.toHaveBeenCalled(); expect(Clipboard.setStringAsync).not.toHaveBeenCalled(); expect(mockPush).not.toHaveBeenCalled()
})
