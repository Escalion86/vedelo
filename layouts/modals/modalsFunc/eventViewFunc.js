import { normalizeTransactionCategory } from '@helpers/transactionCategory.mjs'
import { transactionsForEvent } from '@helpers/transactionAllocations.mjs'
import CardButtons from '@components/CardButtons'
import CabinetIcon from '@components/CabinetIcon'
import ImportantNote from '@components/ImportantNote'
import styles from './RecordDetails.module.css'
import EventCalendarSyncIndicator from '@components/EventCalendarSyncIndicator'
import AppButton from '@components/AppButton'
import AvitoDraftChat from '@components/AvitoDraftChat'
import RadistInbox from '@components/RadistInbox'
import { hasRadistAccess } from '@helpers/radistAccess'
import Chip from '@components/Chips/Chip'
import cn from 'classnames'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import { resolveEventFormVariant } from '@helpers/eventFormVariant.mjs'
import receiveDepositFunc from './receiveDepositFunc'
import ImageGallery from '@components/ImageGallery'
import Notice from '@components/Notice'
import EventClientReview from '@components/EventClientReview'
import { paymentSummary } from '@helpers/paymentSummary.mjs'
import EventOzonPayments from '@components/EventOzonPayments'
import DocumentsEditor from '@components/DocumentsEditor'
import EventPublishedProposals from '@components/EventPublishedProposals'
import { mergeLegacyEventDocuments } from '@helpers/eventDocuments'
import tariffsAtom from '@state/atoms/tariffsAtom'
import { getUserTariffAccess } from '@helpers/tariffAccess'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import { canUseProposalBuilder } from '@helpers/proposalAccess'
import formatAddress from '@helpers/formatAddress'
import { formatEventDateRange } from '@helpers/formatEventDateRange.mjs'
import { formatMoney } from '@helpers/formatMoney'
import getGoogleCalendarLinkFromText from '@helpers/getGoogleCalendarLinkFromText'
import getPersonFullName from '@helpers/getPersonFullName'
import { getEventTransferDisplay } from '@helpers/eventTransferDisplay'
import Image from 'next/image'
import sanitizeHtml from '@helpers/sanitizeHtml'
import {
  getAdditionalEventsDisplayGroups,
  isAdditionalEventEvent,
} from '@helpers/additionalEvents'
import { useEffect, useMemo, useState } from 'react'
import { useAtomValue } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import { queryKeys } from '@helpers/queryKeys'
import useEventServices from '@helpers/useEventServices'
import siteSettingsAtom from '@state/atoms/siteSettingsAtom'
import { modalsFuncAtom } from '@state/atoms'
import itemsFuncAtom from '@state/atoms/itemsFuncAtom'
import {
  TRANSACTION_CATEGORIES,
  TRANSACTION_PAYMENT_METHODS,
} from '@helpers/constants'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useEventQuery } from '@helpers/useEventsQuery'
import useEventCalendarSync from '@helpers/useEventCalendarSync'
import { useEventTransactionsQuery } from '@helpers/useTransactionsQuery'
import {
  getTransactionDateLabel,
  OBLIGATION_PAYMENT_METHOD,
} from '@helpers/transactionObligation'
import AdditionalEventCard, {
  AdditionalEventCardSkeleton,
} from './AdditionalEventCard'
import openEventAdditionalEventEditorModal from './eventAdditionalEventEditorModal'
import openEventAdditionalEventViewModal from './eventAdditionalEventViewModal'
import { resolveWorkItemTerminology } from '@helpers/workItemTerminology.mjs'

const EVENT_STATUS_META = Object.freeze({
  draft: {
    label: 'Заявка',
    className: 'event-view-status event-view-status--draft',
  },
  active: {
    label: 'В работе',
    className: 'event-view-status event-view-status--active',
  },
  canceled: {
    label: 'Отменено',
    className: 'event-view-status event-view-status--canceled',
  },
  finished: {
    label: 'Завершено',
    className: 'event-view-status event-view-status--finished',
  },
  closed: {
    label: 'Закрыто',
    className: 'event-view-status event-view-status--closed',
  },
})

const TRANSACTION_CATEGORY_NAMES = new Map(
  TRANSACTION_CATEGORIES.map((item) => [item.value, item.name])
)
const TRANSACTION_PAYMENT_METHOD_NAMES = new Map(
  TRANSACTION_PAYMENT_METHODS.map((item) => [item.value, item.name])
)

const getTransactionAmount = (transaction) => {
  const amount = Number(transaction?.amount ?? 0)
  return Number.isFinite(amount) ? amount : 0
}

const formatTransactionDate = (value) => {
  if (!value) return 'не указана'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'не указана'
  return date.toLocaleString('ru-RU', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

const FinanceMetric = ({ label, value, tone, highlight }) => (
  <div data-finance-metric="" className={styles.metric}>
    <span>{label}</span>{' '}
    <strong data-tone={tone} data-highlight={highlight || undefined}>
      {formatMoney(value)}
    </strong>
  </div>
)

const amountTone = (value) =>
  value > 0 ? 'income' : value < 0 ? 'expense' : undefined

function OperationRow({ transaction }) {
  const income = transaction.type === 'income'
  const planned = transaction.paymentMethod === OBLIGATION_PAYMENT_METHOD
  const category =
    transaction.customPurpose?.trim() ||
    TRANSACTION_CATEGORY_NAMES.get(
      normalizeTransactionCategory(transaction.category)
    ) ||
    transaction.category ||
    'Без категории'
  const method =
    TRANSACTION_PAYMENT_METHOD_NAMES.get(transaction.paymentMethod) ||
    transaction.paymentMethod
  return (
    <li
      className={styles.operation}
      data-tone={planned ? 'planned' : income ? 'income' : 'expense'}
    >
      <span className={styles.operationIcon}>
        <CabinetIcon
          name={planned ? 'clock' : income ? 'cashin' : 'cashout'}
          size={17}
        />
      </span>
      <div className={styles.operationMain}>
        <div>
          <strong>{category}</strong>
          <b>
            {income ? '+' : '−'}
            {formatMoney(getTransactionAmount(transaction))}
          </b>
        </div>
        <small>
          {planned && <em>Обязательство · </em>}
          <span className="sr-only">
            {getTransactionDateLabel(transaction.paymentMethod)}{' '}
          </span>
          {formatTransactionDate(transaction.date)}
          {!planned && method ? ' · ' + method : ''}
        </small>
        {transaction.allocatedFromAmount != null && (
          <small>
            Доля из платежа на {formatMoney(transaction.allocatedFromAmount)}
          </small>
        )}
        {transaction.comment && <p>{transaction.comment}</p>}
      </div>
    </li>
  )
}

const EventFinanceSection = ({
  event,
  terms,
  transactions,
  tenantId,
  receiptEmail,
  receiptServiceName,
}) => {
  const [expanded, setExpanded] = useState(false)
  const summary = useMemo(
    () => paymentSummary(transactions, event),
    [event, transactions]
  )
  const operations = useMemo(
    () =>
      [...transactions].sort(
        (a, b) =>
          new Date(b?.date ?? 0).getTime() - new Date(a?.date ?? 0).getTime()
      ),
    [transactions]
  )
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const active = event.status === 'active'
  const settled = event.status === 'closed' || event.status === 'canceled'
  const hasContract = summary.contractSum > 0
  const overpaid = hasContract && summary.overpaid > 0
  const received = settled ? summary.income : summary.paid
  const amountDue = summary.remaining
  const progress = Math.min(summary.contractSum, Math.max(0, summary.paid))
  const showBar = hasContract && !settled
  const largeAmounts = [
    summary.contractSum,
    received,
    settled ? summary.expense : overpaid ? summary.overpaid : amountDue,
  ].some((value) => formatMoney(value).length > 9)
  const showDeposit = active && summary.depositPending
  const due = event.depositDueAt && new Date(event.depositDueAt)
  return (
    <SectionBlock
      title="Финансы"
      action={
        active &&
        modalsFunc.transaction?.add && (
          <button
            type="button"
            className={styles.edit}
            onClick={() =>
              modalsFunc.transaction.add(event._id, {
                contractSum: summary.contractSum,
              })
            }
          >
            <CabinetIcon name="add" size={16} /> Оплата
          </button>
        )
      }
    >
      <div className={styles.cash}>
        <button
          type="button"
          className={styles.balanceButton}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          <span
            className={styles.balances}
            data-long={largeAmounts || undefined}
          >
            <span>
              Стоимость
              <strong>
                {hasContract ? formatMoney(summary.contractSum) : '—'}
              </strong>
            </span>
            <span>
              Получено
              <strong data-tone={amountTone(received)}>
                {formatMoney(received)}
              </strong>
            </span>
            <span>
              {settled ? 'Расходы' : overpaid ? 'Переплата' : 'Осталось'}
              <strong>
                {settled
                  ? formatMoney(summary.expense)
                  : hasContract
                    ? formatMoney(overpaid ? summary.overpaid : amountDue)
                    : '—'}
              </strong>
            </span>
            <CabinetIcon size={16} name={expanded ? 'down' : 'next'} />
          </span>
          {showBar && (
            <span
              className={styles.progress}
              role="progressbar"
              aria-label="Оплата по договору"
              aria-valuemin={0}
              aria-valuemax={summary.contractSum}
              aria-valuenow={progress}
            >
              <span
                style={{ width: (progress / summary.contractSum) * 100 + '%' }}
              />
            </span>
          )}
          {(active || settled) && (
            <span
              className={styles.outcome}
              data-finance-metric={settled ? '' : undefined}
            >
              <span>{active ? 'Ожидаемая прибыль' : 'Итог'}</span>{' '}
              <strong
                data-tone={amountTone(
                  active ? summary.forecast : summary.profit
                )}
                data-highlight={settled || undefined}
              >
                {formatMoney(active ? summary.forecast : summary.profit)}
              </strong>
            </span>
          )}
          <span className="sr-only">
            {expanded ? 'Свернуть' : 'Показать'} расчёт и операции
          </span>
        </button>
        <div className={styles.cashDetail} hidden={!expanded}>
          <div className={styles.breakdown}>
            <FinanceMetric
              label="Получено"
              value={summary.income}
              tone={amountTone(summary.income)}
            />
            <FinanceMetric
              label="Расходы"
              value={summary.expense}
              tone={amountTone(-summary.expense)}
            />
            {!settled && (
              <FinanceMetric
                label="Итог"
                value={summary.profit}
                tone={amountTone(summary.profit)}
              />
            )}
            {hasContract ? (
              <>
                <FinanceMetric
                  label="По договору получено"
                  value={summary.paid}
                />
                {!settled && (overpaid || amountDue > 0) && (
                  <FinanceMetric
                    label={overpaid ? 'Переплата' : 'Осталось получить'}
                    value={overpaid ? summary.overpaid : amountDue}
                  />
                )}
                {!settled && !amountDue && !overpaid && (
                  <p className={styles.success}>Оплачено полностью</p>
                )}
              </>
            ) : (
              <p className={styles.muted}>Договорная сумма не указана</p>
            )}
            {settled && <p className={styles.muted}>Доплат не ожидается</p>}
            {summary.hasObligations && (
              <>
                <FinanceMetric
                  label="Получить по обязательствам"
                  value={summary.promisedIncome}
                />
                <FinanceMetric
                  label="Плановые расходы"
                  value={summary.plannedExpense}
                />
                <p className={styles.muted}>
                  Обязательства не входят в фактические доходы и расходы.
                </p>
              </>
            )}
            {active && (
              <p className={styles.muted}>
                Прогноз учитывает остаток по договору и плановые расходы.
              </p>
            )}
          </div>
          <h4>Операции ({operations.length})</h4>
          {operations.length ? (
            <ul>
              {operations.map((transaction, index) => (
                <OperationRow
                  key={transaction._id || index}
                  transaction={transaction}
                />
              ))}
            </ul>
          ) : (
            <p className={styles.muted}>Операций пока нет</p>
          )}
        </div>
      </div>
      {summary.hasObligations && !settled && (
        <Notice tone="warning" className="mt-2">
          Чтобы закрыть {terms.accusative}, укажите фактические даты и способы
          оплаты по обязательствам.
        </Notice>
      )}
      {showDeposit && (
        <div className={styles.deposit}>
          <CabinetIcon name="clock" size={18} />
          <div>
            <strong>
              Жду задаток
              {summary.depositRemaining > 0 &&
                ' ' + formatMoney(summary.depositRemaining)}
            </strong>
            <small>
              {due && Number.isFinite(+due)
                ? formatTransactionDate(due)
                : 'Без срока'}
            </small>
          </div>
          {modalsFunc.add && modalsFunc.transaction?.add && (
            <button
              className={styles.action}
              type="button"
              onClick={() => modalsFunc.add(receiveDepositFunc(event))}
            >
              Записать задаток
            </button>
          )}
        </div>
      )}
      {event.status !== 'draft' && (
        <EventOzonPayments
          key={`${tenantId}:${event._id}`}
          tenantId={tenantId}
          eventId={event._id}
          canCreate={active || event.status === 'closed'}
          defaultAmount={amountDue > 0 ? amountDue : undefined}
          defaultEmail={receiptEmail}
          defaultServiceName={receiptServiceName}
        />
      )}
    </SectionBlock>
  )
}

const SectionBlock = ({ title, action, children }) => (
  <section className={styles.section}>
    {title ? (
      <div className={styles.sectionTop}>
        <h3>{title}</h3>
        {action}
      </div>
    ) : null}
    {children}
  </section>
)

const CardButtonsComponent = ({ event, calendarLink, onCalendarSyncRetry }) => (
  <CardButtons
    item={event}
    typeOfItem="event"
    minimalActions
    alwaysCompact
    calendarLink={calendarLink}
    onCalendarSyncRetry={onCalendarSyncRetry}
    dropDownPlacement="left"
    // Редактирование и смена статуса уже есть в шапке карточки (карандаш и чип статуса)
    showEditButton={false}
    showStatusButton={false}
  />
)

function EventActions({ event, calendarLink, retry, terms }) {
  const modals = useAtomValue(modalsFuncAtom)
  const status = EVENT_STATUS_META[event.status] || EVENT_STATUS_META.active
  return (
    <>
      <button
        type="button"
        className={cn(styles.status, status.className)}
        disabled={!modals.event?.statusEdit}
        aria-haspopup="dialog"
        aria-label={`Изменить статус · ${status.label}`}
        onClick={() => modals.event.statusEdit(event._id)}
      >
        {status.label}
        {modals.event?.statusEdit && <CabinetIcon name="down" size={14} />}
      </button>
      <span className={styles.space} />
      {event.status !== 'closed' && modals.event?.edit && (
        <button
          type="button"
          className={styles.edit}
          aria-label={`Редактировать ${terms.accusative}`}
          onClick={() => modals.event.edit(event._id)}
        >
          <CabinetIcon name="edit" size={18} />
          <span>Изменить</span>
        </button>
      )}
      <CardButtonsComponent
        event={event}
        calendarLink={calendarLink}
        onCalendarSyncRetry={retry}
      />
    </>
  )
}

const eventViewFunc = (eventId, options = {}) => {
  const configTerms = resolveWorkItemTerminology(options.siteSettings)
  const EventViewModal = ({ embedded = false, setTopLeftComponent }) => {
    const { data: event, isPending, isError } = useEventQuery(eventId)
    const calendarSync = useEventCalendarSync(event)
    const retryCalendarSync = calendarSync.retry
    const queryClient = useQueryClient()
    const loggedUser = useAtomValue(loggedUserAtom)
    const tariffs = useAtomValue(tariffsAtom)
    const {
      data: transactions,
      isError: transactionsError,
      isFetching: transactionsFetching,
      refetch: refetchTransactions,
    } = useEventTransactionsQuery(eventId)
    const { data: clients = [] } = useClientsQuery()
    const siteSettings = useAtomValue(siteSettingsAtom)
    const { services, servicesStatus } = useEventServices(siteSettings)
    const terms = useMemo(
      () => resolveWorkItemTerminology(siteSettings),
      [siteSettings]
    )
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const itemsFunc = useAtomValue(itemsFuncAtom)
    const [pendingAdditionalEventIndex, setPendingAdditionalEventIndex] =
      useState(null)

    const additionalEvents = useMemo(
      () =>
        Array.isArray(event?.additionalEvents) ? event.additionalEvents : [],
      [event?.additionalEvents]
    )
    const additionalEventGroups = useMemo(
      () => getAdditionalEventsDisplayGroups(additionalEvents),
      [additionalEvents]
    )
    const calendarLink = useMemo(() => {
      return getGoogleCalendarLinkFromText(event?.description)
    }, [event?.description])
    const serviceTitles = (event?.servicesIds ?? [])
      .map((serviceId) => services?.find((item) => item._id === serviceId))
      .filter(Boolean)
      .map((service) => service.title)
    const mainClient = useMemo(
      () => clients.find((item) => item._id === event?.clientId) ?? null,
      [clients, event?.clientId]
    )
    const transferDisplay = useMemo(
      () => getEventTransferDisplay(event, clients),
      [clients, event]
    )
    const otherContacts = useMemo(() => {
      const contacts = Array.isArray(event?.otherContacts)
        ? event.otherContacts
        : []
      return contacts
        .map((contact) => {
          if (!contact?.clientId && !contact?.comment) return null
          const client = clients.find((item) => item._id === contact?.clientId)
          const name = getPersonFullName(client)
          return {
            client,
            label: name || contact?.clientId || 'Контакт',
            comment: contact?.comment ? String(contact.comment) : '',
          }
        })
        .filter(Boolean)
    }, [clients, event?.otherContacts])
    const tagItems = useMemo(() => {
      const list = Array.isArray(event?.tags) ? event.tags : []
      const eventsTags = siteSettings?.eventsTags ?? []
      const map = new Map(
        eventsTags
          .filter((item) => item?.text)
          .map((item) => [String(item.text).toLowerCase(), item.color])
      )
      return list
        .map((value) => String(value).trim())
        .filter(Boolean)
        .map((value) => ({
          value,
          color: map.get(value.toLowerCase()) || '#f3f4f6',
        }))
    }, [event?.tags, siteSettings?.eventsTags])
    const eventTransactions = useMemo(
      () => transactions && transactionsForEvent(transactions, event?._id),
      [event?._id, transactions]
    )
    // У старой заявки после импорта уже могут быть сохранённые операции.
    const showFinances =
      event?.status !== 'draft' || eventTransactions?.length !== 0

    const displayAddress = useMemo(() => {
      const address = event?.address
      if (!address) return address
      const defaultTown = siteSettings?.defaultTown
      if (!defaultTown || !address?.town) return address
      const normalizedTown = String(address.town).trim().toLowerCase()
      const normalizedDefaultTown = String(defaultTown).trim().toLowerCase()
      if (normalizedTown !== normalizedDefaultTown) return address
      return { ...address, town: '' }
    }, [event?.address, siteSettings?.defaultTown])
    const navigationAddress =
      event?.address?.town && event?.address?.street
        ? encodeURIComponent(
            [
              `${event.address.town}, ${event.address.street}`,
              event.address.house,
            ]
              .filter(Boolean)
              .join(' ')
          )
        : null

    const updateAdditionalEvents = async (nextItems) => {
      if (!event?._id) return
      await itemsFunc?.event?.set(
        {
          _id: event._id,
          additionalEvents: nextItems,
        },
        false,
        true
      )
    }

    const editAdditionalEvent = (index) => {
      const sourceItems = Array.isArray(event?.additionalEvents)
        ? event.additionalEvents
        : []
      const sourceItem = sourceItems[index]
      if (!sourceItem) return
      openEventAdditionalEventEditorModal({
        modalsFunc,
        index,
        sourceItem,
        onConfirm: async (nextItem) => {
          const currentItems = Array.isArray(event?.additionalEvents)
            ? event.additionalEvents
            : []
          const nextItems = currentItems.map((item, idx) =>
            idx === index ? { ...item, ...nextItem } : item
          )
          setPendingAdditionalEventIndex(index)
          try {
            await updateAdditionalEvents(nextItems)
          } finally {
            setPendingAdditionalEventIndex(null)
          }
        },
      })
    }

    const addAdditionalEvent = () =>
      openEventAdditionalEventEditorModal({
        modalsFunc,
        onConfirm: async (task) => {
          const latest =
            queryClient.getQueryData(queryKeys.event(event._id)) ?? event
          await updateAdditionalEvents([
            ...(latest.additionalEvents ?? []),
            task,
          ])
        },
      })

    const toggleAdditionalEventDone = async (index) => {
      const sourceItems = Array.isArray(event?.additionalEvents)
        ? event.additionalEvents
        : []
      const target = sourceItems[index]
      if (!target || isAdditionalEventEvent(target)) return
      const nextItems = sourceItems.map((item, idx) =>
        idx === index
          ? {
              ...item,
              done: !Boolean(item?.done),
              doneAt: !Boolean(item?.done) ? new Date().toISOString() : null,
            }
          : item
      )
      await updateAdditionalEvents(nextItems)
    }

    const deleteAdditionalEvent = async (index) => {
      const sourceItems = Array.isArray(event?.additionalEvents)
        ? event.additionalEvents
        : []
      if (!sourceItems[index]) return
      const nextItems = sourceItems.filter((_, idx) => idx !== index)
      await updateAdditionalEvents(nextItems)
    }

    const confirmDeleteAdditionalEvent = (index) => {
      const sourceItems = Array.isArray(event?.additionalEvents)
        ? event.additionalEvents
        : []
      if (!sourceItems[index]) return
      modalsFunc.confirm({
        title: isAdditionalEventEvent(sourceItems[index])
          ? 'Удаление события'
          : 'Удаление задачи',
        text: isAdditionalEventEvent(sourceItems[index])
          ? 'Удалить это событие?'
          : 'Удалить эту задачу?',
        onConfirm: async () => {
          await deleteAdditionalEvent(index)
        },
      })
    }

    const openAdditionalEventView = (index) => {
      const sourceItems = Array.isArray(event?.additionalEvents)
        ? event.additionalEvents
        : []
      const sourceItem = sourceItems[index]
      if (!sourceItem) return
      openEventAdditionalEventViewModal({
        modalsFunc,
        event,
        item: sourceItem,
        index,
        onToggleDone: toggleAdditionalEventDone,
        onEdit: editAdditionalEvent,
        onDelete: deleteAdditionalEvent,
      })
    }

    useEffect(() => {
      if (setTopLeftComponent) {
        if (!event?._id) {
          setTopLeftComponent(null)
          return
        }
        setTopLeftComponent(() => (
          <EventActions
            event={event}
            calendarLink={calendarLink}
            retry={retryCalendarSync}
            terms={terms}
          />
        ))
      }
    }, [event, calendarLink, retryCalendarSync, setTopLeftComponent, terms])

    if (!event && eventId && isPending)
      return <Notice tone="neutral">Загружаем {terms.accusative}…</Notice>

    if (!event?._id || !eventId)
      return (
        <Notice tone="error">
          {isError
            ? `Не удалось загрузить ${terms.accusative}. Попробуйте открыть его ещё раз.`
            : `${terms.labelCapitalized} не найден${terms.mode === 'events' ? 'о' : ''}.`}
        </Notice>
      )

    const start = event.eventDate ? new Date(event.eventDate) : null
    const end = event.dateEnd ? new Date(event.dateEnd) : null
    const simpleDate =
      start &&
      Number.isFinite(start.getTime()) &&
      (!end || start.toDateString() === end.toDateString())
    const timeLabel = (date) =>
      date.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' })
    const editable =
      event.status !== 'closed' && Boolean(modalsFunc.event?.edit)
    const editSection = (name) =>
      modalsFunc.event.edit(eventId, {
        initialTab:
          resolveEventFormVariant(loggedUser, siteSettings) === 'classic'
            ? 'Финансы и Документы'
            : name,
      })
    const tariffAccess = getUserTariffAccess(loggedUser, tariffs)
    const canUseDocuments = Boolean(tariffAccess?.allowDocuments)
    const canPropose = canUseProposalBuilder(tariffAccess)
    const isClosed = event.status === 'closed'
    const closedDocuments = isClosed ? mergeLegacyEventDocuments(event) : []
    const contactRows = [
      {
        client: mainClient,
        label: getPersonFullName(mainClient, { fallback: 'Не указан' }),
        comment: 'Клиент',
      },
      ...(transferDisplay.isTransferred
        ? [
            {
              client: transferDisplay.colleague,
              label: transferDisplay.colleagueName || 'Не указан',
              comment: 'Передано коллеге',
            },
          ]
        : []),
      ...otherContacts,
    ]

    return (
      <div className={cn(styles.view, embedded && styles.embedded)}>
        {(embedded || !setTopLeftComponent) && (
          <div className={styles.bar}>
            <span>{terms.labelCapitalized}</span>
            <EventActions
              event={event}
              calendarLink={calendarLink}
              retry={retryCalendarSync}
              terms={terms}
            />
          </div>
        )}
        <ImportantNote text={event?.importantNote} />
        {transferDisplay.isTransferred && (
          <div className={styles.transfer} role="status">
            <CabinetIcon name="share" size={16} />
            <span>
              {transferDisplay.colleagueName
                ? `Передано коллеге: ${transferDisplay.colleagueName}`
                : 'Передано коллеге'}
            </span>
          </div>
        )}
        {event.importedFromFile ? (
          <Notice tone={event.fileImportChecked ? 'neutral' : 'warning'}>
            <p>
              {event.fileImportChecked
                ? 'Импорт из файла проверен'
                : 'Импорт из файла не проверен'}
            </p>
            <details className="mt-2 text-sm">
              <summary className="cursor-pointer">
                Источник: {event.fileImportName || 'файл'}
              </summary>
              <pre className="mt-2 text-xs break-words whitespace-pre-wrap">
                {event.fileImportSource}
              </pre>
            </details>
          </Notice>
        ) : null}
        <section className={styles.summary}>
          <div className="flex items-center justify-between gap-2">
            <h2>{event.eventType?.trim() || terms.labelCapitalized}</h2>
            <EventCalendarSyncIndicator {...calendarSync} />
          </div>
          <div className={styles.services}>
            {serviceTitles.map((title, index) => (
              <span key={index}>{title}</span>
            ))}
            {event.servicesIds?.length ? servicesStatus : 'Услуги не указаны'}
          </div>
          <div className={styles.when}>
            {simpleDate ? (
              <div className={styles.day}>
                <span>
                  {start.toLocaleDateString('ru-RU', { weekday: 'short' })}{' '}
                  <b>{start.getDate()}</b>
                </span>
                <span>
                  {start
                    .toLocaleDateString('ru-RU', { month: 'short' })
                    .replace('.', '')}
                  {start.getFullYear() !== new Date().getFullYear() &&
                    ` ${start.getFullYear()}`}
                </span>
              </div>
            ) : (
              <CabinetIcon name="date" size={23} />
            )}
            <div>
              <strong>
                {simpleDate
                  ? [timeLabel(start), end && timeLabel(end)]
                      .filter(Boolean)
                      .join(' – ')
                  : event.eventDate
                    ? formatEventDateRange(event.eventDate, event.dateEnd)
                    : end
                      ? `До ${formatEventDateRange(event.dateEnd)}`
                      : 'Дата не назначена'}
              </strong>
              <small className={styles.address}>
                <CabinetIcon name="pin" size={15} />
                {formatAddress(displayAddress, 'Место не указано')}
              </small>
            </div>
            {navigationAddress && (
              <a
                aria-label="Открыть в 2ГИС"
                href={`https://2gis.ru/search/${navigationAddress}`}
                className="grid size-10 shrink-0 cursor-pointer place-items-center rounded-xl text-[var(--cabinet-accent)]"
              >
                <CabinetIcon name="next" size={17} />
              </a>
            )}
          </div>
          {tagItems.length > 0 && (
            <div className="mt-1 flex flex-wrap gap-2">
              {tagItems.map((tag) => (
                <Chip key={tag.value} text={tag.value} color={tag.color} />
              ))}
            </div>
          )}
          {event.status === 'canceled' && event.cancelReason && (
            <p className={styles.muted}>
              Причина отмены · {event.cancelReason}
            </p>
          )}
        </section>

        <SectionBlock
          title="Клиент и контакты"
          action={
            editable && (
              <button
                type="button"
                className={styles.edit}
                onClick={() =>
                  modalsFunc.event.edit(eventId, {
                    initialTab: 'Клиент и Контакты',
                  })
                }
              >
                <CabinetIcon name="add" size={16} /> Контакт
              </button>
            )
          }
        >
          <div className={styles.rows}>
            {contactRows.map(({ client, label, comment }, index) => {
              const Identity = client?._id ? 'button' : 'div'
              const secondary = [comment || 'Дополнительный контакт'].filter(Boolean)
              const initials = label
                .split(/\s+/)
                .slice(0, 2)
                .map((part) => part[0])
                .join('')
                .toLocaleUpperCase('ru')
              return (
                <div
                  key={`${client?._id || 'contact'}-${index}`}
                  className={styles.person}
                >
                  <Identity
                    className={styles.identityLine}
                    {...(client?._id && {
                      type: 'button',
                      onClick: () => modalsFunc.client?.view?.(client._id),
                    })}
                  >
                    <span className={styles.avatar} aria-hidden="true">
                      {client ? initials : '•'}
                    </span>
                    <span>
                      <strong>{label}</strong>
                      {secondary.map((line, i) => (
                        <small key={i}>{line}</small>
                      ))}
                    </span>
                  </Identity>
                  {client && (
                    <ContactsIconsButtons
                      cabinetIcons
                      className={styles.contactButtons}
                      user={client}
                      showChat
                      avitoEventId={index === 0 && event.clientData?.lead?.source === 'avito' ? event._id : undefined}
                      compactButtons
                    />
                  )}
                </div>
              )
            })}
            <AvitoDraftChat event={event} allowed={tariffAccess?.allowAvitoIntegration} />
            {event.clientData?.lead?.source === 'radist' && event.clientData.lead.radistThread && (
              event.clientId ? (
                hasRadistAccess(loggedUser, tariffAccess) && <AppButton variant="secondary" onClick={() => modalsFunc.client.messenger(event.clientId, { radistThreadId: event.clientData.lead.radistThread })}>Открыть чат по заявке</AppButton>
              ) : <RadistInbox enabled focusThreadId={event.clientData.lead.radistThread} onLinked={() => queryClient.invalidateQueries({ queryKey: queryKeys.event(eventId) })} />
            )}
          </div>
        </SectionBlock>
        {showFinances &&
          (eventTransactions ? (
            <EventFinanceSection
              event={event}
              terms={terms}
              transactions={eventTransactions}
              tenantId={loggedUser?.tenantId || loggedUser?._id}
              receiptEmail={mainClient?.email}
              receiptServiceName={
                serviceTitles.length === 1 ? serviceTitles[0] : undefined
              }
            />
          ) : (
            <SectionBlock title="Финансы">
              {transactionsError ? (
                <Notice tone="error" role="alert" className="space-y-2">
                  <p>Не удалось загрузить транзакции</p>
                  <AppButton
                    variant="secondary"
                    size="sm"
                    disabled={transactionsFetching}
                    onClick={() => refetchTransactions()}
                  >
                    Повторить
                  </AppButton>
                </Notice>
              ) : (
                <Notice role="status">Загружаем транзакции…</Notice>
              )}
            </SectionBlock>
          ))}

        <SectionBlock
          title={
            <>
              Задачи и события{' '}
              <span className={styles.count}>
                {additionalEvents.filter((item) => item && !item.done).length}
              </span>
            </>
          }
          action={
            <button
              type="button"
              className={styles.edit}
              onClick={addAdditionalEvent}
              aria-label="Добавить задачу"
            >
              <CabinetIcon name="add" size={16} />
              Добавить
            </button>
          }
        >
          {!additionalEventGroups.length && (
            <p className={styles.muted}>Задач и событий пока нет</p>
          )}
          <div className={styles.taskGroups}>
            {additionalEventGroups.map((group) => {
              const completed = group.key === 'completed'
              const Group = completed ? 'details' : 'section'
              const Heading = completed ? 'summary' : 'h4'
              return (
                <Group key={group.key}>
                  <Heading className={styles.taskGroup} data-tone={group.key}>
                    {group.label}
                    {completed && ' · ' + group.items.length}
                  </Heading>
                  <div className={styles.tasks}>
                    {group.items.map((item) => {
                      const originalIndex = item.originalIndex
                      return pendingAdditionalEventIndex === originalIndex ? (
                        <AdditionalEventCardSkeleton
                          key={`additional-event-view-${originalIndex}-pending`}
                        />
                      ) : (
                        <AdditionalEventCard
                          key={`additional-event-view-${originalIndex}`}
                          item={item}
                          index={originalIndex}
                          onOpen={() => openAdditionalEventView(originalIndex)}
                          onOpenEvent={() => modalsFunc.event?.view(event?._id)}
                          onToggleDone={toggleAdditionalEventDone}
                          onEdit={editAdditionalEvent}
                          onDelete={confirmDeleteAdditionalEvent}
                        />
                      )
                    })}
                  </div>
                </Group>
              )
            })}
          </div>
        </SectionBlock>
        {event?.description ? (
          <SectionBlock title="Комментарий">
            <div
              className={cn('textarea ql', styles.note)}
              dangerouslySetInnerHTML={{
                __html: sanitizeHtml(event?.description),
              }}
            />
          </SectionBlock>
        ) : null}
        <ImageGallery images={event?.images} />
        {isClosed && (
          <SectionBlock title="Файлы и документы">
            {canUseDocuments ? (
              closedDocuments.length ? (
                <DocumentsEditor
                  documents={closedDocuments}
                  readOnly
                  showHeading={false}
                  noMargin
                  entityType="events"
                  entityId={event._id}
                />
              ) : (
                <p className={styles.muted}>Документов пока нет</p>
              )
            ) : (
              <Notice tone="warning">
                Файлы и документы недоступны на текущем тарифе.
              </Notice>
            )}
          </SectionBlock>
        )}
        <div className={styles.resources}>
          {editable && (
            <button
              type="button"
              onClick={() => editSection('Файлы и документы')}
            >
              <CabinetIcon name="attachment" size={18} />
              Файлы и документы
              <CabinetIcon name="next" size={16} />
            </button>
          )}
          {editable && canPropose && (
            <button
              type="button"
              onClick={() => editSection('Коммерческие предложения')}
            >
              <CabinetIcon name="document" size={18} />
              Коммерческие предложения
              <CabinetIcon name="next" size={16} />
            </button>
          )}
          {modalsFunc.event?.history && (
            <button
              type="button"
              onClick={() => modalsFunc.event.history(event._id)}
            >
              <CabinetIcon name="history" size={18} />
              История изменений
              <CabinetIcon name="next" size={16} />
            </button>
          )}
          <details>
            <summary>
              <CabinetIcon name="note" size={18} />
              Подробности
              <CabinetIcon name="next" size={16} />
            </summary>
            <dl className={styles.facts}>
              <div>
                <dt>Создано</dt>
                <dd>
                  {formatEventDateRange(
                    event.requestCreatedAt ?? event.createdAt,
                    null
                  )}
                </dd>
              </div>
              {loggedUser?.role === 'dev' && (
                <div>
                  <dt>ID</dt>
                  <dd>{event._id}</dd>
                </div>
              )}
              {serviceTitles.length > 0 && (
                <div>
                  <dt>Услуги</dt>
                  <dd>{serviceTitles.join(', ')}</dd>
                </div>
              )}
              {event.address && (
                <div>
                  <dt>Адрес</dt>
                  <dd>
                    {formatAddress(displayAddress, '[не указан]')}
                    {navigationAddress && (
                      <span className="inline-flex items-center gap-1">
                        <a
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center"
                          data-tip="Открыть адрес в 2ГИС"
                          aria-label="Открыть адрес в 2ГИС"
                          href={`https://2gis.ru/search/${navigationAddress}`}
                        >
                          <Image
                            className="h-6 w-6 object-contain"
                            src="/img/navigators/2gis.webp"
                            alt=""
                            width={24}
                            height={24}
                          />
                        </a>
                        <a
                          className="inline-flex h-7 w-7 cursor-pointer items-center justify-center"
                          data-tip="Открыть адрес в Яндекс Навигаторе"
                          aria-label="Открыть адрес в Яндекс Навигаторе"
                          href={`yandexnavi://map_search?text=${navigationAddress}`}
                        >
                          <Image
                            className="h-6 w-6 object-contain"
                            src="/img/navigators/yandex.webp"
                            alt=""
                            width={24}
                            height={24}
                          />
                        </a>
                      </span>
                    )}
                  </dd>
                </div>
              )}
            </dl>
          </details>
        </div>
        {canPropose && (
          <EventPublishedProposals
            eventId={event._id}
            readOnly={isClosed}
            includeAll={isClosed}
          />
        )}
        <EventClientReview event={event} />
      </div>
    )
  }

  return {
    title: configTerms.labelCapitalized,
    headerActionsPlacement: 'inline',
    closeButtonShow: false,
    Children: EventViewModal,
  }
}

export default eventViewFunc
