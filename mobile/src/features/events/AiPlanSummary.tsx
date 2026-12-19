import { Text } from 'react-native'
import { Notice, SectionTitle, Surface } from '../../shared/ui/components'
import { useTheme } from '../../shared/ui/ThemeProvider'
import { transactionPresentation } from '../finance/transactionCard'
import { aiDateTime, aiRecordLabel } from './aiRecordLabel'
import { formatEventCardMoney } from './eventCard'
import { isActionPlan, type AssistantPlan } from './aiPlanContract'
import { categoryLabel } from '../../shared/domain/finance'
import type { Client, Service, Transaction } from '../../shared/domain/types'

type PlanStep = AssistantPlan['steps'][number]
const isNewTransaction = (step: PlanStep) => step.entity === 'transaction' && step.operation === 'create'
const transactionPreview = (step: PlanStep) => {
  if (!isNewTransaction(step)) return null
  const { amount, type, category, comment, date, paymentMethod, ...other } = Object.fromEntries(
    step.changes.map(change => [change.field, change.after])
  )
  // An older app must still show every field when a newer server adds one.
  if (Object.keys(other).length || typeof amount !== 'number' || (type !== 'income' && type !== 'expense') ||
      typeof category !== 'string' || typeof date !== 'string' || typeof paymentMethod !== 'string') return null
  const item = transactionPresentation({
    _id: '', amount, type, category, date, paymentMethod: paymentMethod as Transaction['paymentMethod'],
    comment: typeof comment === 'string' ? comment : undefined,
  })
  return {
    label: [item.kind === 'obligation' ? 'Обязательство' : '', type === 'income' ? 'Доход' : 'Расход', item.amount].filter(Boolean).join(' '),
    detail: [item.title, item.method, aiDateTime(date) || date, item.comment].filter(Boolean).join(' · '),
  }
}

const describe = (value: unknown): string => {
  if (value == null || value === '') return 'Не указано'
  if (typeof value === 'boolean') return value ? 'Да' : 'Нет'
  if (Array.isArray(value)) return value.length ? value.map(describe).join('; ') : 'Нет'
  if (typeof value === 'object') return Object.entries(value).filter(([key]) => !key.startsWith('_') && !key.endsWith('Id'))
    .map(([key, item]) => `${({ title: 'Название', description: 'Описание', date: 'Срок', done: 'Выполнено', town: 'Город', street: 'Улица', house: 'Дом' } as Record<string, string>)[key] || key}: ${describe(item)}`).join(', ')
  return String(value)
}
const actionLabels: Record<string, string> = {
  income: 'Доход', expense: 'Расход', transfer: 'Перевод', account: 'Расчётный счёт', cash: 'Наличные',
  barter: 'Бартер', obligation: 'Обязательство', task: 'Задача', event: 'Событие', draft: 'Заявка',
  active: 'Подтверждено', open: 'Открыто', completed: 'Выполнено',
  phone: 'Телефон', whatsapp: 'WhatsApp', telegram: 'Telegram', max: 'MAX', vk: 'VK', avito: 'Авито', other: 'Другое',
}
const changeValue = (field: string, value: unknown) => {
  if (typeof value === 'string') {
    if (['startAt', 'endAt', 'remindAt', 'date', 'eventDate', 'dateEnd', 'depositDueAt'].includes(field)) return aiDateTime(value) || value
    if (['type', 'paymentMethod', 'status', 'kind', 'preferredContactChannel'].includes(field) && Object.hasOwn(actionLabels, value))
      return actionLabels[value]
    if (field === 'category') return categoryLabel(value)
  }
  if (typeof value === 'number' && ['amount', 'contractSum', 'depositExpectedAmount'].includes(field)) return formatEventCardMoney(value)
  return describe(value)
}
const stepLabel = (step: PlanStep) => {
  const personal = 'kind' in step && step.kind ? (step.kind === 'task' ? 'Личная задача' : 'Личное событие') : 'Личная запись'
  const entity = ({ event: 'Работа', client: 'Клиент', transaction: 'Транзакция', task: 'Связанная задача', personalItem: personal })[step.entity]
  return entity + (step.operation === 'create' ? ' · создание' : ' · изменение')
}
const fieldNames: Record<string, string> = { importantNote: 'Важно', eventType: 'Тип работы', description: 'Комментарий', eventDate: 'Начало', dateEnd: 'Окончание', status: 'Статус', clientId: 'Клиент', servicesIds: 'Услуги', additionalEvents: 'Следующие контакты', otherContacts: 'Дополнительные контакты', contractSum: 'Сумма договора', waitDeposit: 'Ожидается задаток', depositExpectedAmount: 'Сумма задатка', depositDueAt: 'Срок задатка', address: 'Адрес', financeComment: 'Комментарий к финансам', isByContract: 'По договору', isTransferred: 'Передано коллеге', colleagueId: 'Коллега', cancelReason: 'Причина отмены', requestCreatedAt: 'Дата заявки', calendarImportChecked: 'Проверено после импорта календаря', fileImportChecked: 'Проверено после импорта файла' }
export function AiPlanSummary({ plan, started, manualChanges, clients = [], services = [], assistant = false }: {
  plan: AssistantPlan; started?: boolean; manualChanges?: Record<string, unknown>; clients?: Client[]; services?: Service[]; assistant?: boolean
}) {
  const { palette } = useTheme()
  const summary = plan.transactionSummary
  const created = plan.steps.filter(isNewTransaction).length
  const saved = plan.steps.filter((step, index) => isNewTransaction(step) && plan.completed.includes(index)).length
  const manualValue = (field: string, value: unknown) => {
    if (field === 'clientId' || field === 'colleagueId') {
      if (!value) return 'Не указан'
      const client = clients.find(item => item._id === value)
      return client ? [client.firstName, client.secondName, client.thirdName].filter(Boolean).join(' ') || 'Клиент без имени' : 'Выбранная карточка'
    }
    if (field === 'servicesIds' && Array.isArray(value)) return value.map(id => services.find(item => item._id === id)?.title || 'Недоступная услуга').join('; ') || 'Нет'
    return describe(value)
  }
  return <Surface testID="ai-plan-summary">
    <SectionTitle>{plan.done ? 'Выполненные действия' : 'Предложенные изменения'}</SectionTitle>
    <Text selectable style={{ color: palette.text }}>{isActionPlan(plan)
      ? plan.title : aiRecordLabel({ title: plan.eventTitle, client: plan.clientName, date: plan.eventDate })}</Text>
    {!assistant ? <Notice tone="warning" message={started
      ? 'Сохранение начато. Ручные правки зафиксированы. Повтор продолжит тот же план без нового разбора.'
      : 'Проверьте предложения и обычную форму ниже. До нажатия «Сохранить» данные CRM не изменяются.'} /> : null}
    {plan.steps.some(step => step.entity === 'client' && step.operation === 'update')
      ? <Notice message="Изменения общей карточки клиента будут видны во всех связанных записях." /> : null}
    {created ? <SectionTitle>{started || saved
      ? `Подтверждено транзакций: ${saved} из ${created}`
      : `Новых транзакций: ${created}`}</SectionTitle> : null}
    {plan.steps.map((step, index) => {
      const transaction = transactionPreview(step)
      const label = transaction?.label || stepLabel(step)
      return <Surface key={index}>
        <Text style={{ color: palette.text, fontWeight: '700' }}>{assistant ? `${index + 1}. ` : ''}{label}{plan.completed.includes(index) ? ' · выполнено' : ''}</Text>
        {step.description ? <Text style={{ color: palette.text }}>{step.description}</Text> : null}
        {transaction ? <Text style={{ color: palette.text }} selectable>{transaction.detail}</Text>
          : step.changes.map(change => <Text key={change.field} style={{ color: palette.text }} selectable>
            {change.label}: {step.operation === 'update' ? `${changeValue(change.field, change.before)} → ` : ''}{changeValue(change.field, change.after)}
          </Text>)}
      </Surface>
    })}
    {summary && created && summary.count === created ? <Text selectable style={{ color: palette.text, fontWeight: '700' }}>
      {`Итог новых операций без обязательств: ${summary.net > 0 ? '+' : ''}${formatEventCardMoney(summary.net)}`}
    </Text> : null}
    {manualChanges && Object.keys(manualChanges).length ? <Surface><SectionTitle>Подтверждённые ручные исправления</SectionTitle>{Object.entries(manualChanges).map(([field, value]) => <Text key={field} selectable style={{ color: palette.text }}>{fieldNames[field] || 'Поле формы'}: {manualValue(field, value)}</Text>)}</Surface> : null}
    {plan.expired ? <Notice tone="warning" message="Срок неподтверждённого плана истёк. Подготовьте предложения заново." /> : null}
    {plan.conflict ? <Notice tone="warning" message={plan.error || 'Данные изменились. Проверьте уже выполненные действия.'} /> : null}
  </Surface>
}
