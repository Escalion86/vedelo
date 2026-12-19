/* eslint-disable react-hooks/exhaustive-deps */
import { useMemo, useState, useCallback } from 'react'
import { List } from 'react-window'
import styles from '@components/PaymentPanels.module.css'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import TransactionCard from '@layouts/cards/TransactionCard'
import { TRANSACTION_TYPES } from '@helpers/constants'
import { useAtomValue } from 'jotai'
import { modalsFuncAtom } from '@state/atoms'
import { useClientRelationsQuery, useClientsQuery } from '@helpers/useClientsQuery'

const ITEM_HEIGHT = 120

const clientTransactionsFunc = (clientId) => {
  const ClientTransactionsModal = () => {
    const { data: clients = [] } = useClientsQuery()
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const { data: relations, isError, isFetching, refetch } = useClientRelationsQuery(clientId)
    const transactions = relations?.transactions ?? []
    const events = relations?.events ?? []
    const [typeFilter, setTypeFilter] = useState({
      income: true,
      expense: true,
    })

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

    const typeMap = useMemo(
      () =>
        TRANSACTION_TYPES.reduce((acc, item) => {
          acc[item.value] = item
          return acc
        }, {}),
      []
    )

    const filteredTransactions = useMemo(() => {
      if (typeFilter.income && typeFilter.expense) return transactions
      if (typeFilter.income)
        return transactions.filter((item) => item.type === 'income')
      if (typeFilter.expense)
        return transactions.filter((item) => item.type === 'expense')
      return transactions
    }, [transactions, typeFilter])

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
            relatedByEvent={transaction.clientId !== clientId}
            type={type}
            onEdit={handleEdit}
          />
        )
      },
      [filteredTransactions, clientsMap, eventsMap, typeMap, modalsFunc, clientId]
    )

    return (
      <div className="flex h-full flex-col gap-3 tablet:h-[60vh]">
        {isError && (
          <Notice tone="warning" role="status" className="flex flex-wrap items-center gap-2">
            Не удалось {relations ? 'обновить' : 'загрузить'} транзакции
            <AppButton variant="secondary" size="sm" disabled={isFetching} aria-busy={isFetching} onClick={() => refetch()}>
              Повторить
            </AppButton>
          </Notice>
        )}
        <div className={styles.filters}>
          <div className={styles.tabs} role="group" aria-label="Вид операций">
            {[['all', 'Все'], ['income', 'Доход'], ['expense', 'Расход']].map(([value, name]) =>
              <button type="button" key={value}
                aria-pressed={typeFilter.income && typeFilter.expense ? value === 'all' : Boolean(typeFilter[value])}
                onClick={() => setTypeFilter({income: value !== 'expense', expense: value !== 'income'})}>
                {name}
              </button>)}
          </div>
          {relations && <span aria-live="polite">{filteredTransactions.length} из {transactions.length}</span>}
        </div>
        <div className={styles.history}>
          {filteredTransactions.length > 0 ? (
            <List
              rowCount={filteredTransactions.length}
              rowHeight={ITEM_HEIGHT}
              rowComponent={RowComponent}
              rowProps={{}}
              style={{ height: '100%', width: '100%' }}
            />
          ) : relations ? (
            <div className="flex h-full items-center justify-center text-sm text-gray-500">
              Транзакций не найдено
            </div>
          ) : isFetching ? (
            <div role="status" className="flex h-full items-center justify-center text-sm text-gray-500">
              Загружаем транзакции…
            </div>
          ) : null}
        </div>
      </div>
    )
  }

  return {
    title: 'Транзакции клиента',
    confirmButtonName: 'Закрыть',
    showDecline: false,
    onConfirm: true,
    Children: ClientTransactionsModal,
  }
}

export default clientTransactionsFunc

