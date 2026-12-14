'use client'

import { useQueryClient } from '@tanstack/react-query'
import RelationSelect from '@components/RelationSelect'
import { isReceiptPayment } from '@helpers/documentWorkflow'
import { queryKeys } from '@helpers/queryKeys'
import { transactionsForEvent } from '@helpers/transactionAllocations.mjs'
import { useEventTransactionsQuery } from '@helpers/useTransactionsQuery'

export default function ReceiptPaymentPicker({
  eventId,
  value,
  onChange,
  onOpenPayment,
  disabled,
  label = 'К какой оплате относится чек',
}) {
  const queryClient = useQueryClient()
  const { data: transactions = [] } = useEventTransactionsQuery(eventId)
  const payments = transactionsForEvent(transactions, eventId)
    .filter(isReceiptPayment)
    .sort((a, b) => new Date(b.date) - new Date(a.date))
  if (!eventId || (!payments.length && !onOpenPayment && !value)) return null

  // В списке показываем долю заказа, в редактор передаём весь платёж.
  const selected = payments.some((item) => String(item._id) === value)
    ? transactions.find((item) => String(item._id) === value)
    : null
  const handleSaved = (saved) => {
    if (!saved?._id) return
    const [row] = transactionsForEvent([saved], eventId)
    queryClient.setQueryData(queryKeys.eventTransactions(eventId), (current) => {
      if (!current) return current
      const rest = current.filter((item) => item._id !== saved._id)
      return row ? [...rest, saved] : rest
    })
    if (isReceiptPayment(row)) onChange(String(saved._id))
    else if (String(saved._id) === value) onChange('')
  }

  return (
    <RelationSelect
      label={label}
      help="Связь помогает увидеть, для какой оплаты уже добавлен чек. Можно сохранить чек без связи с оплатой."
      items={[
        { value: '', name: 'Без связи с оплатой' },
        ...(value && !selected ? [{ value, name: 'Оплата недоступна' }] : []),
        ...payments.map((item) => ({
          value: String(item._id),
          name: `${Number(item.amount).toLocaleString('ru-RU')} ₽ · ${new Date(item.date).toLocaleDateString('ru-RU')}${item.comment ? ` · ${item.comment}` : ''}`,
        })),
      ]}
      value={value}
      onChange={(next) => onChange(next || '')}
      onEdit={
        onOpenPayment && selected
          ? () => onOpenPayment(value, handleSaved, selected)
          : undefined
      }
      editTitle="Редактировать оплату"
      onClear={() => onChange('')}
      clearTitle="Очистить выбор оплаты"
      onCreate={onOpenPayment ? () => onOpenPayment(null, handleSaved) : undefined}
      createTitle="Создать оплату"
      disabled={disabled}
      noMargin
    />
  )
}
