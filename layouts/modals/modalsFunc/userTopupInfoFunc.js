/* eslint-disable react-hooks/exhaustive-deps */
import Button from '@components/Button'
import FormWrapper from '@components/FormWrapper'
import Input from '@components/Input'
import Notice from '@components/Notice'
import UserName from '@components/UserName'
import { getVisibleWebBillingProviders } from '@helpers/billingProviders.mjs'
import useSnackbar from '@helpers/useSnackbar'
import { useWebBillingConfig } from '@helpers/useWebBillingConfig'
import loggedUserActiveRoleSelector from '@state/selectors/loggedUserActiveRoleSelector'
import userSelector from '@state/selectors/userSelector'
import { useEffect, useRef, useState } from 'react'
import { useAtomValue } from 'jotai'

const userTopupInfoFunc = (userId) => {
  const UserTopupInfoModal = ({ closeModal }) => {
    const user = useAtomValue(userSelector(userId))
    const loggedUserActiveRole = useAtomValue(loggedUserActiveRoleSelector)
    const snackbar = useSnackbar()
    const [amount, setAmount] = useState('')
    const [isSaving, setIsSaving] = useState(false)
    const paymentRequestRef = useRef(null)
    const paymentAttemptKeys = useRef(new Map())
    const configQuery = useWebBillingConfig()
    const billingConfig = configQuery.data

    useEffect(() => {
      if (!user) closeModal()
    }, [user])

    const amountValue = Number(amount)
    const sbpBonusEnabled = billingConfig?.sbpBonusEnabled === true
    const sbpBonus = sbpBonusEnabled && Number.isFinite(amountValue) && amountValue > 0
      ? Math.round(amountValue * Number(billingConfig.sbpBonusRate) * 100) / 100
      : 0
    const visibleBillingProviders = billingConfig
      ? getVisibleWebBillingProviders({
        isDeveloper: loggedUserActiveRole?.dev === true,
        paymentProvider: billingConfig.paymentProvider,
      }).filter(({ id }) => id !== billingConfig.paymentProvider || billingConfig.paymentProviderConfigured)
      : []

    if (!user) return null

    const handleTopup = async (provider) => {
      const value = Number(amount)
      if (!Number.isFinite(value) || value <= 0) {
        snackbar.error('Укажите сумму пополнения')
        return
      }
      if (paymentRequestRef.current) return
      const fingerprint = JSON.stringify([provider, 'balance', value])
      const idempotenceKey = paymentAttemptKeys.current.get(fingerprint) || crypto.randomUUID()
      paymentAttemptKeys.current.set(fingerprint, idempotenceKey)
      paymentRequestRef.current = idempotenceKey
      setIsSaving(true)
      let redirectStarted = false
      try {
        const response = await fetch(`/api/billing/${provider}/create`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            purpose: 'balance',
            amount: value,
            idempotenceKey,
          }),
        })
        const payload = await response.json().catch(() => ({}))
        const confirmationUrl = payload?.data?.confirmationUrl
        if (!response.ok || !payload?.success || !confirmationUrl) {
          if (response.status >= 400 && response.status < 500 && ![408, 409, 429].includes(response.status)) {
            paymentAttemptKeys.current.delete(fingerprint)
          }
          if (response.status === 409 || response.status === 503) void configQuery.refetch()
          snackbar.error(payload?.error || 'Не удалось создать платеж')
          return
        }
        paymentAttemptKeys.current.delete(fingerprint)
        redirectStarted = true
        window.location.href = confirmationUrl
      } catch {
        snackbar.error('Не удалось создать платёж')
      } finally {
        if (!redirectStarted) {
          paymentRequestRef.current = null
          setIsSaving(false)
        }
      }
    }

    return (
      <FormWrapper flex className="flex-col gap-3">
        <UserName user={user} className="text-lg font-bold" />
        <div className="text-sm text-gray-700">
          Деньги зачислятся на баланс после подтверждения оплаты.
        </div>
        {configQuery.isPending ? (
          <Notice tone="info">Загружаем настройки оплаты</Notice>
        ) : !visibleBillingProviders.length ? (
          <Notice tone="warning" role="status">Пополнение пока недоступно</Notice>
        ) : null}
        {sbpBonusEnabled && visibleBillingProviders.length ? (
          <Notice tone="success" className="rounded">
            При оплате через СБП начислим бонус {Number(billingConfig.sbpBonusRate) * 100}% к сумме пополнения.
            {sbpBonus > 0 ? (
              <div className="mt-1 font-semibold">
                К зачислению через СБП:{' '}
                {(amountValue + sbpBonus).toLocaleString('ru-RU')} руб. включая бонус{' '}
                {sbpBonus.toLocaleString('ru-RU')} руб.
              </div>
            ) : null}
          </Notice>
        ) : null}
        <Input
          label="Сумма (руб.)"
          type="number"
          value={amount}
          onChange={setAmount}
          step={100}
        />
        <div className="flex flex-wrap justify-end gap-2">
          {visibleBillingProviders.map((provider) => (
            <Button
              key={provider.id}
              name={provider.paymentButtonLabel}
              className="h-9 px-4 text-sm"
              onClick={() => handleTopup(provider.id)}
              disabled={isSaving}
              loading={isSaving}
            />
          ))}
        </div>
      </FormWrapper>
    )
  }

  return {
    title: 'Пополнение баланса',
    declineButtonName: 'Закрыть',
    closeButtonShow: true,
    Children: UserTopupInfoModal,
  }
}

export default userTopupInfoFunc
