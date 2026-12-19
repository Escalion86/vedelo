import { faTrashAlt } from '@fortawesome/free-solid-svg-icons/faTrashAlt'
import { useAtomValue } from 'jotai'
import servicesAtom from '@state/atoms/servicesAtom'
import { TRANSACTION_CATEGORIES } from '@helpers/constants'
import { getEventCardTitle } from '@helpers/eventCardTitle.mjs'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { toKopecks } from '@helpers/transactionAllocations.mjs'
import AppButton from './AppButton'
import ComboBox from './ComboBox'
import IconActionButton from './IconActionButton'
import Input from './Input'
import Notice from './Notice'

const categories = TRANSACTION_CATEGORIES.filter(
  (item) => item.value === 'deposit' || item.value === 'final_payment'
)
const formatAmount = (value) => `${(Math.abs(value) / 100).toLocaleString('ru-RU')} ₽`
const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
})

const TransactionAllocations = ({
  events,
  relations,
  rows,
  onChange,
  unallocated,
  hasTotal,
  disabled,
  fixedFirst,
  wasSplit,
}) => {
  const terms = useWorkItemTerminology()
  const services = useAtomValue(servicesAtom)
  if (relations.isError)
    return (
      <Notice tone="error" role="alert">
        Не удалось загрузить {terms.pluralAccusative} и оплаты клиента.
        <AppButton variant="ghost" onClick={() => relations.refetch()}>
          Повторить
        </AppButton>
      </Notice>
    )
  if (!relations.data)
    return (
      <Notice role="status">Загружаем {terms.pluralAccusative} и оплаты клиента…</Notice>
    )
  const active = events.filter((event) => event.status === 'active')
  if (!wasSplit && active.length < 2)
    return (
      <Notice role="status">
        Для распределения нужны как минимум два подтверждённых {terms.genitive} у одного
        клиента.
      </Notice>
    )

  const selectedIds = new Set(rows.map((row) => row.eventId))
  const items = events.filter(
    (event) => event.status === 'active' || selectedIds.has(event._id)
  ).map((event) => ({
    value: event._id,
    name: [
      Number.isFinite(Date.parse(event.eventDate)) && dateFormat.format(new Date(event.eventDate)),
      event.servicesIds?.length
        ? getEventCardTitle(event, services)
        : event.eventType || terms.labelCapitalized,
    ]
      .filter(Boolean)
      .join(' · '),
  }))
  const updateRow = (index, row) =>
    onChange(rows.map((item, i) => (i === index ? row : item)))
  const single = rows.length === 1

  return (
    <fieldset disabled={disabled} className="min-w-0">
      {single && (
        <Notice tone="warning" role="status" className="mt-2">
          После сохранения вся сумма будет учтена по одному {terms.dative}.
        </Notice>
      )}
      {rows.map((row, index) => {
        const fixed = fixedFirst && index === 0
        const name = `${terms.labelCapitalized} ${index + 1}`
        const inactive = row.eventId && !active.some((item) => item._id === row.eventId)
        return (
          <div className="mt-2 min-w-0 rounded-2xl bg-[var(--cabinet-paper)] px-3 pt-3 pb-1" key={index}>
            <div className="flex items-end gap-2">
              <fieldset disabled={fixed} className="min-w-0 flex-1">
                <ComboBox
                  label={name}
                  value={items.some((item) => item.value === row.eventId) ? row.eventId : ''}
                  items={items.filter(
                    (item) => item.value === row.eventId || !selectedIds.has(item.value)
                  )}
                  placeholder={
                    row.eventId ? 'Недоступно' : `Выберите ${terms.accusative}`
                  }
                  onChange={(eventId) => updateRow(index, { eventId })}
                  noMargin
                  selectClassName="min-w-0 truncate"
                  wrapperClassName="min-w-0"
                />
              </fieldset>
              {!fixed && rows.length > 2 && !disabled && (
                <IconActionButton
                  title={`Убрать ${terms.accusative} ${index + 1} из распределения`}
                  onClick={() => onChange(rows.filter((_, i) => i !== index))}
                  variant="danger"
                  icon={faTrashAlt}
                  size="lg"
                />
              )}
            </div>
            {inactive && !disabled && (
              <Notice tone="warning" role="status" className="mt-1">
                {fixed
                  ? 'Для распределения нужен статус «Подтверждено».'
                  : `Выберите другой вариант из списка. Для распределения нужны ${terms.plural} со статусом «Подтверждено».`}
              </Notice>
            )}
            {row.eventId && (
              <div className="grid grid-cols-2 items-start gap-2">
                <ComboBox
                  label="Категория"
                  value={row.category}
                  items={categories}
                  onChange={(category) => updateRow(index, { ...row, category })}
                  selectClassName="min-w-0 truncate"
                  className="min-w-0"
                />
                {!single && (
                  <Input
                    label="Сумма"
                    ariaLabel={`Сумма, ${terms.label} ${index + 1}`}
                    type="number"
                    min={0}
                    decimalScale={2}
                    postfix="₽"
                    value={row.amount}
                    disabled={disabled}
                    onChange={(amount) => updateRow(index, { ...row, amount })}
                    error={toKopecks(row.amount) > 0 ? '' : 'Укажите сумму'}
                    showErrorText
                    fullWidth
                    className="min-w-0"
                    inputClassName="min-w-0"
                  />
                )}
              </div>
            )}
          </div>
        )
      })}
      {!disabled && (
        <div className="my-2 flex flex-wrap gap-1">
          {rows.length < active.length && (
            <AppButton
              variant="secondary"
              size="sm"
              className="min-h-10 cursor-pointer"
              disabled={rows.some((row) => !row.eventId)}
              onClick={() => onChange([...rows, { eventId: null }])}
            >
              Добавить {terms.accusative}
            </AppButton>
          )}
          {wasSplit && !single && (
            <AppButton
              variant="ghost"
              size="sm"
              className="min-h-10 cursor-pointer"
              onClick={() => onChange([rows[0]])}
            >
              Вся сумма по одному {terms.dative}
            </AppButton>
          )}
        </div>
      )}
      {!single && (
        <Notice role="status" tone={unallocated < 0 && hasTotal ? 'warning' : 'neutral'}>
          {!hasTotal
            ? 'Укажите общую сумму платежа'
            : unallocated < 0
              ? `Сверх суммы платежа — ${formatAmount(unallocated)}`
              : unallocated > 0
                ? `Осталось распределить — ${formatAmount(unallocated)}`
                : rows.some((row) => !row.eventId || !(toKopecks(row.amount) > 0))
                  ? 'Заполните все строки распределения'
                  : 'Вся сумма распределена'}
        </Notice>
      )}
    </fieldset>
  )
}

export default TransactionAllocations
