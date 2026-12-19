'use client'

import { useMemo, useCallback, useState, useEffect, useRef, useSyncExternalStore } from 'react'
import { List } from 'react-window'
import AppButton from '@components/AppButton'
import EmptyState from '@components/EmptyState'
import CardListSearch from '@components/CardListSearch'
import { normalizeTransactionCategory } from '@helpers/transactionCategory.mjs'
import LoadingSpinner from '@components/LoadingSpinner'
import Notice from '@components/Notice'
import TransactionDateRangeFilter from '@components/TransactionDateRangeFilter'
import ComboBox from '@components/ComboBox'
import ListFiltersMenu from '@components/ListFiltersMenu'
import QuickActionButtons from '@components/QuickActionButtons'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import { TRANSACTION_PAYMENT_METHODS, TRANSACTION_CATEGORIES } from '@helpers/constants'
import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import { setAtomValue } from '@state/storeHelpers'
import useUiDensity from '@helpers/useUiDensity'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { filterTransactions } from '@helpers/transactionFilters'
import { isWaitingForDeposit } from '@helpers/additionalEvents'
import { transactionDeletePrompt } from '@helpers/transactionAllocations.mjs'
import useSnackbar from '@helpers/useSnackbar'
import { queryKeys } from '@helpers/queryKeys'
import {
  useDeleteTransactionMutation,
  useTransactionsQuery,
} from '@helpers/useTransactionsQuery'
import { useClientsQuery } from '@helpers/useClientsQuery'
import { useEventsQuery } from '@helpers/useEventsQuery'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faFilter, faMoneyBill } from '@fortawesome/free-solid-svg-icons'

import CabinetIcon from '@components/CabinetIcon'
import { ledgerMonth, ledgerDay, ledgerBalances, ledgerTotals, groupLedger } from '@helpers/transactionLedger.mjs'
import { LedgerActions, LedgerPeriod, LedgerSummary, LedgerRow, TransactionDetails } from './TransactionsLedger'
import styles from './TransactionsContent.module.css'

const PAYMENT_METHODS = [{ value: 'all', name: 'Все способы' }, ...TRANSACTION_PAYMENT_METHODS]
const TRANSACTION_TYPE_OPTIONS = [
  { value: 'all', name: 'Все транзакции' },
  { value: 'income', name: 'Доходы' },
  { value: 'expense', name: 'Расходы' },
  { value: 'obligation', name: 'Обязательства' },
]
const PLAN_OPTIONS = [
  { value: 'all', name: 'Все' },
  { value: 'income', name: 'Получить' },
  { value: 'expense', name: 'Оплатить' },
]
const RELATION_OPTIONS = [
  { key: 'all', label: 'Все', linked: true, unlinked: true },
  { key: 'linked', label: 'Связанные', linked: true, unlinked: false },
  { key: 'unlinked', label: 'Без связи', linked: false, unlinked: true },
]
const EMPTY_TRANSACTIONS = []
const categoryNames = new Map(TRANSACTION_CATEGORIES.map(item => [item.value, item.name]))

const wide = () => window.matchMedia('(min-width: 900px)')
const listen = fn => {
  const match = wide()
  match.addEventListener('change', fn)
  return () => match.removeEventListener('change', fn)
}
const isWide = () => wide().matches
const isServerWide = () => false
const fold = value => String(value).toLocaleLowerCase('ru').replaceAll('ё', 'е').replace(/\s/g, '').replaceAll(',', '.')

function RowComponent({ ariaAttributes, index, style, rows, selected, clients, events, terms, edit, remove, select }) {
  const row = rows[index]
  const { item } = row
  return <LedgerRow ariaAttributes={ariaAttributes} row={row} style={style} selected={selected === item._id}
    client={clients[item.partyClientId || item.clientId]} event={events[item.eventId]} terms={terms}
    onSelect={() => select(item)} onEdit={() => edit(item)} onDelete={() => remove(item)} />
}

function LedgerDialog({ id, edit, remove, closeModal }) {
  const { data: transactions = EMPTY_TRANSACTIONS } = useTransactionsQuery(undefined, {
    queryKey: queryKeys.transactionsList, enabled: false,
  })
  const { data: events } = useEventsQuery({ scope: 'all', enabled: false })
  const { data: clients } = useClientsQuery()
  const item = transactions.find(row => row._id === id)
  const balances = useMemo(() => ledgerBalances(events?.data || [], transactions), [events, transactions])
  if (!item) return <p>Операция недоступна</p>
  return <TransactionDetails dialog item={item} transactions={transactions}
    clients={Object.fromEntries((clients || []).map(x => [x._id, x]))}
    events={Object.fromEntries((events?.data || []).map(x => [x._id, x]))}
    balances={balances} onEdit={() => { closeModal(); edit(item) }} onDelete={() => { closeModal(); remove(item) }} />
}

const TransactionsContent = ({ onHeaderCountChange }) => {
  const { isCompact } = useUiDensity()
  const terms = useWorkItemTerminology()
  const transactionsQuery = useTransactionsQuery(undefined, {
    queryKey: queryKeys.transactionsList,
  })
  const transactions = transactionsQuery.data ?? EMPTY_TRANSACTIONS
  const showTransactions =
    Array.isArray(transactionsQuery.data) &&
    (!transactionsQuery.isError || transactions.length > 0)
  const isOffline = transactionsQuery.fetchStatus === 'paused'
  const deleteTransactionMutation = useDeleteTransactionMutation()
  const snackbar = useSnackbar()
  const { data: clients = EMPTY_TRANSACTIONS } = useClientsQuery()
  const { data: eventsPayload } = useEventsQuery({
    scope: 'all',
  })
  const events = useMemo(() => eventsPayload?.data ?? [], [eventsPayload?.data])
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const [search, setSearch] = useState('')
  const [typeMode, setTypeMode] = useState('all')
  const [relationFilter, setRelationFilter] = useState(RELATION_OPTIONS[0])
  const [dateRange, setDateRange] = useState(() => ledgerMonth())
  const [method, setMethod] = useState('all')
  const [planDirection, setPlanDirection] = useState('all')
  const plans = typeMode === 'obligation'
  const [selectedId, setSelectedId] = useState(null)
  const [searchOpen, setSearchOpen] = useState(false)
  const searchRef = useRef(null)
  const desktop = useSyncExternalStore(listen, isWide, isServerWide)
  const itemHeight = isCompact ? 64 : 74
  const currentMonth = ledgerMonth()
  const activeFilters =
    Number(method !== 'all') +
    Number(typeMode !== 'all') +
    Number(Boolean(dateRange.from || dateRange.to) &&
      (dateRange.from !== currentMonth.from || dateRange.to !== currentMonth.to)) +
    Number(relationFilter.key !== 'all')

  const resetFilters = () => {
    setSearch('')
    setPlanDirection('all')
    setMethod('all')
    setTypeMode('all')
    setRelationFilter(RELATION_OPTIONS[0])
    setDateRange({ from: '', to: '' })
  }

  const typeFilter = useMemo(
    () => ({
      income: typeMode === 'all' || typeMode === 'income',
      expense: typeMode === 'all' || typeMode === 'expense',
      obligation: typeMode === 'all' || typeMode === 'obligation',
    }),
    [typeMode]
  )

  const changeType = value => {
    setPlanDirection('all')
    if (method === 'obligation' && value !== 'obligation') setMethod('all')
    if (value === 'obligation') setMethod('all')
    setTypeMode(value)
  }
  const changeMethod = value => {
    setPlanDirection('all')
    if (value === 'obligation') setTypeMode('obligation')
    else if (typeMode === 'obligation') setTypeMode('all')
    setMethod(value)
  }

  const clientsMap = useMemo(
    () =>
      clients.reduce((acc, client) => {
        acc[client._id] = client
        return acc
      }, {}),
    [clients]
  )

  const eventsMap = useMemo(
    () =>
      events.reduce((acc, event) => {
        acc[event._id] = event
        return acc
      }, {}),
    [events]
  )

  const sortedTransactions = useMemo(
    () =>
      [...transactions].sort((a, b) => {
        const dateA = a.date ? new Date(a.date).getTime() : 0
        const dateB = b.date ? new Date(b.date).getTime() : 0
        return dateB - dateA
      }),
    [transactions]
  )

  const matchingTransactions = useMemo(() => {
    const query = fold(search)
    if (!query && method === 'all') return sortedTransactions
    return sortedTransactions.filter(transaction => {
      if (method !== 'all' && method !== transaction.paymentMethod) return false
      if (!query) return true
      const client = clientsMap[transaction.clientId]
      const participant = clientsMap[transaction.partyClientId]
      const work = eventsMap[transaction.eventId]
      return fold([
        transaction.comment, transaction.customPurpose, transaction.amount, categoryNames.get(normalizeTransactionCategory(transaction.category)),
        participant?.firstName, participant?.secondName, participant?.phone,
        client?.firstName, client?.secondName, client?.phone, work?.eventType,
        ...(transaction.allocations ?? []).map(part => eventsMap[part.eventId]?.eventType),
      ].join(' ')).includes(query)
    })
  }, [clientsMap, eventsMap, method, search, sortedTransactions])

  const transactionsBeforeDateFilter = useMemo(() => {
    return filterTransactions({
      transactions: matchingTransactions,
      typeFilter,
      relationFilter,
      dateFrom: '',
      dateTo: '',
    })
  }, [relationFilter, matchingTransactions, typeFilter])

  const activeTransactionDateKeys = useMemo(() => {
    const keys = new Set()
    transactionsBeforeDateFilter.forEach((transaction) => {
      const key = ledgerDay(transaction?.date)
      if (key) keys.add(key)
    })
    return keys
  }, [transactionsBeforeDateFilter])

  const inPeriod = useCallback(value => {
    if (!dateRange.from && !dateRange.to) return true
    const day = ledgerDay(value)
    return Boolean(day && (!dateRange.from || day >= dateRange.from) && (!dateRange.to || day <= dateRange.to))
  }, [dateRange])
  const filteredTransactions = useMemo(() =>
    transactionsBeforeDateFilter.filter(transaction => inPeriod(transaction.date) &&
      (!plans || planDirection === 'all' || transaction.type === planDirection)),
  [transactionsBeforeDateFilter, inPeriod, plans, planDirection])

  // Переключатель направления меняет список, сводка сохраняет обе стороны периода.
  const scope = useMemo(() => filterTransactions({ transactions: matchingTransactions, relationFilter })
    .filter(transaction => inPeriod(transaction.date)), [matchingTransactions, relationFilter, inPeriod])
  const totals = useMemo(() => ledgerTotals(scope), [scope])
  const rows = useMemo(() => groupLedger(filteredTransactions), [filteredTransactions])
  const balances = useMemo(() => ledgerBalances(events, transactions), [events, transactions])
  const waiting = useMemo(() => {
    if (!relationFilter.linked || !['all', 'obligation'].includes(method) || transactionsQuery.isError) return []
    const query = fold(search)
    return events.flatMap(event => {
      const balance = balances.get(event._id)
      if (!balance.depositPending || !isWaitingForDeposit(event, transactions) ||
        !inPeriod(event.depositDueAt || new Date())) return []
      const client = clientsMap[event.clientId]
      if (query && !fold([client?.firstName, client?.secondName, client?.phone, event.eventType, balance.depositRemaining, 'задаток'].join(' ')).includes(query)) return []
      return [{ event, balance, client }]
    })
  }, [balances, clientsMap, events, inPeriod, method, relationFilter, search, transactions, transactionsQuery.isError])
  const selected = desktop && (filteredTransactions.find(item => item._id === selectedId) || filteredTransactions[0])
  const rowHeight = useCallback(index => itemHeight + (rows[index]?.first ? 38 : 0), [itemHeight, rows])

  const handleDelete = useCallback(
    (transaction) => {
      const transactionId = transaction._id
      modalsFunc.confirm({
        title: 'Удаление транзакции',
        text: transactionDeletePrompt(transaction),
        onConfirm: async () => {
          setAtomValue(loadingAtom('transaction' + transactionId), true)
          setAtomValue(errorAtom('transaction' + transactionId), false)
          try {
            await deleteTransactionMutation.mutateAsync(transaction)
            snackbar.success('Транзакция удалена')
          } catch (error) {
            setAtomValue(errorAtom('transaction' + transactionId), true)
            snackbar.error(error?.payload?.error || 'Не удалось удалить транзакцию')
          } finally {
            setAtomValue(loadingAtom('transaction' + transactionId), false)
          }
        },
      })
    },
    [deleteTransactionMutation, modalsFunc, snackbar]
  )

  const edit = item => modalsFunc.transaction?.edit(null, item._id, { initialTransaction: item })
  const select = item => {
    if (desktop) return setSelectedId(item._id)
    modalsFunc.custom({
      title: 'Операция', closeButtonName: 'Закрыть', declineButtonShow: false,
      Children: props => <LedgerDialog {...props} id={item._id} edit={edit} remove={handleDelete} />,
    })
  }
  const headerCount = showTransactions ? filteredTransactions.length : null
  useEffect(() => {
    onHeaderCountChange?.(headerCount)
  }, [headerCount, onHeaderCountChange])

  const period = <LedgerPeriod range={dateRange} setRange={setDateRange} dates={activeTransactionDateKeys} />
  const changeFlow = plans ? setPlanDirection : changeType
  const flow = plans ? planDirection : typeMode
  const tabCounts = useMemo(() => {
    const counts = { all: 0, income: 0, expense: 0 }
    for (const row of scope) {
      const plan = row.paymentMethod === 'obligation'
      if (!plans || plan) counts.all++
      if (plan === plans && (row.type === 'expense' || row.type === 'income')) counts[row.type]++
    }
    return counts
  }, [scope, plans])
  return (
    <div className={styles.page}>
      <header className={styles.header}>
        <h1>Транзакции</h1>
        {desktop && period}
        <LedgerActions onAdd={type => modalsFunc.transaction?.add(null, { initialValues: { type } })} />
        <button type="button" className={styles.find} aria-label={searchOpen ? "Закрыть поиск" : "Поиск транзакций"} aria-expanded={searchOpen}
          onClick={() => {
            if (searchOpen) setSearch('')
            else requestAnimationFrame(() => searchRef.current?.querySelector('input')?.focus())
            setSearchOpen(!searchOpen)
          }}><CabinetIcon name={searchOpen ? 'close' : 'search'} /></button>
      </header>
      <div className={styles.tools}>
        <div ref={searchRef} className={styles.search} hidden={!desktop && !searchOpen}>
          <CardListSearch label="Поиск транзакций" placeholder={`Клиент, ${terms.label} или сумма`} value={search} onChange={setSearch} />
        </div>
            <ListFiltersMenu
              label="Фильтры транзакций"
              active={activeFilters > 0}
              count={activeFilters}
              onReset={resetFilters}
            >
              <ComboBox
                label="Тип транзакции"
                items={TRANSACTION_TYPE_OPTIONS}
                value={typeMode}
                onChange={changeType}
                fullWidth
                noMargin
              />
              <ComboBox
                label="Способ оплаты"
                items={PAYMENT_METHODS}
                value={method}
                onChange={changeMethod}
                fullWidth
                noMargin
              />
              {/* Календарь в портале не должен закрывать меню при выборе дня. */}
              <div onClick={(event) => event.stopPropagation()}>
                <TransactionDateRangeFilter
                  value={dateRange}
                  onChange={setDateRange}
                  activeDateKeys={activeTransactionDateKeys}
                />
              </div>
              <fieldset className="min-w-0">
                <legend className="input-label mb-1 px-1 text-xs font-semibold">
                  Связь с клиентом или {terms.instrumental}
                </legend>
                <QuickActionButtons
                  buttonClassName="min-h-10 flex-auto rounded-full px-2! shadow-none!"
                  actions={RELATION_OPTIONS.map((option) => ({
                    key: option.key,
                    label: option.label,
                    selected: option.key === relationFilter.key,
                    onClick: () => setRelationFilter(option),
                  }))}
                />
              </fieldset>
            </ListFiltersMenu>
      </div>
      {(showTransactions || !desktop) && <div className={styles.overview}>
        {showTransactions ? <LedgerSummary totals={totals} waiting={waiting} plans={plans}
          showPlans={() => changeType(plans ? 'all' : 'obligation')} onType={changeFlow}>
          {!desktop && period}
        </LedgerSummary> : period}
      </div>}
      <div className={styles.tabs} role="group" aria-label="Вид операций">
        {(plans ? PLAN_OPTIONS : TRANSACTION_TYPE_OPTIONS.slice(0, 3)).map(({ value, name }) =>
          <button key={value} type="button" onClick={() => changeFlow(value)} aria-pressed={flow === value}>
            {value === 'all' ? 'Все' : name}
            {desktop && <small>{tabCounts[value]}</small>}
          </button>)}
      </div>
      <section className={styles.catalog} aria-label="Операции по дате">
        {transactionsQuery.isError ? (
          <Notice
            tone={showTransactions ? 'warning' : 'error'}
            role={showTransactions ? 'status' : 'alert'}
            className="mx-2 mb-2 flex shrink-0 flex-wrap items-center justify-between gap-3"
          >
            <span>
              {showTransactions
                ? 'Не удалось обновить транзакции. Показаны сохранённые данные.'
                : 'Не удалось загрузить транзакции'}
            </span>
            <AppButton
              variant="secondary"
              size="sm"
              disabled={transactionsQuery.isFetching || isOffline}
              aria-busy={transactionsQuery.isFetching}
              onClick={() => void transactionsQuery.refetch()}
            >
              Повторить
            </AppButton>
          </Notice>
        ) : null}
        {!showTransactions ? (
          !transactionsQuery.isError && (
            <div role="status" className="flex min-h-40 items-center justify-center">
              {isOffline ? (
                <span className="card-muted">Ожидаем подключения к интернету…</span>
              ) : (
                <>
                  <div aria-hidden="true">
                    <LoadingSpinner size="xs" heightClassName="h-auto" />
                  </div>
                  <span>Загружаем транзакции…</span>
                </>
              )}
            </div>
          )
        ) : filteredTransactions.length > 0 ? (
          <div className="min-h-0 flex-1">
            <List
              className={styles.ledger}
              key={[typeMode, planDirection, method, relationFilter.key, dateRange.from, dateRange.to, search].join('|')}
              rowCount={filteredTransactions.length}
              rowHeight={rowHeight}
              rowComponent={RowComponent}
              rowProps={{ rows, selected: selected?._id, clients: clientsMap, events: eventsMap, terms, edit, remove: handleDelete, select }}
              style={{ height: '100%', width: '100%' }}
            />
          </div>
        ) : transactions.length === 0 ? (
          <EmptyState
            icon={<FontAwesomeIcon icon={faMoneyBill} className="h-5 w-5" />}
            title="Пока нет ни одной транзакции"
            hint={`Фиксируйте задатки, оплаты и расходы, чтобы видеть итог в карточке ${terms.genitive}.`}
            actionLabel="Добавить транзакцию"
            onAction={() => modalsFunc.transaction?.add()}
          />
        ) : (
          <EmptyState
            icon={<FontAwesomeIcon icon={faFilter} className="h-5 w-5" />}
            title="По выбранным фильтрам транзакций нет"
            hint="Попробуйте изменить период или сбросить фильтры."
            actionLabel="Сбросить фильтры"
            onAction={resetFilters}
          />
        )}
      </section>
      {selected && <aside className={styles.panel} aria-live="polite" aria-label="Подробности операции">
        <TransactionDetails item={selected} clients={clientsMap} events={eventsMap} balances={balances} transactions={transactions}
          onEdit={() => edit(selected)} onDelete={() => handleDelete(selected)} />
      </aside>}
    </div>
  )
}

export default TransactionsContent
