import CabinetIcon from '@components/CabinetIcon'
import FieldHelp from '@components/FieldHelp'
import fieldHelp from '@helpers/fieldHelp.json'
import { MONTHS_FULL_1 } from '@helpers/constants'
import styles from './StatisticsContent.module.css'

const money = value => Number(value || 0).toLocaleString('ru-RU') + ' ₽'
const percent = value => value.toLocaleString('ru-RU', { maximumFractionDigits: 1 }) + '%'
const next = <CabinetIcon name="next" size={15} />

export const statisticsHelp = {
  revenue:
    'Выручка — все фактические поступления за выбранный период: оплаты по договорам, чаевые, вознаграждения и другие доходы. Возвраты отражаются в расходах и уменьшают прибыль, но не выручку.',
  received:
    'Получено — оплаты по договорам за выбранный период за вычетом возвратов: задаток, окончательная оплата и клиентские платежи. Чаевые, вознаграждения, самостоятельные доходы и обещанные платежи сюда не входят.',
}

export function StatisticsPeriod({ years, year, month, onSelect }) {
  const fullYear = month === null
  const side = direction => {
    const nextMonth = fullYear ? null : (month + direction + 12) % 12
    const yearChange = fullYear || month + direction < 0 || month + direction > 11
    const nextYear = yearChange ? years[years.indexOf(year) - direction] : year
    const label = (direction < 0 ? 'Предыдущий' : 'Следующий') + (fullYear ? ' год' : ' месяц')
    return <button type="button" aria-label={label} disabled={!nextYear} onClick={() => onSelect(nextYear, nextMonth)}>
      <CabinetIcon name={direction < 0 ? 'back' : 'next'} size={18} />
    </button>
  }
  if (!year) return null
  return <div className={styles.period}>
    {side(-1)}
    <label>
      <span>{fullYear ? 'Весь ' + year + ' год' : MONTHS_FULL_1[month] + ' ' + year}</span>
      <CabinetIcon name="down" size={16} />
      <select aria-label="Изменить период" value={year + ':' + (month ?? -1)}
        onChange={event => {
          const [year, value] = event.target.value.split(':').map(Number)
          onSelect(year, value === -1 ? null : value)
        }}>
        {years.map(value => <optgroup key={value} label={String(value)}>
          <option value={value + ':-1'}>Весь {value} год</option>
          {MONTHS_FULL_1.map((name, index) => <option key={name} value={value + ':' + index}>{name} {value}</option>)}
        </optgroup>)}
      </select>
    </label>
    {side(1)}
  </div>
}

export function StatisticsHero({ summary, openList, math, period, metrics }) {
  const { netProfit, margin, forecast, totalIncome, totalExpense, plannedExpense, promisedIncome, paymentLeft } = summary
  return <section className={styles.summary} aria-label="Итоги за выбранный период">
    {period}
    <div className={`${styles.item} ${styles.net}`}>
      <div className={styles.itemHead}>
        <button type="button" className={styles.itemLabel} onClick={math}>
          {netProfit < 0 ? 'Убыток' : 'Чистая прибыль'}{next}
        </button>
        <FieldHelp text={fieldHelp['statistics.profitMargin']} label="Чистая прибыль" />
      </div>
      <button type="button" className={styles.itemValue} tabIndex={-1} onClick={math}>
        <strong className={netProfit < 0 ? styles.negative : undefined}>{money(Math.abs(netProfit))}</strong>
        {totalIncome > 0 && <small>Маржа {percent(margin)}</small>}
      </button>
    </div>
    {Boolean(paymentLeft || plannedExpense) && <div className={`${styles.item} ${styles.forecast}`}>
      <button type="button" className={styles.itemLabel} onClick={math}>
        Ожидаемая прибыль{next}
      </button>
      <button type="button" className={styles.itemValue} tabIndex={-1} onClick={math}>
        <strong className={forecast < 0 ? styles.negative : undefined}>{money(forecast)}</strong>
      </button>
    </div>}
    <div className={`${styles.item} ${styles.revenue}`}>
      <div className={styles.itemHead}>
        <button type="button" className={styles.itemLabel} onClick={() => openList('Выручка', 'income')}>
          <CabinetIcon name="cashin" size={16} />Выручка{next}
        </button>
        <FieldHelp text={statisticsHelp.revenue} label="Выручка" />
      </div>
      <button type="button" className={styles.itemValue} tabIndex={-1} onClick={() => openList('Выручка', 'income')}>
        <strong>{money(totalIncome)}</strong>
      </button>
    </div>
    <div className={`${styles.item} ${styles.out}`}>
      <div className={styles.itemHead}>
        <button type="button" className={styles.itemLabel} onClick={() => openList('Расходы', 'expense')}>
          <CabinetIcon name="cashout" size={16} />Расходы{next}
        </button>
      </div>
      <button type="button" className={styles.itemValue} tabIndex={-1} onClick={() => openList('Расходы', 'expense')}>
        <strong>{money(totalExpense)}</strong>
      </button>
    </div>
    {metrics}
    {Boolean(promisedIncome || plannedExpense) && <button type="button" className={styles.plans}
      onClick={() => openList('Обязательства', 'plans')}>
      <CabinetIcon name="clock" size={16} />Обязательства{next}
    </button>}
  </section>
}

export function StatisticsMath({ summary }) {
  const { netProfit, paymentLeft, forecast, totalIncome, totalExpense, plannedExpense, promisedIncome, taxes, commissions, margin } = summary
  return <div className={styles.math}>
    <p>Доходы и расходы по работе относятся к месяцу её проведения. Для самостоятельных операций учитывается дата транзакции.</p>
    <dl>
      <div><dt>Выручка</dt><dd>{money(totalIncome)}</dd></div>
      <div><dt>Расходы</dt><dd>{money(totalExpense)}</dd></div>
      <div><dt>В том числе налоги</dt><dd>{money(taxes)}</dd></div>
      <div><dt>Комиссии и реферальные</dt><dd>{money(commissions)}</dd></div>
      <div>
        <dt>Чистая прибыль <FieldHelp text={fieldHelp['statistics.profitMargin']} label="Чистая прибыль" /></dt>
        <dd>{money(netProfit)}</dd>
      </div>
      {totalIncome > 0 && <div>
        <dt>Маржа <FieldHelp text={fieldHelp['statistics.profitMargin']} label="Маржа" /></dt>
        <dd>{percent(margin)}</dd>
      </div>}
    </dl>
    <p>Чистая прибыль равна выручке за вычетом расходов. Маржа показывает долю прибыли в выручке.</p>
    <dl>
      <div><dt>Осталось получить по договорам</dt><dd>{money(paymentLeft)}</dd></div>
      <div><dt>Запланированные расходы</dt><dd>{money(plannedExpense)}</dd></div>
      <div><dt>Ожидаемая прибыль</dt><dd>{money(forecast)}</dd></div>
    </dl>
    <p>В прогноз добавляем остаток договоров и вычитаем запланированные расходы. Обещанные поступления ({money(promisedIncome)}) отдельно не прибавляем, чтобы не учесть одну оплату дважды.</p>
  </div>
}

const stateNames = {
  draft: 'Заявки', review: 'Без итога', active: 'Предстоит',
  closed: 'Закрыто', canceled: 'Отменено',
}

export function StatisticsBreakdown({
  events, statusOf, terms, openEvents, openList, categories, totalExpense, best, openEvent,
  resolveTitle, dateLabel, statusLabel, fees, totalPayments, past,
}) {
  const states = transferred => {
    const matches = events.filter(event => Boolean(event.isTransferred) === transferred)
    if (!matches.length) return null
    const counts = {}
    matches.forEach(event => {
      const status = statusOf(event)
      counts[status] = (counts[status] || 0) + 1
    })
    const title = transferred ? 'Переданные ' + terms.plural : terms.pluralCapitalized
    const main = past ? ['closed', 'canceled', 'review'] : ['closed', 'active', 'draft', 'canceled']
    const extra = past ? ['active', 'draft'] : ['review']
    return <div>
      <h2>{title}<button type="button" onClick={() => openEvents(title, { transferred })}>Все {matches.length}{next}</button></h2>
      <div className={styles.states} role="group" aria-label={title} data-past={past}>
        {[...main, ...extra.filter(key => counts[key])].map(key => <button key={key} type="button"
          className={extra.includes(key) ? styles.extra : undefined}
          disabled={!counts[key]} onClick={() => openEvents(stateNames[key], { transferred, status: key })}>
          <strong>{counts[key] || 0}</strong><span>{stateNames[key]}</span>{extra.includes(key) && next}
        </button>)}
      </div>
    </div>
  }
  return <div className={styles.breakdown}>
    <div className={styles.jobs}>
      {states(false)}{states(true)}
      {events.filter(item => statusOf(item) === 'review').slice(0, 2).map(item =>
        <button key={item._id} type="button" className={styles.line} onClick={() => openEvent(item._id)}>
          <span>{resolveTitle(item) || terms.labelCapitalized}<small>{dateLabel(item.eventDate)}</small></span>
          <small>{item.status === 'draft' ? 'Заявка' : 'В работе'}</small>{next}
        </button>)}
    </div>
    {categories.length > 0 && <div className={styles.fees}>
      <h2>Расходы по категориям<button type="button" onClick={() => openList('Расходы', 'expense')}>Все{next}</button></h2>
      <div className={styles.block}>
        {categories.map(item => <button key={item.category} className={styles.line} type="button"
          onClick={() => openList(item.label, 'expense', item.category)}>
          <span>{item.label}<progress max={totalExpense || 1} value={item.amount} /></span>
          <b>{money(item.amount)}</b>{next}
        </button>)}
      </div>
      {Boolean(fees.taxes || fees.commissions) && <p className={styles.note}>
        Налоги {money(fees.taxes)} · Комиссии и реферальные {money(fees.commissions)}
      </p>}
    </div>}
    {best.length > 0 && <div className={styles.best}>
      <h2>Прибыльные {terms.plural}
        <button type="button" onClick={() => openEvents(terms.pluralCapitalized, { best: true })}>Все{next}</button>
      </h2>
      <div className={styles.block}>
        {best.map(({ event, profit }) => <button key={event._id} type="button" className={styles.line}
          onClick={() => openEvent(event._id)}>
          <span>{resolveTitle(event) || terms.labelCapitalized}
            <small>{dateLabel(event.eventDate)} · {statusLabel(event)}</small>
          </span>
          <b>{money(profit)}</b>{next}
        </button>)}
      </div>
    </div>}
    {totalPayments > 0 && <button className={styles.operations} type="button" onClick={() => openList('Операции за период', 'all')}>
      <CabinetIcon name="wallet" />Операции за период{next}
    </button>}
  </div>
}
