import fieldHelp from '@helpers/fieldHelp.json'
import FieldHelp from '@components/FieldHelp'
import CabinetIcon from '@components/CabinetIcon'
import styles from './StatisticsContent.module.css'

export const formatCurrency = (value) =>
  `${Number(value || 0).toLocaleString('ru-RU')} ₽`

const MONTH_EVENT_STATUS_ITEMS = [
  { key: 'draft', label: 'Заявки', tone: 'primary' },
  { key: 'confirmed', label: 'Подтверждено', tone: 'info' },
  { key: 'finished', label: 'Завершено', tone: 'success' },
  { key: 'canceled', label: 'Отменено', tone: 'danger' },
]

export const getEventStatusCountsTotal = (statusCounts = {}) =>
  MONTH_EVENT_STATUS_ITEMS.reduce(
    (sum, item) => sum + Number(statusCounts?.[item.key] ?? 0),
    0
  )

export const MonthEventStatusCard = ({
  title,
  totalCount,
  statusCounts,
  isPastMonth,
  emptyText = 'Нет мероприятий',
}) => (
  <section className={styles.monthStatus}>
    <h3>{title}<span>{totalCount}</span></h3>
    {totalCount === 0 ? (
      <p className={styles.note}>{emptyText}</p>
    ) : (
      <>
        <div className={styles.monthStrip} aria-hidden="true">
          {MONTH_EVENT_STATUS_ITEMS.map(({ key, tone }) => (
            <span key={key} style={{
              backgroundColor: `var(--cabinet-${tone})`,
              width: `${(Number(statusCounts[key] ?? 0) / totalCount) * 100}%`,
            }} />
          ))}
        </div>
        <dl>
          {MONTH_EVENT_STATUS_ITEMS.map(({ key, label, tone }) => (
            <div key={key}>
              <dt>
                <i aria-hidden="true" style={{ backgroundColor: `var(--cabinet-${tone})` }} />
                {isPastMonth && key === 'draft' ? 'Без итога' : label}
              </dt>
              <dd>{Number(statusCounts[key] ?? 0)}</dd>
            </div>
          ))}
        </dl>
      </>
    )}
  </section>
)

export function MonthMoney({ summary, expected, title }) {
  const { totalIncome, totalExpense, profit, paymentLeft, forecast, promisedIncome, plannedExpense } = summary
  return (
    <section className={styles.monthMoney} aria-label="Финансовый итог месяца">
      <div className={styles.monthTotal}>
        <span>
          {title}
          {expected && <FieldHelp text={fieldHelp['statistics.expectedProfit']} label={title} />}
        </span>
        <strong className={forecast < 0 ? styles.negative : undefined}>
          {formatCurrency(forecast)}
        </strong>
      </div>
      <dl className={styles.monthSplit}>
        <div className={styles.revenue}>
          <dt><CabinetIcon name="cashin" size={16} />Выручка</dt>
          <dd>{formatCurrency(totalIncome)}</dd>
        </div>
        <div>
          <dt><CabinetIcon name="cashout" size={16} />Расход</dt>
          <dd>{formatCurrency(totalExpense)}</dd>
        </div>
      </dl>
      {expected && (
        <dl className={styles.monthAmounts}>
          <div>
            <dt>Текущая прибыль</dt>
            <dd className={profit < 0 ? styles.negative : undefined}>{formatCurrency(profit)}</dd>
          </div>
          <div><dt>Недооплачено</dt><dd>{formatCurrency(paymentLeft)}</dd></div>
        </dl>
      )}
      {Boolean(promisedIncome || plannedExpense) && (
        <div className={styles.monthAmounts}>
          <h4><CabinetIcon name="clock" size={16} />Обязательства</h4>
          <dl>
            <div><dt>Получить</dt><dd>{formatCurrency(promisedIncome)}</dd></div>
            <div><dt>Выплатить</dt><dd>{formatCurrency(plannedExpense)}</dd></div>
          </dl>
          <p className={styles.note}>В фактические доходы и расходы не входят.</p>
        </div>
      )}
    </section>
  )
}
