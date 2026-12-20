'use client'

import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import AppButton from '@components/AppButton'
import CabinetIcon from '@components/CabinetIcon'
import styles from './PaymentPanels.module.css'
import BankRefundControls from '@components/BankRefundControls'
import Input from '@components/Input'
import Notice from '@components/Notice'
import { apiJson } from '@helpers/apiClient'
import copyToClipboard from '@helpers/copyToClipboard'
import { formatMoney } from '@helpers/formatMoney'
import useSnackbar from '@helpers/useSnackbar'

const paymentStatuses = {
  pending: 'Ожидает оплаты',
  paid: 'Оплачено',
  expired: 'Срок ссылки истёк',
  canceled: 'Отменено',
  refunded: 'Возврат',
  review: 'Требуется сверка',
  test_paid: 'Тестовая оплата прошла',
  creation_failed: 'Ссылка не создана',
}
const dateFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'medium',
  timeStyle: 'short',
})

const EventOzonPayments = ({
  eventId,
  tenantId,
  canCreate,
  defaultAmount,
  defaultEmail,
  defaultServiceName,
}) => {
  const snackbar = useSnackbar()
  const queryClient = useQueryClient()
  const endpoint = `/api/events/${encodeURIComponent(eventId)}/ozon-pay`
  const paymentQuery = useQuery({
    queryKey: ['ozon-pay', 'event', tenantId, eventId],
    queryFn: ({ signal }) => apiJson(endpoint, { signal, cache: 'no-store' }),
    enabled: Boolean(tenantId && eventId),
    refetchInterval: (query) => query.state.data?.payments?.some(
      ({ status, refundStatus }) => status === 'pending' || refundStatus === 'pending'
    ) ? 15_000 : false,
    retry: false,
  })
  const busy = useRef(false)
  const attempts = useRef(new Map())
  const [working, setWorking] = useState('')
  const [showForm, setShowForm] = useState(false)
  const [draft, setDraft] = useState({})
  const [formError, setFormError] = useState('')
  const { enabled, payments = [] } = paymentQuery.data ?? {}
  const registeredPayments = payments
    .flatMap(({ transactionId, refundTransactionId }) => [transactionId, refundTransactionId])
    .filter(Boolean)
    .sort()
    .join(',')

  useEffect(() => {
    if (!registeredPayments) return
    for (const key of ['transactions', 'statistics', 'clientRelations']) {
      void queryClient.invalidateQueries({ queryKey: [key] })
    }
  }, [queryClient, registeredPayments])

  if (!enabled && payments.length === 0 && !paymentQuery.isError) return null
  if (paymentQuery.error?.status === 403 || paymentQuery.error?.status === 404) return null

  const amount = draft.amount ?? defaultAmount ?? ''
  const serviceName = draft.serviceName ?? defaultServiceName ?? ''
  const receiptEmail = draft.receiptEmail ?? defaultEmail ?? ''
  const validAmount = Number.isFinite(Number(amount)) && Number(amount) > 0
  const validEmail = receiptEmail.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(receiptEmail.trim())
  const validServiceName = Boolean(serviceName.trim()) && serviceName.trim().length <= 128
  const edit = (name, value) => {
    setDraft((current) => ({ ...current, [name]: value }))
    setFormError('')
  }

  const applyPayment = async (result) => {
    const updated = result?.payment
    if (!updated?.id) throw new Error('Invalid payment response')
    const queryKey = ['ozon-pay', 'event', tenantId, eventId]
    await queryClient.cancelQueries({ queryKey })
    queryClient.setQueryData(queryKey, (previous) => {
      if (!previous) return previous
      const current = previous.payments ?? []
      const exists = current.some(({ id }) => id === updated.id)
      return {
        ...previous,
        payments: exists
          ? current.map((payment) => payment.id === updated.id ? updated : payment)
          : [updated, ...current],
      }
    })
  }

  const create = async (event) => {
    event.preventDefault()
    if (busy.current || !enabled || !canCreate || !validAmount || !validServiceName || !validEmail) return
    busy.current = true
    setWorking('create')
    setFormError('')
    const payload = {
      amount: Number(amount),
      serviceName: serviceName.trim(),
      receiptEmail: receiptEmail.trim(),
    }
    const fingerprint = JSON.stringify(payload)
    try {
      let requestId = attempts.current.get(fingerprint)
      if (!requestId) {
        requestId = crypto.randomUUID()
        attempts.current.set(fingerprint, requestId)
      }
      const result = await apiJson(endpoint, {
        method: 'POST',
        body: JSON.stringify({ ...payload, requestId }),
      })
      await applyPayment(result)
      attempts.current.delete(fingerprint)
      setDraft({})
      setShowForm(false)
      if (result.payment.payUrl) snackbar.success('Ссылка на оплату создана')
      else snackbar.info(paymentStatuses[result.payment.status] || 'Ссылка на оплату пока недоступна')
    } catch (error) {
      if (error.status === 422) attempts.current.delete(fingerprint)
      setFormError(error.payload?.message || 'Не удалось создать ссылку. Повторите попытку')
      void paymentQuery.refetch()
    } finally {
      busy.current = false
      setWorking('')
    }
  }

  const reconcile = async (id, resume) => {
    if (busy.current) return
    busy.current = true
    setWorking(id)
    try {
      const result = await apiJson(`${endpoint}/${encodeURIComponent(id)}`, {
        method: 'POST',
        ...(resume ? { body: JSON.stringify({ action: 'resume' }) } : {}),
      })
      await applyPayment(result)
      if (resume && result.payment.payUrl) snackbar.success('Ссылка на оплату создана')
      else snackbar.info(paymentStatuses[result.payment.status] || 'Статус оплаты обновлён')
    } catch (error) {
      snackbar.error(error.payload?.message || (resume ? 'Не удалось создать ссылку' : 'Не удалось проверить оплату'))
    } finally {
      busy.current = false
      setWorking('')
    }
  }

  const handleRefund = async (id, action) => {
    if (busy.current) return
    busy.current = true
    setWorking(id)
    try {
      const path = `${endpoint}/${encodeURIComponent(id)}${action === 'start' ? '/refund' : ''}`
      await applyPayment(await apiJson(path, { method: 'POST' }))
    } catch (error) {
      void paymentQuery.refetch()
      throw error
    } finally {
      busy.current = false
      setWorking('')
    }
  }

  const copy = async (payUrl) => {
    try {
      await copyToClipboard(payUrl)
      snackbar.info('Ссылка на оплату скопирована')
    } catch {
      snackbar.error('Не удалось скопировать ссылку')
    }
  }

  return (
    <div className={styles.stack}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className={styles.heading}><CabinetIcon name="credit" size={18} />Оплата через Ozon Банк</h4>
        {enabled && canCreate && !showForm ? (
          <AppButton size="sm" variant="secondary" disabled={Boolean(working)} onClick={() => setShowForm(true)}>
            <CabinetIcon name="link" size={16} />Создать ссылку на оплату
          </AppButton>
        ) : null}
      </div>

      {paymentQuery.isError ? (
        <Notice tone="error" role="alert" className="space-y-2">
          <p>Не удалось загрузить оплаты Ozon Банка</p>
          <AppButton
            size="sm"
            variant="secondary"
            disabled={paymentQuery.isFetching || Boolean(working)}
            onClick={() => paymentQuery.refetch()}
          >
            Повторить загрузку
          </AppButton>
        </Notice>
      ) : null}

      {showForm && enabled && canCreate ? (
        <form className={`${styles.form} space-y-3`} onSubmit={create} aria-busy={working === 'create' || undefined}>
          <Notice tone="info">
            Создайте ссылку на оплату оказанной услуги. Если подключены «Онлайн-чеки», банк отправит чек на указанную почту. Для НПД оформите и передайте клиенту чек через «Мой налог», если это не сделано автоматически.
          </Notice>
          <div className="grid min-w-0 grid-cols-1 gap-3 tablet:grid-cols-2">
            <Input
              label="Сумма оплаты"
              className={styles.amount}
              ariaLabel="Сумма оплаты"
              type="number"
              decimalScale={2}
              min={0.01}
              postfix="₽"
              value={amount}
              onChange={(value) => edit('amount', value)}
              disabled={Boolean(working)}
              required
              fullWidth
              noMargin
            />
            <Input
              label="Email для чека"
              ariaLabel="Email для чека"
              type="email"
              value={receiptEmail}
              maxLength={254}
              onChange={(value) => edit('receiptEmail', value)}
              disabled={Boolean(working)}
              required
              fullWidth
              noMargin
            />
          </div>
          <Input
            label="Название оказанной услуги в чеке"
            ariaLabel="Название оказанной услуги в чеке"
            value={serviceName}
            maxLength={128}
            onChange={(value) => edit('serviceName', value)}
            disabled={Boolean(working)}
            required
            fullWidth
            noMargin
          />
          {formError ? <Notice tone="error" role="alert">{formError}</Notice> : null}
          <div className="flex flex-wrap gap-2">
            <AppButton type="submit" disabled={Boolean(working) || !validAmount || !validEmail || !validServiceName}>
              {working === 'create' ? 'Создаём ссылку…' : 'Создать ссылку'}
            </AppButton>
            <AppButton
              variant="secondary"
              disabled={Boolean(working)}
              onClick={() => {
                setDraft({})
                setFormError('')
                setShowForm(false)
              }}
            >
              Отмена
            </AppButton>
          </div>
        </form>
      ) : null}

      {payments.length ? (
        <ul className={styles.list}>
          {payments.map(({ id, amount, serviceName, receiptEmail, status, payUrl, isTest, createdAt, canRefund, refundStatus, refundAdjustmentRequired }) => {
            const canResume = status === 'pending' && !payUrl && enabled && canCreate
            const canReconcile = refundStatus !== 'pending' && ['pending', 'review', 'paid'].includes(status)
            const displayedRefundStatus = status === 'refunded' && refundStatus === 'succeeded' ? null : refundStatus
            const actionLabel = canResume ? 'Продолжить создание' : 'Проверить оплату'
            const busyLabel = canResume ? 'Создаём ссылку…' : 'Проверяем…'
            return (
              <li className={styles.bank} key={id}>
                <div className="min-w-0 space-y-0.5">
                  <p className={styles.status} data-status={status}>
                    <b>{formatMoney(amount)}</b> · {paymentStatuses[status] || 'Статус уточняется'}
                  </p>
                  <p className="break-words text-sm">{serviceName}</p>
                  <p className={styles.caption}>
                    {[receiptEmail, createdAt ? dateFormat.format(new Date(createdAt)) : '', isTest ? 'Тестовый платёж' : '']
                      .filter(Boolean).join(' · ')}
                  </p>
                </div>
                {canReconcile || canRefund || displayedRefundStatus || refundAdjustmentRequired ? (
                  <div className={styles.actions}>
                    {status === 'pending' && payUrl?.startsWith('https://') ? (
                      <AppButton size="sm" variant="secondary" onClick={() => copy(payUrl)}>
                        <CabinetIcon name="copy" size={16} />Скопировать ссылку
                      </AppButton>
                    ) : null}
                    {canReconcile ? (
                      <AppButton size="sm" variant="ghost" disabled={Boolean(working)}
                        aria-busy={working === id || undefined} onClick={() => reconcile(id, canResume)}>
                        {working === id ? busyLabel : actionLabel}
                      </AppButton>
                    ) : null}
                    <BankRefundControls
                      paymentId={id}
                      amount={amount}
                      providerName="Ozon Банк"
                      status={displayedRefundStatus}
                      canRefund={canRefund}
                      adjustmentRequired={refundAdjustmentRequired}
                      disabled={Boolean(working)}
                      onAction={(action) => handleRefund(id, action)}
                    />
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </div>
  )
}

export default EventOzonPayments
