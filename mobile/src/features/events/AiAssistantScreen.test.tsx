import React from 'react'
import { act, fireEvent, render, renderHook, waitFor } from '@testing-library/react-native'
import AiAssistantScreen from './AiAssistantScreen'
import { useAiRecordDraft } from './aiRecordDraft'
import type { AiAssistantInputSource } from './VoiceDraftSection'
import { ThemeProvider } from '../../shared/ui/ThemeProvider'
import { clearSharedDraft, readSharedDraft, setSharedDraft } from '../../shared/native/shareDraft'
const mockPost = jest.fn(), mockPush = jest.fn(), mockOpen = jest.fn(), mockList = jest.fn()
const mockGet = jest.fn(), mockSync = jest.fn(), mockInvalidate = jest.fn()
const mockSyncState = jest.fn()
const mockSpeak = jest.fn()
const mockStop = jest.fn()
jest.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ user: { _id: 'owner', tenantId: 'owner', role: 'dev' } }) }))
jest.mock('../../shared/native/device', () => ({ deviceSession: () => ({ generation: 'test' }), device: { speakVoice: (...args: unknown[]) => mockSpeak(...args), stopVoice: () => mockStop() } }))
let mockSessionChange: (() => void) | undefined
const mockCreateOpen = jest.fn(), mockCreateList = jest.fn()
jest.mock('./aiCreateReview', () => ({ openAiCreateReview: (...args: unknown[]) => mockCreateOpen(...args), listAiCreateReviews: () => mockCreateList() }))
let mockParams: Record<string, string> = {}, mockEpoch = 1
let mockRequest = 'Перенеси на завтра'
let mockDialogSequence = 0
const mockUuid = jest.fn(() => `00000000-0000-4000-8000-${String(++mockDialogSequence).padStart(12, '0')}`)
jest.mock('expo-router', () => ({ router: { push: (...args: unknown[]) => mockPush(...args), back: jest.fn() }, useLocalSearchParams: () => mockParams,
  useFocusEffect: (fn: () => unknown) => require('react').useEffect(fn, [fn]) }))
jest.mock('@expo/vector-icons', () => ({ MaterialCommunityIcons: 'Icon' }))
jest.mock('expo-crypto', () => ({ randomUUID: () => mockUuid() }))
jest.mock('../../shared/api/client', () => ({ api: { post: (...args: unknown[]) => mockPost(...args), get: (...args: unknown[]) => mockGet(...args) } }))
jest.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries: mockInvalidate }) }))
jest.mock('../../shared/sync/syncEngine', () => ({ runSync: () => mockSync() }))
jest.mock('../../shared/sync/syncState', () => ({ getSyncRunState: () => mockSyncState() }))
jest.mock('../../shared/auth/tokenStore', () => ({
  getAuthSessionEpoch: () => mockEpoch,
  subscribeAuthSession: (callback: () => void) => { mockSessionChange = callback; return () => { mockSessionChange = undefined } },
}))
jest.mock('../../shared/storage/localEntityCoordination', () => ({ localDataEpoch: () => mockEpoch }))
jest.mock('./aiReview', () => ({ openAiReview: (...args: unknown[]) => mockOpen(...args), listAiReviews: () => mockList(), aiReviewError: (reason: Error) => reason.message }))
jest.mock('./VoiceDraftSection', () => ({ VoiceDraftSection: ({ onAnalyzeText, initialText, dialogId }: { onAnalyzeText: (text: string, inputSource: AiAssistantInputSource) => Promise<void>; initialText?: string; dialogId?: string }) => {
  const { Button } = require('../../shared/ui/components')
  const { Text } = require('react-native')
  return <><Text>{initialText}</Text><Text testID="dialog-id">{dialogId}</Text>
    <Button title="Разобрать тестовый запрос" onPress={() => void onAnalyzeText(initialText || mockRequest, 'text')} />
    <Button title="Разобрать тестовую запись" onPress={() => void onAnalyzeText(mockRequest, 'voice')} />
  </>
} }))
jest.mock('react-native-safe-area-context', () => ({ SafeAreaView: require('react-native').View, useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }) }))
it('озвучивает новое голосовое уточнение один раз и останавливается при выходе', async () => {
  const previous = process.env.EXPO_PUBLIC_VOICE_PACKS
  process.env.EXPO_PUBLIC_VOICE_PACKS = '1'
  try {
    mockPost.mockResolvedValueOnce({ intent: 'edit', question: 'Уточните время?' })
    const screen = render(<AiAssistantScreen />)
    await act(async () => undefined)
    await press(screen.getByText('Разобрать тестовую запись'))
    await screen.findByText('Уточните время?')
    expect(mockSpeak).toHaveBeenCalledWith('Уточните время?', '')
    screen.rerender(<AiAssistantScreen />)
    expect(mockSpeak).toHaveBeenCalledTimes(1)
    mockStop.mockClear()
    screen.unmount()
    expect(mockStop).toHaveBeenCalled()
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_VOICE_PACKS
    else process.env.EXPO_PUBLIC_VOICE_PACKS = previous
  }
})
const first = 'a'.repeat(24), second = 'b'.repeat(24)
const press = async (target: Parameters<typeof fireEvent.press>[0]) => {
  await act(async () => { fireEvent.press(target) })
}
beforeEach(() => {
  mockGet.mockReset().mockImplementation(async (path: string) => path.endsWith('diagnostics-consent')
    ? {success:true,data:{available:true,status:'denied',version:'1',revision:'r1',decidedAt:null,audioEligible:false,audioUntil:null}} : {plans:[]})
  mockSync.mockReset().mockResolvedValue({})
  mockSyncState.mockReset().mockResolvedValue({ status: 'idle' })
  mockInvalidate.mockReset().mockResolvedValue(undefined)
})
beforeEach(() => { jest.clearAllMocks(); mockDialogSequence = 0; mockParams = {}; mockEpoch = 1; mockRequest = 'Перенеси на завтра'; mockPost.mockReset(); mockCreateList.mockResolvedValue([]); mockCreateOpen.mockResolvedValue({ _id: 'creation' }); mockList.mockResolvedValue([]); mockOpen.mockResolvedValue({ _id: 'plan', plan: { eventId: second } }) })
const dialogOptions = (sequence = 1) => ({ headers: { 'X-Vedelo-Dialog': `00000000-0000-4000-8000-${String(sequence).padStart(12, '0')}` }, assertCurrent: expect.any(Function) })
afterEach(() => clearSharedDraft())
it('один UUID проходит через выбор и уточнения, новый запрос получает другой', async () => {
  mockPost.mockResolvedValueOnce({ candidates: [{ id: second, title: 'Работа', client: 'Анна' }] })
    .mockResolvedValue({ question: 'Уточните дату' })
  const screen = render(<AiAssistantScreen />)
  await act(async () => undefined)
  const dialogId = screen.getByTestId('dialog-id').props.children
  expect(dialogId).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i)
  await press(screen.getByText('Разобрать тестовую запись'))
  await press(await screen.findByText('Работа · Анна'))
  await screen.findByText('Уточните дату')
  expect(screen.getByTestId('dialog-id').props.children).toBe(dialogId)
  await press(screen.getByText('Разобрать тестовый запрос'))
  expect(mockPost).toHaveBeenCalledTimes(3)
  for (const call of mockPost.mock.calls) expect(call[2]).toEqual({ headers: { 'X-Vedelo-Dialog': dialogId }, assertCurrent: expect.any(Function) })
  await press(screen.getByText('Новый запрос'))
  const next = screen.getByTestId('dialog-id').props.children
  expect(next).not.toBe(dialogId)
  await press(screen.getByText('Разобрать тестовый запрос'))
  expect(mockPost.mock.calls[3][2].headers).toEqual({ 'X-Vedelo-Dialog': next })
})

it('уточнения предложенного плана сохраняют UUID исходного запроса', async () => {
  mockPost.mockResolvedValueOnce(action).mockResolvedValueOnce({ question: 'Новое имя?' }).mockResolvedValueOnce(action)
  const screen = await submit()
  const dialogId = mockPost.mock.calls[0][2]?.headers['X-Vedelo-Dialog']
  expect(dialogId).toBeTruthy()
  await press(await screen.findByText('Уточнить'))
  expect(screen.getByTestId('dialog-id').props.children).toBe(dialogId)
  await press(screen.getByText('Разобрать тестовую запись'))
  await screen.findByText('Новое имя?')
  expect(screen.getByTestId('dialog-id').props.children).toBe(dialogId)
  await press(screen.getByText('Разобрать тестовый запрос'))
  expect(mockPost.mock.calls[1][2].headers).toEqual({ 'X-Vedelo-Dialog': dialogId })
  expect(mockPost.mock.calls[2][2].headers).toEqual({ 'X-Vedelo-Dialog': dialogId })
})

it('настоящий помощник ждёт решения и сохраняет исходный запрос без двойной отправки', async () => {
  let consent = {available:true,status:'unknown',version:'1',revision:'r1',decidedAt:null,audioEligible:false,audioUntil:null}
  mockGet.mockImplementation(async (path: string) => path.endsWith('diagnostics-consent') ? {success:true,data:consent} : {plans:[]})
  mockPost.mockImplementation(async (path: string) => path.endsWith('diagnostics-consent')
    ? {success:true,data:(consent={...consent,status:'allowed',revision:'r2'})} : {question:'Готово',intent:'question'})
  const screen=render(<AiAssistantScreen />)
  await press(screen.getByText('Разобрать тестовый запрос'))
  await screen.findByText('Разрешить сохранение диалогов?')
  expect(mockPost).not.toHaveBeenCalled()
  await press(screen.getByText('Разрешить'))
  await screen.findByText('Готово')
  expect(mockPost.mock.calls.filter(([path])=>path.endsWith('ai-assistant'))).toEqual([
    ['/mobile/v1/events/ai-assistant',{supportsActionPlan:true,text:mockRequest,supportsRecordDraft:true}, dialogOptions()],
  ])
  await press(screen.getByText('Разобрать тестовый запрос'))
  await waitFor(()=>expect(mockPost.mock.calls.filter(([path])=>path.endsWith('ai-assistant'))).toHaveLength(2))
  expect(screen.queryByText('Разрешить сохранение диалогов?')).toBeNull()
})

it('смена аккаунта во время GET согласия не запускает обработку чужого ввода', async () => {
  let finish: (value:unknown)=>void = () => undefined
  mockGet.mockImplementation(async (path:string) => path.endsWith('diagnostics-consent') ? new Promise(resolve=>{finish=resolve}) : {plans:[]})
  const screen=render(<AiAssistantScreen />)
  await press(screen.getByText('Разобрать тестовый запрос'))
  await act(async () => { mockEpoch++; mockSessionChange?.(); finish({success:true,data:{available:true,status:'allowed',version:'1',revision:'old',decidedAt:null,audioEligible:true,audioUntil:null}}) })
  await screen.findByText('Сессия изменилась. Откройте помощника заново.')
  expect(mockPost).not.toHaveBeenCalled()
})

it('a clipboard phone is attached only to its own request, never to a new unrelated instruction', async () => {
  mockPost.mockResolvedValueOnce({ needsClipboardPhone: true }).mockResolvedValue({ question: 'Уточните дату' })
  const screen = render(<AiAssistantScreen />)
  await act(async () => undefined)
  await press(screen.getByText('Разобрать тестовый запрос'))
  fireEvent.changeText(await screen.findByLabelText('Телефон из буфера обмена'), '79992222222')
  await press(screen.getByText('Продолжить с этим телефоном'))
  await screen.findByText('Уточните дату')
  expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: mockRequest, clipboardPhone: '79992222222', supportsRecordDraft: true }, dialogOptions())
  await press(screen.getByText('Новый запрос'))
  mockRequest = 'Создай заявку для другого клиента'
  await press(screen.getByText('Разобрать тестовый запрос'))
  await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(3))
  expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: mockRequest, supportsRecordDraft: true }, dialogOptions(2))
})
it('повтор с телефоном сохраняет голосовой источник и ID из карточки', async () => {
  mockParams = { eventId: first, mode: 'voice' }
  mockRequest = 'Пятнадцатого августа в шесть'
  mockPost.mockResolvedValueOnce({ needsClipboardPhone: true }).mockResolvedValue({ question: 'Уточните дату' })
  const screen = render(<AiAssistantScreen />)
  await act(async () => undefined)
  await press(screen.getByText('Разобрать тестовую запись'))
  fireEvent.changeText(await screen.findByLabelText('Телефон из буфера обмена'), '79992222222')
  await press(screen.getByText('Продолжить с этим телефоном'))
  await screen.findByText('Уточните дату')
  expect(mockPost.mock.calls).toEqual([
    ['/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: mockRequest, eventId: first, inputSource: 'voice' }, dialogOptions()],
    ['/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: mockRequest, eventId: first, inputSource: 'voice', clipboardPhone: '79992222222' }, dialogOptions()],
  ])
})
it('shared text waits for explicit analysis, then creates only a local review and opens the ordinary new form', async () => {
  setSharedDraft({ id: 'share', generation: 'test', mode: 'text', text: 'Создай заявку для Анны' })
  mockParams = { shareDraft: 'share', mode: 'text' }
  const result = { fields: { eventType: 'Заявка' }, clientCreated: false, clientDraft: null }
  mockPost.mockResolvedValue(result)
  const screen = render(<AiAssistantScreen />)
  await screen.findByText('Создай заявку для Анны')
  expect(mockPost).not.toHaveBeenCalled(); expect(mockCreateOpen).not.toHaveBeenCalled()
  expect(readSharedDraft('share', 'test')).toBeNull()
  await press(screen.getByText('Разобрать тестовый запрос'))
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/edit/[id]', params: { id: 'new', aiDraft: 'creation' } }))
  expect(mockCreateOpen).toHaveBeenCalledWith(result, 'Создай заявку для Анны', expect.any(Function))
  expect(mockOpen).not.toHaveBeenCalled()
})
it('an unfinished creation resumes without repeating paid analysis', async () => {
  mockCreateList.mockResolvedValue([{ _id: 'creation', fields: { eventType: 'Сохранённая заявка' }, eventAttempt: { operationId: 'stable' } }])
  const screen = render(<AiAssistantScreen />)
  await press(await screen.findByText('Сохранённая заявка · продолжить сохранение'))
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/edit/[id]', params: { id: 'new', aiDraft: 'creation' } })
  expect(mockPost).not.toHaveBeenCalled()
})
it('a unique search match still requires confirming the target before review', async () => {
  mockPost.mockResolvedValueOnce({ candidates: [{ id: second, title: 'Единственная', client: 'Анна' }] }).mockResolvedValueOnce({ planId: 'plan' })
  const screen = render(<AiAssistantScreen />)
  await act(async () => undefined)
  await press(screen.getByText('Разобрать тестовый запрос'))
  const candidate = await screen.findByText('Единственная · Анна')
  expect(mockPost).toHaveBeenCalledTimes(1)
  expect(mockPush).not.toHaveBeenCalled()
  await press(candidate)
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/edit/[id]', params: { id: second, aiPlan: 'plan' } }))
  expect(mockPost.mock.calls).toEqual([
    ['/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: 'Перенеси на завтра', supportsRecordDraft: true }, dialogOptions()],
    ['/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: 'Перенеси на завтра', eventId: second }, dialogOptions()],
  ])
})
it.each(['light', 'dark'] as const)('ambiguous matches require choosing a record before preparing its plan: %s', async mode => {
  mockPost.mockResolvedValueOnce({ question: 'Выберите запись', candidates: [{ id: first, title: 'Первая', client: 'Анна' }, { id: second, title: 'Вторая', client: 'Анна' }] })
    .mockResolvedValueOnce({ planId: 'plan' })
  const screen = render(<ThemeProvider storage={null} forcedMode={mode}><AiAssistantScreen /></ThemeProvider>)
  await act(async () => undefined)
  await press(screen.getByText('Разобрать тестовый запрос'))
  await screen.findByText('Вторая · Анна')
  expect(mockPost).toHaveBeenCalledTimes(1); expect(mockOpen).not.toHaveBeenCalled(); expect(mockPush).not.toHaveBeenCalled()
  await press(screen.getByText('Вторая · Анна'))
  await waitFor(() => expect(mockPush).toHaveBeenCalledTimes(1))
  expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: 'Перенеси на завтра', eventId: second }, dialogOptions())
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/edit/[id]', params: { id: second, aiPlan: 'plan' } })
})
it('recovery opens the stored plan without a paid request; changing session discards late search', async () => {
  mockList.mockResolvedValue([{ _id: 'saved-plan', plan: { eventId: first, eventTitle: 'Незавершённое' }, attempt: { operationId: 'stable' } }])
  let resolve!: (result: unknown) => void
  mockPost.mockReturnValue(new Promise(done => { resolve = done }))
  const screen = render(<AiAssistantScreen />)
  await press(await screen.findByText('Незавершённое · продолжить сохранение'))
  expect(mockPost).not.toHaveBeenCalled()
  await press(screen.getByText('Разобрать тестовый запрос'))
  await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(1))
  mockEpoch++
  await act(async () => { resolve({ planId: 'late' }) })
  expect(mockOpen).not.toHaveBeenCalled(); expect(mockPush).toHaveBeenCalledTimes(1)
})

it.each([
  ['client', { firstName: 'Анна' }, '/clients/edit/[id]'],
  ['transaction', { type: 'expense', amount: 4000, paymentMethod: 'cash', category: 'travel', date: '2026-12-18T12:20:00.000Z' }, '/finance/edit/[id]'],
  ['personalItem', { kind: 'task', title: 'Документы' }, '/tasks/[id]'],
] as const)('открывает обычную форму %s, данные не попадают в URL', async (entity, fields, pathname) => {
  mockPost.mockResolvedValueOnce({ intent: 'record', recordDraft: { entity, fields } })
  const screen = render(<AiAssistantScreen />)
  await act(async () => undefined)
  mockUuid.mockReturnValueOnce('draft-reference')
  await press(screen.getByText('Разобрать тестовую запись'))
  await waitFor(() => expect(mockPush).toHaveBeenCalledWith({ pathname, params: { id: 'new', aiRecord: 'draft-reference' } }))
  expect(mockPost).toHaveBeenCalledWith('/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: mockRequest, inputSource: 'voice', supportsRecordDraft: true }, dialogOptions())
  expect(mockCreateOpen).not.toHaveBeenCalled()
  expect(mockOpen).not.toHaveBeenCalled()
  const editor = renderHook(() => useAiRecordDraft(mockPush.mock.calls[0][0].params.aiRecord, entity))
  expect(editor.result.current.fields).toMatchObject(fields)
  editor.unmount()
})

const paymentRequest = 'Создай две транзакции для мероприятия, которое прошло 18 декабря в 19:20. Доход на 20 тысяч, расход на 4 тысячи'
const paymentQuestion = 'Обе операции были 18 декабря? Уточните назначение и способ оплаты.'
const matches = [
  { id: first, title: 'Встреча', client: 'Анна', date: '2026-12-18T12:20:00.000Z', localDateLabel: '18.12.2026, 19:20' },
  { id: second, title: 'Юбилей', client: 'Ольга', date: '2026-12-18T12:20:00.000Z', localDateLabel: '18.12.2026, 19:20' },
]
it.each(['light', 'dark'] as const)('голос, выбор, ответ текстом и ещё одно уточнение сохраняют исходное поручение и цель (%s)', async mode => {
  mockRequest = paymentRequest
  mockPost.mockResolvedValueOnce({ intent: 'edit', candidates: matches })
    .mockResolvedValueOnce({ intent: 'edit', question: paymentQuestion })
    .mockResolvedValueOnce({ intent: 'edit', question: 'А расход?' })
    .mockResolvedValueOnce({ planId: 'plan', eventId: second })
  const screen = render(<ThemeProvider storage={null} forcedMode={mode}><AiAssistantScreen /></ThemeProvider>)
  await act(async () => undefined)
  await press(screen.getByText('Разобрать тестовую запись'))
  await press(await screen.findByText('Юбилей · Ольга · 18.12.2026, 19:20'))
  await screen.findByText(paymentQuestion)
  expect(screen.getByText(paymentRequest)).toBeTruthy()
  mockRequest = 'Да, оплата клиента переводом'
  await press(screen.getByText('Разобрать тестовый запрос'))
  await screen.findByText('А расход?')
  const text = `${paymentRequest}\nВопрос помощника: ${paymentQuestion}\nУточнение: ${mockRequest}`
  expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text, eventId: second, inputSource: 'voice' }, dialogOptions())
  mockRequest = 'За дорогу наличными'
  await press(screen.getByText('Разобрать тестовую запись'))
  await waitFor(() => expect(mockOpen).toHaveBeenCalledTimes(1))
  expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-assistant', { supportsActionPlan: true,
    text: `${text}\nВопрос помощника: А расход?\nУточнение: За дорогу наличными`, eventId: second, inputSource: 'voice',
  }, dialogOptions())
  expect(mockCreateOpen).not.toHaveBeenCalled()
})

it('позволяет сменить выбранную работу без повторного поиска и начать новый запрос без старой цели', async () => {
  mockRequest = paymentRequest
  mockPost.mockResolvedValueOnce({ candidates: matches }).mockResolvedValue({ intent: 'edit', question: paymentQuestion })
  const screen = render(<AiAssistantScreen />)
  await act(async () => undefined)
  await press(screen.getByText('Разобрать тестовый запрос'))
  await press(await screen.findByText(/Встреча · Анна/))
  await press(await screen.findByText('Выбрать другую запись'))
  expect(mockPost).toHaveBeenCalledTimes(2)
  await press(screen.getByText(/Юбилей · Ольга/))
  await screen.findByText(paymentQuestion)
  expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: paymentRequest, eventId: second }, dialogOptions())
  await press(screen.getByText('Новый запрос'))
  mockRequest = 'Создай заявку на свадьбу'
  await press(screen.getByText('Разобрать тестовый запрос'))
  await waitFor(() => expect(mockPost).toHaveBeenLastCalledWith('/mobile/v1/events/ai-assistant', { supportsActionPlan: true, text: mockRequest, supportsRecordDraft: true }, dialogOptions(2)))
})

it('ошибка после уточнения сохраняет вопрос, повтор не дублирует текст и не открывает создание из карточки', async () => {
  mockParams = { eventId: first }
  mockRequest = paymentRequest
  mockPost.mockResolvedValueOnce({ intent: 'edit', question: paymentQuestion })
    .mockRejectedValueOnce(new Error('Нет сети')).mockResolvedValueOnce({ fields: { eventType: 'Неверная запись' } })
  const screen = render(<AiAssistantScreen />)
  await act(async () => undefined)
  await press(screen.getByText('Разобрать тестовый запрос'))
  await screen.findByText(paymentQuestion)
  mockRequest = 'Оплата переводом и дорога наличными'
  await press(screen.getByText('Разобрать тестовую запись'))
  await screen.findByText('Нет сети')
  expect(screen.getByText(paymentQuestion)).toBeTruthy()
  await press(screen.getByText('Разобрать тестовую запись'))
  await screen.findByText(/Ответ не соответствует/)
  expect(mockPost.mock.calls[2]).toEqual(mockPost.mock.calls[1])
  expect(mockPost.mock.calls[2][1]).toEqual({ supportsActionPlan: true, eventId: first, text: `${paymentRequest}\nВопрос помощника: ${paymentQuestion}\nУточнение: ${mockRequest}` })
  expect(mockCreateOpen).not.toHaveBeenCalled()
})

const actionStep = {
  entity: 'client', operation: 'update', description: 'Анна Тестова',
  changes: [{ field: 'firstName', label: 'Имя', before: 'Анна', after: 'Аня' }],
}
const action = {
  actionPlan: true, planId: first, title: 'Изменить клиента', steps: [actionStep], completed: [],
}
const chain = {
  ...action, title: 'Создать карточку и задачу', steps: [
    { ...actionStep, operation: 'create' },
    { entity: 'task', operation: 'create', description: 'Позвонить завтра', changes: [{ field: 'title', label: 'Название', before: null, after: 'Звонок' }] },
  ],
}
const submit = async () => {
  const screen = render(<AiAssistantScreen />)
  await act(async () => undefined)
  await press(screen.getByText('Разобрать тестовый запрос'))
  return screen
}
it.each(['client', 'personalItem', 'transaction'])('закрепляет самостоятельную запись %s при уточнении, отмена не вызывает apply', async entity => {
  const target = { entity, id: second }
  mockPost.mockResolvedValueOnce({ recordCandidates: [{ ...target, label: 'Подходящая запись' }] })
    .mockResolvedValueOnce({ question: 'Что исправить?' })
    .mockResolvedValueOnce({ ...action, steps: [{ ...actionStep, entity }] })
  const screen = await submit()
  await press(await screen.findByText('Подходящая запись'))
  await screen.findByText('Что исправить?')
  mockRequest = 'Исправь имя'
  await press(screen.getByText('Разобрать тестовую запись'))
  await screen.findByText('Имя: Анна → Аня')
  expect(mockPost.mock.calls[2][1]).toEqual({
    supportsActionPlan: true, supportsRecordDraft: true, recordTarget: target,
    text: 'Перенеси на завтра\nВопрос помощника: Что исправить?\nУточнение: Исправь имя',
  })
  await press(screen.getByText('Отмена'))
  expect(mockPost).toHaveBeenCalledTimes(3)
  expect(mockOpen).not.toHaveBeenCalled()
  expect(mockPush).not.toHaveBeenCalled()
})
it('план правок мероприятия уточняется до открытия обычного редактора', async () => {
  mockParams = { eventId: first }
  const plan = {
    canRevise: true, planId: first, eventId: first, eventTitle: 'Свадьба', expiresAt: '2027-01-01',
    eventPatch: {}, clientPatch: null, steps: [actionStep], completed: [],
  }
  mockOpen.mockResolvedValueOnce({ _id: second, plan: { eventId: first } })
  mockPost.mockResolvedValueOnce(plan).mockResolvedValueOnce({ ...plan, planId: second })
  const screen = await submit()
  await press(await screen.findByText('Уточнить'))
  mockRequest = 'Вторая 4500'
  await press(screen.getByText('Разобрать тестовую запись'))
  await screen.findByText('Открыть в редакторе')
  expect(mockPost.mock.calls[1][1]).toEqual({ supportsActionPlan: true, actionPlan: false, revisePlanId: first, text: 'Вторая 4500' })
  expect(mockOpen).not.toHaveBeenCalled()
  await press(screen.getByText('Открыть в редакторе'))
  await waitFor(() => expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ planId: second, eventId: first }), expect.any(Function)))
  expect(mockPush).toHaveBeenCalledWith({ pathname: '/events/edit/[id]', params: { id: first, aiPlan: second } })
})
it('сохраняет составной запрос до выбора цели при вопросе о новой записи', async () => {
  mockRequest = 'Создай клиента и задачу'
  mockPost.mockResolvedValueOnce({ question: 'Имя клиента?' }).mockResolvedValueOnce(chain)
  const screen = await submit()
  await screen.findByText('Имя клиента?')
  mockRequest = 'Анна'
  await press(screen.getByText('Разобрать тестовую запись'))
  await screen.findByText('Создать карточку и задачу')
  expect(mockPost.mock.calls[1][1].text).toBe('Создай клиента и задачу\nВопрос помощника: Имя клиента?\nУточнение: Анна')
})
it('сохраняет только исправленный план после дополнительного вопроса и синхронизирует данные', async () => {
  const corrected = { ...action, planId: second, steps: [{ ...actionStep, changes: [{ ...actionStep.changes[0], after: 'Аннушка' }] }] }
  mockPost.mockResolvedValueOnce(action).mockResolvedValueOnce({ question: 'Новое имя?' })
    .mockResolvedValueOnce(corrected).mockResolvedValueOnce({ ...corrected, done: true, completed: [0] })
  const screen = await submit()
  await press(await screen.findByText('Уточнить'))
  mockRequest = 'Другое имя'
  await press(screen.getByText('Разобрать тестовый запрос'))
  await screen.findByText('Новое имя?')
  mockRequest = 'Аннушка'
  await press(screen.getByText('Разобрать тестовую запись'))
  await screen.findByText('Имя: Анна → Аннушка')
  expect(mockPost.mock.calls[2][1]).toEqual({
    supportsActionPlan: true, actionPlan: true, revisePlanId: first,
    text: 'Другое имя\nВопрос помощника: Новое имя?\nУточнение: Аннушка',
  })
  expect(mockPost).toHaveBeenCalledTimes(3)
  await press(screen.getByText('Сохранить изменения'))
  await screen.findByText('Изменения сохранены.')
  expect(mockPost.mock.calls[3].slice(0, 2)).toEqual(['/events/ai-edit', { mode: 'apply', planId: second, actionPlan: true }])
  await waitFor(() => expect(mockInvalidate).toHaveBeenCalledWith({ queryKey: ['cached-entities'] }))
  expect(mockSync).toHaveBeenCalledTimes(1)
  expect(screen.queryByText('Сохранить изменения')).toBeNull()
})
it('при частичном результате блокирует исправления, а повтор применяет тот же план', async () => {
  mockPost.mockResolvedValueOnce(chain).mockResolvedValueOnce({ ...chain, completed: [0], conflict: true, error: 'Данные изменились' })
    .mockResolvedValueOnce({ ...chain, completed: [0, 1], done: true })
  const screen = await submit()
  await press(await screen.findByText('Сохранить изменения'))
  await screen.findByText(/Подтверждено действий: 1 из 2/)
  expect(screen.getByText('Данные изменились')).toBeTruthy()
  expect(screen.queryByText('Уточнить')).toBeNull()
  await press(screen.getByText('Продолжить сохранение'))
  await screen.findByText('Изменения сохранены.')
  expect(mockPost.mock.calls[1][1]).toEqual({ mode: 'apply', actionPlan: true, planId: first })
  expect(mockPost.mock.calls[2][1]).toEqual(mockPost.mock.calls[1][1])
})
it('возвращается к незавершённой группе без платного анализа, безопасно повторяет после потери ответа', async () => {
  mockGet.mockResolvedValueOnce({ plans: [{ ...chain, completed: [0] }] })
  mockPost.mockRejectedValueOnce(new Error('Связь прервалась')).mockResolvedValueOnce({ ...chain, completed: [0, 1], done: true })
  const screen = render(<AiAssistantScreen />)
  await press(await screen.findByText('Создать карточку и задачу · 1 из 2'))
  expect(mockGet).toHaveBeenCalledWith('/events/ai-edit?pendingActions=1')
  expect(mockPost).not.toHaveBeenCalled()
  expect(screen.queryByText('Уточнить')).toBeNull()
  await press(screen.getByText('Продолжить сохранение'))
  await screen.findByText('Связь прервалась')
  await press(screen.getByText('Вернуться позже'))
  await press(screen.getByText('Создать карточку и задачу · 1 из 2'))
  await press(screen.getByText('Продолжить сохранение'))
  await screen.findByText('Изменения сохранены.')
  expect(mockPost.mock.calls.map(call => call[1])).toEqual(Array(2).fill({ mode: 'apply', actionPlan: true, planId: first }))
  await press(screen.getByText('Готово'))
  expect(screen.queryByText('Незавершённые действия')).toBeNull()
})
it('закрывает предпросмотр при смене аккаунта и не применяет запоздалый ответ', async () => {
  let resolve!: (value: unknown) => void
  mockPost.mockResolvedValueOnce(chain).mockReturnValueOnce(new Promise(done => { resolve = done }))
  const screen = await submit()
  await press(await screen.findByText('Сохранить изменения'))
  await waitFor(() => expect(mockPost).toHaveBeenCalledTimes(2))
  act(() => { mockEpoch++; mockSessionChange?.() })
  await act(async () => { resolve({ ...chain, completed: [0, 1], done: true }) })
  expect(screen.queryByText('Анна Тестова')).toBeNull()
  expect(screen.queryByText('Изменения сохранены.')).toBeNull()
  expect(mockSync).not.toHaveBeenCalled()
})
it('после успешной записи и потери сети повторяет только синхронизацию', async () => {
  mockSyncState.mockResolvedValueOnce({ status: 'offline' })
  mockPost.mockResolvedValueOnce(chain).mockResolvedValueOnce({ ...chain, completed: [0, 1], done: true })
  const screen = await submit()
  await press(await screen.findByText('Сохранить изменения'))
  await press(await screen.findByText('Повторить синхронизацию'))
  await waitFor(() => expect(screen.queryByText('Повторить синхронизацию')).toBeNull())
  expect(mockSync).toHaveBeenCalledTimes(2)
  expect(mockPost).toHaveBeenCalledTimes(2)
})
