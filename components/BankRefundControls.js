'use client'

import { useRef, useState } from 'react'
import { useAtomValue } from 'jotai'
import AppButton from '@components/AppButton'
import CabinetIcon from '@components/CabinetIcon'
import styles from './PaymentPanels.module.css'
import Notice from '@components/Notice'
import { formatMoney } from '@helpers/formatMoney'
import useSnackbar from '@helpers/useSnackbar'
import modalsFuncAtom from '@state/atoms/modalsFuncAtom'

const refundStatuses = {
  pending: { label: 'Возврат ожидает подтверждения банка', tone: 'info' },
  succeeded: { label: 'Деньги возвращены', tone: 'success' },
  failed: { label: 'Возврат не выполнен', tone: 'error' },
  reconciliation_required: { label: 'Возврат требует сверки', tone: 'warning' },
}

export default function BankRefundControls({
  paymentId,
  amount,
  providerName,
  status,
  canRefund,
  adjustmentRequired = false,
  platformPayment = false,
  disabled = false,
  onAction,
}) {
  const modals = useAtomValue(modalsFuncAtom)
  const snackbar = useSnackbar()
  const requestLock = useRef(false)
  const [working, setWorking] = useState('')
  const canStart = canRefund && Number.isFinite(Number(amount)) && Number(amount) > 0 && (!status || status === 'failed')
  const canSync = status === 'pending' || status === 'reconciliation_required'
  const statusInfo = refundStatuses[status]
  if (!canStart && !canSync && !statusInfo && !adjustmentRequired) return null

  const formattedAmount = formatMoney(amount)
  const run = async (action) => {
    if (requestLock.current || disabled) return
    requestLock.current = true
    setWorking(action)
    try {
      await onAction(action)
    } catch (error) {
      const message = error.payload?.message || error.payload?.error?.message || error.payload?.error
      snackbar.error(typeof message === 'string' && message ? message : 'Не удалось получить подтверждение банка. Проверьте статус возврата')
    } finally {
      requestLock.current = false
      setWorking('')
    }
  }
  const confirmRefund = () => {
    if (requestLock.current || disabled) return
    const bank = providerName || 'Банк'
    const balanceNote = platformPayment
      ? ' Если потребуется поправить баланс или тариф, это будет отмечено в операции.'
      : ''
    modals.add({
      uid: `bank-refund:${platformPayment ? 'platform' : 'order'}:${paymentId}`,
      title: 'Вернуть платёж?',
      text: `${bank} вернёт ${formattedAmount} тем же способом, которым клиент платил.${balanceNote}`,
      confirmButtonName: `Вернуть ${formattedAmount}`,
      confirmButtonPendingName: 'Оформляем возврат…',
      confirmButtonVariant: 'danger',
      declineButtonName: 'Отмена',
      declineButtonBgClassName: 'bg-general',
      waitForConfirm: true,
      onConfirm: () => run('start'),
    })
  }

  return (
    <div className={styles.refund}>
      {statusInfo ? (
        <Notice tone={statusInfo.tone} role="status" className="text-sm">
          {statusInfo.label}{Number(amount) > 0 ? ` · ${formattedAmount}` : ''}
        </Notice>
      ) : null}
      {adjustmentRequired ? (
        <Notice tone="warning" role="status" className="text-sm">
          {platformPayment ? 'Проверьте баланс и тариф после возврата.' : 'Сверьте операции в разделе «Финансы».'}
        </Notice>
      ) : null}
      {canSync ? (
        <AppButton size="sm" variant="secondary" className="min-h-10" disabled={Boolean(working) || disabled}
          aria-busy={working === 'sync'} onClick={() => run('sync')}>
          <CabinetIcon name="sync" size={16} />{working === 'sync' ? 'Проверяем возврат…' : 'Проверить возврат'}
        </AppButton>
      ) : canStart ? (
        <AppButton size="sm" variant="secondary" className={styles.returnMoney} disabled={Boolean(working) || disabled}
          aria-busy={working === 'start'} onClick={confirmRefund}>
          <CabinetIcon name="history" size={16} />{working === 'start' ? 'Оформляем возврат…' : status === 'failed' ? 'Повторить возврат' : 'Вернуть платёж'}
        </AppButton>
      ) : null}
    </div>
  )
}
