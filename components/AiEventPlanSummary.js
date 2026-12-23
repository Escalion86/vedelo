'use client'

import Notice from '@components/Notice'
import AiFieldHighlight from '@components/AiFieldHighlight'
import { AI_EDIT_LABELS } from '@helpers/aiEditContract.mjs'

const label = (value, field, timeZone) => {
  if (value === null || value === undefined || value === '') return 'Не указано'
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  if (field === 'amount') return `${Number(value).toLocaleString('ru-RU')} ₽`
  if (field === 'date') return new Date(value).toLocaleString('ru-RU', { timeZone })
  if (typeof value === 'object') return JSON.stringify(value)
  return AI_EDIT_LABELS[value] || String(value)
}

export function AiPlanTotals({ plan, completed = plan.completed }) {
  const totals = plan.transactionSummary
  const progress = completed?.length && !plan.done
  if (!totals?.count && !progress) return null
  return (
    <div className="space-y-1 break-words text-sm">
      {totals?.count > 0 ? <>
        <p className="font-semibold">Новых транзакций — {totals.count}</p>
        <p>Доходы {label(totals.income, 'amount')} · Расходы {label(totals.expense, 'amount')}</p>
        <p className="font-semibold">Итого без обязательств {label(totals.net, 'amount')}</p>
      </> : null}
      {progress ? <p role="status">Сохранено действий — {completed.length} из {plan.steps.length}</p> : null}
    </div>
  )
}

export default function AiEventPlanSummary({ plan, error, started, completed = plan?.completed }) {
  if (!plan) return null
  return (
    <div className="mb-3 space-y-2" aria-label="Изменения ИИ перед сохранением">
      {!started ? <Notice tone="info">
        ИИ подготовил изменения. Проверьте их и сохраните карточку.
        До сохранения изменения не применяются.
      </Notice> : null}
      <AiPlanTotals plan={plan} completed={completed} />
      {plan.steps.map((step, index) => step.entity === 'event' ? null : (
        <AiFieldHighlight active key={index} className="p-3 text-sm">
          <p className="font-semibold">
            {step.entity === 'client' ? 'Изменения общей карточки клиента' : step.operation === 'create' ? 'Новая транзакция' : 'Изменения транзакции'}
            {completed?.includes(index) ? ' · Выполнено' : ''}
          </p>
          {step.description ? <p>{step.description}</p> : null}
          {step.changes.map((change) => (
            <p key={change.field} className="break-words">
              {change.label}: {step.operation === 'update' ? `${label(change.before, change.field, plan.timeZone)} → ` : ''}{label(change.after, change.field, plan.timeZone)}
            </p>
          ))}
        </AiFieldHighlight>
      ))}
      {error ? <Notice tone="error" role="alert">{error} {started ? 'Поля зафиксированы для безопасного повтора. Нажмите «Повторить / сверить», чтобы завершить сохранение без дублей оплат.' : ''}</Notice> : null}
    </div>
  )
}
