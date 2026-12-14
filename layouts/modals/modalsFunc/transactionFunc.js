/* eslint-disable react-hooks/exhaustive-deps */
import fieldHelp from '@helpers/fieldHelp.json'
import FieldHelp from '@components/FieldHelp'
import DateTimePicker from '@components/DateTimePicker'
import FormWrapper from '@components/FormWrapper'
import Input from '@components/Input'
import InputWrapper from '@components/InputWrapper'
import AppButton from '@components/AppButton'
import TransactionAllocations from '@components/TransactionAllocations'
import PaymentCloseSuggestion from '@components/PaymentCloseSuggestion'
import ClientPicker from '@components/ClientPicker'
import EventPicker from '@components/EventPicker'
import Note from '@components/Note'
import Notice from '@components/Notice'
import { normalizeTransactionCategory } from '@helpers/transactionCategory.mjs'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import getPersonFullName from '@helpers/getPersonFullName'
import { queryKeys } from '@helpers/queryKeys'
import { isWaitingForDeposit } from '@helpers/additionalEvents'
import {
  hasAllocations,
  toKopecks,
  transactionsForEvent,
} from '@helpers/transactionAllocations.mjs'
import {
  TRANSACTION_CATEGORIES,
  TRANSACTION_PAYMENT_METHODS,
  TRANSACTION_TYPES,
} from '@helpers/constants'
import {
  getTransactionDateHint,
  getTransactionDateLabel,
  OBLIGATION_PAYMENT_METHOD,
} from '@helpers/transactionObligation'
import { modalsFuncAtom } from '@state/atoms'
import { useEffect, useMemo, useState, useCallback, useRef } from 'react'
import { useAtomValue } from 'jotai'
import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import { setAtomValue } from '@state/storeHelpers'
import {
  useCreateTransactionMutation,
  useTransactionsQuery,
  useUpdateTransactionMutation,
} from '@helpers/useTransactionsQuery'
import { useClientRelationsQuery, useClientsQuery } from '@helpers/useClientsQuery'
import { useEventQuery, useEventsQuery } from '@helpers/useEventsQuery'

const suggestedAllocation = (event, transactions) => {
  if (!event) return { amount: '', category: 'final_payment' }
  const payments = transactionsForEvent(transactions, event._id)
  const deposit = isWaitingForDeposit(event, payments)
  const paid = payments.reduce(
    (sum, item) =>
      item.type === 'income' &&
      item.paymentMethod !== OBLIGATION_PAYMENT_METHOD &&
      ['deposit', 'final_payment'].includes(normalizeTransactionCategory(item.category))
        ? sum + (toKopecks(item.amount) ?? 0)
        : sum,
    0
  )
  const remaining = Math.max(0, (toKopecks(event.contractSum) ?? 0) - paid)
  const expected = deposit ? toKopecks(event.depositExpectedAmount) : remaining
  return {
    amount: expected ? expected / 100 : '',
    category: deposit ? 'deposit' : 'final_payment',
  }
}

const canLinkEvent = (event) =>
  event?.status !== 'draft' && event?.status !== 'closed'

const transactionFunc = ({
  eventId,
  transactionId,
  contractSum,
  initialValues,
  initialTransaction,
  onPaymentSaved,
  onCurrentClosed,
} = {}) => {
  const TransactionModal = ({
    payment = initialTransaction,
    closeModal,
    setOnConfirmFunc,
    setOnShowOnCloseConfirmDialog,
    setDisableConfirm,
  }) => {
    const terms = useWorkItemTerminology()
    const { data: clients = [] } = useClientsQuery()
    const { data: eventsPayload } = useEventsQuery({
      scope: 'all',
      enabled: false,
    })
    const events = eventsPayload?.data ?? []
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const { data: transactions = [] } = useTransactionsQuery(undefined, {
      enabled: false,
    })
    const createTransactionMutation = useCreateTransactionMutation()
    const updateTransactionMutation = useUpdateTransactionMutation()

    // При фоновом обновлении сохраняем версию, с которой открыли форму.
    const [transaction] = useState(payment)

    const wasSplit = hasAllocations(transaction)
    const [parts, setParts] = useState(wasSplit ? transaction.allocations : null)
    const initialEventId = wasSplit ? null : (eventId ?? transaction?.eventId ?? null)
    const initialClientId = useMemo(
      () => transaction?.clientId ?? null,
      [transaction?.clientId]
    )
    const initialType = useMemo(
      () => transaction?.type ?? initialValues?.type ?? 'income',
      [initialValues?.type, transaction?.type]
    )
    const initialCategory = useMemo(
      () =>
        normalizeTransactionCategory(
          transaction?.category ??
            initialValues?.category ??
            (initialType === 'income' ? 'final_payment' : 'other')
        ),
      [initialValues?.category, transaction?.category, initialType]
    )
    const initialPaymentMethod = useMemo(
      () => transaction?.paymentMethod ?? 'transfer',
      [transaction?.paymentMethod]
    )
    const [selectedEventId, setSelectedEventId] = useState(initialEventId)
    const [selectedClientId, setSelectedClientId] = useState(initialClientId ?? null)
    const cachedEvent = useMemo(() => {
      const id = selectedEventId
      return id ? events.find((item) => item._id === id) : null
    }, [events, selectedEventId])
    const eventQuery = useEventQuery(cachedEvent ? null : selectedEventId)
    const selectedEvent = cachedEvent ?? eventQuery.data
    const incomeTotal = useMemo(() => {
      if (!selectedEventId) return 0
      return transactionsForEvent(transactions, selectedEventId)
        .filter(
          (item) =>
            item.type === 'income' && item.paymentMethod !== OBLIGATION_PAYMENT_METHOD
        )
        .reduce((total, item) => total + (Number(item.amount) || 0), 0)
    }, [transactions, selectedEventId])
    const defaultAmount = useMemo(() => {
      const base = selectedEvent?.contractSum ?? contractSum ?? 0
      const value = Number(base) - incomeTotal
      if (!Number.isFinite(value)) return 0
      return value > 0 ? Number(value.toFixed(2)) : 0
    }, [selectedEvent?.contractSum, contractSum, incomeTotal])
    const initialAmount = useMemo(() => {
      if (transaction?.amount !== undefined && transaction?.amount !== null)
        return transaction.amount
      if (Object.hasOwn(initialValues ?? {}, 'amount')) return initialValues.amount ?? ''
      return defaultAmount
    }, [transaction?.amount, initialValues, defaultAmount])
    const initialDate = useMemo(() => {
      if (transaction?.date) return new Date(transaction.date).toISOString()
      return new Date().toISOString()
    }, [transaction?.date])
    const initialComment = useMemo(
      () => transaction?.comment ?? '',
      [transaction?.comment]
    )

    const [amount, setAmount] = useState(initialAmount)
    const [amountTouched, setAmountTouched] = useState(false)
    const [type, setType] = useState(initialType)
    const [category, setCategory] = useState(initialCategory)
    const [paymentMethod, setPaymentMethod] = useState(initialPaymentMethod)
    const [date, setDate] = useState(initialDate)
    const [comment, setComment] = useState(initialComment)
    const [error, setError] = useState('')
    const [loading, setLoading] = useState(false)
    const requestId = useRef(null)
    const showRelations = !eventId || Boolean(transactionId)
    const splitClientId = selectedEvent?.clientId || selectedClientId
    const relations = useClientRelationsQuery(parts ? splitClientId : null)
    const clientEvents = (relations.data?.events ?? []).filter(
      (item) => item.clientId === splitClientId
    )
    const activeEvents = clientEvents.filter((item) => item.status === 'active')
    const unavailable =
      wasSplit &&
      relations.data &&
      transaction.allocations.some(
        (part) => !clientEvents.some(
          (item) => item._id === part.eventId && item.status !== 'closed'
        )
      )
    const isReadOnly = selectedEvent?.status === 'closed' || unavailable
    const total = parts && !transactionId && !amountTouched ? '' : amount
    const previousPayments = useMemo(
      () =>
        relations.data?.transactions.filter((item) => item._id !== transactionId) ?? [],
      [relations.data, transactionId]
    )
    const rows = parts?.map((part) => {
      if (parts.length === 1) return { category: 'final_payment', ...part, amount: total }
      if (part.category && part.amount != null) return part
      const event = activeEvents.find((item) => item._id === part.eventId)
      return { ...suggestedAllocation(event, previousPayments), ...part }
    })
    const unallocated =
      (toKopecks(total) ?? 0) -
      (rows?.reduce((sum, row) => sum + (toKopecks(row.amount) ?? 0), 0) ?? 0)
    const invalidSplit = Boolean(
      rows &&
      (!splitClientId ||
        !relations.data ||
        relations.isError ||
        relations.isFetching ||
        !(toKopecks(total) > 0) ||
        unallocated !== 0 ||
        rows.some(
          (row) =>
            !(toKopecks(row.amount) > 0) ||
            !activeEvents.some((item) => item._id === row.eventId)
        ) ||
        new Set(rows.map((row) => row.eventId)).size !== rows.length)
    )
    const startSplit = () => {
      const start = (clientId) => {
        if (!clientId) return
        setSelectedClientId(clientId)
        setParts([{ eventId: selectedEventId }, { eventId: null }])
        setError('')
      }
      if (splitClientId) start(splitClientId)
      else modalsFunc.client?.select(start)
    }

    const taxAmount = useMemo(() => {
      const base = selectedEvent?.contractSum ?? contractSum ?? 0
      return Number((base * 0.06).toFixed(2))
    }, [selectedEvent?.contractSum, contractSum])

    const isTaxCategory = category === 'taxes'
    const isObligation = paymentMethod === OBLIGATION_PAYMENT_METHOD
    const wasObligation = initialPaymentMethod === OBLIGATION_PAYMENT_METHOD
    const requiresActualDateConfirmation =
      Boolean(transactionId) && wasObligation && !isObligation
    const dateLabel = getTransactionDateLabel(paymentMethod)
    const dateHint = getTransactionDateHint(paymentMethod)

    const openEventSelectModal = useCallback(() => {
      modalsFunc.selectEvents(
        [selectedEventId],
        canLinkEvent,
        (data) => setSelectedEventId(data[0] ?? null),
        [],
        null,
        1,
        false,
        `Выбор ${terms.genitive}`
      )
    }, [modalsFunc, selectedEventId, terms])

    useEffect(() => {
      if (selectedEvent?.clientId) {
        setSelectedClientId(selectedEvent.clientId)
      }
    }, [selectedEvent?.clientId])

    useEffect(() => {
      if (transactionId) return
      if (!selectedEvent?.isTransferred) return
      if (category === 'other') setCategory('referral_in')
      if (type !== 'income') setType('income')
    }, [transactionId, selectedEvent?.isTransferred])

    useEffect(() => {
      if (transactionId) return
      if (amountTouched) return
      setAmount(
        Object.hasOwn(initialValues ?? {}, 'amount')
          ? (initialValues.amount ?? '')
          : defaultAmount
      )
    }, [transactionId, amountTouched, initialValues, defaultAmount])

    const selectedClient = useMemo(
      () =>
        selectedClientId && clients.length
          ? clients.find((client) => client._id === selectedClientId)
          : null,
      [clients, selectedClientId]
    )

    const changeClient = (id) => {
      // При сохранении сервер всегда отдаёт приоритет клиенту работы.
      if (selectedEventId && (
        !selectedEvent || (selectedEvent.clientId && selectedEvent.clientId !== id)
      )) {
        setSelectedEventId(null)
      }
      setSelectedClientId(id)
    }

    const createEvent = () => {
      modalsFunc.event.create('active', {
        initialClient: selectedClient,
        onSaved: (saved) => {
          if (!saved?._id) return
          if (!canLinkEvent(saved)) {
            setError(`Для привязки транзакции выберите ${terms.accusative} со статусом «Подтверждено» или «Отменено».`)
            return
          }
          setError('')
          setSelectedEventId(saved._id)
          setSelectedClientId(saved.clientId ?? null)
        },
      })
    }

    const isFormChanged = useMemo(
      () =>
        parts !== (wasSplit ? transaction.allocations : null) ||
        initialEventId !== selectedEventId ||
        initialClientId !== selectedClientId ||
        initialAmount !== amount ||
        initialType !== type ||
        initialCategory !== category ||
        initialPaymentMethod !== paymentMethod ||
        initialDate !== date ||
        initialComment !== comment,
      [
        parts,
        transaction,
        wasSplit,
        selectedEventId,
        selectedClientId,
        amount,
        type,
        category,
        paymentMethod,
        date,
        comment,
        initialEventId,
        initialClientId,
        initialAmount,
        initialType,
        initialCategory,
        initialPaymentMethod,
        initialDate,
        initialComment,
      ]
    )

    const availableCategories = useMemo(
      () =>
        TRANSACTION_CATEGORIES.filter(
          (item) => item.type === type || item.type === 'both'
        ),
      [type]
    )

    useEffect(() => {
      if (!availableCategories.length) return
      if (!availableCategories.find((item) => item.value === category)) {
        setCategory(availableCategories[0].value)
      }
    }, [availableCategories, category])

    const handleSave = useCallback(async () => {
      if (isReadOnly || invalidSplit || loading) return
      if (requiresActualDateConfirmation && date === initialDate) {
        setError(
          'После смены обязательства на обычный метод оплаты укажите фактическую дату совершения транзакции'
        )
        return
      }
      setError('')
      setLoading(true)

      const payload = {
        amount: Number(total) || 0,
        type,
        category,
        paymentMethod,
        date,
        comment: comment?.trim() ?? '',
      }
      const payloadContractSum = selectedEvent?.contractSum ?? contractSum ?? undefined
      const payloadRelations = rows
        ? {
            clientId: splitClientId,
            eventId: rows.length === 1 ? rows[0].eventId : null,
            category: rows.length === 1 ? rows[0].category : 'other',
            allocations:
              rows.length === 1
                ? []
                : rows.map((row) => ({
                    eventId: row.eventId,
                    amount: Number(row.amount),
                    category: row.category,
                  })),
          }
        : {
            eventId: selectedEventId || null,
            clientId: selectedClientId || null,
          }

      let saved
      if (transactionId) {
        setAtomValue(loadingAtom('transaction' + transactionId), true)
        setAtomValue(errorAtom('transaction' + transactionId), false)
        try {
          saved = await updateTransactionMutation.mutateAsync({
            transactionId,
            payload: {
              ...payload,
              ...payloadRelations,
              syncVersion: transaction.syncVersion ?? 1,
            },
          })
          setAtomValue(loadingAtom('transaction' + transactionId), false)
          setAtomValue(errorAtom('transaction' + transactionId), false)
        } catch (requestError) {
          setAtomValue(loadingAtom('transaction' + transactionId), false)
          setAtomValue(errorAtom('transaction' + transactionId), true)
          setError(requestError?.message || 'Не удалось обновить транзакцию')
        }
      } else {
        try {
          if (rows) requestId.current ??= crypto.randomUUID()
          saved = await createTransactionMutation.mutateAsync({
            ...payload,
            ...payloadRelations,
            ...(rows ? { requestId: requestId.current } : {}),
            contractSum: rows ? undefined : payloadContractSum,
          })
        } catch (requestError) {
          setError(
            rows && !requestError?.status
              ? 'Нет ответа от сервера. Повторите сохранение с теми же данными.'
              : requestError?.message || 'Не удалось создать транзакцию'
          )
        }
      }

      if (!saved) {
        setLoading(false)
        return
      }

      // Платёж уже записан. Любая дальнейшая попытка относится только к закрытию.
      closeModal()
      onPaymentSaved?.(saved.data)
      if (hasAllocations(saved.data)) {
        modalsFunc.add({
          title: 'Платёж распределён',
          Children: PaymentCloseSuggestion,
          childrenProps: { payment: saved.data, currentEventId: eventId, onCurrentClosed },
          closeButtonShow: false,
          crossShow: false,
        })
      }
    }, [
      modalsFunc,
      total,
      rows,
      splitClientId,
      transaction,
      invalidSplit,
      loading,
      type,
      date,
      comment,
      category,
      paymentMethod,
      selectedEventId,
      selectedClientId,
      selectedEvent?.contractSum,
      isReadOnly,
      requiresActualDateConfirmation,
      initialDate,
      transactionId,
      contractSum,
      createTransactionMutation,
      updateTransactionMutation,
      closeModal,
    ])

    const handleSaveRef = useRef(handleSave)
    handleSaveRef.current = handleSave

    useEffect(() => {
      setOnConfirmFunc(isReadOnly ? undefined : () => handleSaveRef.current?.())
    }, [isReadOnly, setOnConfirmFunc])

    useEffect(() => {
      setOnShowOnCloseConfirmDialog(!isReadOnly && isFormChanged)
    }, [isFormChanged, isReadOnly, setOnShowOnCloseConfirmDialog])

    useEffect(() => {
      setDisableConfirm(
        loading || isReadOnly || invalidSplit || (transactionId ? !isFormChanged : false)
      )
    }, [
      selectedEventId,
      selectedClientId,
      transactionId,
      isFormChanged,
      loading,
      isReadOnly,
      invalidSplit,
      setDisableConfirm,
    ])

    return (
      <FormWrapper className={rows ? 'mx-auto max-w-3xl' : ''}>
        {unavailable ? (
          <Notice tone="warning" role="status">
            Платёж доступен только для просмотра. Среди связанных {terms.pluralGenitive}{' '}
            есть закрытые или недоступные.
          </Notice>
        ) : (
          isReadOnly && (
            <Note noMargin className="mb-3">
              Редактирование недоступно после закрытия {terms.genitive}.
            </Note>
          )
        )}
        {eventQuery.isError && (
          <Notice tone="error" role="alert">
            Не удалось загрузить {terms.accusative}.
            <AppButton variant="ghost" onClick={() => eventQuery.refetch()}>
              Повторить
            </AppButton>
          </Notice>
        )}
        {showRelations && !rows && (
          <EventPicker
            selectedEvent={selectedEvent}
            selectedEventId={selectedEventId}
            onSelect={openEventSelectModal}
            onClear={() => setSelectedEventId(null)}
            onCreate={createEvent}
            help={fieldHelp['transaction.event']}
            disabled={isReadOnly || loading}
          />
        )}
        {!rows &&
          type === 'income' &&
          !isObligation &&
          !isReadOnly &&
          (!selectedEventId ||
            (selectedEvent?.status === 'active' && selectedEvent.clientId)) && (
            <AppButton
              variant="secondary"
              className="my-1 min-h-10 cursor-pointer"
              onClick={startSplit}
              disabled={loading}
            >
              Распределить по нескольким {terms.pluralDative}
            </AppButton>
          )}
        {showRelations && !rows && (
          <ClientPicker
            selectedClient={selectedClient}
            onChange={changeClient}
            clearTitle={
              selectedEvent?.clientId
                ? `Очистить выбор клиента и связанного ${terms.genitive}`
                : 'Очистить выбор клиента'
            }
            selectedClientId={selectedClientId}
            label="Клиент"
            help={fieldHelp['transaction.client']}
            disabled={isReadOnly || loading}
          />
        )}
        {rows && (
          <div className="flex flex-wrap items-center justify-between gap-1">
            <div className="min-w-0 break-words text-sm font-semibold">
              {getPersonFullName(selectedClient)}
            </div>
            {!wasSplit && (
              <AppButton
                variant="ghost"
                size="sm"
                className="min-h-10 cursor-pointer"
                onClick={() => {
                  setParts(null)
                  setError('')
                }}
                disabled={loading}
              >
                Отменить распределение
              </AppButton>
            )}
          </div>
        )}
        <div className="flex items-end gap-2">
          <div className="flex-1">
            <Input
              label={rows ? 'Общая сумма' : 'Сумма'}
              ariaLabel={rows ? 'Общая сумма' : 'Сумма'}
              type="number"
              value={total}
              decimalScale={2}
              postfix="₽"
              fullWidth={Boolean(rows)}
              inputClassName="min-w-0"
              onChange={(value) => {
                setAmountTouched(true)
                setAmount(value)
              }}
              min={0}
              disabled={loading || isReadOnly}
              step={1000}
            />
          </div>
          {isTaxCategory && (
            <div className="mb-2 flex items-center gap-1">
              <button
                type="button"
                className="px-2 py-1 mb-2 text-xs font-semibold text-gray-700 transition bg-white border border-gray-300 rounded shadow-sm hover:bg-gray-50"
                onClick={() => setAmount(taxAmount)}
                disabled={loading || isReadOnly}
                title="Рассчитать 6% от договорной суммы"
              >
                6%
              </button>
              <FieldHelp text={fieldHelp['transaction.taxShortcut']} label="Расчёт 6%" />
            </div>
          )}
        </div>
        {rows ? (
          <TransactionAllocations
            rows={rows}
            onChange={setParts}
            unallocated={unallocated}
            hasTotal={toKopecks(total) > 0}
            events={clientEvents}
            relations={relations}
            disabled={loading || isReadOnly}
            fixedFirst={Boolean(eventId && !transactionId)}
            wasSplit={wasSplit}
          />
        ) : (
          <>
            <InputWrapper
              label="Тип"
              help={fieldHelp['transaction.category']}
              paddingY
              fitWidth
            >
              <div className="flex gap-2">
                {TRANSACTION_TYPES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className={`rounded border px-3 py-2 text-sm font-semibold transition ${
                      type === item.value
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                        : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                    onClick={() => setType(item.value)}
                    disabled={loading || isReadOnly}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </InputWrapper>
            <InputWrapper
              label="Категория"
              help={
                category === 'referral_in' || category === 'referral_out'
                  ? fieldHelp['transaction.referral']
                  : fieldHelp['transaction.category']
              }
              paddingY
              fitWidth
            >
              <div className="flex flex-wrap gap-2">
                {availableCategories.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    className={`rounded border px-3 py-2 text-sm font-semibold transition ${
                      category === item.value
                        ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                        : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                    }`}
                    onClick={() => setCategory(item.value)}
                    disabled={loading || isReadOnly}
                  >
                    {item.name}
                  </button>
                ))}
              </div>
            </InputWrapper>
          </>
        )}
        <InputWrapper
          label="Метод оплаты"
          help={fieldHelp['transaction.paymentMethod']}
          paddingY
          fitWidth
        >
          <div className="flex flex-wrap gap-2">
            {TRANSACTION_PAYMENT_METHODS.filter(
              (item) => !rows || item.value !== OBLIGATION_PAYMENT_METHOD
            ).map((item) => (
              <button
                key={item.value}
                type="button"
                className={`cursor-pointer rounded border px-3 py-2 text-sm font-semibold transition ${
                  paymentMethod === item.value
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-700'
                    : 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50'
                }`}
                onClick={() => setPaymentMethod(item.value)}
                disabled={loading || isReadOnly}
              >
                {item.name}
              </button>
            ))}
          </div>
        </InputWrapper>
        <DateTimePicker
          value={date}
          onChange={(value) => setDate(value ?? new Date().toISOString())}
          label={dateLabel}
          help={fieldHelp['transaction.date']}
          disabled={loading || isReadOnly}
        />
        {dateHint ? <Note noMargin>{dateHint}</Note> : null}
        {requiresActualDateConfirmation ? (
          <Note noMargin>
            После смены метода оплаты укажите фактическую дату совершения транзакции.
          </Note>
        ) : null}
        <Input
          label="Комментарий"
          value={comment}
          onChange={setComment}
          disabled={loading || isReadOnly}
        />
        {error && (
          <Notice tone="error" role="alert" className="rounded-md">
            {error}
          </Notice>
        )}
      </FormWrapper>
    )
  }

  // В истории действий может быть только ID. Ждём полный список, чтобы
  // редактор получил все части платежа и исходную версию при монтировании.
  const TransactionFromList = (props) => {
    const query = useTransactionsQuery(undefined, {
      queryKey: queryKeys.transactionsList,
      select: (items) => items.find((item) => item._id === transactionId),
    })
    const { setDisableConfirm } = props
    useEffect(() => {
      if (!query.data) setDisableConfirm(true)
    }, [query.data, setDisableConfirm])
    if (query.data) return <TransactionModal {...props} payment={query.data} />
    if (query.isFetching || query.isPending)
      return <Notice role="status">Загружаем транзакцию…</Notice>
    return (
      <Notice tone="error" role="alert">
        {query.isError ? 'Не удалось загрузить транзакцию.' : 'Транзакция недоступна.'}
        <AppButton variant="ghost" onClick={() => query.refetch()}>Повторить</AppButton>
      </Notice>
    )
  }

  const isEdit = Boolean(transactionId)

  return {
    title: `${isEdit ? 'Редактирование' : 'Создание'} транзакции`,
    confirmButtonName: isEdit ? 'Сохранить' : 'Создать',
    Children: isEdit && !initialTransaction ? TransactionFromList : TransactionModal,
  }
}

export default transactionFunc
