import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSetAtom } from 'jotai'
import Input from '@components/Input'
import ComboBox from '@components/ComboBox'
import Notice from '@components/Notice'
import CabinetIcon from '@components/CabinetIcon'
import styles from '@components/PaymentPanels.module.css'
import FormWrapper from '@components/FormWrapper'
import { TRANSACTION_PAYMENT_METHODS } from '@helpers/constants'
import { apiJson } from '@helpers/apiClient'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import transactionsAtom from '@state/atoms/transactionsAtom'
import eventsAtom from '@state/atoms/eventsAtom'
import { queryKeys } from '@helpers/queryKeys'
import { writeTransactionQueries } from '@helpers/transactionQueryCache'
import { writeEventQueries } from '@helpers/eventQueryCache'

const methods = TRANSACTION_PAYMENT_METHODS.filter(
  (item) => item.value !== 'obligation'
)
const upsert = (items = [], value) => [
  ...items.filter((item) => String(item._id) !== String(value._id)),
  value,
]

// При частичном сбое платёж уже записан, но заявка ещё не подтверждена.
// Повторный POST принимает только исходные сумму и способ. Берём последний
// загруженный журнал этой работы, без отдельного запроса и записи в storage.
const recordedDeposit = (queryClient, event) => {
  if (event.status !== 'draft') return
  const user = queryClient.getQueryData(queryKeys.loggedUser)
  const agendaKeys = queryClient.getQueryCache().getAll().filter(query => {
    const [root, params] = query.queryKey
    return root === 'transactions' && params?.scope === 'agenda' &&
      String(params.tenant) === String(event.tenantId) &&
      (!user?._id || String(params.owner) === String(user._id))
  }).map(query => query.queryKey)
  const [latest] = [
    queryKeys.eventTransactions(event._id),
    queryKeys.transactionsList,
    ...agendaKeys,
  ]
    .map((key) => queryClient.getQueryState(key))
    .filter((state) => state?.status === 'success' && Array.isArray(state.data))
    .sort((a, b) => b.dataUpdatedAt - a.dataUpdatedAt)
  return latest?.data.find(
    (row) =>
      row.eventId === event._id &&
      row.tenantId === event.tenantId &&
      row.type === 'income' &&
      row.category === 'deposit' &&
      row.amount > 0 &&
      methods.some((method) => method.value === row.paymentMethod)
  )
}

export const ReceiveDepositForm = ({
  event,
  closeModal,
  setOnConfirmFunc,
  setDisableConfirm,
  setOnShowOnCloseConfirmDialog,
}) => {
  const terms = useWorkItemTerminology()
  const queryClient = useQueryClient()
  const setTransactions = useSetAtom(transactionsAtom)
  const setEvents = useSetAtom(eventsAtom)
  const [recorded] = useState(() => recordedDeposit(queryClient, event))
  const initialAmount = recorded?.amount ?? event.depositExpectedAmount ?? ''
  const initialMethod = recorded?.paymentMethod ?? 'transfer'
  const [amount, setAmount] = useState(initialAmount)
  const [paymentMethod, setPaymentMethod] = useState(initialMethod)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const busy = useRef(false)
  const date = event.eventDate && new Date(event.eventDate)
  const missingDate = event.status === 'draft' && (!date || !Number.isFinite(date.getTime()))
  const validAmount = Number.isFinite(Number(amount)) && Number(amount) > 0

  useEffect(() => {
    setDisableConfirm(saving || !validAmount || missingDate)
    setOnShowOnCloseConfirmDialog(
      amount !== initialAmount || paymentMethod !== initialMethod
    )
  }, [
    amount,
    initialAmount,
    initialMethod,
    missingDate,
    paymentMethod,
    saving,
    setDisableConfirm,
    setOnShowOnCloseConfirmDialog,
    validAmount,
  ])

  useEffect(() => {
    setOnConfirmFunc(async () => {
      if (busy.current || !validAmount || missingDate) return
      busy.current = true
      setSaving(true)
      setError('')
      try {
        const result = await apiJson(`/api/events/${event._id}/deposit`, {
          method: 'POST',
          body: JSON.stringify({ amount: Number(amount), paymentMethod }),
        })
        setTransactions((items) => upsert(items, result.data))
        setEvents((items) => upsert(items, result.event))
        writeTransactionQueries(queryClient, result.data)
        writeEventQueries(queryClient, result.event)
        void queryClient.invalidateQueries({ queryKey: ['statistics'] })
        void queryClient.invalidateQueries({ queryKey: ['clientRelations'] })
        closeModal()
      } catch (requestError) {
        setError(
          requestError?.message ||
            'Не удалось записать задаток. Повторите подтверждение'
        )
      } finally {
        await Promise.all(
          [
            'events',
            'event',
            'transactions',
            'statistics',
            'clientRelations',
          ].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))
        )
        busy.current = false
        setSaving(false)
      }
    })
  }, [
    amount,
    closeModal,
    event._id,
    missingDate,
    paymentMethod,
    queryClient,
    setEvents,
    setOnConfirmFunc,
    setTransactions,
    validAmount,
  ])

  return (
    <FormWrapper className={styles.form}>
      <div className={styles.context}>
        <span className={styles.icon}><CabinetIcon name="work" size={18} /></span>
        <div>
          <strong>{event.eventType || terms.labelCapitalized}</strong>
          <small>{date && Number.isFinite(date.getTime())
            ? date.toLocaleString('ru-RU', { dateStyle: 'long', timeStyle: 'short' })
            : 'Без даты'}</small>
        </div>
      </div>
      {event.status === 'draft' ? (
        <Notice tone="info">
          После подтверждения {terms.label} перейдёт из заявки в статус
          «Подтверждено».
        </Notice>
      ) : null}
      {missingDate ? (
        <Notice tone="warning">
          Сначала укажите дату {terms.genitive} в редакторе заявки.
        </Notice>
      ) : null}
      <Input
        label="Сумма задатка"
        ariaLabel="Сумма задатка"
        className={styles.amount}
        fullWidth
        type="number"
        min={0}
        decimalScale={2}
        postfix="₽"
        value={amount}
        onChange={setAmount}
        disabled={saving}
        error={!validAmount ? 'Укажите сумму больше нуля' : undefined}
      />
      <ComboBox
        label="Способ получения задатка"
        items={methods}
        value={paymentMethod}
        onChange={setPaymentMethod}
        disabled={saving}
        fullWidth
      />
      {error ? (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      ) : null}
    </FormWrapper>
  )
}

const receiveDepositFunc = (event) => ({
  title: 'Задаток получен',
  confirmButtonName: 'Подтвердить',
  declineButtonBgClassName: 'secondary',
  Children: (props) => <ReceiveDepositForm {...props} event={event} />,
})

export default receiveDepositFunc
