import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api } from '../../shared/api/client'
import { runSync } from '../../shared/sync/syncEngine'
import { getSyncRunState } from '../../shared/sync/syncState'
import { Button, ErrorNotice, Notice, PageHeader, Screen } from '../../shared/ui/components'
import { aiReviewError, openAiReview, type AiReview } from './aiReview'
import { actionPlanSchema, aiPlanSchema, isActionPlan, type ActionPlan, type AssistantPlan } from './aiPlanContract'
import { AiPlanSummary } from './AiPlanSummary'
import { VoiceDraftSection } from './VoiceDraftSection'

type Props = {
  initial: AssistantPlan
  resume: boolean
  dialogId: string
  current: () => boolean
  open: (review: AiReview) => void
  onProgress: (plan: ActionPlan) => void
  onClose: () => void
}

export function AiAssistantReview({ initial, resume, dialogId, current, open, onProgress, onClose }: Props) {
  const query = useQueryClient()
  const [plan, setPlan] = useState(initial)
  const [started, setStarted] = useState(resume || initial.completed.length > 0 || initial.canRevise === false)
  const [revision, setRevision] = useState<{ text: string; question: string } | null>(null)
  const [error, setError] = useState('')
  const [syncFailed, setSyncFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const working = useRef(false)
  const assertCurrent = () => { if (!current()) throw new Error('SESSION_CHANGED') }
  const execute = async (work: () => Promise<void>) => {
    if (!current() || working.current) return
    working.current = true
    setBusy(true); setError('')
    try { await work() }
    catch (reason) { if (current()) setError(aiReviewError(reason)) }
    finally { working.current = false; if (current()) setBusy(false) }
  }
  const refresh = async () => {
    if (!current()) return
    try {
      await runSync()
      if (!current()) return
      await query.invalidateQueries({ queryKey: ['cached-entities'] })
      if (!current()) return
      const { status } = await getSyncRunState()
      if (current()) setSyncFailed(status === 'offline' || status === 'failed')
    } catch { if (current()) setSyncFailed(true) }
  }
  const revise = (answer: string) => execute(async () => {
    if (started || !revision) return
    const text = revision.text ? `${revision.text}\nВопрос помощника: ${revision.question}\nУточнение: ${answer}` : answer
    const result = await api.post<Record<string, unknown>>('/mobile/v1/events/ai-assistant', {
      supportsActionPlan: true, revisePlanId: plan.planId, actionPlan: isActionPlan(plan), text,
    }, { assertCurrent, headers: { 'X-Vedelo-Dialog': dialogId } })
    if (!current()) return
    if (!result.planId && typeof result.question === 'string' && result.question.trim()) {
      setRevision({ text, question: result.question })
      return
    }
    if (isActionPlan(plan) !== (result.actionPlan === true)) throw new Error('Вид предложения изменился. Проверьте запрос.')
    const next = isActionPlan(plan) ? actionPlanSchema.parse(result) : aiPlanSchema.parse(result)
    if (next.completed.length || next.done || (!isActionPlan(plan) && (isActionPlan(next) || plan.eventId !== next.eventId)))
      throw new Error('Ответ не соответствует предложенным изменениям. Проверьте запрос.')
    setPlan(next)
    setRevision(null)
  })
  const confirm = () => execute(async () => {
    if (revision || plan.done || plan.expired) return
    if (!isActionPlan(plan)) {
      const review = await openAiReview(plan, current)
      if (current()) { onClose(); open(review) }
      return
    }
    // Keep the original plan locked even after a lost response. Retry by ID only.
    setStarted(true)
    onProgress(plan)
    try {
      const result = actionPlanSchema.parse(await api.post('/events/ai-edit', {
        mode: 'apply', planId: plan.planId, actionPlan: true,
      }, { assertCurrent }))
      if (!current()) return
      if (result.planId !== plan.planId) throw new Error('Не удалось подтвердить результат. Повторите проверку.')
      setPlan(result)
      onProgress(result)
      if (!result.done && !result.conflict) setError(result.error || 'Сохранение не завершено. Продолжите с того же шага.')
    } finally { await refresh() }
  })
  const showError = !!error && (!plan.conflict || error !== plan.error)
  return <Screen keyboardShouldPersistTaps="handled">
    <PageHeader title={plan.done ? 'Результат' : 'Проверка изменений'} />
    {started || plan.done
      ? <Notice tone={plan.done ? 'success' : 'warning'} message={plan.done ? 'Изменения сохранены.'
        : `Подтверждено действий: ${plan.completed.length} из ${plan.steps.length}. Повтор продолжит тот же план.`} />
      : <Notice message={isActionPlan(plan)
        ? 'Проверьте все действия. Пока ничего не сохранено.'
        : 'Можно уточнить предложение или открыть его в редакторе для проверки и сохранения.'} />}
    <AiPlanSummary plan={plan} started={started} assistant />
    {syncFailed ? <Notice tone="warning" message="Не удалось обновить данные на устройстве." /> : null}
    {plan.done ? <>
      {syncFailed ? <Button title="Повторить синхронизацию" variant="secondary" disabled={busy} onPress={() => void execute(refresh)} /> : null}
      <Button title="Готово" disabled={busy} onPress={onClose} />
    </> : revision ? <>
      <Notice message={revision.question} />
      <VoiceDraftSection key={revision.text.length} dialogId={dialogId} initialMode="voice" followUp onApply={() => {}} onAnalyzeText={revise} />
      {showError ? <ErrorNotice message={error} /> : null}
      <Button title="Отменить уточнение" variant="secondary" disabled={busy} onPress={() => { setError(''); setRevision(null) }} />
    </> : <>
      {showError ? <ErrorNotice message={error} /> : null}
      <Button title={!isActionPlan(plan) ? 'Открыть в редакторе' : started ? 'Продолжить сохранение' : 'Сохранить изменения'}
        loading={busy} disabled={plan.expired} onPress={() => void confirm()} />
      {!started && !plan.expired ? <Button title="Уточнить" variant="secondary" disabled={busy}
        onPress={() => { setError(''); setRevision({ text: '', question: 'Что изменить в предложении?' }) }} /> : null}
      <Button title={started ? 'Вернуться позже' : 'Отмена'} variant="secondary" disabled={busy} onPress={onClose} />
    </>}
  </Screen>
}
