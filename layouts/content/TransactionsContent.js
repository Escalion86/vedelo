'use client'

import { useMemo, useCallback, useState, useEffect } from 'react'
import { List } from 'react-window'
import ContentHeader from '@components/ContentHeader'
import AddIconButton from '@components/AddIconButton'
import AppButton from '@components/AppButton'
import EmptyState from '@components/EmptyState'
import HeaderActions from '@components/HeaderActions'
import LoadingSpinner from '@components/LoadingSpinner'
import Notice from '@components/Notice'
import TransactionDateRangeFilter from '@components/TransactionDateRangeFilter'
import ComboBox from '@components/ComboBox'
import ListFiltersMenu from '@components/ListFiltersMenu'
import QuickActionButtons from '@components/QuickActionButtons'
import SectionCard from '@components/SectionCard'
import TransactionCard from '@layouts/cards/TransactionCard'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import { TRANSACTION_TYPES } from '@helpers/constants'
import loadingAtom from '@state/atoms/loadingAtom'
import errorAtom from '@state/atoms/errorAtom'
import { setAtomValue } from '@state/storeHelpers'
import useUiDensity from '@helpers/useUiDensity'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import { toDateInputValue } from '@helpers/transactionDateRange'
import { filterTransactions } from '@helpers/transactionFilters'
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

const TRANSACTION_TYPE_OPTIONS = [
  { value: 'all', name: 'Все транзакции' },
  { value: 'income', name: 'Доходы' },
  { value: 'expense', name: 'Расходы' },
  { value: 'obligation', name: 'Обязательства' },
]
const RELATION_OPTIONS = [
  { key: 'all', label: 'Все', linked: true, unlinked: true },
  { key: 'linked', label: 'Связанные', linked: true, unlinked: false },
  { key: 'unlinked', label: 'Без связи', linked: false, unlinked: true },
]
const EMPTY_TRANSACTIONS = []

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
  const { data: clients = [] } = useClientsQuery()
  const { data: eventsPayload } = useEventsQuery({
    scope: 'all',
    enabled: false,
  })
  const events = useMemo(() => eventsPayload?.data ?? [], [eventsPayload?.data])
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const [typeMode, setTypeMode] = useState('all')
  const [relationFilter, setRelationFilter] = useState(RELATION_OPTIONS[0])
  const [dateRange, setDateRange] = useState({
    from: '',
    to: '',
  })
  const itemHeight = isCompact ? 116 : 128
  const activeFilters =
    Number(typeMode !== 'all') +
    Number(Boolean(dateRange.from || dateRange.to)) +
    Number(relationFilter.key !== 'all')

  const resetFilters = () => {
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

  const typeMap = useMemo(
    () =>
      TRANSACTION_TYPES.reduce((acc, item) => {
        acc[item.value] = item
        return acc
      }, {}),
    []
  )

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

  const transactionsBeforeDateFilter = useMemo(() => {
    return filterTransactions({
      transactions: sortedTransactions,
      typeFilter,
      relationFilter,
      dateFrom: '',
      dateTo: '',
    })
  }, [relationFilter, sortedTransactions, typeFilter])

  const activeTransactionDateKeys = useMemo(() => {
    const keys = new Set()
    transactionsBeforeDateFilter.forEach((transaction) => {
      const key = toDateInputValue(transaction?.date)
      if (key) keys.add(key)
    })
    return keys
  }, [transactionsBeforeDateFilter])

  const filteredTransactions = useMemo(() => {
    return filterTransactions({
      transactions: transactionsBeforeDateFilter,
      typeFilter,
      relationFilter,
      dateFrom: dateRange.from,
      dateTo: dateRange.to,
    })
  }, [
    dateRange.from,
    dateRange.to,
    relationFilter,
    transactionsBeforeDateFilter,
    typeFilter,
  ])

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

  const RowComponent = useCallback(
    ({ index, style }) => {
      const transaction = filteredTransactions[index]
      const client = clientsMap[transaction.clientId]
      const event = eventsMap[transaction.eventId]
      const type = typeMap[transaction.type] ?? typeMap.expense
      const handleEdit = () =>
        modalsFunc.transaction?.edit(null, transaction._id, {
          initialTransaction: transaction,
        })

      return (
        <TransactionCard
          style={style}
          transaction={transaction}
          client={client}
          event={event}
          type={type}
          onEdit={handleEdit}
          onDelete={() => handleDelete(transaction)}
        />
      )
    },
    [
      filteredTransactions,
      clientsMap,
      eventsMap,
      typeMap,
      modalsFunc.transaction,
      handleDelete,
    ]
  )

  const headerCount = showTransactions ? filteredTransactions.length : null
  useEffect(() => {
    onHeaderCountChange?.(headerCount)
  }, [headerCount, onHeaderCountChange])

  return (
    <div className="flex h-full flex-col">
      <ContentHeader>
        <HeaderActions
          left={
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
                onChange={setTypeMode}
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
          }
          right={
            <AddIconButton
              onClick={() => modalsFunc.transaction?.add()}
              disabled={!modalsFunc.transaction?.add}
              title="Добавить транзакцию"
              size="sm"
              variant="neutral"
            />
          }
        />
      </ContentHeader>
      <SectionCard className="flex min-h-0 flex-1 flex-col overflow-hidden border-0 bg-transparent shadow-none">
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
              rowCount={filteredTransactions.length}
              rowHeight={itemHeight}
              rowComponent={RowComponent}
              rowProps={{}}
              style={{ height: '100%', width: '100%' }}
            />
          </div>
        ) : transactions.length === 0 ? (
          <EmptyState
            icon={<FontAwesomeIcon icon={faMoneyBill} className="h-5 w-5" />}
            title="Пока нет ни одной транзакции"
            hint="Фиксируйте задатки, оплаты и расходы — так карточка мероприятия покажет реальный итог."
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
      </SectionCard>
    </div>
  )
}

export default TransactionsContent
