'use client'

import ListFiltersMenu from '@components/ListFiltersMenu'
import useCabinetPlan from '@helpers/useCabinetPlan'
import RegistrationOfferSummary from '@components/RegistrationOfferSummary'
import PromoCodeRedeem from '@components/PromoCodeRedeem'
import { ServiceRow, ServiceWorkspace } from './CabinetServices'
import styles from './CabinetServices.module.css'
import fieldHelp from '@helpers/fieldHelp.json'
import FieldHelp from '@components/FieldHelp'

import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import {
  faArrowDown,
  faArrowUp,
  faClock,
  faGift,
  faReceipt,
  faRotateLeft,
  faWallet,
} from '@fortawesome/free-solid-svg-icons'
import { useMemo, useState } from 'react'
import { useAtomValue, useSetAtom } from 'jotai'
import { useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'next/navigation'
import cn from 'classnames'
import AppButton from '@components/AppButton'
import ComboBox from '@components/ComboBox'
import DropDown from '@components/DropDown'
import FiltersButton from '@components/FiltersButton'
import EmptyState from '@components/EmptyState'
import LoadingSpinner from '@components/LoadingSpinner'
import Notice from '@components/Notice'
import SectionCard from '@components/SectionCard'
import { formatMoney } from '@helpers/formatMoney'
import { usePaymentHistoryQuery } from '@helpers/usePaymentHistoryQuery'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'
import userEditSelector from '@state/selectors/userEditSelector'
import ManualBalanceChargeForm from '@components/ManualBalanceChargeForm'
import PaymentReceiptControl from '@components/PaymentReceiptControl'
import { apiJson } from '@helpers/apiClient'
import useSnackbar from '@helpers/useSnackbar'

const CATEGORY_OPTIONS = [
  { value: 'all', label: 'Все' },
  { value: 'tariff', label: 'Тарифы' },
  { value: 'topup', label: 'Пополнения' },
  { value: 'bonus', label: 'Бонусы' },
  { value: 'refund', label: 'Возвраты' },
  { value: 'charge', label: 'Списания' },
]

const dateTimeFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

const dateFormatter = new Intl.DateTimeFormat('ru-RU', {
  day: '2-digit',
  month: 'long',
  year: 'numeric',
})

const formatDate = (value, formatter = dateTimeFormatter) => {
  if (!value) return 'Дата не указана'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Дата не указана'
    : formatter.format(date)
}

const getStatusInfo = (status) => {
  if (status === 'pending')
    return { label: 'Ожидает подтверждения', tone: 'pending' }
  if (status === 'canceled') return { label: 'Отменено', tone: 'failed' }
  if (status === 'failed') return { label: 'Ошибка', tone: 'failed' }
  return { label: 'Проведено', tone: 'succeeded' }
}

const getOperationIcon = (kind, direction) => {
  if (kind === 'referral_bonus' || kind === 'bonus') return faGift
  if (kind === 'refund') return faRotateLeft
  if (kind === 'tariff') return faReceipt
  return direction === 'out' ? faArrowUp : faArrowDown
}

const operationSign = row => getStatusInfo(row.status).tone !== 'succeeded' ? '' : row.direction === 'out' ? '−' : '+'

const PaymentRow = ({
  item,
  userId,
  canManage,
  canEditReceipt,
  busy,
  onDelete,
  onSync,
}) => {
  const status = getStatusInfo(item.status)
  const isMuted = status.tone !== 'succeeded'
  const sign = isMuted ? '' : item.direction === 'out' ? '−' : '+'
  const metadata = [status.label, item.sourceTitle, item.methodTitle].filter(
    Boolean
  )

  return (
    <li className="ui-surface-card flex flex-col gap-3 rounded-xl p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex w-full min-w-0 flex-col">
        <div className="flex min-w-0 items-start gap-3">
          <div
            className={cn(
              'flex h-10 w-10 shrink-0 items-center justify-center rounded-full border',
              isMuted
                ? 'border-transparent bg-(--cabinet-paper) text-(--cabinet-muted)'
                : item.direction === 'out'
                  ? 'border-transparent bg-(--cabinet-danger-soft) text-(--cabinet-danger)'
                  : 'border-transparent bg-(--cabinet-success-soft) text-(--cabinet-success)'
            )}
            aria-hidden="true"
          >
            <FontAwesomeIcon
              icon={getOperationIcon(item.kind, item.direction)}
              className="h-4 w-4"
            />
          </div>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-gray-900">{item.title}</div>
            {item.details ? (
              <div className="mt-0.5 text-sm leading-5 text-gray-600">
                {item.details}
              </div>
            ) : null}
            <div className="mt-1 text-xs text-gray-500">
              {metadata.join(' • ')}
            </div>
          </div>
        </div>
        <PaymentReceiptControl
          item={item}
          userId={userId}
          canEdit={canEditReceipt && item.management?.canEditReceipt}
        />
      </div>
      <div className="flex shrink-0 flex-wrap items-end justify-between gap-4 pl-[52px] sm:flex-col sm:pl-0 sm:text-right">
        <div
          className={cn(
            'text-base font-semibold tabular-nums',
            isMuted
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
        {canManage && item.management?.canDelete ? (
          <AppButton
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => onDelete(item)}
          >
            Удалить
          </AppButton>
        ) : null}
        {item.management?.syncProvider && (canManage || item.management.syncProvider === 'ozon-pay') ? (
          <AppButton
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => onSync(item)}
          >
            Проверить платёж
          </AppButton>
        ) : null}
      </div>
    </li>
  )
}

const BillingHistoryContent = ({
  userId = '',
  accountUser = null,
  embedded = false,
  historyOnly = false,
}) => {
  const router = useRouter()
  const loggedUser = useAtomValue(loggedUserAtom)
  const tariffs = useAtomValue(tariffsAtom)
  const modalsFunc = useAtomValue(modalsFuncAtom)
  const setUser = useSetAtom(userEditSelector)
  const queryClient = useQueryClient()
  const snackbar = useSnackbar()
  const canManage = Boolean(
    userId && ['dev', 'admin'].includes(loggedUser?.role)
  )
  const [showCharge, setShowCharge] = useState(false)
  const [busy, setBusy] = useState(false)
  const [category, setCategory] = useState('all')
  const [selectedId, setSelectedId] = useState(null)
  const [promo, setPromo] = useState(false)
  const changeCategory = value => {
    setSelectedId(null)
    setPromo(false)
    setCategory(value)
  }
  const filters = useMemo(
    () => ({ category, limit: 30, userId }),
    [category, userId]
  )
  const query = usePaymentHistoryQuery(filters)
  const items = useMemo(
    () => query.data?.pages.flatMap((page) => page?.data?.items ?? []) ?? [],
    [query.data?.pages]
  )
  const account = query.data?.pages?.[0]?.data?.account
  const fallbackUser = accountUser || (userId ? null : loggedUser)
  // После отмены подписки сервер явно возвращает пустые тариф и срок.
  const owner = { ...fallbackUser, ...account }
  const balance = owner.balance ?? 0
  const plan = useCabinetPlan(owner, tariffs)
  const planCaption = plan.until
    ? (plan.expired ? 'Срок истёк ' : 'Активен до ') + formatDate(plan.until, dateFormatter)
    : null

  const refreshHistory = () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['paymentHistory'] }),
      queryClient.invalidateQueries({ queryKey: ['users'] }),
      queryClient.invalidateQueries({
        queryKey: ['missingPaymentReceiptsCount'],
      }),
    ])
  const handleChargeSuccess = (updatedUser) => {
    setUser({ ...accountUser, ...updatedUser })
    setShowCharge(false)
    snackbar.success('Списание проведено')
    refreshHistory()
  }
  const deletePayment = async (item) => {
    const warning =
      item.direction === 'out'
        ? `Удалить списание ${formatMoney(item.amount)} и вернуть эту сумму на баланс? Срок тарифа не изменится.`
        : `Удалить начисление ${formatMoney(item.amount)} и вычесть его из баланса? Связанный реферальный бонус также будет удалён.`
    if (!window.confirm(warning)) return
    setBusy(true)
    try {
      const result = await apiJson('/api/payments', {
        method: 'DELETE',
        body: JSON.stringify({ paymentId: item.id }),
      })
      result.data?.users?.forEach(setUser)
      snackbar.success('Операция удалена, баланс пересчитан')
    } catch (error) {
      snackbar.error(error.message || 'Не удалось удалить операцию')
    } finally {
      await refreshHistory()
      setBusy(false)
    }
  }
  const syncPayment = async (item) => {
    setBusy(true)
    try {
      const result = await apiJson(`/api/billing/${item.management.syncProvider}/sync`, {
        method: 'POST',
        body: JSON.stringify({ paymentId: item.id, targetUserId: userId }),
      })
      if (result?.data?.warning) snackbar.warning(result.data.warning)
      else if (result?.data?.status === 'pending') snackbar.info('Платёж ожидает подтверждения')
      else snackbar.success('Статус платежа обновлён')
    } catch (error) {
      snackbar.error(error.message || 'Не удалось проверить платёж')
    } finally {
      await refreshHistory()
      setBusy(false)
    }
  }

  // Встроенную историю администратора оставляем со всеми служебными действиями.
  if (!embedded && !historyOnly && !userId) {
    const active = items.find(row => row.id === selectedId)
    const current = active || items[0]
    const openTopUp = () => modalsFunc.user?.topupInfo(loggedUser?._id)
    const detail = current && <>
      <h2 className={styles.title}>{current.title}</h2>
      <p className={styles.note}>{formatDate(current.occurredAt)}</p>
      <div className={styles.between}>
        <strong className={styles.amount}>{operationSign(current)}{formatMoney(current.amount)}</strong>
        <span className={styles.chip}>{getStatusInfo(current.status).label}</span>
      </div>
      {(current.details || current.sourceTitle || current.methodTitle) && <dl className={styles.data}>
        {current.details && <div><dt>Назначение</dt><dd>{current.details}</dd></div>}
        {current.sourceTitle && <div><dt>Источник</dt><dd>{current.sourceTitle}</dd></div>}
        {current.methodTitle && <div><dt>Способ оплаты</dt><dd>{current.methodTitle}</dd></div>}
      </dl>}
      <PaymentReceiptControl item={current} userId={userId} canEdit={false} />
      <div className={styles.bar}>
        {current.management?.syncProvider === 'ozon-pay' && <AppButton
          variant="secondary" disabled={busy} onClick={() => syncPayment(current)}>Проверить платёж</AppButton>}
        {current.kind === 'tariff' && <AppButton variant="secondary"
          onClick={() => router.push('/cabinet/tariff-select')}>Тарифы</AppButton>}
        {current.kind === 'referral_bonus' && <AppButton variant="secondary"
          onClick={() => router.push('/cabinet/referrals')}>Приглашения</AppButton>}
        {current.kind === 'topup' && current.status === 'succeeded' && <AppButton variant="secondary" onClick={openTopUp}>Пополнить ещё</AppButton>}
      </div>
    </>
    return <ServiceWorkspace opened={Boolean(active || promo)} paneKey={promo ? 'promo' : current?.id}
      onClose={() => { setSelectedId(null); setPromo(false) }} backLabel="К операциям"
      list={<>
        <div className={styles.between}>
          <div>
            <div className={styles.bar}>Текущий баланс<FieldHelp text={fieldHelp['billing.history']} label="Баланс и платежи" /></div>
            <strong className={styles.amount}>{formatMoney(balance)}</strong>
          </div>
          <AppButton onClick={openTopUp} disabled={!loggedUser?._id}>Пополнить</AppButton>
        </div>
        <div className={styles.menu}>
      <ServiceRow icon="medal" title={plan.trial ? plan.title : owner.tariffId ? 'Тариф «' + plan.title + '»' : 'Выбрать тариф'}
        caption={plan.offer ? plan.term : planCaption || 'Условия и срок подписки'}
            onClick={() => router.push('/cabinet/tariff-select')} />
          <ServiceRow icon="gift" title="Промокод" selected={promo} onClick={() => setPromo(true)} />
        </div>
        <RegistrationOfferSummary plan={plan} context="billing" />
        <div className={styles.between}>
          <h2 className={styles.heading}>Операции</h2>
          <ListFiltersMenu label="Фильтры истории операций" active={category !== 'all'} count={Number(category !== 'all')}
            onReset={() => changeCategory('all')}>
            <ComboBox label="Категория операции" items={CATEGORY_OPTIONS.map(({value, label}) => ({value, name: label}))}
              value={category} onChange={value => changeCategory(value || 'all')} fullWidth noMargin />
          </ListFiltersMenu>
        </div>
        {category !== 'all' && <AppButton variant="secondary" size="sm" onClick={() => changeCategory('all')}>
          {CATEGORY_OPTIONS.find(option => option.value === category)?.label} · Сбросить
        </AppButton>}
        {query.isLoading ? <LoadingSpinner size="sm" text="Загружаем операции…" /> : query.isError ?
          <Notice tone="error" role="alert">
            {query.error?.message || 'Не удалось загрузить историю операций'}
            <AppButton variant="secondary" size="sm" onClick={() => query.refetch()}>Повторить</AppButton>
          </Notice>
        : items.length ? <div className={styles.menu}>{items.map(row => {
          const status = getStatusInfo(row.status)
          const outgoing = row.direction === 'out'
          const icon = ['bonus', 'referral_bonus'].includes(row.kind) ? 'gift' : row.kind === 'tariff' ? 'credit'
            : row.kind === 'refund' ? 'history' : outgoing ? 'cashout' : 'cashin'
          return <ServiceRow icon={icon} key={row.id} title={row.title}
            caption={[formatDate(row.occurredAt), status.tone !== 'succeeded' && status.label].filter(Boolean).join(' · ')}
            value={operationSign(row) + formatMoney(row.amount)}
            tone={status.tone !== 'succeeded' ? 'quiet' : outgoing ? 'alert' : 'ok'}
            selected={!promo && row.id === current?.id} onClick={() => { setSelectedId(row.id); setPromo(false) }} />
      })}</div> : <EmptyState bordered={false} className={styles.menu} title="Операций пока нет" hint={category === 'all'
          ? 'Здесь появятся оплаты тарифов, пополнения и бонусы.' : 'В выбранной категории операций пока нет.'} />}
        {query.hasNextPage && <AppButton variant="secondary" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>
          {query.isFetchingNextPage ? 'Загрузка…' : 'Показать более ранние'}
        </AppButton>}
      </>}>
      {!promo && detail}
      <div hidden={!promo && Boolean(detail)}>
        <PromoCodeRedeem />
      </div>
    </ServiceWorkspace>
  }
  return (
    <div
      className={cn(
        embedded ? 'min-w-0' : 'flex min-h-0 flex-1 flex-col overflow-hidden'
      )}
    >
      <div
        className={cn(
          embedded ? 'pb-2' : 'laptop:p-4 min-h-0 flex-1 overflow-y-auto p-3'
        )}
      >
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-4">
          {!historyOnly && (
            <>
              <h2 className="flex items-center gap-1 font-semibold">
                Баланс и платежи{' '}
                <FieldHelp
                  text={fieldHelp['billing.history']}
                  label="Баланс и платежи"
                />
              </h2>
              <div className="grid gap-3 sm:grid-cols-2">
                <SectionCard className="flex items-center gap-3 p-4">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-(--cabinet-selected) text-(--cabinet-accent)">
                    <FontAwesomeIcon icon={faWallet} className="h-5 w-5" />
                  </div>
                  <div>
                    <div className="text-xs font-medium text-gray-500 uppercase">
                      Текущий баланс
                    </div>
                    <div className="mt-0.5 text-2xl font-semibold text-gray-900 tabular-nums">
                      {formatMoney(balance)}
                    </div>
                  </div>
                </SectionCard>
                <SectionCard className="flex items-center justify-between gap-3 p-4">
                  <div className="min-w-0">
                    <div className="text-xs font-medium text-gray-500 uppercase">
                      Текущий тариф
                    </div>
                    <div className="mt-0.5 truncate text-lg font-semibold text-gray-900">
                {plan.title}
                    </div>
                    <div className="text-xs text-gray-500">
                {planCaption || 'Без установленной даты окончания'}
                    </div>
                  </div>
                  {!userId ? (
                    <AppButton
                      variant="secondary"
                      size="sm"
                      className="shrink-0 rounded-md"
                      onClick={() => router.push('/cabinet/tariff-select')}
                    >
                      Тарифы
                    </AppButton>
                  ) : null}
                </SectionCard>
              </div>

              {canManage ? (
                <div className="flex flex-wrap gap-2">
                  <AppButton
                    disabled={busy || showCharge}
                    onClick={() =>
                      modalsFunc.user?.topup(userId, refreshHistory)
                    }
                  >
                    Пополнить баланс
                  </AppButton>
                  <AppButton
                    variant="secondary"
                    disabled={busy || showCharge}
                    onClick={() => setShowCharge(true)}
                  >
                    Списать с баланса
                  </AppButton>
                  <AppButton
                    variant="secondary"
                    disabled={busy || showCharge}
                    onClick={() =>
                      modalsFunc.user?.tariffChange(userId, refreshHistory)
                    }
                  >
                    Сменить тариф
                  </AppButton>
                </div>
              ) : null}
              {canManage && showCharge ? (
                <ManualBalanceChargeForm
                  userId={userId}
                  balance={balance}
                  onSuccess={handleChargeSuccess}
                  onCancel={() => setShowCharge(false)}
                />
              ) : null}

              {embedded && canManage ? (
                <AppButton
                  variant="secondary"
                  onClick={() => modalsFunc.user?.operationsHistory(userId)}
                >
                  История операций
                </AppButton>
              ) : null}
            </>
          )}

          {(!embedded || historyOnly) && (
            <>
              <SectionCard className="p-3">
                <div className="mb-3">
                  {!historyOnly && (
                    <div className="font-semibold text-gray-900">
                      История операций
                    </div>
                  )}
                  <div className="mt-0.5 text-sm text-gray-500">
                    Оплаты тарифов, пополнения, возвраты и бонусы. Банковское
                    зачисление и списание за тариф отображаются отдельно.
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <DropDown
                    renderInPortal
                    turnOffAutoClose="inside"
                    placement="left"
                    menuPadding={false}
                    menuClassName="filter-menu w-[min(340px,calc(100vw-24px))] flex-col items-stretch p-3"
                    trigger={
                      <FiltersButton
                        active={category !== 'all'}
                        aria-label={
                          category !== 'all'
                            ? 'Фильтры истории операций, есть активные фильтры'
                            : 'Фильтры истории операций'
                        }
                      />
                    }
                  >
                    <div className="flex w-full flex-col gap-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="text-sm font-semibold text-gray-800">
                          Фильтры
                        </div>
                        {category !== 'all' && (
                          <button
                            type="button"
                            className="text-general cursor-pointer text-xs font-semibold hover:underline"
                            onClick={() => setCategory('all')}
                          >
                            Сбросить
                          </button>
                        )}
                      </div>
                      <ComboBox
                        label="Категория операции"
                        items={CATEGORY_OPTIONS.map(({ value, label }) => ({
                          value,
                          name: label,
                        }))}
                        value={category}
                        onChange={(value) => setCategory(value || 'all')}
                        fullWidth
                        noMargin
                      />
                    </div>
                  </DropDown>
                  {category !== 'all' && (
                    <span className="text-sm text-gray-600">
                      {
                        CATEGORY_OPTIONS.find(
                          (option) => option.value === category
                        )?.label
                      }
                    </span>
                  )}
                </div>
              </SectionCard>

              {query.isLoading ? (
                <div className="flex min-h-48 items-center justify-center">
                  <LoadingSpinner size="sm" text="Загружаем операции..." />
                </div>
              ) : query.isError ? (
                <Notice
                  tone="error"
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-3"
                >
                  <span>
                    {query.error?.message ||
                      'Не удалось загрузить историю операций'}
                  </span>
                  <AppButton
                    variant="secondary"
                    size="sm"
                    onClick={() => query.refetch()}
                  >
                    Повторить
                  </AppButton>
                </Notice>
              ) : items.length === 0 ? (
                <EmptyState
                  className="min-h-48"
                  icon={<FontAwesomeIcon icon={faClock} className="h-5 w-5" />}
                  title="Операций пока нет"
                  hint={
                    category === 'all'
                      ? 'Здесь появятся оплаты тарифов, пополнения и бонусы.'
                      : 'В выбранной категории операций пока нет.'
                  }
                />
              ) : (
                <ul className="grid gap-2">
                  {items.map((item) => (
                    <PaymentRow
                      key={item.id}
                      item={item}
                      userId={userId}
                      canManage={canManage}
                      canEditReceipt={
                        loggedUser?.role === 'dev' && Boolean(userId)
                      }
                      busy={busy || showCharge}
                      onDelete={deletePayment}
                      onSync={syncPayment}
                    />
                  ))}
                </ul>
              )}

              {query.hasNextPage ? (
                <div className="flex justify-center pb-2">
                  <AppButton
                    variant="secondary"
                    disabled={query.isFetchingNextPage}
                    onClick={() => query.fetchNextPage()}
                  >
                    {query.isFetchingNextPage
                      ? 'Загрузка...'
                      : 'Показать более ранние'}
                  </AppButton>
                </div>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default BillingHistoryContent
