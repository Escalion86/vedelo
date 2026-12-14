import React from 'react'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { Alert, StyleSheet } from 'react-native'
import { CallsSection } from './CallsSection'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { darkPalette, lightPalette } from '../../shared/ui/theme'
const mockGet = jest.fn(); const mockList = jest.fn(); const mockPush = jest.fn()
const mockUpload = jest.fn(); const mockPicker = jest.fn(); const mockUuid = jest.fn()
let mockOwner = 0
jest.mock('expo-document-picker', () => ({ getDocumentAsync: () => mockPicker() }))
jest.mock('expo-crypto', () => ({ randomUUID: () => mockUuid() }))
jest.mock('../../shared/auth/tokenStore', () => ({ subscribeAuthSession: () => () => {}, getAuthSessionEpoch: () => mockOwner }))
let mockFocus = 0
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View }))
jest.mock('expo-router', () => ({ router: { push: (...args: any[]) => mockPush(...args) }, useFocusEffect: (fn: any) => require('react').useEffect(fn, [fn, mockFocus]) }))
jest.mock('../../shared/api/client', () => ({ api: { get: (...args: any[]) => mockGet(...args), upload: (...args: any[]) => mockUpload(...args) } }))
jest.mock('../../shared/storage/cache', () => ({ listCachedEntities: (...args: any[]) => mockList(...args) }))
const call = { _id: '111111111111111111111111', status: 'new', direction: 'incoming', phone: '+79991112233', startedAt: '2026-10-03T03:00:00Z', durationSec: 75, aiSummary: 'Длинное описание '.repeat(50), aiExtractedFields: { clientName: 'Имя '.repeat(70) } }
const draw = (mode: 'light' | 'dark' = 'light') => <ThemeProvider storage={null} forcedMode={mode}><CallsSection /></ThemeProvider>
beforeEach(() => { jest.clearAllMocks(); mockFocus = 0; mockGet.mockResolvedValue({ success: true, data: [call] }); mockList.mockResolvedValue([]) })
it.each(['light', 'dark'] as const)('Y: calls %s, компактная строка, длинное имя, направления/длительность', async (mode) => {
  const screen = render(draw(mode)); await screen.findByText(call.aiExtractedFields.clientName)
  expect(screen.queryByText('Загрузить аудио')).toBeNull()
  expect(StyleSheet.flatten(screen.getByText(call.aiExtractedFields.clientName).props.style).color).toBe((mode === 'dark' ? darkPalette : lightPalette).text)
  expect(screen.getByText('1 мин 15 сек')).toBeTruthy()
  fireEvent.press(screen.getByLabelText(`Открыть звонок ${call.phone}`)); expect(mockPush).toHaveBeenCalledWith(`/calls/${call._id}`)
})
it('Y: initial loading не empty, read error не empty, retry даёт истинное пусто', async () => {
  let finish!: (value: any) => void; mockGet.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  const screen = render(draw()); expect(screen.getByText('Загружаем звонки…')).toBeTruthy(); expect(screen.queryByText('Нет звонков')).toBeNull()
  await act(async () => finish({ success: false, data: [] }))
  await screen.findByText('Не удалось загрузить звонки. Повторите чтение.'); expect(screen.queryByText('Нет звонков')).toBeNull()
  mockGet.mockResolvedValue({ success: true, data: [] }); fireEvent.press(screen.getByText('Повторить чтение звонков')); await screen.findByText('Нет звонков')
})
it('Y: cache failure отдельно; фильтр читает endpoint, focus reload', async () => {
  mockList.mockRejectedValueOnce(new Error('raw-secret'))
  const screen = render(draw()); await screen.findByText(call.aiSummary)
  await screen.findByText('Не удалось прочитать клиентов. Журнал звонков доступен без их имён.')
  fireEvent.press(screen.getByText('Готовые')); await waitFor(() => expect(mockGet).toHaveBeenCalledWith('/mobile/v1/calls?limit=80&status=ready'))
  await screen.findByText(call.aiSummary); mockFocus += 1; screen.rerender(draw()); await waitFor(() => expect(mockGet).toHaveBeenCalledTimes(3))
})
it('Y: guard повторного чтения, late response unmount игнорируется', async () => {
  const screen = render(draw()); await screen.findByText(call.aiSummary)
  let finish!: (value: any) => void; mockGet.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve }))
  fireEvent.press(screen.getByText('Обновить звонки')); fireEvent.press(screen.getByText('Обновить звонки'))
  expect(mockGet).toHaveBeenCalledTimes(2); screen.unmount(); await act(async () => finish({ success: true, data: [call] })); expect(mockPush).not.toHaveBeenCalled()
})

describe('Загрузка записи из журнала', () => {
  const asset = { uri: 'content://recordings/1', name: 'личное имя.M4A', size: 53000 }
  const operationId = 'c3425572-a2a8-4011-8c11-2ebed5682e5e'
  const confirm = () => (Alert.alert as jest.Mock).mock.calls.at(-1)[2][1].onPress()
  const select = async () => {
    const screen = render(draw('dark'))
    fireEvent.press(await screen.findByText('Загрузить аудио'))
    await screen.findByText(asset.name)
    return screen
  }
  beforeEach(() => {
    mockOwner = 0
    jest.spyOn(Alert, 'alert').mockImplementation(() => {})
    mockGet.mockResolvedValue({ success: true, data: [], canUploadAudio: true })
    mockUpload.mockResolvedValue({ success: true, data: call })
    mockPicker.mockReset().mockResolvedValue({ assets: [asset], canceled: false })
    mockUuid.mockReturnValue(operationId)
  })
  afterEach(() => jest.restoreAllMocks())
  it('показывает аудиофайл без номера и скрывает неизвестную длительность', async () => {
    mockGet.mockResolvedValue({ success: true, data: [{ ...call, phone: '', durationSec: 0, provider: 'upload' }] })
    const screen = render(draw())
    await screen.findByText('Аудиофайл')
    expect(screen.queryByText('Без номера')).toBeNull()
    expect(screen.queryByText('0 мин 0 сек')).toBeNull()
  })
  it('отмена выбора, слишком большой файл и отмена согласия не запускают обработку', async () => {
    mockPicker.mockResolvedValueOnce({ canceled: true })
      .mockResolvedValueOnce({ canceled: false, assets: [{ ...asset, size: 20 * 1024 * 1024 + 1 }] })
    const screen = render(draw())
    const pick = await screen.findByText('Загрузить аудио')
    await act(async () => fireEvent.press(pick))
    fireEvent.press(screen.getByText('Загрузить аудио'))
    await screen.findByText(/Проверьте файл/)
    fireEvent.press(screen.getByText('Загрузить аудио'))
    await screen.findByText(asset.name)
    fireEvent.press(screen.getByText('Распознать и разобрать'))
    expect((Alert.alert as jest.Mock).mock.calls.at(-1)[1]).toMatch(/провайдеру ИИ.+списаться средства/)
    ;(Alert.alert as jest.Mock).mock.calls.at(-1)[2][0].onPress()
    fireEvent.press(screen.getByText('Отмена'))
    expect(screen.queryByText(asset.name)).toBeNull()
    expect(mockUpload).not.toHaveBeenCalled()
  })
  it('проверяет телефон и отправляет файл с нейтральным именем один раз после согласия', async () => {
    const append = jest.spyOn(FormData.prototype, 'append')
    const screen = await select()
    const phone = screen.getByLabelText('Телефон клиента (необязательно)')
    fireEvent.changeText(phone, '123')
    fireEvent.press(screen.getByText('Распознать и разобрать'))
    expect(Alert.alert).not.toHaveBeenCalled()
    fireEvent.changeText(phone, '+7 (999) 111-22-33')
    fireEvent.press(screen.getByText('Распознать и разобрать'))
    expect(mockUpload).not.toHaveBeenCalled()
    await act(async () => { confirm(); confirm() })
    expect(mockUpload).toHaveBeenCalledTimes(1)
    const [path, form, options] = mockUpload.mock.calls[0]
    expect(form).toBeInstanceOf(FormData)
    expect(path).toBe('/mobile/v1/calls/upload-audio')
    expect(options.skipRefresh).toBe(true)
    expect(Object.fromEntries(append.mock.calls)).toEqual({
      audio: { uri: asset.uri, name: 'recording.m4a', type: 'audio/mp4' }, operationId, phone: '+7 (999) 111-22-33',
    })
    expect(mockPush).toHaveBeenCalledWith('/calls/' + call._id)
  })
  it('после обрыва проверяет журнал и повторяет тот же operationId только с новым согласием', async () => {
    const append = jest.spyOn(FormData.prototype, 'append')
    mockUpload.mockRejectedValueOnce(new Error('secret'))
    const screen = await select()
    mockGet.mockRejectedValueOnce(new Error('offline'))
    fireEvent.press(screen.getByText('Распознать и разобрать'))
    await act(async () => confirm())
    await screen.findByText(/Результат не подтверждён/)
    expect(mockGet).toHaveBeenCalledTimes(2)
    expect(mockUpload).toHaveBeenCalledTimes(1)
    fireEvent.press(screen.getByText('Повторить отправку'))
    expect(Alert.alert).toHaveBeenCalledTimes(1)
    fireEvent.press(screen.getByText('Повторить чтение звонков'))
    await screen.findByText('Нет звонков')
    fireEvent.press(screen.getByText('Повторить отправку'))
    expect(mockUpload).toHaveBeenCalledTimes(1)
    await act(async () => confirm())
    expect(mockUuid).toHaveBeenCalledTimes(1)
    expect(append.mock.calls.slice(0, 2)).toEqual(append.mock.calls.slice(2))
    expect(Object.fromEntries(append.mock.calls)).toEqual({ audio: expect.anything(), operationId })
    expect(mockPush).toHaveBeenCalledWith('/calls/' + call._id)
  })
  it('смена владельца отменяет старое согласие и убирает файл из интерфейса', async () => {
    const screen = await select()
    fireEvent.press(screen.getByText('Распознать и разобрать'))
    mockOwner++
    await act(async () => confirm())
    expect(mockUpload).not.toHaveBeenCalled()
    screen.rerender(draw('dark'))
    await screen.findByText('Загрузить аудио')
    expect(screen.queryByText(asset.name)).toBeNull()
  })
  it('при выходе прерывает загрузку и не открывает ответ в другом кабинете', async () => {
    let finish!: (value: unknown) => void
    mockUpload.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const screen = await select()
    fireEvent.press(screen.getByText('Распознать и разобрать'))
    await act(async () => confirm())
    const options = mockUpload.mock.calls[0][2]
    mockOwner++
    expect(options.assertCurrent).toThrow()
    screen.unmount()
    expect(options.signal.aborted).toBe(true)
    await act(async () => finish({ success: true, data: call }))
    expect(mockPush).not.toHaveBeenCalled()
  })
})
