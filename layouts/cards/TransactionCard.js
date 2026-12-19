'use client'

import { normalizeTransactionCategory } from '@helpers/transactionCategory.mjs'
import { hasAllocations } from '@helpers/transactionAllocations.mjs'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import PropTypes from 'prop-types'
import CardButtons from '@components/CardButtons'
import CardOverlay from '@components/CardOverlay'
import CardActions from '@components/CardActions'
import CabinetIcon from '@components/CabinetIcon'
import card from './RecordCard.module.css'
import styles from './TransactionCard.module.css'
import { TRANSACTION_CATEGORIES } from '@helpers/constants'
import formatDate from '@helpers/formatDate'
import formatAddress from '@helpers/formatAddress'
import getPersonFullName from '@helpers/getPersonFullName'
import {
  getTransactionDateLabel,
  OBLIGATION_PAYMENT_METHOD,
} from '@helpers/transactionObligation'
import { useAtomValue } from 'jotai'
import CardWrapper from '@components/CardWrapper'

const PAYMENT_METHOD_LABELS = {
  transfer: 'Перевод',
  account: 'Расчётный счёт',
  cash: 'Наличные',
  barter: 'Бартер',
  obligation: 'Обязательство',
}

const formatTransactionDate = (value) => {
  if (!value) return { day: '—', month: '', weekday: '', time: '' }
  const date = new Date(value)
  if (Number.isNaN(date.getTime()))
    return { day: '—', month: '', weekday: '', time: '' }
  const month = date
    .toLocaleDateString('ru-RU', { month: 'short' })
    .replace('.', '')
  const timePart = date.toLocaleTimeString('ru-RU', {
    hour: '2-digit',
    minute: '2-digit',
  })
  return {
    day: String(date.getDate()).padStart(2, '0'),
    month,
    weekday: date
      .toLocaleDateString('ru-RU', { weekday: 'short' })
      .replace('.', ''),
    time: timePart,
  }
}

const TransactionCard = ({
  transaction,
  client,
  event,
  relatedByEvent = false,
  type,
  style,
  onEdit,
  onDelete,
}) => {
  const loading = useAtomValue(loadingAtom('transaction' + transaction._id))
  const error = useAtomValue(errorAtom('transaction' + transaction._id))
  const terms = useWorkItemTerminology()
  const split = hasAllocations(transaction) && !transaction.eventId
  const clientName = client
    ? getPersonFullName(client, { fallback: 'Без клиента' })
    : 'Без клиента'

  const eventTitle = event
    ? event?.eventType ||
      formatAddress(event?.address, '') ||
      terms.labelCapitalized
    : `Без ${terms.genitive}`

  const eventDateTime = event?.eventDate
    ? `${formatDate(event.eventDate, false, true)} ${new Date(
        event.eventDate
      ).toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
      })}`
    : null

  const eventTitleWithDate =
    event && eventDateTime ? `${eventTitle} - ${eventDateTime}` : eventTitle

  const categoryLabel =
    TRANSACTION_CATEGORIES.find(
      (item) =>
        item.value === normalizeTransactionCategory(transaction.category)
    )?.name ?? null
  const isObligation = transaction.paymentMethod === OBLIGATION_PAYMENT_METHOD
  const dateLabel = getTransactionDateLabel(transaction.paymentMethod)
  const transactionDate = formatTransactionDate(transaction.date)
  const transactionType = isObligation
    ? 'obligation'
    : (type?.value ?? transaction.type)
  const amount = Number(transaction.amount ?? 0)
  const amountPrefix = isObligation
    ? ''
    : transactionType === 'income'
      ? '+'
      : '−'
  const paymentMethodLabel =
    PAYMENT_METHOD_LABELS[transaction.paymentMethod] ||
    transaction.paymentMethod ||
    'Способ не указан'
  const title = split
    ? 'Общий платёж'
    : transaction.customPurpose ||
      categoryLabel ||
      transaction.comment ||
      'Транзакция'

  return (
    <CardWrapper
      style={style}
      recordId={transaction._id}
      outerClassName="px-2 py-1"
      onClick={() => !loading && onEdit?.()}
      onSwipeLeft={loading ? null : onEdit}
      onSwipeRight={loading ? null : onDelete}
      className={`transaction-card-shell ${card.shell} ${styles.transaction}`}
    >
      <CardOverlay loading={loading} error={error} />
      {!loading && (
        <CardActions>
          <CardButtons
            item={transaction}
            typeOfItem="transaction"
            minimalActions
            alwaysCompact
            onEdit={onEdit}
            onDelete={onDelete}
            showEditButton={Boolean(onEdit)}
            showDeleteButton={Boolean(onDelete)}
          />
        </CardActions>
      )}

      <div className={styles.row} data-kind={transactionType}>
        <span className={styles.icon} aria-hidden="true">
          <CabinetIcon name={isObligation ? 'clock' : transactionType === 'income' ? 'cashin' : 'cashout'} size={17} />
        </span>
        <div className={styles.details}>
          <div className={styles.title} title={title}>
            {title}
          </div>
          <div className="truncate">
            {relatedByEvent ? 'По связанной работе' : clientName}
          </div>
          {split ? (
            <button
              type="button"
              aria-label={`Открыть распределение платежа. ${terms.pluralCapitalized} · ${transaction.allocations.length}`}
              disabled={loading}
              onClick={(event) => {
                event.stopPropagation()
                onEdit?.()
              }}
              className="card-muted w-fit max-w-full cursor-pointer truncate text-left text-xs underline underline-offset-2 focus-visible:outline-2"
            >
              {terms.pluralCapitalized} · {transaction.allocations.length}
            </button>
          ) : (
            <div className="truncate" title={eventTitleWithDate}>
              {eventTitleWithDate}
            </div>
          )}
          {transaction.comment && transaction.comment !== title && (
            <div className="truncate" title={transaction.comment}>
              {transaction.comment}
            </div>
          )}
        </div>

        <div className={styles.value}>
          <b>
            {amountPrefix}
            {amount.toLocaleString('ru-RU')} ₽
          </b>
          <span>{paymentMethodLabel}</span>
          <span title={dateLabel}>
            <span className="sr-only">{dateLabel} </span>
            {transactionDate.weekday} {transactionDate.day}{' '}
            {transactionDate.month} · {transactionDate.time}
          </span>
        </div>
      </div>
    </CardWrapper>
  )
}

TransactionCard.propTypes = {
  transaction: PropTypes.shape({
    _id: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    date: PropTypes.oneOfType([
      PropTypes.string,
      PropTypes.number,
      PropTypes.instanceOf(Date),
    ]),
    type: PropTypes.string,
    clientId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    eventId: PropTypes.oneOfType([PropTypes.string, PropTypes.number]),
    allocations: PropTypes.arrayOf(PropTypes.object),
    comment: PropTypes.string,
    amount: PropTypes.number,
    category: PropTypes.string,
    paymentMethod: PropTypes.string,
  }).isRequired,
  client: PropTypes.shape({
    firstName: PropTypes.string,
    secondName: PropTypes.string,
  }),
  event: PropTypes.shape({
    eventType: PropTypes.string,
    eventDate: PropTypes.oneOfType([
      PropTypes.string,
      PropTypes.number,
      PropTypes.instanceOf(Date),
    ]),
    address: PropTypes.shape({
      town: PropTypes.string,
      street: PropTypes.string,
      house: PropTypes.string,
      entrance: PropTypes.string,
      floor: PropTypes.string,
      flat: PropTypes.string,
      comment: PropTypes.string,
      link2Gis: PropTypes.string,
      linkYandexNavigator: PropTypes.string,
      link2GisShow: PropTypes.bool,
      linkYandexShow: PropTypes.bool,
    }),
  }),
  type: PropTypes.shape({
    value: PropTypes.string,
  }),
  style: PropTypes.shape({}),
  relatedByEvent: PropTypes.bool,
  onEdit: PropTypes.func.isRequired,
  onDelete: PropTypes.func.isRequired,
}

TransactionCard.defaultProps = {
  client: null,
  event: null,
  type: null,
  style: null,
}

export default TransactionCard
