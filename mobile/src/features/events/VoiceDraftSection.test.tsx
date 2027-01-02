import React from 'react'
import { View } from 'react-native'
import { act, fireEvent, render, waitFor } from '@testing-library/react-native'
import { VoiceDraftSection } from './VoiceDraftSection'

const mockTranscribe = jest.fn()
let mockDeveloper = false
jest.mock('../../shared/native/device', () => ({ device: { transcribeVoice: (uri: string) => mockTranscribe(uri), stopVoice: () => {} } }))
let mockAllowAi = true
let mockOnline = true
const mockGet = jest.fn()
const mockPost = jest.fn()
const mockUpload = jest.fn()
const mockNetwork = jest.fn()
const mockPermission = jest.fn()
jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }))
let mockConsent = { available: true, status: 'denied', version: '1', revision: 'r1', decidedAt: '2026-12-01T00:00:00Z', audioEligible: false, audioUntil: null }
let mockAuthEpoch = 1
jest.mock('../../shared/auth/tokenStore', () => ({ getAuthSessionEpoch: () => mockAuthEpoch, subscribeAuthSession: () => () => undefined }))
const mockRecorder = { stop: jest.fn(async () => undefined), prepareToRecordAsync: jest.fn(), record: jest.fn(), uri: 'file:///voice.m4a' }
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: () => null }))
jest.mock('expo-router', () => ({ useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]) }))
jest.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ user: { _id: 'user', tenantId: mockDeveloper ? 'user' : 'tenant', role: mockDeveloper ? 'dev' : 'user', tariffId: 'tariff' } }) }))
jest.mock('../../shared/api/client', () => ({ api: {
  get: (path: string) => mockGet(path), post: (...args: unknown[]) => mockPost(...args), upload: (...args: unknown[]) => mockUpload(...args),
} }))
jest.mock('@react-native-community/netinfo', () => ({ __esModule: true,
  default: { fetch: () => mockNetwork() }, useNetInfo: () => ({ isConnected: mockOnline, isInternetReachable: mockOnline }),
}))
jest.mock('expo-audio', () => ({
  RecordingPresets: { HIGH_QUALITY: {} }, requestRecordingPermissionsAsync: () => mockPermission(),
  setAudioModeAsync: jest.fn(async () => undefined), useAudioRecorder: () => mockRecorder,
  useAudioRecorderState: () => ({ durationMillis: 0 }),
}))

beforeEach(() => {
  jest.clearAllMocks()
  mockAuthEpoch = 1
  mockAllowAi = true
  mockOnline = true
  mockConsent = { available: true, status: 'denied', version: '1', revision: 'r1', decidedAt: '2026-12-01T00:00:00Z', audioEligible: false, audioUntil: null }
  mockGet.mockImplementation(async (path: string) => path.endsWith('diagnostics-consent') ? { success: true, data: mockConsent } : { data: { currentTariff: { allowAi: mockAllowAi } } })
  mockPost.mockResolvedValue({ fields: { eventType: 'Свадьба', clientId: 'unknown-client' } })
  mockUpload.mockResolvedValue({ transcript: 'Свадьба' })
  mockNetwork.mockImplementation(async () => ({ isConnected: mockOnline }))
  mockPermission.mockResolvedValue({ granted: true })
})

it.each(['online', 'offline', 'failure'])('личная сборка: звук не уходит на сервер (%s)', async mode => {
  const previous = process.env.EXPO_PUBLIC_VOICE_PACKS
  process.env.EXPO_PUBLIC_VOICE_PACKS = '1'
  mockDeveloper = true
  mockOnline = mode !== 'offline'
  if (!mockOnline) mockAllowAi = false
  if (mode === 'failure') mockTranscribe.mockRejectedValueOnce(new Error('private'))
  else mockTranscribe.mockResolvedValueOnce('Свадьба в январе')
  try {
    const screen = render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} />)
    fireEvent.press(await screen.findByTestId('voice-draft-start'))
    fireEvent.press(await screen.findByTestId('voice-draft-stop'))
    if (mode === 'failure') await screen.findByText(/Проверьте голосовые пакеты/)
    else await screen.findByDisplayValue('Свадьба в январе')
    expect(mockTranscribe).toHaveBeenCalledWith(mockRecorder.uri)
    expect(mockUpload).not.toHaveBeenCalled()
    if (mode === 'online') await waitFor(() => expect(mockPost).toHaveBeenCalledWith('/mobile/v1/events/ai-draft', { text: 'Свадьба в январе' }, expect.anything()))
    else expect(mockPost).not.toHaveBeenCalled()
  } finally {
    mockDeveloper = false
    if (previous === undefined) delete process.env.EXPO_PUBLIC_VOICE_PACKS
    else process.env.EXPO_PUBLIC_VOICE_PACKS = previous
  }
})

it('распознавание и разбор черновика используют один UUID диалога при повторе', async () => {
  const screen = render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} />)
  fireEvent.press(await screen.findByTestId('voice-draft-start'))
  fireEvent.press(await screen.findByTestId('voice-draft-stop'))
  await screen.findByTestId('voice-draft-apply')
  const options = { headers: { 'X-Vedelo-Dialog': '11111111-1111-4111-8111-111111111111' }, assertCurrent: expect.any(Function) }
  expect(mockUpload).toHaveBeenCalledWith('/mobile/v1/events/voice-transcript', expect.any(FormData), options)
  expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-draft', { text: 'Свадьба' }, options)
  fireEvent.press(screen.getByText('Разобрать текст'))
  await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2))
  expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-draft', { text: 'Свадьба' }, options)
})

it('голосовое уточнение использует UUID родительского диалога после пересоздания поля', async () => {
  const dialogId = '22222222-2222-4222-8222-222222222222'
  const analyze = jest.fn(async () => undefined)
  const screen = render(<View><VoiceDraftSection key="первый-ответ" initialMode="voice" followUp dialogId={dialogId} onApply={jest.fn()} onAnalyzeText={analyze} /></View>)
  fireEvent.press(await screen.findByTestId('voice-draft-start'))
  fireEvent.press(await screen.findByTestId('voice-draft-stop'))
  await waitFor(() => expect(analyze).toHaveBeenCalledWith('Свадьба', 'voice'))
  expect(mockUpload).toHaveBeenLastCalledWith('/mobile/v1/events/voice-transcript', expect.any(FormData), { headers: { 'X-Vedelo-Dialog': dialogId }, assertCurrent: expect.any(Function) })
  screen.rerender(<View><VoiceDraftSection key="следующий-ответ" initialMode="voice" followUp dialogId={dialogId} onApply={jest.fn()} onAnalyzeText={analyze} /></View>)
  fireEvent.press(await screen.findByTestId('voice-draft-start'))
  fireEvent.press(await screen.findByTestId('voice-draft-stop'))
  await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2))
  expect(mockUpload).toHaveBeenLastCalledWith('/mobile/v1/events/voice-transcript', expect.any(FormData), { headers: { 'X-Vedelo-Dialog': dialogId }, assertCurrent: expect.any(Function) })
  expect(mockPost).not.toHaveBeenCalled()
})

it('смена сессии во время распознавания не отправляет текст и отклоняет старую проверку запроса', async () => {
  let finish!: (value: unknown) => void
  mockUpload.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const analyze = jest.fn(async () => undefined)
  const screen = render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} onAnalyzeText={analyze} />)
  fireEvent.press(await screen.findByTestId('voice-draft-start'))
  fireEvent.press(await screen.findByTestId('voice-draft-stop'))
  await waitFor(() => expect(mockUpload).toHaveBeenCalledTimes(1))
  const options = mockUpload.mock.calls[0][2]
  expect(options.assertCurrent).not.toThrow()
  await act(async () => { mockAuthEpoch++; finish({ transcript: 'Старый запрос' }) })
  expect(options.assertCurrent).toThrow('SESSION_CHANGED')
  expect(analyze).not.toHaveBeenCalled()
  expect(mockPost).not.toHaveBeenCalled()
})

it.each(['text', 'voice'] as const)('неизвестное согласие: %s ждёт выбора, отказ сохраняет ввод и продолжает ровно один раз', async mode => {
  mockConsent.status = 'unknown'
  mockPost.mockImplementation(async (path: string) => path.endsWith('diagnostics-consent')
    ? { success: true, data: (mockConsent = { ...mockConsent, status: 'denied', revision: 'r2' }) }
    : { fields: { eventType: 'Свадьба' } })
  const screen = render(<VoiceDraftSection initialMode={mode} onApply={jest.fn()} />)
  fireEvent.changeText(await screen.findByTestId('voice-draft-text'), 'Свадьба завтра')
  fireEvent.press(mode === 'voice' ? screen.getByTestId('voice-draft-start') : screen.getByText('Разобрать текст'))
  await screen.findByText('Разрешить сохранение диалогов?')
  expect(mockPermission).not.toHaveBeenCalled()
  expect(mockUpload).not.toHaveBeenCalled()
  expect(mockPost).not.toHaveBeenCalled()
  const deny = screen.getByText('Не разрешать')
  await act(async () => { fireEvent.press(deny); fireEvent.press(deny) })
  if (mode === 'voice') await screen.findByTestId('voice-draft-stop')
  else await screen.findByTestId('voice-draft-apply')
  expect(screen.getByTestId('voice-draft-text').props.value).toBe('Свадьба завтра')
  expect(mockPost.mock.calls.filter(([path]) => path.endsWith('diagnostics-consent'))).toHaveLength(1)
  expect(mockPost).toHaveBeenCalledWith('/mobile/v1/ai/diagnostics-consent', { action: 'deny', version: '1', revision: 'r1' }, expect.any(Object))
  expect(mockPermission).toHaveBeenCalledTimes(mode === 'voice' ? 1 : 0)
})

it('прямой AI-режим без тарифа не получает доступ к записи и API распознавания', async () => {
  mockAllowAi = false
  const screen = render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} />)
  await screen.findByText(/ИИ недоступен на текущем тарифе/)
  expect(screen.queryByTestId('voice-draft-start')).toBeNull()
  expect(mockPermission).not.toHaveBeenCalled()
  expect(mockPost).not.toHaveBeenCalled()
  expect(mockUpload).not.toHaveBeenCalled()
})

it('отказ не ждёт зависшей записи согласия и не спрашивает снова', async () => {
  mockConsent.status = 'unknown'
  const analyze = jest.fn(async () => undefined)
  mockPost.mockImplementation(() => new Promise(() => undefined))
  const screen = render(<VoiceDraftSection initialMode="text" onApply={jest.fn()} onAnalyzeText={analyze} />)
  fireEvent.changeText(await screen.findByTestId('voice-draft-text'), 'Сохранённый ввод')
  fireEvent.press(screen.getByText('Разобрать текст'))
  fireEvent.press(await screen.findByText('Не разрешать'))
  await waitFor(() => expect(analyze).toHaveBeenCalledTimes(1), { timeout: 500 })
  expect(screen.queryByText('Разрешить сохранение диалогов?')).toBeNull()
  fireEvent.press(screen.getByText('Разобрать текст'))
  await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2), { timeout: 500 })
  expect(mockPost).toHaveBeenCalledTimes(1)
})

it.each(['старый сервер', 'недоступно', 'сбой'] as const)('%s не блокирует текст и не включает сохранение', async kind => {
  if (kind === 'старый сервер') mockGet.mockImplementation(async (path: string) => {
    if (path.endsWith('diagnostics-consent')) throw {status:404}
    return {data:{currentTariff:{allowAi:true}}}
  })
  if (kind === 'сбой') mockGet.mockImplementation(async (path: string) => {
    if (path.endsWith('diagnostics-consent')) throw new Error('недоступно')
    return {data:{currentTariff:{allowAi:true}}}
  })
  if (kind === 'недоступно') { mockConsent.available = false; mockConsent.status = 'unknown' }
  const analyze = jest.fn(async () => undefined)
  const screen = render(<VoiceDraftSection initialMode="text" initialText="Ввод" onApply={jest.fn()} onAnalyzeText={analyze} />)
  fireEvent.press(await screen.findByText('Разобрать текст'))
  await waitFor(() => expect(analyze).toHaveBeenCalledWith('Ввод', 'text'))
  expect(screen.queryByText('Разрешить сохранение диалогов?')).toBeNull()
  expect(mockPost).not.toHaveBeenCalled()
  expect(mockPermission).not.toHaveBeenCalled()
})

it('свободный текст требует явного применения, не запрашивает микрофон и не сохраняет работу', async () => {
  const apply = jest.fn()
  const screen = render(<VoiceDraftSection initialMode="text" onApply={apply} />)
  const input = await screen.findByTestId('voice-draft-text')
  expect(screen.queryByTestId('voice-draft-start')).toBeNull()
  fireEvent.changeText(input, 'Свадьба завтра')
  fireEvent.press(screen.getByText('Разобрать текст'))
  await screen.findByTestId('voice-draft-apply')
  expect(mockPost).toHaveBeenCalledWith('/mobile/v1/events/ai-draft', { text: 'Свадьба завтра' }, { headers: { 'X-Vedelo-Dialog': '11111111-1111-4111-8111-111111111111' }, assertCurrent: expect.any(Function) })
  expect(apply).not.toHaveBeenCalled()
  expect(mockPermission).not.toHaveBeenCalled()
  fireEvent.press(screen.getByTestId('voice-draft-apply'))
  expect(apply).toHaveBeenCalledTimes(1)
  expect(screen.queryByTestId('voice-draft-apply')).toBeNull()
})
it('отмена записи останавливает микрофон без загрузки и допускает новую запись', async () => {
  const screen = render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} />)
  fireEvent.press(await screen.findByTestId('voice-draft-start'))
  fireEvent.press(await screen.findByText('Отменить запись'))
  await waitFor(() => expect(screen.getByTestId('voice-draft-start').props.accessibilityState.disabled).toBe(false))
  expect(mockRecorder.stop).toHaveBeenCalledTimes(1)
  expect(mockUpload).not.toHaveBeenCalled()
  expect(mockPost).not.toHaveBeenCalled()
  fireEvent.press(screen.getByTestId('voice-draft-start'))
  await screen.findByText('Отменить запись')
  expect(mockRecorder.record).toHaveBeenCalledTimes(2)
})
it('the edit assistant routes text to its plan handler without creating a voice draft', async () => {
  const analyze = jest.fn(async () => undefined), apply = jest.fn()
  const screen = render(<VoiceDraftSection initialMode="text" onApply={apply} onAnalyzeText={analyze} />)
  fireEvent.changeText(await screen.findByTestId('voice-draft-text'), 'Изменить дату')
  fireEvent.press(screen.getByText('Разобрать текст'))
  await waitFor(() => expect(analyze).toHaveBeenCalledWith('Изменить дату', 'text'))
  expect(mockPost).not.toHaveBeenCalled(); expect(apply).not.toHaveBeenCalled()
  expect(screen.queryByTestId('voice-draft-apply')).toBeNull()
})

it('поле уточнения принимает короткий ответ текстом и голосом', async () => {
  const analyze = jest.fn(async () => undefined)
  const screen = render(<VoiceDraftSection initialMode="voice" followUp onApply={jest.fn()} onAnalyzeText={analyze} />)
  fireEvent.changeText(await screen.findByLabelText('Ваш ответ'), 'Обе вчера')
  fireEvent.press(screen.getByText('Отправить ответ'))
  await waitFor(() => expect(analyze).toHaveBeenCalledWith('Обе вчера', 'text'))
  mockUpload.mockResolvedValueOnce({ transcript: 'Вторая наличными' })
  fireEvent.press(screen.getByTestId('voice-draft-start'))
  fireEvent.press(await screen.findByTestId('voice-draft-stop'))
  await waitFor(() => expect(analyze).toHaveBeenLastCalledWith('Вторая наличными', 'voice'))
  expect(mockPost).not.toHaveBeenCalled()
})

it('передаёт признак голоса для распознанной записи и повторного разбора её текста', async () => {
  const analyze = jest.fn(async () => undefined)
  const screen = render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} onAnalyzeText={analyze} />)
  fireEvent.press(await screen.findByTestId('voice-draft-start'))
  fireEvent.press(await screen.findByTestId('voice-draft-stop'))
  await screen.findByText('Проверьте результат перед сохранением.')
  expect(analyze).toHaveBeenLastCalledWith('Свадьба', 'voice')
  fireEvent.press(screen.getByText('Разобрать текст'))
  await waitFor(() => expect(analyze).toHaveBeenCalledTimes(2))
  expect(analyze).toHaveBeenLastCalledWith('Свадьба', 'voice')
  fireEvent.changeText(screen.getByTestId('voice-draft-text'), 'День рождения')
  fireEvent.press(screen.getByText('Разобрать текст'))
  await waitFor(() => expect(analyze).toHaveBeenLastCalledWith('День рождения', 'text'))
})

it('потеря сети между показом формы и действием блокирует отправку и запрос микрофона', async () => {
  const screen = render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} />)
  await screen.findByTestId('voice-draft-start')
  mockNetwork.mockResolvedValue({ isConnected: false })
  fireEvent.press(screen.getByTestId('voice-draft-start'))
  await screen.findByText(/Для ИИ нужен интернет/)
  expect(mockPermission).not.toHaveBeenCalled()
  fireEvent.changeText(screen.getByTestId('voice-draft-text'), 'Описание')
  fireEvent.press(screen.getByText('Разобрать текст'))
  await act(async () => undefined)
  expect(mockPost).not.toHaveBeenCalled()
})

it('голос запускается только по нажатию, передаёт расшифровку в тот же явный черновик', async () => {
  const apply = jest.fn()
  const screen = render(<VoiceDraftSection initialMode="voice" onApply={apply} />)
  await screen.findByTestId('voice-draft-start')
  expect(mockPermission).not.toHaveBeenCalled()
  fireEvent.press(screen.getByTestId('voice-draft-start'))
  await screen.findByTestId('voice-draft-stop')
  expect(mockRecorder.record).toHaveBeenCalledTimes(1)
  fireEvent.press(screen.getByTestId('voice-draft-stop'))
  await screen.findByTestId('voice-draft-apply')
  expect(mockUpload).toHaveBeenCalledTimes(1)
  expect(mockPost).toHaveBeenCalledWith('/mobile/v1/events/ai-draft', { text: 'Свадьба' }, { headers: { 'X-Vedelo-Dialog': '11111111-1111-4111-8111-111111111111' }, assertCurrent: expect.any(Function) })
  screen.unmount()
  expect(apply).not.toHaveBeenCalled()
})

it('отказ микрофона оставляет текст доступным', async () => {
  mockPermission.mockResolvedValue({ granted: false })
  const screen = render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} />)
  await screen.findByTestId('voice-draft-start')
  fireEvent.press(screen.getByTestId('voice-draft-start'))
  await waitFor(() => expect(screen.getByText(/Без доступа к микрофону/)).toBeTruthy())
  expect(screen.getByTestId('voice-draft-text')).toBeTruthy()
  expect(mockRecorder.record).not.toHaveBeenCalled()
})

it('смена сессии во время разрешения микрофона не включает запись даже до уведомления подписчиков', async () => {
  let finish: (value:unknown)=>void=()=>undefined
  mockPermission.mockImplementation(()=>new Promise(resolve=>{finish=resolve}))
  const screen=render(<VoiceDraftSection initialMode="voice" onApply={jest.fn()} />)
  fireEvent.press(await screen.findByTestId('voice-draft-start'))
  await waitFor(()=>expect(mockPermission).toHaveBeenCalledTimes(1))
  await act(async()=>{mockAuthEpoch++;finish({granted:true})})
  expect(mockRecorder.record).not.toHaveBeenCalled()
  expect(mockUpload).not.toHaveBeenCalled()
  expect(mockPost).not.toHaveBeenCalled()
})
