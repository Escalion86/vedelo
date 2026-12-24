'use client'

import AiBadge from '@components/AiBadge'
import AiPlanReview from '@components/AiPlanReview'
import AiDiagnosticsConsent from '@components/AiDiagnosticsConsent'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import AppButton from '@components/AppButton'
import Textarea from '@components/Textarea'
import Input from '@components/Input'
import Notice from '@components/Notice'
import VoiceDraftOverlay from '@components/VoiceDraftOverlay'
import VoiceClarificationOverlay from '@components/VoiceClarificationOverlay'
import Modal from '@layouts/modals/Modal'
import openPersonalItem from '@layouts/modals/modalsFunc/personalItemFunc'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { parseClipboardPhone, requestsClipboardPhone } from '@helpers/aiAssistantClipboard.mjs'
import { queryKeys } from '@helpers/queryKeys'
import { apiJson } from '@helpers/apiClient'
import { aiEventEditorOptions } from '@helpers/aiEventEditor.mjs'
import useSnackbar from '@helpers/useSnackbar'
import copyToClipboard from '@helpers/copyToClipboard'
import { explicitAiEventRequestKind } from '@helpers/aiEventRequestKind.mjs'


const candidateLabel = (candidate) => {
  if (candidate.entity) return candidate.label
  const date = candidate.localDateLabel || (candidate.date
    ? new Date(candidate.date).toLocaleString('ru-RU', { dateStyle: 'short', timeStyle: 'short' })
    : 'Без даты')
  return `${candidate.client} · ${candidate.title} · ${date}`
}

const RecordPicker = ({ candidates, onSelect, busy }) => (
  <div className="flex min-w-0 flex-col gap-2">
    {candidates.map((candidate) => (
      <AppButton key={`${candidate.entity || 'event'}-${candidate.id}`} variant="secondary" fullWidth disabled={busy} className="justify-start whitespace-normal text-left" onClick={() => onSelect(candidate)}>
        <span className="min-w-0 break-words">{candidateLabel(candidate)}</span><AiBadge />
      </AppButton>
    ))}
  </div>
)

function SelectedRecord({ candidate, onChange, busy }) {
  if (!candidate) return null
  return <div className="flex min-w-0 flex-wrap items-center gap-2">
    <p className="min-w-0 break-words font-semibold">{candidateLabel(candidate)}</p>
    {onChange ? <AppButton variant="secondary" size="sm" onClick={onChange} disabled={busy}>Изменить выбор</AppButton> : null}
  </div>
}

// Keep only visible conversation turns in memory. Never copy raw API payloads,
// candidate lists, clipboard attachments or the truncated overlay text.
function withReply(turns, message, result) {
  const next = [...turns, { who: 'Вы', message }]
  const response = result.question || result.title
  if (response) next.push({ who: 'ИИ', message: response })
  return next
}

function DialogActions({ turns, onManual, voice, busy }) {
  const [copyState, setCopyState] = useState('')
  const dialog = turns.map(({ who, message }) => `${who}: ${message}`).join('\n\n')
  const copy = async () => {
    try {
      await copyToClipboard(dialog)
      setCopyState('copied')
    } catch { setCopyState('denied') }
  }
  return <div className="w-full min-w-0">
    <div className={`flex flex-wrap items-center gap-x-3 ${voice ? 'justify-center' : ''}`}>
      {onManual ? <button type="button" className="min-h-11 cursor-pointer rounded px-2 text-sm font-medium underline decoration-current/40 underline-offset-4 hover:decoration-current focus-visible:outline-2 disabled:opacity-50" disabled={busy} onClick={onManual}>
        Заполнить вручную
      </button> : null}
      <button type="button" aria-label="Скопировать диалог" onClick={copy}
        className={`min-h-11 cursor-pointer rounded px-2 text-xs hover:underline focus-visible:outline-2 ${voice ? 'text-white/75 hover:text-white' : 'text-[var(--cabinet-muted)] hover:text-[var(--cabinet-ink)]'}`}>
        <span role="status">{copyState === 'copied' ? 'Диалог скопирован' : 'Скопировать диалог'}</span>
      </button>
    </div>
    {copyState === 'denied' ? <>
      <p role="alert" className="mb-1 text-sm">Не удалось скопировать. Выделите текст и скопируйте вручную.</p>
      <textarea aria-label="Текст диалога" readOnly value={dialog} onFocus={event => event.target.select()} rows={3}
        className="w-full rounded border border-current bg-transparent p-2 text-sm" />
    </> : null}
  </div>
}

function Clarification({ question, requestText, actions, answer, onAnswer, onDictate, onSubmit, selection, busy, error }) {
  const fullRequest = `${requestText}\nВопрос помощника: ${question}\nУточнение: ${answer.trim()}`
  const tooLong = fullRequest.length > 12000
  return <div className="flex min-w-0 flex-col gap-3">
    <SelectedRecord {...selection} />
    <p className="whitespace-pre-wrap break-words text-sm">{requestText}</p>
    <Notice tone="info">{question}</Notice>
    {onSubmit ? <>
      <Textarea label="Ваш ответ" value={answer} onChange={onAnswer} rows={2} maxLength={12000} disabled={busy} fullWidth />
      {tooLong || error ? <Notice tone="error" role="alert">{tooLong ? 'Сократите запрос и ответ до 12 000 символов.' : error}</Notice> : null}
      <div className="flex flex-wrap gap-2">
        <AppButton variant="secondary" disabled={busy} onClick={onDictate}>Продиктовать ответ<AiBadge /></AppButton>
        <AppButton disabled={busy || tooLong || !answer.trim()} onClick={() => onSubmit(fullRequest)}>Разобрать уточнение<AiBadge /></AppButton>
      </div>
    </> : null}
    {actions}
  </div>
}

export default function AiEditAssistant(props) {
  return <AiDiagnosticsConsent onCancel={props.closeModal}><AiEditAssistantContent {...props} /></AiDiagnosticsConsent>
}

function AiEditAssistantContent({
  eventId: initialEventId = null, mode = 'text', unified = false,
  standaloneVoice = false, initialClient,
  setOnShowOnCloseConfirmDialog, setDisableConfirm, setDisableDecline,
  setOnCloseButtonFunc, closeModal,
}) {
  const terms = useWorkItemTerminology()
  const snackbar = useSnackbar()
  const queryClient = useQueryClient()
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const clientId = initialClient?._id
  const [selected, setSelected] = useState(null)
  const [candidates, setCandidates] = useState([])
  const [pendingPlans, setPendingPlans] = useState([])
  const [revision, setRevision] = useState(null)
  const [previousSteps, setPreviousSteps] = useState(null)
  const [answer, setAnswer] = useState('')
  const [text, setText] = useState('')
  const [turns, setTurns] = useState([])
  const [voice, setVoice] = useState(mode === 'voice')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState(null)
  const [error, setError] = useState('')
  const [applyStarted, setApplyStarted] = useState(false)
  const [clipboardPhone, setClipboardPhone] = useState('')
  // Только для связи этапов одной беседы, не для авторизации и не в тексте ИИ.
  const [dialogId] = useState(() => globalThis.crypto?.randomUUID?.())
  const inputSource = useRef('text')
  const inFlight = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false }
  }, [])
  useEffect(() => {
    if (!unified || clientId || initialEventId || standaloneVoice) return
    const controller = new AbortController()
    apiJson('/api/events/ai-edit?pendingActions=1', { cache: 'no-store', signal: controller.signal })
      .then((response) => {
        if (!controller.signal.aborted && Array.isArray(response?.plans))
          setPendingPlans(response.plans.filter((plan) => plan.actionPlan && plan.planId && !plan.done && plan.steps?.length))
      })
      .catch(() => {
        if (!controller.signal.aborted) setPendingPlans(null)
      })
    return () => controller.abort()
  }, [unified, clientId, initialEventId, standaloneVoice])
  const [pendingVoiceRequest, setPendingVoiceRequest] = useState(false)
  const prepareRef = useRef(null)
  const wantsClipboard = !clientId && (requestsClipboardPhone(text) || result?.needsClipboardPhone || Boolean(clipboardPhone))
  const matches = result?.recordCandidates || result?.candidates
  const clarifying = Boolean(result?.question && !matches?.length &&
    !result.needsClipboardPhone && !result.clipboardNotice && result.intent !== 'question')
  const closeVoice = useCallback(() => {
    if (standaloneVoice && !clarifying && !revision) closeModal?.()
    else setVoice(false)
  }, [standaloneVoice, closeModal, clarifying, revision])
  const receiveTranscript = useCallback((transcript) => {
    setVoice(false)
    if (revision) {
      setRevision((current) => ({ ...current, text: [current.text, transcript].filter(Boolean).join(' ') }))
      return
    }
    if (clarifying) {
      setAnswer((current) => [current, transcript].filter(Boolean).join(' '))
      return
    }
    inputSource.current = 'voice'
    setText((current) => [current, transcript].filter(Boolean).join('\n'))
    setResult(null)
    if (standaloneVoice) setPendingVoiceRequest(true)
  }, [standaloneVoice, clarifying, revision])

  useEffect(() => {
    setOnShowOnCloseConfirmDialog?.(Boolean(text && !result?.done))
    setDisableConfirm?.(busy || voice)
    setDisableDecline?.(busy || voice)
    setOnCloseButtonFunc?.(() => {
      if (busy || voice) return
      if (text && !result?.done) modalsFunc.confirm({ onConfirm: closeModal })
      else closeModal?.()
    })
  }, [text, result?.done, busy, voice, setOnShowOnCloseConfirmDialog, setDisableConfirm, setDisableDecline, setOnCloseButtonFunc, closeModal, modalsFunc])

  const request = async (body) => {
    const response = await fetch('/api/events/ai-edit', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(dialogId && { 'X-Vedelo-Dialog': dialogId }) },
      body: JSON.stringify(body),
    })
    const payload = await response.json()
    if (!response.ok) throw Object.assign(new Error(payload.error || 'Не удалось выполнить запрос'), { status: response.status })
    return payload
  }

  const readClipboard = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const phone = parseClipboardPhone(await navigator.clipboard.readText())
      if (!phone) throw new Error('В буфере должен быть один телефон. Скопируйте только номер или вставьте его в поле ниже.')
      setClipboardPhone(phone)
      setResult({ clipboardNotice: true, question: 'Телефон вставлен. Проверьте номер и продолжите обработку запроса.' })
    } catch (err) {
      setError(err instanceof TypeError || err?.name === 'NotAllowedError'
        ? 'Браузер не разрешил чтение буфера. Вставьте телефон вручную в поле ниже.' : err.message)
    } finally { inFlight.current = false; setBusy(false) }
  }
  const openEditor = async (plan) => {
    const payload = await apiJson(`/api/events/${plan.eventId}`, { cache: 'no-store' })
    if (!mounted.current) return
    const options = aiEventEditorOptions(plan, payload.data)
    queryClient.setQueryData(queryKeys.event(plan.eventId), payload.data)
    closeModal?.()
    modalsFunc.event?.edit?.(plan.eventId, options)
  }
  const prepare = async (candidate = selected, requestText = text) => {
    if (inFlight.current) return
    if (!standaloneVoice && wantsClipboard && !parseClipboardPhone(clipboardPhone)) {
      if (clipboardPhone) {
        setError('Укажите один корректный телефон клиента: 10 цифр или 11 цифр с 7/8.')
        return
      }
      await readClipboard()
      return
    }
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const readVoicePhone = async () => {
        const value = parseClipboardPhone(await navigator.clipboard.readText())
        if (!value) throw new Error('В буфере нет корректного телефона. Скопируйте один номер и повторите голосовой запрос.')
        return value
      }
      let phone = parseClipboardPhone(clipboardPhone)
      if (standaloneVoice && wantsClipboard && !phone) {
        phone = await readVoicePhone()
      }
      if (!mounted.current) return
      const recordTarget = candidate?.entity ? { entity: candidate.entity, id: candidate.id } : null
      const selectedId = initialEventId || (!recordTarget && candidate?.id) || null
      const body = { text: requestText, eventId: selectedId, supportsActionPlan: true,
        ...(recordTarget ? { recordTarget } : {}),
        ...(inputSource.current === 'voice' ? { inputSource: 'voice' } : {}),
        ...(unified && !selectedId ? { mode: 'auto', deferClientCreation: true } : {}),
        ...(clientId ? { mode: 'create' } : {}),
      }
      let next = await request({ ...body, ...(phone ? { clipboardPhone: phone } : {}) })
      if (!mounted.current) return
      if (standaloneVoice && !clientId && next.needsClipboardPhone && !phone) {
        phone = await readVoicePhone()
        if (!mounted.current) return
        next = await request({ ...body, clipboardPhone: phone })
        if (!mounted.current) return
      }
      if (next.actionPlan) {
        if (selectedId || clientId || !unified || !next.planId || !next.steps?.length)
          throw new Error('Проверьте выбранную запись и повторите запрос.')
      } else if (recordTarget && (next.recordDraft || next.fields || next.planId || next.candidates?.length))
        throw new Error('Ответ не соответствует выбранной записи. Повторите запрос.')
      else if (selectedId && (next.recordDraft || next.recordCandidates?.length || next.fields || (next.planId && next.eventId !== selectedId)))
        throw new Error('Ответ не соответствует выбранной записи. Повторите запрос.')
      else if (next.intent === 'record') {
        const { entity, fields } = next.recordDraft || {}
        if (!unified || clientId || selectedId || !fields || !['client', 'personalItem', 'transaction'].includes(entity))
          throw new Error('Проверьте выбранную запись и повторите запрос.')
        closeModal?.()
        if (entity === 'client') modalsFunc.client.add(undefined, { initialClientDraft: fields })
        if (entity === 'transaction') modalsFunc.transaction.add(null, { initialValues: fields })
        if (entity === 'personalItem') openPersonalItem(modalsFunc, { kind: fields.kind, initialDraft: fields })
        return
      } else if ((unified || clientId) && next.fields) {
        if (!clientId && next.client?._id) {
          queryClient.setQueryData(queryKeys.client(next.client._id), next.client)
          await queryClient.invalidateQueries({ queryKey: ['clients'] })
        }
        if (!mounted.current) return
        closeModal?.()
        modalsFunc.event?.create?.(next.fields.status || 'draft', {
          initialEvent: { ...next.fields, ...(clientId ? { clientId } : {}), status: next.fields.status || 'draft', description: next.fields.description || requestText },
          aiFilledFields: (next.aiFilledFields || []).filter((field) => !clientId || field !== 'clientId'),
          aiWarnings: next.aiWarnings || [],
          initialClient: clientId ? initialClient : next.client,
          initialClientDraft: clientId ? undefined : next.clientDraft,
        })
        return
      } else if (standaloneVoice && next.planId && !next.canRevise) return await openEditor(next)
      const prefix = clarifying ? `${text}\nВопрос помощника: ${result.question}\nУточнение: ` : ''
      const message = prefix && requestText.startsWith(prefix) ? requestText.slice(prefix.length)
        : candidate ? candidateLabel(candidate) : requestText
      setTurns(withReply(clarifying || candidate ? turns : [], message, next))
      // The next response may be just a follow-up question. Retain the fields
      // already understood for this order, without carrying forward a client ID.
      if (clarifying && result.manualDraft && next.manualDraft) {
        const { eventType, eventDate, dateEnd, additionalEvents, contractSum, address } = result.manualDraft.fields
        const known = { eventType, eventDate, dateEnd, additionalEvents, contractSum, address }
        next.manualDraft.fields = { ...Object.fromEntries(Object.entries(known).filter(([, value]) => value != null)), ...next.manualDraft.fields }
      }
      setText(requestText)
      setAnswer('')
      if (phone) setClipboardPhone(phone)
      if (!candidate) setCandidates(next.recordCandidates || next.candidates || [])
      setPreviousSteps(null)
      setResult(next)
      setApplyStarted(false)
    } catch (err) {
      if (standaloneVoice && !clarifying) {
        if (mounted.current) {
          snackbar.error(err?.name === 'NotAllowedError' ? 'Разрешите чтение буфера или продиктуйте номер телефона.' : err.message)
          closeModal?.()
        }
      } else setError(err.message)
    }
    finally { inFlight.current = false; setBusy(false) }
  }
  const revise = async (reply) => {
    if (inFlight.current || applyStarted || result.conflict || result.done) return
    inFlight.current = true
    setBusy(true)
    setError('')
    try {
      const next = await request({
        mode: 'auto', supportsActionPlan: true, revisePlanId: result.planId,
        actionPlan: Boolean(result.actionPlan), text: reply,
      })
      if (!mounted.current) return
      setTurns(withReply(turns, revision.text.trim(), next))
      if (next.question) {
        setRevision({ request: reply, question: next.question, text: '' })
        return
      }
      if (!next.planId || !next.steps?.length || Boolean(next.actionPlan) !== Boolean(result.actionPlan) ||
        (!next.actionPlan && next.eventId !== result.eventId))
        throw new Error('Не удалось проверить новый план. Предыдущий план сохранён для проверки.')
      setRevision(null)
      setPreviousSteps(result.steps)
      setResult(next)
    } catch (err) {
      setError(err.message)
    } finally { inFlight.current = false; setBusy(false) }
  }
  const apply = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(true)
    setError('')
    setApplyStarted(true)
    try {
      const next = await request({
        mode: 'apply', planId: result.planId,
        ...(result.actionPlan ? { actionPlan: true } : {}),
      })
      if (next.planId !== result.planId || Boolean(next.actionPlan) !== Boolean(result.actionPlan))
        throw new Error('Не удалось подтвердить результат.')
      setResult(next)
    } catch (err) {
      if ([404, 409].includes(err.status)) setResult((current) => ({ ...current, conflict: true, error: err.message }))
      else setError(`${err.message} Повторите применение этого плана для сверки результата.`)
    }
    finally {
      // A response may be lost after a successful write: refresh even on failure.
      await Promise.all(['events', 'event', 'clients', 'client', 'clientRelations', 'transactions', 'statistics', 'histories', 'personalItems', 'personalCalendar'].map(
        (key) => queryClient.invalidateQueries({ queryKey: [key] })
      ))
      setBusy(false)
      inFlight.current = false
    }
  }
  const resetPlan = () => {
    setResult(null)
    setApplyStarted(false)
    setError('')
  }
  const submitClarification = (reply) => {
    const clarification = String(reply || '').trim()
    if (!clarification || busy || inFlight.current || !clarifying) return
    const fullRequest = `${text}\nВопрос помощника: ${result.question}\nУточнение: ${clarification}`
    setAnswer(clarification)
    prepare(selected, fullRequest)
  }
  useEffect(() => {
    prepareRef.current = prepare
  })
  useEffect(() => {
    if (!pendingVoiceRequest) return
    setPendingVoiceRequest(false)
    prepareRef.current?.()
  }, [pendingVoiceRequest])

  if (standaloneVoice && voice)
    return <VoiceDraftOverlay dialogId={dialogId} onClose={closeVoice} onTranscript={receiveTranscript} />
  if (standaloneVoice && (pendingVoiceRequest || (busy && !result?.planId)))
    return <div className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 px-6 text-white" role="status">Обрабатываю запрос…</div>

  const picker = {
    candidates: matches, busy,
    onSelect: (candidate) => {
      setSelected(candidate)
      prepare(candidate)
    },
  }
  const selection = {
    candidate: selected,
    busy,
    onChange: selected && !initialEventId && candidates.length > 1 ? () => {
      setSelected(null)
      setError('')
      setResult({ [selected.entity ? 'recordCandidates' : 'candidates']: candidates, question: 'Выберите запись для изменения.' })
    } : undefined,
  }
  const canFillManually = clarifying && !initialEventId && !selected && !result.planId && !applyStarted &&
    (clientId || (unified && (result.manualDraft || explicitAiEventRequestKind(text) === 'create')))
  const fillManually = () => {
    if (!canFillManually || busy || inFlight.current) return
    const { fields = {}, clientDraft } = result.manualDraft || {}
    const spoken = turns.filter(turn => turn.who === 'Вы').map(turn => turn.message)
    const description = [...spoken, answer.trim()].filter(Boolean).join('\n')
    closeModal?.()
    modalsFunc.event.create('draft', {
      initialEvent: { ...fields, ...(clientId ? { clientId } : {}), status: 'draft', description },
      aiFilledFields: Object.keys(fields),
      aiWarnings: ['Проверьте поля перед сохранением. Платежи не внесены.'],
      initialClient, initialClientDraft: clientId ? undefined : clientDraft,
    })
  }
  const dialogActions = turns.length && (result?.question || result?.planId) && !matches?.length ? (
    <DialogActions key={turns.length} turns={turns} busy={busy}
      voice={standaloneVoice && clarifying} onManual={canFillManually ? fillManually : null} />
  ) : null
  const clarification = {
    actions: dialogActions,
    selection, question: result?.question, requestText: text, answer, busy, error,
    onAnswer: setAnswer,
    onDictate: () => setVoice(true),
    onSubmit: clarifying ? (value) => prepare(selected, value) : null,
  }
  const review = result?.planId ? {
    dialogActions, plan: result, started: applyStarted, busy, error, revision, previousSteps,
    title: result.actionPlan ? result.title : selected ? candidateLabel(selected)
      : [result.clientName, result.eventTitle, result.localDateLabel || (result.eventDate && new Date(result.eventDate).toLocaleString('ru-RU', { timeZone: result.timeZone }))].filter(Boolean).join(' · '),
    onApply: apply, onRevise: revise, onReset: standaloneVoice ? null : resetPlan,
    onSelectAnother: selection.onChange,
    onRevision: (value) => { setError(''); setRevision(value) },
    onDictate: () => setVoice(true),
    onEdit: !result.actionPlan && result.eventId ? async () => {
      if (inFlight.current) return
      inFlight.current = true
      setBusy(true)
      setError('')
      try { await openEditor(result) }
      catch (err) { setError(err.message) }
      finally { inFlight.current = false; setBusy(false) }
    } : null,
  } : null
  if (standaloneVoice && review) return (
    <Modal title={result.done ? 'Изменения сохранены' : 'Проверьте изменения'}
      Children={AiPlanReview} childrenProps={review}
      onlyCloseButtonShow crossActsAsDecline={false} closeButtonName="Закрыть" onClose={closeModal}
    />
  )
  if (standaloneVoice && clarifying) return (
    <VoiceClarificationOverlay
      dialogId={dialogId}
      question={result.question}
      requestText={text}
      error={error}
      onClose={closeModal}
      actions={dialogActions}
      onSubmit={submitClarification}
    />
  )
  if (standaloneVoice) return matches?.length ? (
    <Modal
      title={result.recordCandidates ? 'Выберите запись' : `Выберите ${terms.accusative}`}
      Children={RecordPicker}
      childrenProps={picker}
      onlyCloseButtonShow
      crossActsAsDecline={false}
      closeButtonName="Отмена"
      onClose={closeModal}
    />
  ) : result?.question ? (
    <Modal title={result.intent === 'question' ? 'Вопрос без изменения записей' : 'Уточните запрос'}
      Children={Clarification}
      childrenProps={clarification}
      onlyCloseButtonShow crossActsAsDecline={false} closeButtonName="Закрыть" onClose={closeModal}
    />
  ) : null

  const requestLabel = clientId
    ? `Что известно о ${terms.prepositional}?`
    : unified ? 'Что нужно создать или изменить?' : 'Что нужно изменить?'
  const content = (
    <div className="flex min-w-0 flex-col gap-4">
      {!text && !result && !busy && (pendingPlans === null ? (
        <Notice tone="warning">Не удалось проверить незавершённые изменения. Перед повтором откройте помощник заново.</Notice>
      ) : pendingPlans.length > 0 ? (
        <div className="space-y-2">
          <p className="font-semibold">Незавершённые изменения</p>
          {pendingPlans.map((plan) => (
            <AppButton key={plan.planId} variant="secondary" fullWidth className="whitespace-normal" onClick={() => {
              setResult(plan)
              setApplyStarted(true)
              setError('')
            }}>
              <span className="min-w-0 break-words">{plan.title} · Сохранено {plan.completed?.length || 0} из {plan.steps.length}</span>
            </AppButton>
          ))}
        </div>
      ) : null)}
      {clarifying ? <Clarification {...clarification} /> : result?.actionPlan || result?.canRevise ? null : <>
      {!result?.planId ? <SelectedRecord {...selection} /> : null}
      <p>{clientId
        ? `Опишите ${terms.accusative} для этого клиента. ИИ заполнит поля формы для проверки.`
        : unified ? `Опишите, что создать или изменить. Можно сразу указать клиента, ${terms.accusative}, транзакции и задачи. Перед сохранением проверьте предложения.` : `Опишите изменения ${terms.genitive}, клиента, оплат или задач. Сначала проверьте предложение, затем примените его.`}</p>
      <Textarea
        label={requestLabel}
        ariaLabel={requestLabel}
        value={text}
        onChange={(value) => {
          inputSource.current = 'text'
          setText(value)
          setResult(null)
          setError('')
        }}
        rows={5}
        maxLength={12000}
        disabled={busy || applyStarted || Boolean(result?.planId)}
        fullWidth
      />
      {wantsClipboard ? <div className="flex min-w-0 flex-col gap-2">
        <Input label="Телефон клиента из буфера" ariaLabel="Телефон клиента из буфера"
          value={clipboardPhone} onChange={(value) => { setClipboardPhone(value); setResult(null); setError('') }}
          disabled={busy || applyStarted || Boolean(result?.planId)} fullWidth />
        {!result?.planId && !applyStarted ? <AppButton variant="secondary" disabled={busy} onClick={readClipboard}>Вставить телефон из буфера</AppButton> : null}
      </div> : null}
      {!result?.planId && !applyStarted ? (
        <div className="flex flex-wrap gap-2">
          <AppButton variant="secondary" disabled={busy} onClick={() => setVoice(true)}>Продиктовать<AiBadge /></AppButton>
          <AppButton disabled={busy || !text.trim()} onClick={() => prepare()}>
            {busy ? 'Подготавливаем…' : clientId ? 'Заполнить форму' : initialEventId || selected ? 'Подготовить изменения' : unified ? 'Разобрать запрос' : `Найти ${terms.accusative}`}<AiBadge />
          </AppButton>
        </div>
      ) : null}
      {error && !review ? <Notice tone="error" role="alert">{error}</Notice> : null}
      {result?.question ? <Notice tone="info">{result.question}</Notice> : null}
      {!review && dialogActions}
      {matches?.length ? <RecordPicker {...picker} /> : null}
      </>}
      {voice ? <VoiceDraftOverlay dialogId={dialogId} onClose={closeVoice} onTranscript={receiveTranscript} /> : null}
      {result?.steps?.length ? <AiPlanReview {...review} /> : null}
      {!result?.done ? <p className="text-sm opacity-70">{clientId
        ? 'Заполнение формы использует ИИ по условиям вашего тарифа.'
        : <>Разбор, поиск и подготовка используют ИИ по условиям вашего тарифа. Применение готового плана не вызывает ИИ.{unified ? ' Чтобы вставить телефон из буфера, скажите «Возьми телефон клиента из буфера обмена».' : ''}</>
      }</p> : null}
    </div>
  )
  return content
}
