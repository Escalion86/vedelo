/* eslint-disable react-hooks/exhaustive-deps */
import CabinetIcon from '@components/CabinetIcon'
import styles from './transactionFunc.module.css'
import fieldHelp from '@helpers/fieldHelp.json'
import FieldHelp from '@components/FieldHelp'
import paymentStyles from '@components/PaymentPanels.module.css'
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
import servicesAtom from '@state/atoms/servicesAtom'
import { useEffect, useId, useMemo, useState, useCallback, useRef } from 'react'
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
import { paymentSummary } from '@helpers/paymentSummary.mjs'

const suggestedAllocation = (event, transactions) => {
  if (!event) return { amount: '', category: 'final_payment' }
  const payments = transactionsForEvent(transactions, event._id)
  const summary = paymentSummary(payments, event)
  const deposit = summary.depositPending && (!event.contractSum || summary.remaining > 0)
  const expected = deposit ? summary.depositRemaining : summary.remaining
  return {
    amount: expected || '',
    category: deposit ? 'deposit' : 'final_payment',
  }
}

const canLinkEvent = (event) =>
  event?.status !== 'draft' && event?.status !== 'closed'

const fixedEventDate = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'short',
  timeStyle: 'short',
})

const FixedEvent = ({ event, label }) => {
  const services = useAtomValue(servicesAtom)
  const title =
    event.eventType?.trim() ||
    services
      .filter((service) => event.servicesIds?.includes(service._id))
      .map((service) => service.title)
      .filter(Boolean)
      .join(' · ') ||
    'Тип не указан'
  const date = event.eventDate ? new Date(event.eventDate) : null
  return (
    <div role="group" aria-label={label} className={styles.fixedEvent}>
      <CabinetIcon name="work" size={19} />
      <div>
        <div className={styles.eventCaption}>
          <span>{label}</span>
          {date && Number.isFinite(date.getTime()) ? (
            <time dateTime={date.toISOString()}>{fixedEventDate.format(date)}</time>
          ) : <span>Без даты</span>}
        </div>
        <strong>{title}</strong>
      </div>
    </div>
  )
}

// Клиент работы остаётся владельцем связи. Участник нужен только этой операции.
const paymentParties = (event, clients, historicalId) => {
  if (!event) return []
  const contacts = new Map()
  const add = (clientId, role, historical = false) => {
    if (!clientId || contacts.has(clientId)) return
    const client = clients.find((item) => item._id === clientId)
    if (!client && !historical && clientId !== event.clientId) return
    contacts.set(clientId, {
      id: clientId,
      role,
      name: client
        ? getPersonFullName(client, { fallback: client.phone || 'Без имени' })
        : historical ? 'Сохранённый контакт' : 'Клиент',
    })
  }
  add(event.clientId, 'Основной клиент')
  for (const contact of event.otherContacts ?? []) {
    add(contact?.clientId, contact?.comment?.trim() || 'Дополнительный контакт')
  }
  add(historicalId, 'Ранее указан в операции', true)
  return [...contacts.values()]
}

const PartyChoice = ({ parties, value, type, disabled, onChange }) => {
  const title = type === 'income' ? 'Кто заплатил' : 'Кому заплатили'
  const groupName = useId()
  return (
    <fieldset className="my-3 min-w-0" disabled={disabled}>
      <legend className="mb-1.5 text-sm font-semibold text-[var(--cabinet-ink)]">{title}</legend>
      <div className="grid gap-1.5 tablet:grid-cols-2">
        {parties.map(({ id, name, role }) => (
          <label
            key={id}
            className={`flex min-h-12 min-w-0 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--cabinet-accent)] ${
              value === id
                ? 'border-[var(--cabinet-accent)] bg-[var(--cabinet-selected)]'
                : 'border-[var(--cabinet-divider)]'
            }`}
          >
            <input
              type="radio"
              name={groupName}
              className="size-4 shrink-0 cursor-pointer accent-[var(--cabinet-accent)]"
              checked={value === id}
              onChange={() => onChange(id)}
            />
            <span className="min-w-0 text-sm leading-5 [overflow-wrap:anywhere]">
              <span className="block font-medium text-[var(--cabinet-ink)]">{name}</span>
              <span className="block text-xs text-[var(--cabinet-muted)]">{role}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

// Категории и методы берём из того же списка, который понимает сервер.
function TransactionChoices({
  label, help, options, value, onChange, disabled, segmented,
  section, open, onOpen, expense,
}) {
  const button = useRef(null)
  const id = useId()
  const expanded = open === section
  const choose = next => {
    onChange(next)
    if (!segmented && expanded) {
      onOpen(null)
      button.current?.focus()
    }
  }
  return <div className={styles.choices} data-section={section} data-expense={expense || undefined}>
    {!segmented && <button ref={button} type="button" className={styles.fold}
      aria-expanded={expanded} aria-controls={id} disabled={disabled}
      onClick={() => onOpen(expanded ? null : section)}>
      <span>{label}</span>
      <b>{options.find(item => item.value === value)?.name || 'Выбрать'}</b>
      <CabinetIcon name={expanded ? 'up' : 'down'} size={17} />
    </button>}
    <div id={id} className={styles.options}>
      <InputWrapper label={label} help={help} paddingX={false} paddingY={false} noBorder fullWidth>
        <div role="group" aria-label={label} className={segmented ? styles.segment : styles.chips}>
          {options.map(item => (
            <button type="button" key={item.value} aria-pressed={value === item.value}
              onClick={() => choose(item.value)} disabled={disabled}>
              {segmented && <CabinetIcon name={item.value === 'income' ? 'cashin' : 'cashout'} size={17} />}
              {item.name}
            </button>
          ))}
        </div>
      </InputWrapper>
    </div>
  </div>
}

const typeOptions = [...TRANSACTION_TYPES].sort((a, b) =>
  Number(b.value === 'income') - Number(a.value === 'income')
)

const transactionFunc = ({
  eventId,
  transactionId,
  contractSum,
  initialValues,
  initialTransaction,
  onPaymentSaved,
  onCurrentClosed,
} = {}) => {
  const supportsPaymentDetails = process.env.NEXT_PUBLIC_VEDELO_DEV === '1'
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
    const [openSection, setOpenSection] = useState(null)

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
      () => transaction?.paymentMethod ?? initialValues?.paymentMethod ?? 'transfer',
      [transaction?.paymentMethod, initialValues?.paymentMethod]
    )
    const [selectedEventId, setSelectedEventId] = useState(initialEventId)
    const [selectedClientId, setSelectedClientId] = useState(initialClientId ?? null)
    const initialParty = supportsPaymentDetails && !wasSplit
      ? transaction?.partyClientId || null
      : null
    const initialPurpose = supportsPaymentDetails && !wasSplit
      ? transaction?.customPurpose ?? ''
      : ''
    const [partyClientId, setPartyClientId] = useState(initialParty)
    const [customPurpose, setCustomPurpose] = useState(initialPurpose)
    const [confirmedPartyChange, setConfirmedPartyChange] = useState(false)
    const changeParty = (id) => {
      setConfirmedPartyChange(false)
      setPartyClientId(id)
    }
    const changeEvent = useCallback((id) => {
      if (id === selectedEventId) return
      setConfirmedPartyChange(false)
      setPartyClientId(null)
      setSelectedEventId(id)
    }, [selectedEventId])
    const cachedEvent = useMemo(() => {
      const id = selectedEventId
      return id ? events.find((item) => item._id === id) : null
    }, [events, selectedEventId])
    const eventQuery = useEventQuery(cachedEvent ? null : selectedEventId)
    const selectedEvent = cachedEvent ?? eventQuery.data
    const originalParty = selectedEventId === initialEventId ? initialParty : null
    const parties = useMemo(
      () => supportsPaymentDetails && !parts && selectedEventId
        ? paymentParties(selectedEvent, clients, originalParty)
        : [],
      [parts, selectedEventId, selectedEvent, clients, originalParty]
    )
    const staleParty = Boolean(partyClientId && !parts && selectedEvent &&
      !parties.some((party) => party.id === partyClientId))
    const partyChanged = initialParty !== partyClientId
    const needsPartyConfirmation = Boolean(initialParty && partyChanged && !confirmedPartyChange)
    const defaultAmount = useMemo(() => {
      const payments = selectedEventId ? transactionsForEvent(transactions, selectedEventId) : []
      return paymentSummary(payments, {
        contractSum: selectedEvent?.contractSum ?? contractSum,
        status: selectedEvent?.status,
      }).remaining
    }, [transactions, selectedEventId, selectedEvent?.status, selectedEvent?.contractSum, contractSum])
    const initialAmount = useMemo(() => {
      if (transaction?.amount !== undefined && transaction?.amount !== null)
        return transaction.amount
      if (Object.hasOwn(initialValues ?? {}, 'amount')) return initialValues.amount ?? ''
      return defaultAmount
    }, [transaction?.amount, initialValues, defaultAmount])
    const initialDate = useMemo(() => {
      if (transaction?.date) return new Date(transaction.date).toISOString()
      if (Number.isFinite(Date.parse(initialValues?.date))) return new Date(initialValues.date).toISOString()
      return new Date().toISOString()
    }, [transaction?.date, initialValues?.date])
    const initialComment = useMemo(
      () => transaction?.comment ?? initialValues?.comment ?? '',
      [transaction?.comment, initialValues?.comment]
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
    const missingSelection = !parts && Boolean(selectedEventId) &&
      (!selectedEvent || !canLinkEvent(selectedEvent))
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
        changeParty(null)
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
        (data) => {
          setError('')
          changeEvent(data[0] ?? null)
        },
        [],
        null,
        1,
        false,
        `Выбор ${terms.genitive}`,
        false,
        `Сначала ближайшие ${terms.plural}. Заявку нужно подтвердить. Закрытые ${terms.plural} недоступны.`
      )
    }, [modalsFunc, selectedEventId, terms, changeEvent])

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
        changeEvent(null)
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
          changeEvent(saved._id)
          setSelectedClientId(saved.clientId ?? null)
        },
      })
    }

    const isFormChanged = useMemo(
      () =>
        parts !== (wasSplit ? transaction.allocations : null) ||
        initialEventId !== selectedEventId ||
        initialClientId !== selectedClientId ||
        partyChanged ||
        (category === 'other' && !parts && initialPurpose !== customPurpose) ||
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
        partyChanged,
        initialPurpose,
        customPurpose,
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
      if (isReadOnly || invalidSplit || loading || missingSelection || staleParty || needsPartyConfirmation) return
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
        ...(supportsPaymentDetails && !rows && (selectedEventId || initialParty)
          ? { partyClientId: partyClientId === selectedEvent?.clientId ? null : partyClientId }
          : {}),
        ...(supportsPaymentDetails && !rows && (category === 'other' || initialPurpose)
          ? { customPurpose: category === 'other' ? customPurpose.trim() : '' }
          : {}),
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
      missingSelection,
      partyClientId,
      initialParty,
      initialPurpose,
      customPurpose,
      selectedEvent?.clientId,
      staleParty,
      needsPartyConfirmation,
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
        loading || isReadOnly || missingSelection || invalidSplit || staleParty ||
        needsPartyConfirmation || (transactionId ? !isFormChanged : false)
      )
    }, [
      selectedEventId,
      selectedClientId,
      transactionId,
      isFormChanged,
      loading,
      isReadOnly,
      invalidSplit,
      missingSelection,
      staleParty,
      needsPartyConfirmation,
      setDisableConfirm,
    ])

    return (
      <FormWrapper className={`${paymentStyles.form} mx-auto ${rows ? styles.split : ''}`}>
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
        {!showRelations && !rows && selectedEvent && (
          <FixedEvent event={selectedEvent} label={terms.labelCapitalized} />
        )}
        {!rows && (
          <TransactionChoices
            label="Тип"
            help={fieldHelp['transaction.category']}
            options={typeOptions}
            value={type}
            onChange={setType}
            disabled={loading || isReadOnly}
            segmented
          />
        )}
        <div className="flex min-w-0 flex-wrap items-end gap-x-3">
          <div className={styles.amountRow}>
            <div className="min-w-0 flex-1">
              <Input
                label={rows ? 'Общая сумма' : 'Сумма'}
                className={paymentStyles.amount}
                ariaLabel={rows ? 'Общая сумма' : 'Сумма'}
                type="number"
                value={total}
                decimalScale={2}
                postfix="₽"
                fullWidth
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
                  className="min-h-10 cursor-pointer rounded-xl border border-[var(--cabinet-divider)] bg-[var(--cabinet-selected)] px-3 text-sm font-medium text-[var(--cabinet-accent)]"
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
          <div className={styles.dateTime}>
            <DateTimePicker
              value={date}
              onChange={(value) => setDate(value ?? new Date().toISOString())}
              label={isObligation ? dateLabel : 'Дата операции'}
              separateTime
              help={fieldHelp['transaction.date']}
              disabled={loading || isReadOnly}
            />
          </div>
        </div>
        {dateHint ? <Note noMargin>{dateHint}</Note> : null}
        {requiresActualDateConfirmation ? (
          <Note noMargin>
            После смены метода оплаты укажите фактическую дату совершения транзакции.
          </Note>
        ) : null}
        {missingSelection && !eventQuery.isError && !isReadOnly && (
          <Notice tone="warning" role="status">
            {selectedEvent?.status === 'draft'
              ? 'Сначала подтвердите заявку или выберите другую запись.'
              : eventQuery.isFetching || eventQuery.isPending
                ? `Загружаем ${terms.accusative}…`
                : 'Запись недоступна. Выберите другую или снимите привязку.'}
          </Notice>
        )}
        {showRelations && !rows && (
          <EventPicker
            selectedEvent={selectedEvent}
            selectedEventId={selectedEventId}
            onSelect={openEventSelectModal}
            onClear={() => changeEvent(null)}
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
            label={supportsPaymentDetails && selectedEventId ? `Клиент ${terms.genitive}` : 'Клиент'}
            help={fieldHelp['transaction.client']}
            disabled={isReadOnly || loading}
          />
        )}
        {parties.length > 0 && (
          <PartyChoice
            parties={parties}
            value={partyClientId || selectedEvent?.clientId}
            type={type}
            onChange={(id) => changeParty(id === selectedEvent?.clientId ? null : id)}
            disabled={loading || isReadOnly}
          />
        )}
        {staleParty && (
          <Notice tone="warning" role="alert">
            Контакт больше недоступен. Выберите участника заново.
            <AppButton variant="ghost" onClick={() => changeParty(null)}>Сбросить выбор</AppButton>
          </Notice>
        )}
        {initialParty && partyChanged && !isReadOnly && (
          <Notice tone="warning" role="status">
            <label className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-5 shrink-0 cursor-pointer accent-[var(--cabinet-accent)]"
                checked={confirmedPartyChange}
                onChange={(event) => setConfirmedPartyChange(event.target.checked)}
                disabled={loading}
              />
              Подтверждаю смену участника ранее сохранённой операции
            </label>
          </Notice>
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
          <TransactionChoices
            label="Назначение"
            section="purpose"
            expense={type === 'expense'}
            open={openSection}
            onOpen={setOpenSection}
            help={
              category === 'referral_in' || category === 'referral_out'
                ? fieldHelp['transaction.referral']
                : fieldHelp['transaction.category']
            }
            options={availableCategories}
            value={category}
            onChange={setCategory}
            disabled={loading || isReadOnly}
          />
        )}
        {supportsPaymentDetails && !rows && category === 'other' && (
          <Input
            label="Своё назначение"
            ariaLabel="Своё назначение"
            value={customPurpose}
            onChange={setCustomPurpose}
            maxLength={80}
            fullWidth
            disabled={loading || isReadOnly}
          />
        )}
        <TransactionChoices
          label="Способ оплаты"
          section="payment"
          open={openSection}
          onOpen={setOpenSection}
          help={fieldHelp['transaction.paymentMethod']}
          options={TRANSACTION_PAYMENT_METHODS.filter(
            (item) => !rows || item.value !== OBLIGATION_PAYMENT_METHOD
          )}
          value={paymentMethod}
          onChange={setPaymentMethod}
          disabled={loading || isReadOnly}
        />
        <Input
          label="Комментарий"
          fullWidth
          value={comment}
          onChange={setComment}
          disabled={loading || isReadOnly}
        />
        {!supportsPaymentDetails && !rows && category === 'other' && !comment && (
          <p className="text-sm text-[var(--cabinet-muted)]">Уточните назначение в комментарии.</p>
        )}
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
    contentClassName: styles.dialogBody,
    confirmButtonName: isEdit ? 'Сохранить' : 'Создать',
    declineButtonBgClassName: 'secondary',
    Children: isEdit && !initialTransaction ? TransactionFromList : TransactionModal,
  }
}

export default transactionFunc
