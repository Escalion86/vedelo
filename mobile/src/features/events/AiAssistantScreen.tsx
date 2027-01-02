import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { Text } from 'react-native'
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router'
import { z } from 'zod'
import { randomUUID } from 'expo-crypto'
import { api } from '../../shared/api/client'
import { useDiagnosticsConsent } from './useDiagnosticsConsent'
import { getAuthSessionEpoch, subscribeAuthSession } from '../../shared/auth/tokenStore'
import { localDataEpoch } from '../../shared/storage/localEntityCoordination'
import { Button, ErrorNotice, Field, Notice, PageHeader, Screen, SectionTitle, Surface } from '../../shared/ui/components'
import { useTheme } from '../../shared/ui/ThemeProvider'
import { useAuth } from '../../shared/auth/AuthProvider'
import { privateVoice, speakHere, stopVoice } from '../../shared/native/localVoice'
import { VoiceDraftSection, type AiAssistantInputSource } from './VoiceDraftSection'
import { aiReviewError, listAiReviews, openAiReview, type AiReview } from './aiReview'
import { listAiCreateReviews, openAiCreateReview, type AiCreateReview } from './aiCreateReview'
import { consumeSharedDraft, readSharedDraft } from '../../shared/native/shareDraft'
import { deviceSession } from '../../shared/native/device'
import { aiRecordLabel } from './aiRecordLabel'
import { prepareAiRecordRoute } from './aiRecordDraft'
import { AiAssistantReview } from './AiAssistantReview'
import { actionPlanSchema, aiPlanSchema, pendingActionsSchema, recordCandidateSchema, type ActionPlan, type AssistantPlan } from './aiPlanContract'

const candidateSchema = z.object({
  id: z.string().regex(/^[a-f0-9]{24}$/i), title: z.string(), client: z.string(),
  date: z.string().nullish(), localDateLabel: z.string().nullish(),
})
const resultSchema = z.object({
  candidates: z.array(candidateSchema).optional(), recordCandidates: z.array(recordCandidateSchema).optional(), intent: z.string().optional(),
  question: z.string().optional(), needsClipboardPhone: z.boolean().optional(),
})
type Candidate = z.infer<typeof candidateSchema> | z.infer<typeof recordCandidateSchema>
const label = (item: Candidate) => 'entity' in item ? item.label : aiRecordLabel(item)
type Instruction = { text: string; inputSource: AiAssistantInputSource; clipboardPhone?: string }
type Turn = {
  request: Instruction; selected?: Candidate; candidates: Candidate[]; question: string
  mode: 'phone' | 'choose' | 'answer' | 'message'; index: number
}

export default function AiAssistantScreen() {
  return process.env.EXPO_PUBLIC_VOICE_PACKS === '1' ? <PrivateAssistant /> : <Assistant local={false} />
}

function PrivateAssistant() {
  const { user } = useAuth()
  return <Assistant key={user?._id} local={privateVoice(user)} />
}

function Assistant({ local }: { local: boolean }) {
  const inFocus = useRef(false)
  const privacy = useDiagnosticsConsent()
  const { palette } = useTheme()
  const params = useLocalSearchParams<{ eventId?: string; mode?: string; shareDraft?: string }>()
  const [entry] = useState(params)
  const [sharedDraft, setSharedDraft] = useState(() => entry.shareDraft ? readSharedDraft(entry.shareDraft, deviceSession()?.generation) : null)
  useEffect(() => { if (sharedDraft) consumeSharedDraft(sharedDraft.id, sharedDraft.generation) }, [sharedDraft])
  const auth = useSyncExternalStore(subscribeAuthSession, getAuthSessionEpoch)
  const [scope] = useState(() => ({ epoch: localDataEpoch(), auth }))
  const alive = useRef(true), working = useRef(false)
  const current = useCallback(() => alive.current && scope.epoch === localDataEpoch() && scope.auth === getAuthSessionEpoch(), [scope])
  const assertCurrent = useCallback(() => { if (!current()) throw new Error('SESSION_CHANGED') }, [current])
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const [pending, setPending] = useState<AiReview[]>([])
  const [actions, setActions] = useState<ActionPlan[]>([])
  const [pendingError, setPendingError] = useState(false)
  const [dialogId, setDialogId] = useState(randomUUID)
  const [preview, setPreview] = useState<{ plan: AssistantPlan; resume: boolean; dialogId: string } | null>(null)
  const pendingRequest = useRef(0)
  const [creations, setCreations] = useState<AiCreateReview[]>([])
  const [turn, setTurn] = useState<Turn | null>(null)
  const [phone, setPhone] = useState('')
  const [choosing, setChoosing] = useState('')
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const loadActions = useCallback(async () => {
    if (entry.eventId || !current()) return
    const requestId = ++pendingRequest.current
    try {
      const { plans } = pendingActionsSchema.parse(await api.get('/events/ai-edit?pendingActions=1'))
      if (!current() || requestId !== pendingRequest.current) return
      setActions(plans.filter(item => !item.done))
      setPendingError(false)
    } catch (reason) {
      if (!current() || requestId !== pendingRequest.current) return
      // Servers predating action plans reject this GET without a planId.
      if (![400, 404].includes((reason as { status?: number })?.status || 0)) setPendingError(true)
    }
  }, [current, entry.eventId])
  useFocusEffect(useCallback(() => {
    let focused = true
    inFocus.current = true
    void loadActions()
    Promise.all([listAiReviews(), entry.eventId ? [] : listAiCreateReviews()]).then(([items, drafts]) => { if (focused && current()) {
      setPending(items.filter(item => !entry.eventId || item.plan.eventId === entry.eventId)); setCreations(drafts)
    } })
      .catch(() => { if (focused && current()) setError('Не удалось прочитать незавершённые изменения') })
    return () => { focused = false; inFocus.current = false; stopVoice(); pendingRequest.current++ }
  }, [current, entry.eventId, loadActions]))
  const open = (review: AiReview) => router.push({ pathname: '/events/edit/[id]', params: { id: review.plan.eventId, aiPlan: review._id } } as never)
  const openCreate = (review: AiCreateReview) => router.push({ pathname: '/events/edit/[id]', params: { id: 'new', aiDraft: review._id } } as never)
  const reset = () => {
    stopVoice()
    setDialogId(randomUUID())
    setTurn(null)
    setPhone('')
    setError('')
    setSharedDraft(null)
  }
  const analyze = async (request: Instruction, selected?: Candidate) => {
    if (!current() || working.current) return
    stopVoice()
    const { text, inputSource, clipboardPhone } = request
    const record = selected && 'entity' in selected ? selected : undefined
    const eventId = entry.eventId || (!record ? selected?.id : undefined)
    working.current = true; setBusy(true); setError(''); setChoosing(selected?.id || '')
    try {
      if (!await privacy.ensure() || !current()) return
      // Searching never guesses one of several matching records.
      const result = await api.post<Record<string, unknown>>('/mobile/v1/events/ai-assistant', {
        text,
        supportsActionPlan: true,
        ...(eventId ? { eventId } : { supportsRecordDraft: true }),
        ...(record ? { recordTarget: { entity: record.entity, id: record.id } } : {}),
        ...(inputSource === 'voice' ? { inputSource } : {}),
        ...(clipboardPhone ? { clipboardPhone } : {}),
      }, { headers: { 'X-Vedelo-Dialog': dialogId }, assertCurrent })
      if (!current()) return
      if ((eventId || record) && (result.recordDraft || result.fields ||
        (eventId && (result.actionPlan || (result.planId && result.eventId && result.eventId !== eventId))) ||
        (record && result.planId && !result.actionPlan)))
        throw new Error('Ответ не соответствует выбранной записи. Проверьте запрос.')
      if (result.actionPlan || (result.planId && result.canRevise === true)) {
        const plan = result.actionPlan ? actionPlanSchema.parse(result) : aiPlanSchema.parse(result)
        reset()
        setPreview({ plan, resume: false, dialogId })
        return
      }
      if (!eventId && result.intent === 'record') {
        const route = prepareAiRecordRoute(result.recordDraft)
        reset()
        router.push(route as never)
        return
      }
      if (result.planId) {
        const review = await openAiReview(result, current)
        if (current()) { reset(); open(review) }
        return
      }
      if (result.fields) {
        const review = await openAiCreateReview(result, text, current)
        if (current()) { reset(); openCreate(review) }
        return
      }
      const response = resultSchema.parse(result)
      const candidates = selected ? turn?.candidates || [] : response.recordCandidates || response.candidates || []
      const mode = response.needsClipboardPhone ? 'phone' : !selected && !eventId && candidates.length ? 'choose'
        : response.intent === 'question' ? 'message' : 'answer'
      const question = response.question || (mode === 'choose' ? 'Выберите запись для изменения' : 'Уточните запрос.')
      if (local && inFocus.current && inputSource === 'voice') {
        void speakHere(question).catch(() => {
          if (current() && inFocus.current) setError('Не удалось озвучить ответ. Проверьте пакет Silero.')
        })
      }
      // Commit only a successful turn. On errors the previous question and unsent reply stay editable.
      setTurn({ request, selected, candidates, question, mode, index: (turn?.index ?? 0) + 1 })
      setPhone('')
    } catch (reason) { if (current()) setError(aiReviewError(reason)) }
    finally { working.current = false; if (current()) { setBusy(false); setChoosing('') } }
  }
  if (auth !== scope.auth || !current()) return <Screen><ErrorNotice message="Сессия изменилась. Откройте помощника заново." /></Screen>
  if (preview) return <AiAssistantReview initial={preview.plan} resume={preview.resume} dialogId={preview.dialogId} current={current}
    open={open} onClose={() => setPreview(null)} onProgress={plan => {
      pendingRequest.current++
      setActions(previous => [...(plan.done ? [] : [plan]), ...previous.filter(item => item.planId !== plan.planId)])
    }} />
  return <Screen keyboardShouldPersistTaps="handled"><PageHeader title={entry.eventId ? 'Изменить с ИИ' : 'Помощник ИИ'} />
    {privacy.ui}
    {!turn && actions.length ? <Surface><SectionTitle>Незавершённые действия</SectionTitle>
      {actions.map(plan => <Button key={plan.planId} title={`${plan.title} · ${plan.completed.length} из ${plan.steps.length}`}
        variant="secondary" disabled={busy} onPress={() => setPreview({ plan, resume: true, dialogId })} />)}
    </Surface> : null}
    {!turn && pendingError ? <Surface>
      <Notice tone="warning" message="Не удалось проверить незавершённые действия." />
      <Button title="Повторить проверку" variant="secondary" disabled={busy} onPress={() => void loadActions()} />
    </Surface> : null}
    {!turn ? <Notice message={entry.eventId
      ? 'Опишите изменения для этой записи. Перед сохранением проверьте предложения помощника.'
      : 'Опишите голосом или текстом, что создать или изменить. Можно добавить клиента, транзакцию, задачу или событие.'} /> : null}
    {turn?.selected ? <Surface>
      <SectionTitle>{label(turn.selected)}</SectionTitle>
      {turn.candidates.length > 1 ? <Button title="Выбрать другую запись" variant="secondary" disabled={busy}
        onPress={() => { setError(''); setTurn({ ...turn, selected: undefined, mode: 'choose', question: 'Выберите запись для изменения' }) }} /> : null}
    </Surface> : null}
    {turn ? <Notice message={turn.question} /> : null}
    {turn?.mode === 'choose' ? <>
      {turn.candidates.map(candidate => <Button key={candidate.id} usesAi variant="secondary" title={label(candidate)}
        loading={choosing === candidate.id} disabled={busy} onPress={() => void analyze(turn.request, candidate)} />)}
      <Button title="Уточнить поиск" variant="secondary" disabled={busy}
        onPress={() => { setError(''); setTurn({ ...turn, mode: 'answer', question: 'Уточните, какую запись найти.' }) }} />
    </> : turn?.mode === 'phone' ? <Surface>
      <Field label="Телефон из буфера обмена" value={phone} onChangeText={setPhone} keyboardType="phone-pad" editable={!busy} />
      <Button title="Продолжить с этим телефоном" usesAi onPress={() => void analyze({ ...turn.request, clipboardPhone: phone.trim() }, turn.selected)}
        loading={busy} disabled={!phone.trim()} />
    </Surface> : turn?.mode === 'answer' ? (
      <VoiceDraftSection key={turn.index} dialogId={dialogId} initialMode="voice" followUp beforeProcess={privacy.ensure} onApply={() => {}} onAnalyzeText={answer => analyze({
        ...turn.request,
        text: `${turn.request.text}\nВопрос помощника: ${turn.question}\nУточнение: ${answer}`,
      }, turn.selected)} />
    ) : (
      <VoiceDraftSection key={turn?.index ?? 0} initialMode={entry.mode === 'text' || sharedDraft ? 'text' : 'voice'}
        dialogId={dialogId}
        beforeProcess={privacy.ensure}
        initialText={sharedDraft?.text} onApply={() => {}} onAnalyzeText={(text, inputSource) => analyze({ text, inputSource }, turn?.selected)} />
    )}
    {error ? <ErrorNotice message={error} /> : null}
    {turn && (turn.mode !== 'message' || turn.selected) ? <>
      <Button title="Новый запрос" variant="secondary" disabled={busy} onPress={reset} />
      <Surface>
        <SectionTitle>Ваш запрос</SectionTitle>
        <Text selectable style={{ color: palette.text }}>{turn.request.text}</Text>
      </Surface>
    </> : null}
    {pending.length ? <Surface><SectionTitle>Незавершённые изменения</SectionTitle>{pending.map(item => <Button key={item._id} title={`${item.plan.eventTitle} · ${item.attempt ? 'продолжить сохранение' : 'проверить предложения'}`} variant="secondary" disabled={busy} onPress={() => open(item)} />)}</Surface> : null}
    {creations.length ? <Surface><SectionTitle>Незавершённые заявки</SectionTitle>{creations.map(item => <Button key={item._id} title={`${typeof item.fields.eventType === 'string' ? item.fields.eventType : 'Новая заявка'} · ${item.eventAttempt ? 'продолжить сохранение' : 'проверить форму'}`} variant="secondary" disabled={busy} onPress={() => openCreate(item)} />)}</Surface> : null}
  </Screen>
}
