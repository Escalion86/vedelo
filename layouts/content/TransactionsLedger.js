import { useAtomValue } from 'jotai'
import CabinetIcon from '@components/CabinetIcon'
import { TRANSACTION_CATEGORIES, TRANSACTION_PAYMENT_METHODS } from '@helpers/constants'
import { hasAllocations } from '@helpers/transactionAllocations.mjs'
import { normalizeTransactionCategory } from '@helpers/transactionCategory.mjs'
import { addMoney } from '@helpers/paymentSummary.mjs'
import { ledgerMonth, stepLedgerRange } from '@helpers/transactionLedger.mjs'
import { parseDateKey } from '@helpers/webPeriodRange.mjs'
import { modalsFuncAtom } from '@state/atoms'
import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import getPersonFullName from '@helpers/getPersonFullName'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import PeriodPicker from '@components/PeriodPicker'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import EventCard from '@layouts/cards/EventCard'
import SwipeableCard from '@components/SwipeableCard'
import CardOverlay from '@components/CardOverlay'
import receiveDepositFunc from '@layouts/modals/modalsFunc/receiveDepositFunc'
import styles from './TransactionsContent.module.css'

const currency = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 })
export const cash = value => currency.format(value || 0) + ' ₽'
const signed = value => (value > 0 ? '+' : value < 0 ? '−' : '') + cash(Math.abs(value))
const names = new Map(TRANSACTION_CATEGORIES.map(item => [item.value, item.name]))
const methods = new Map(TRANSACTION_PAYMENT_METHODS.map(item => [item.value, item.name]))
const methodLabel = key => key === 'cash' ? 'Наличные' : methods.get(key) || key || 'Способ не указан'
const person = client => getPersonFullName(client, { fallback: client?.phone ? '+' + client.phone : '' })
const initials = client => getPersonFullName(client).split(/\s+/).slice(0, 2)
  .map(word => word.charAt(0)).join('').toLocaleUpperCase('ru') || '•'
const localTime = value => {
  const stamp = new Date(value)
  return value && Number.isFinite(stamp.getTime())
    ? stamp.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) : ''
}
const when = value => {
  const d = new Date(value)
  return value && Number.isFinite(d.getTime())
    ? d.toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })
    : 'Без даты'
}
const description = item => hasAllocations(item) ? 'Общий платёж'
  : item.customPurpose || (item.category && item.category !== 'other' && names.get(normalizeTransactionCategory(item.category))) || item.comment || 'Другое'
const typeInfo = item => {
  const plan = item.paymentMethod === 'obligation'
  const income = item.type === 'income'
  return {
    income, plan, type: plan ? (income ? 'К получению' : 'К оплате') : income ? 'Доход' : 'Расход',
    icon: plan ? 'clock' : income ? 'cashin' : 'cashout',
    tone: plan ? styles.plan : income ? styles.income : styles.expense,
    amount: plan ? cash(item.amount) : signed(income ? item.amount : -item.amount),
  }
}

export function LedgerPeriod({ range, setRange, dates }) {
  const step = direction => setRange(stepLedgerRange(range, direction))
  const month = range.from?.endsWith('-01') && ledgerMonth(range.from).to === range.to
  const caption = month && parseDateKey(range.from)?.toLocaleDateString('ru-RU', {
    month: 'long', year: 'numeric', timeZone: 'UTC',
  }).replace(/\s*г\.$/, '')
  return <div className={styles.period}>
    {range.from && range.to && <button type="button" aria-label="Предыдущий период" onClick={() => step(-1)}><CabinetIcon size={17} name="back" /></button>}
    <PeriodPicker value={range} resetValue={range} onChange={setRange} label="Выбрать период"
      displayLabel={caption ? caption[0].toUpperCase() + caption.slice(1) : undefined} activeDateKeys={dates} />
    {range.from && range.to && <button type="button" aria-label="Следующий период" onClick={() => step(1)}><CabinetIcon size={17} name="next" /></button>}
  </div>
}

export function LedgerActions({ onAdd }) {
  return <div className={styles.actions}>
    <button type="button" aria-label="Записать доход" onClick={() => onAdd('income')}><CabinetIcon size={17} name="add" />Доход</button>
    <button type="button" aria-label="Записать расход" onClick={() => onAdd('expense')}><CabinetIcon size={17} name="subtract" />Расход</button>
  </div>
}

export function LedgerSummary({ totals, waiting, plans, showPlans, children, onType }) {
  const modal = useAtomValue(modalsFuncAtom)
  const due = waiting.reduce((sum, item) => addMoney(sum, item.balance.depositRemaining), 0)
  const unknown = waiting.some(item => !item.balance.depositRemaining)
  const open = event => modal.add(receiveDepositFunc(event))
  const showDeposits = () => waiting.length === 1 ? open(waiting[0].event) : modal.custom({
    title: 'Ожидаемые задатки', declineButtonShow: false, closeButtonName: 'Закрыть',
    Children: () => <div className={styles.deposits}>
      {waiting.map(({ event, balance, client }) =>
        <button key={event._id} type="button" onClick={() => open(event)}>
          <span>{person(client) || event.eventType || 'Без клиента'}<small>{when(event.depositDueAt)}</small></span>
          <b>{balance.depositRemaining ? cash(balance.depositRemaining) : 'Уточнить сумму'}</b>
          <CabinetIcon size={17} name="next" />
        </button>)}
    </div>,
  })
  return <div className={styles.summary} role="region" aria-label="Итоги за выбранный период">
    {children}
    <button type="button" className={styles.net} onClick={() => onType('all')}>
      <span>{plans ? 'Обязательства' : 'Итог за период'}</span>
      <strong aria-label={plans ? undefined : 'Доходы минус расходы за период'}>{plans ? 'Запланировано' : signed(totals.profit)}</strong>
    </button>
    <button type="button" className={styles.income} onClick={() => onType('income')}>
      <span><CabinetIcon size={17} name="cashin" />{plans ? 'К получению' : 'Доходы'}</span>
      <strong>{cash(plans ? totals.promisedIncome : totals.income)}</strong>
    </button>
    <button type="button" className={styles.expense} onClick={() => onType('expense')}>
      <span><CabinetIcon size={17} name="cashout" />{plans ? 'К оплате' : 'Расходы'}</span>
      <strong>{cash(plans ? totals.plannedExpense : totals.expense)}</strong>
    </button>
    {Boolean(waiting.length || totals.promises || plans) && <div className={styles.pending}>
      {waiting.length > 0 && <button type="button" onClick={showDeposits}>
        <span><CabinetIcon size={17} name="clock" />{waiting.length === 1 ? 'Жду задаток' : 'Жду задатки · ' + waiting.length}</span>
        <b>{due ? cash(due) + (unknown ? ' + …' : '') : 'Уточнить сумму'} <CabinetIcon size={17} name="next" /></b>
      </button>}
      {Boolean(totals.promises || plans) && <button type="button" onClick={showPlans}>
        {plans ? 'Все операции' : 'Обязательства · ' + totals.promises}<CabinetIcon size={17} name="next" />
      </button>}
    </div>}
  </div>
}

export function LedgerRow({ ariaAttributes, row, style, onEdit, onDelete, onSelect, selected, client, event, terms }) {
  const { item } = row
  const loading = useAtomValue(loadingAtom('transaction' + item._id))
  const error = useAtomValue(errorAtom('transaction' + item._id))
  const { icon, tone, plan, amount, type } = typeInfo(item)
  const split = hasAllocations(item)
  const subtitle = [person(client), split ? terms.pluralCapitalized + ' · ' + item.allocations.length
    : event?.eventType || (item.eventId ? terms.labelCapitalized : 'Без ' + terms.genitive)].filter(Boolean).join(' · ')
  const title = description(item)
  const parts = row.title.split(' · ')
  return <div {...ariaAttributes} style={style} className={styles.item}>
    {row.first && <h2 className={styles.day}>{parts[0]}{parts[1] && <span>{parts[1]}</span>}{row.net !== null && <small>{signed(row.net)}</small>}</h2>}
    <div className={['transaction-card-shell', styles.shell, row.first && styles.first, row.last && styles.last].filter(Boolean).join(' ')}>
      <SwipeableCard key={item._id} onSwipeLeft={loading ? null : onEdit} onSwipeRight={loading ? null : onDelete}>
        <button type="button" className={styles.row} disabled={loading} aria-pressed={selected}
          title={[title, subtitle, item.comment, when(item.date)].filter(Boolean).join(' · ')}
          onClick={onSelect}>
          <span className={styles.glyph}><span className={tone}><CabinetIcon size={17} name={icon} /></span><time>{localTime(item.date)}</time></span>
          <span><b>{title}</b><small>{subtitle}</small></span>
          <span><b className={tone}>{amount}</b><small>{plan ? type : methodLabel(item.paymentMethod)}</small></span>
        </button>
      </SwipeableCard>
      {split && <button type="button" className={styles.split} disabled={loading}
        aria-label={'Открыть распределение платежа. ' + terms.pluralCapitalized + ' · ' + item.allocations.length}
        onClick={onEdit}><CabinetIcon size={17} name="edit" /></button>}
      <CardOverlay loading={loading} error={error} />
    </div>
  </div>
}

export function TransactionDetails({ item, clients, events, balances, transactions, onEdit, onDelete, dialog = false }) {
  const modal = useAtomValue(modalsFuncAtom)
  const terms = useWorkItemTerminology()
  const loading = useAtomValue(loadingAtom('transaction' + item._id))
  const { icon, tone, amount, type, plan, income } = typeInfo(item)
  const client = clients[item.partyClientId || item.clientId]
  const works = hasAllocations(item) ? item.allocations : item.eventId ? [{ eventId: item.eventId }] : []
  const linked = events[item.eventId]
  const extraRole = linked?.otherContacts?.find(contact => contact.clientId === item.partyClientId)?.comment?.trim()
  const role = item.partyClientId ? extraRole || 'Дополнительный контакт' : linked?.clientId === client?._id && linked ? 'Основной клиент' : ''
  return <div className={styles.details} data-dialog={dialog || undefined}>
    {!dialog && <div className={styles.detailHead}>
      <span className={tone}><CabinetIcon size={17} name={icon} />{type}</span>
      <button type="button" disabled={loading} onClick={onEdit}><CabinetIcon size={17} name="edit" />Изменить</button>
      <button type="button" aria-label="Удалить операцию" disabled={loading} onClick={onDelete}><CabinetIcon size={17} name="trash" /></button>
    </div>}
    <div className={styles.amount}>
      <strong className={tone}>{amount}</strong><span>{dialog ? type : methodLabel(item.paymentMethod)}</span>
    </div>
    <h2>{description(item)}</h2>
    {dialog ? <dl className={styles.facts}>
      <div><dt>{plan ? 'Плановая дата' : 'Дата операции'}</dt><dd>{when(item.date)}</dd></div>
      <div><dt>Способ оплаты</dt><dd>{methodLabel(item.paymentMethod)}</dd></div>
      {!works.length && <div><dt>Связь с {terms.instrumental}</dt><dd>Без {terms.genitive}</dd></div>}
    </dl> : <div className={styles.stamp}><CabinetIcon size={17} name="clock" />{when(item.date)}{!works.length && ' · Без ' + terms.genitive}</div>}
    {item.comment && item.comment !== description(item) && <p>{item.comment}</p>}
    {plan && <p><CabinetIcon size={17} name="clock" /> Обязательство не включено в фактическую сумму.</p>}
    {client && <>
      <h3>{income ? 'От кого' : 'Кому'}</h3>
      <div className={styles.party}>
        <button type="button" onClick={() => modal.client?.view(client._id)}>
          <span aria-hidden="true" className={styles.avatar}>{initials(client)}</span>
          <span>{person(client) || 'Клиент'}{role && <small>{role}</small>}</span>
        </button>
        <ContactsIconsButtons user={client} compactButtons cabinetIcons />
      </div>
    </>}
    {works.map(({ eventId, amount: part }) => {
      const event = events[eventId]
      const balance = balances.get(eventId)
      const settled = event?.status === 'closed' || event?.status === 'canceled'
      return <section key={eventId}>
        <h3>{terms.labelCapitalized}{part != null && ' · ' + cash(part)}
          <button type="button" onClick={() => modal.event?.view(eventId)}>Открыть <CabinetIcon size={17} name="next" /></button>
        </h3>
        {event && <EventCard noHorizontalPadding eventId={eventId} event={event} transactions={transactions} />}
        {balance?.contractSum > 0 && !settled && <>
          <progress aria-label="Оплачено по договору" value={Math.min(balance.paid, balance.contractSum)} max={balance.contractSum} />
          <div className={styles.remainder}><span>Получено <b>{cash(balance.paid)}</b></span>
            <span>{balance.overpaid ? 'Переплата' : 'Осталось'} <b>{cash(balance.overpaid || balance.remaining)}</b></span>
          </div>
        </>}
        {settled && <small><CabinetIcon size={17} name="check" /> {event.status === 'closed' ? 'Закрыто' : 'Отменено'}</small>}
      </section>
    })}
    {dialog && <div className={styles.dialogActions}>
      <button type="button" disabled={loading} onClick={onEdit}><CabinetIcon size={17} name="edit" />Изменить операцию</button>
      <button type="button" disabled={loading} onClick={onDelete}><CabinetIcon size={17} name="trash" />Удалить операцию</button>
    </div>}
  </div>
}
