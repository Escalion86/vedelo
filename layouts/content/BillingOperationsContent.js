'use client'

import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faArrowDown,
  faArrowUp,
  faClock,
  faGift,
  faReceipt,
} from '@fortawesome/free-solid-svg-icons'
import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import cn from 'classnames'
import AppButton from '@components/AppButton'
import BankRefundControls from '@components/BankRefundControls'
import SubscriptionRefundQueue from '@components/SubscriptionRefundQueue'
import EmptyState from '@components/EmptyState'
import Input from '@components/Input'
import PeriodPicker from '@components/PeriodPicker'
import LoadingSpinner from '@components/LoadingSpinner'
import NativeSelect from '@components/NativeSelect'
import Notice from '@components/Notice'
import { ServiceRow, ServiceTabs, ServiceWorkspace } from './CabinetServices'
import service from './CabinetServices.module.css'
import styles from './CabinetAdministration.module.css'
import PaymentReceiptControl from '@components/PaymentReceiptControl'
import { formatMoney } from '@helpers/formatMoney'
import { apiJson } from '@helpers/apiClient'
import { usePaymentOperationsQuery } from '@helpers/usePaymentOperationsQuery'

const CATEGORY_OPTIONS = [
  ['all', 'Все операции'],
  ['receipt_missing', 'Без чека'],
  ['tariff', 'Тарифы'],
  ['topup', 'Пополнения'],
  ['bonus', 'Бонусы'],
  ['refund', 'Возвраты'],
  ['charge', 'Списания'],
]
const STATUS_OPTIONS = [
  ['all', 'Все статусы'],
  ['succeeded', 'Проведено'],
  ['pending', 'Ожидает'],
  ['failed', 'Ошибка'],
  ['canceled', 'Отменено'],
]
const SOURCE_OPTIONS = [
  ['all', 'Все источники'],
  ['tochka', 'Точка'],
  ['yookassa', 'ЮKassa'],
  ['ozon-pay', 'Ozon Pay'],
  ['manual', 'Ручная операция'],
  ['system', 'Ведело'],
]
const SORT_OPTIONS = [
  ['newest', 'Сначала новые'],
  ['oldest', 'Сначала старые'],
  ['amount_desc', 'Сумма: больше'],
  ['amount_asc', 'Сумма: меньше'],
]
const QUICK_FILTERS = [
  { value: 'all', name: 'Все' },
  { value: 'receipt_missing', name: 'Без чека' },
  { value: 'refund', name: 'Возвраты' },
]
const PAGE_SIZE = 50
const formatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

const formatDate = (value) => {
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Дата не указана'
    : formatter.format(date)
}
const getStatus = (status) =>
  status === 'pending'
    ? ['Ожидает', 'pending']
    : status === 'failed'
      ? ['Ошибка', 'failed']
      : status === 'canceled'
        ? ['Отменено', 'failed']
        : ['Проведено', 'succeeded']
const getIcon = (item) =>
  item.kind === 'bonus' || item.kind === 'referral_bonus'
    ? faGift
    : item.kind === 'tariff'
      ? faReceipt
      : item.direction === 'out'
        ? faArrowUp
        : faArrowDown

const PaymentOperationRow = ({ item, onRefund }) => {
  const [statusLabel, tone] = getStatus(item.status)
  const muted = tone !== 'succeeded'
  const sign = muted ? '' : item.direction === 'out' ? '−' : '+'
  const { canRefund, bankRefundAmount, bankRefundStatus, bankRefundAdjustmentRequired } = item.management || {}
  return (
    <li className={styles.card}>
      <div className="flex w-full min-w-0 flex-col">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border',
              muted
                ? 'border-transparent bg-(--cabinet-paper) text-(--cabinet-muted)'
                : item.direction === 'out'
                  ? 'border-transparent bg-(--cabinet-danger-soft) text-(--cabinet-danger)'
                  : 'border-transparent bg-(--cabinet-success-soft) text-(--cabinet-success)'
            )}
          >
            <FontAwesomeIcon icon={getIcon(item)} className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-gray-900">{item.title}</div>
            {item.details ? (
              <div className="mt-0.5 text-sm text-gray-600">
                {item.details}
              </div>
            ) : null}
            <div className="mt-1 text-xs text-gray-500">
              {[statusLabel, item.sourceTitle, item.methodTitle]
                .filter(Boolean)
                .join(' • ')}
            </div>
          </div>
        </div>
        <PaymentReceiptControl
          item={item}
          userId={item.user?.id}
          canEdit={item.management?.canEditReceipt && Boolean(item.user?.id)}
        />
        {canRefund || bankRefundStatus || bankRefundAdjustmentRequired ? (
          <div className="mt-2">
            <BankRefundControls
              paymentId={item.id}
              amount={Number(bankRefundAmount) > 0 ? bankRefundAmount : item.amount}
              providerName={item.sourceTitle}
              status={bankRefundStatus}
              canRefund={canRefund}
              adjustmentRequired={bankRefundAdjustmentRequired}
              platformPayment
              onAction={(action) => onRefund(item, action)}
            />
          </div>
        ) : null}
      </div>
      <div className="min-w-0 border-t border-gray-100 pt-3">
        <div className="truncate text-sm font-semibold text-gray-900">
          {item.user?.name || 'Пользователь удалён'}
        </div>
        {item.user?.contact ? (
          <div className="mt-0.5 truncate text-xs text-gray-500">
            {item.user.contact}
          </div>
        ) : null}
      </div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div
          className={cn(
            'font-semibold tabular-nums',
            muted
              ? 'text-gray-500'
              : item.direction === 'out'
                ? 'text-[var(--tx-expense)]'
                : 'text-[var(--tx-income)]'
          )}
        >
          {sign}
          {formatMoney(item.amount)}
        </div>
        <time
          className="text-xs text-gray-500"
          dateTime={item.occurredAt || undefined}
        >
          {formatDate(item.occurredAt)}
        </time>
      </div>
    </li>
  )
}

const OperationSummary = ({ item, onClick, selected }) => {
  const [status, tone] = getStatus(item.status)
  const outgoing = item.direction === 'out'
  const sign = tone !== 'succeeded' ? '' : outgoing ? '−' : '+'
  return (
    <ServiceRow
      title={item.title}
      icon={item.kind === 'bonus' || item.kind === 'referral_bonus' ? 'gift' : outgoing ? 'cashout' : 'cashin'}
      caption={[item.user?.name || 'Пользователь удалён', formatDate(item.occurredAt), status].join(' · ')}
      value={sign + formatMoney(item.amount)}
      tone={tone === 'pending' ? 'gold' : tone !== 'succeeded' ? 'quiet' : outgoing ? 'alert' : 'ok'}
      onClick={onClick}
      selected={selected}
    />
  )
}

const FilterSelect = ({ label, value, onChange, options }) => (
  <label className="input-label flex flex-col gap-1 text-xs font-semibold">
    {label}
    <NativeSelect
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className="h-9 w-full cursor-pointer rounded border border-gray-300 bg-white px-3 text-sm font-semibold text-gray-800"
      arrowClassName="right-3"
    >
      {options.map(([optionValue, optionLabel]) => (
        <option key={optionValue} value={optionValue}>
          {optionLabel}
        </option>
      ))}
    </NativeSelect>
  </label>
)

const BillingOperationsContent = () => {
  const queryClient = useQueryClient()
  const [selected, setSelected] = useState(null)
  const [filters, setFilters] = useState({
    category: 'all',
    status: 'all',
    source: 'all',
    direction: 'all',
    sort: 'newest',
    search: '',
    dateFrom: '',
    dateTo: '',
    page: 1,
    limit: PAGE_SIZE,
  })
  const query = usePaymentOperationsQuery(filters)
  const items = query.data?.data || []
  const meta = query.data?.meta
  const active = query.isError || query.isLoading
    ? null
    : items.find(item => item.id === selected) || items[0]
  const handleRefund = async (item, action) => {
    try {
      const { data } = await apiJson(`/api/billing/refunds/${encodeURIComponent(item.id)}`, {
        method: 'POST',
        body: JSON.stringify({ action, tenantId: item.management?.refundTenantId ?? null }),
      })
      if (data?.bankRefundStatus) {
        const { bankRefundStatus, bankRefundAmount, bankRefundAdjustmentRequired } = data
        queryClient.setQueriesData({ queryKey: ['paymentOperations'] }, (previous) => {
          if (!Array.isArray(previous?.data)) return previous
          return {
            ...previous,
            data: previous.data.map((payment) => payment.id === item.id
              ? { ...payment, management: { ...payment.management, bankRefundStatus, bankRefundAmount, bankRefundAdjustmentRequired } }
              : payment),
          }
        })
      }
    } finally {
      for (const key of ['paymentOperations', 'paymentHistory', 'users', 'missingPaymentReceiptsCount']) {
        void queryClient.invalidateQueries({ queryKey: [key] })
      }
    }
  }
  const setFilter = (key, value) =>
    setFilters((current) => ({
      ...current,
      [key]: value,
      page: key === 'page' ? value : 1,
    }))
  const clearFilters = () =>
    setFilters({
      category: 'all',
      status: 'all',
      source: 'all',
      direction: 'all',
      sort: 'newest',
      search: '',
      dateFrom: '',
      dateTo: '',
      page: 1,
      limit: PAGE_SIZE,
    })
  return (
    <ServiceWorkspace
      opened={Boolean(active && active.id === selected)}
      paneKey={active?.id}
      backLabel="К операциям"
      onClose={() => setSelected(null)}
      list={<>
        <SubscriptionRefundQueue />
        <ServiceTabs label="Быстрый выбор" value={filters.category} options={QUICK_FILTERS}
          onChange={value => setFilter('category', value)} />
        <div className={styles.filters}>
            <div className={styles.span}>
              <Input
                label="Пользователь или контакт"
                value={filters.search}
                onChange={(value) => setFilter('search', value)}
                placeholder="Имя, телефон, email или Telegram"
                noMargin
              />
            </div>
            <div className={styles.span}>
              <PeriodPicker
                value={{ from: filters.dateFrom, to: filters.dateTo }}
                onChange={({ from, to }) =>
                  setFilters((current) => ({ ...current, dateFrom: from, dateTo: to, page: 1 }))
                }
              />
            </div>
            <details className={styles.span}>
              <summary>Фильтры и сортировка</summary>
              <div className={styles.group}>
                <FilterSelect
                  label="Категория"
                  value={filters.category}
                  onChange={(value) => setFilter('category', value)}
                  options={CATEGORY_OPTIONS}
                />
                <FilterSelect
                  label="Статус"
                  value={filters.status}
                  onChange={(value) => setFilter('status', value)}
                  options={STATUS_OPTIONS}
                />
                <FilterSelect
                  label="Источник"
                  value={filters.source}
                  onChange={(value) => setFilter('source', value)}
                  options={SOURCE_OPTIONS}
                />
                <FilterSelect
                  label="Направление"
                  value={filters.direction}
                  onChange={(value) => setFilter('direction', value)}
                  options={[
                    ['all', 'Все направления'],
                    ['in', 'Поступления'],
                    ['out', 'Списания'],
                  ]}
                />
                <FilterSelect
                  label="Сортировка"
                  value={filters.sort}
                  onChange={(value) => setFilter('sort', value)}
                  options={SORT_OPTIONS}
                />
              </div>
            </details>
            <AppButton variant="secondary" size="sm" onClick={clearFilters}>
              Сбросить фильтры
            </AppButton>
        </div>
        {query.isLoading ? (
          <div className="flex min-h-48 items-center justify-center">
            <LoadingSpinner size="sm" text="Загружаем операции..." />
          </div>
        ) : query.isError ? (
          <Notice
            tone="error"
            role="alert"
            className="flex items-center justify-between gap-3"
          >
            <span>
              {query.error?.message || 'Не удалось загрузить операции'}
            </span>
            <AppButton
              variant="secondary"
              size="sm"
              onClick={() => query.refetch()}
            >
              Повторить
            </AppButton>
          </Notice>
        ) : (
          <>
            <div className="flex items-center justify-between px-1 text-sm text-gray-500">
              <span>Найдено: {meta?.total ?? 0}</span>
              {meta?.pageCount > 1 ? (
                <span>
                  Страница {meta.page} из {meta.pageCount}
                </span>
              ) : null}
            </div>
            {items.length === 0 ? (
              <EmptyState
                className="min-h-48"
                icon={<FontAwesomeIcon icon={faClock} className="h-5 w-5" />}
                title="Операций не найдено"
                hint="Измените условия фильтрации или сбросьте их."
              />
            ) : (
              <div className={service.menu}>
                {items.map(item => (
                  <OperationSummary key={item.id} item={item} selected={active?.id === item.id}
                    onClick={() => setSelected(item.id)} />
                ))}
              </div>
            )}
            {meta?.pageCount > 1 ? (
              <div className="flex justify-center gap-2 pb-2">
                <AppButton
                  variant="secondary"
                  size="sm"
                  disabled={filters.page <= 1}
                  onClick={() => setFilter('page', filters.page - 1)}
                >
                  Назад
                </AppButton>
                <AppButton
                  variant="secondary"
                  size="sm"
                  disabled={filters.page >= meta.pageCount}
                  onClick={() => setFilter('page', filters.page + 1)}
                >
                  Вперёд
                </AppButton>
              </div>
            ) : null}
          </>
        )}
      </>}
    >
      {active ? <section className={styles.stack}>
        <h2 className={service.heading}>Детали операции</h2>
        <ul><PaymentOperationRow key={active.id} item={active} onRefund={handleRefund} /></ul>
      </section> : <p className={service.note}>Выберите операцию, чтобы увидеть детали.</p>}
    </ServiceWorkspace>
  )
}

export default BillingOperationsContent
