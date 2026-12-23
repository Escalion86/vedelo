'use client'

import AiBadge from '@components/AiBadge'
import { AiPlanTotals } from '@components/AiEventPlanSummary'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import Textarea from '@components/Textarea'
import { AI_EDIT_LABELS } from '@helpers/aiEditContract.mjs'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'

const valueLabel = (value, field, timeZone) => {
  if (value === null || value === undefined || value === '') return 'Не указано'
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  if (['amount', 'contractSum', 'depositExpectedAmount'].includes(field))
    return `${Number(value).toLocaleString('ru-RU')} ₽`
  if (['eventDate', 'dateEnd', 'depositDueAt', 'date', 'startAt', 'endAt', 'remindAt'].includes(field))
    return new Date(value).toLocaleString('ru-RU', { timeZone })
  if (field === 'additionalEvents' && Array.isArray(value)) return value.map((task) =>
    `${task.done ? '✓ ' : ''}${task.title || task.description} — ${task.date ? new Date(task.date).toLocaleString('ru-RU', { timeZone }) : 'без даты'}`
  ).join('\n') || 'Нет'
  if (field === 'address' && typeof value === 'object')
    return Object.entries(value).filter(([key, v]) => typeof v === 'string' && v && !key.startsWith('link')).map(([, v]) => v).join(', ') || 'Не указано'
  if (Array.isArray(value)) return value.join(', ') || 'Нет'
  if (field === 'kind') return value === 'task' ? 'Задача' : 'Событие'
  if (field === 'status' && value === 'active') return 'Подтверждено'
  if (field === 'status' && value === 'draft') return 'Заявка'
  if (field === 'status' && value === 'open') return 'Открыто'
  if (field === 'status' && value === 'completed') return 'Выполнено'
  if (field === 'preferredContactChannel') {
    const channels = { phone: 'Телефон', whatsapp: 'WhatsApp', telegram: 'Telegram', other: 'Другое' }
    if (Object.hasOwn(channels, value)) return channels[value]
  }
  if (['category', 'type', 'paymentMethod'].includes(field) && Object.hasOwn(AI_EDIT_LABELS, value))
    return AI_EDIT_LABELS[value]
  return String(value)
}

function stepLabel(step, terms) {
  const creating = step.operation === 'create'
  switch (step.entity) {
    case 'client': return creating ? 'Новый клиент' : 'Клиент'
    case 'event': return creating ? `Создать ${terms.accusative}` : terms.labelCapitalized
    case 'task': return `Задача ${terms.genitive}`
    case 'personalItem': {
      const kind = step.kind || step.changes.find((change) => change.field === 'kind')?.after
      return kind === 'task' ? 'Личная задача' : kind === 'event' ? 'Личное событие' : 'Личная запись'
    }
    case 'transaction': return creating ? 'Новая транзакция' : 'Транзакция'
    default: return 'Изменение'
  }
}

export default function AiPlanReview({
  plan, title, busy, error, started, dialogActions, previousSteps, onApply, onEdit, onReset, onSelectAnother, revision, onRevision, onDictate, onRevise,
}) {
  const terms = useWorkItemTerminology()
  const canRevise = !started && !plan.conflict && (plan.actionPlan || plan.canRevise)
  const reply = revision?.question
    ? `${revision.request}\nВопрос помощника: ${revision.question}\nУточнение: ${revision.text.trim()}`
    : revision?.text.trim()
  return (
    <div className="flex min-w-0 flex-col gap-3 break-words" aria-label="Предлагаемые изменения">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <p className="min-w-0 font-semibold">{title}</p>
        {onSelectAnother && !started && !revision && !plan.done && !plan.conflict ? (
          <AppButton variant="secondary" size="sm" disabled={busy} onClick={onSelectAnother}>Изменить выбор</AppButton>
        ) : null}
      </div>
      <AiPlanTotals plan={plan} />
      {!plan.done && plan.steps.some((step) => step.entity === 'client' && step.operation === 'update') ? (
        <Notice tone="warning">Изменится общая карточка клиента. Эти данные используются и в других {terms.pluralPrepositional}.</Notice>
      ) : null}
      {plan.steps.map((step, index) => {
        const saved = plan.done || plan.completed?.includes(index)
        const previous = !started && previousSteps?.[index]
        const previousAmount = previous?.entity === 'transaction' && previous.operation === 'create'
          ? previous.changes.find((item) => item.field === 'amount')?.after : null
        return (
          <section key={index} className="ui-surface-card min-w-0 space-y-2 rounded-lg p-3">
            <p className="font-semibold">
              {plan.actionPlan && plan.steps.length > 1 ? `${index + 1}. ` : ''}
              {stepLabel(step, terms)}{saved ? ' · Выполнено' : ''}
            </p>
            {step.description ? <p className="text-sm">{step.description}</p> : null}
            {step.changes.map((change) => (
              <div key={change.field} className="min-w-0 whitespace-pre-wrap">
                {step.operation === 'create' ? (
                  <p>
                    <span className="font-medium">{change.label}</span> · {change.field === 'amount' && previousAmount != null && previousAmount !== change.after
                      ? `${valueLabel(previousAmount, 'amount')} → ` : ''}{valueLabel(change.after, change.field, plan.timeZone)}
                  </p>
                ) : <>
                  <p className="font-medium">{change.label}</p>
                  <p className="opacity-70">Было: {valueLabel(change.before, change.field, plan.timeZone)}</p>
                  <p>{saved ? 'Стало' : 'Станет'}: {valueLabel(change.after, change.field, plan.timeZone)}</p>
                </>}
              </div>
            ))}
          </section>
        )
      })}
      {plan.error ? <Notice tone="warning">{plan.error}</Notice> : null}
      {error ? <Notice tone="error" role="alert">{error}</Notice> : null}
      {plan.done ? <Notice tone="success" role="status">Изменения сохранены</Notice> : revision ? <>
        {revision.question ? <Notice tone="info">{revision.question}</Notice> : null}
        <Textarea label={revision.question ? 'Ваш ответ' : 'Что поправить?'} value={revision.text}
          onChange={(text) => onRevision({ ...revision, text })} rows={2} maxLength={12000} fullWidth disabled={busy} />
        {reply.length > 12000 ? <Notice tone="warning">Сократите уточнение до 12 000 символов.</Notice> : null}
        <div className="flex flex-wrap gap-2">
          <AppButton variant="secondary" disabled={busy} onClick={() => onRevision(null)}>Отменить правку</AppButton>
          <AppButton variant="secondary" disabled={busy} onClick={onDictate}>Продиктовать правку<AiBadge /></AppButton>
          <AppButton disabled={busy || !revision.text.trim() || reply.length > 12000} onClick={() => onRevise(reply)}>
            {busy ? 'Проверяем…' : 'Обновить план'}<AiBadge />
          </AppButton>
        </div>
      </> : (
        <div className="flex flex-wrap gap-2">
          {canRevise ? <AppButton variant="secondary" disabled={busy} onClick={() => onRevision({ text: '' })}>
            Уточнить
          </AppButton> : null}
          {onReset && !canRevise && !started && !plan.conflict ? (
            <AppButton variant="secondary" disabled={busy} onClick={onReset}>Уточнить запрос</AppButton>
          ) : null}
          {onEdit && canRevise ? <AppButton variant="secondary" disabled={busy} onClick={onEdit}>
            Открыть в редакторе
          </AppButton> : null}
          <AppButton disabled={busy} onClick={onApply}>
            {busy ? 'Применяем…' : started ? 'Повторить / сверить' : 'Применить изменения'}
          </AppButton>
        </div>
      )}
      {dialogActions}
    </div>
  )
}
