import { normalizeTransactionCategory } from '@helpers/transactionCategory.mjs'
import { TRANSACTION_CATEGORIES, TRANSACTION_PAYMENT_METHODS } from '@helpers/constants'
import { formatMoney } from '@helpers/formatMoney'
import { getTransactionDateLabel, OBLIGATION_PAYMENT_METHOD } from '@helpers/transactionObligation'
import CabinetIcon from '@components/CabinetIcon'
import styles from './RecordDetails.module.css'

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

export const formatTransactionDate = (value) => {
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

export default function OperationRow({ transaction }) {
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
