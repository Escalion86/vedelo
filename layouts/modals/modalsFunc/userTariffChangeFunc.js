import PersonalTariffSettings from '@components/PersonalTariffSettings'
import TariffGift from '@components/TariffGift'
import TariffTrial from '@components/TariffTrial'
import FormWrapper from '@components/FormWrapper'
import ComboBox from '@components/ComboBox'
import AppButton from '@components/AppButton'
import Notice from '@components/Notice'
import tariffsAtom from '@state/atoms/tariffsAtom'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import userSelector from '@state/selectors/userSelector'
import userEditSelector from '@state/selectors/userEditSelector'
import { modalsFuncAtom } from '@state/atoms'
import { useAtomValue, useSetAtom } from 'jotai'
import { useEffect, useMemo, useState } from 'react'
import useSnackbar from '@helpers/useSnackbar'
import usePersonalTariffs from '@helpers/usePersonalTariffs'
import { hasMonthlyTariff } from '@helpers/tariffMonths.mjs'
import getPersonFullName from '@helpers/getPersonFullName'

const userTariffChangeFunc = (userId, onSuccess) => {
  const UserTariffChangeModal = ({ closeModal }) => {
    const initialTariffs = useAtomValue(tariffsAtom)
    const loggedUser = useAtomValue(loggedUserAtom)
    const user = useAtomValue(userSelector(userId))
    const setUser = useSetAtom(userEditSelector)
    const modalsFunc = useAtomValue(modalsFuncAtom)
    const snackbar = useSnackbar()

    const [tariffId, setTariffId] = useState(user?.tariffId ?? null)
    const [error, setError] = useState('')
    const [isSaving, setIsSaving] = useState(false)

    useEffect(() => {
      setTariffId(user?.tariffId ?? null)
    }, [user?.tariffId])

    const formatPrice = (price) =>
      Number(price ?? 0) > 0
        ? `${Number(price ?? 0).toLocaleString('ru-RU')} руб.`
        : 'Бесплатно'

    const preferences = usePersonalTariffs(userId)
    const canAdjustTrial = loggedUser?.role === 'dev' && !loggedUser.archive &&
      !loggedUser.impersonation?.active && Boolean(preferences.data?.registrationTrial)
    const tariffs = preferences.data?.tariffs ?? initialTariffs

    const options = useMemo(
      () =>
        tariffs.filter((tariff) => hasMonthlyTariff(tariff) || String(tariff._id) === String(user?.tariffId)).map((tariff) => ({
          name: `${
            tariff?.hidden
              ? `${tariff.title || 'Тариф'} (скрытый)`
              : tariff.title || 'Тариф'
          } (${formatPrice(tariff?.price)})`,
          value: tariff._id,
        })),
      [tariffs, user?.tariffId]
    )

    const currentTariff = useMemo(
      () =>
        tariffs.find(
          (tariff) => String(tariff?._id) === String(user?.tariffId)
        ),
      [tariffs, user?.tariffId]
    )

    const selectedTariff = useMemo(
      () => tariffs.find((tariff) => String(tariff?._id) === String(tariffId)),
      [tariffs, tariffId]
    )

    const submitChange = async (skipCompensation = false) => {
      if (!user?._id || !selectedTariff || !hasMonthlyTariff(selectedTariff)) return
      setError('')
      setIsSaving(true)
      try {
        const res = await fetch(`/api/users/${user._id}`, {
          method: 'PUT',
          headers: {
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            _id: user._id,
            tariffId,
            skipCompensation,
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          setError(data?.error || 'Не удалось сменить тариф')
          return
        }
        if (data?.data?._id) {
          setUser(data.data)
          snackbar.success('Тариф обновлен')
          onSuccess?.()
        }
        closeModal()
      } catch (err) {
        setError('Не удалось сменить тариф')
      } finally {
        setIsSaving(false)
      }
    }

    const handleSave = async () => {
      if (!user?._id) return
      const currentPrice = Number(currentTariff?.price ?? 0)
      const nextPrice = Number(selectedTariff?.price ?? 0)
      const isDowngrade =
        Number.isFinite(currentPrice) &&
        Number.isFinite(nextPrice) &&
        nextPrice < currentPrice

      if (isDowngrade) {
        const compensationAmount = preferences.data?.tariffs
          ?.find((item) => String(item._id) === String(tariffId))?.quotes?.[1]?.creditAmount
        modalsFunc.add({
          title: 'Смена тарифа',
          text: `Компенсировать неиспользованный срок текущего тарифа${
            compensationAmount > 0
              ? ` (${compensationAmount.toLocaleString('ru-RU')} руб.)`
              : ''
          }?`,
          confirmButtonName: 'Компенсировать',
          confirmButtonName2: 'Без компенсации',
          onConfirm: () => submitChange(false),
          onConfirm2: () => submitChange(true),
          showDecline: true,
        })
        return
      }

      await submitChange(false)
    }

    if (!user) return null

    return (
      <FormWrapper className="flex flex-col gap-3">
        <div className="w-full text-center">
          Пользователь {getPersonFullName(user, { fallback: '-' })}
        </div>
        <div className="text-sm text-gray-600">
          Текущий баланс пользователя:{' '}
          {Number(user.balance ?? 0).toLocaleString('ru-RU')} руб.
        </div>
        {canAdjustTrial && (
          <>
            <TariffTrial user={user} preferences={preferences} disabled={isSaving} onSuccess={onSuccess} />
            <div className="border-t border-[var(--surface-card-border)] pt-3">
              <h3 className="font-semibold">Обычное подключение тарифа</h3>
              <p className="text-sm">Это не смена пробного тарифа: подключение заменит пробный период и может списать деньги с баланса.</p>
            </div>
          </>
        )}
        <ComboBox
          label="Тариф"
          items={options}
          placeholder="Не выбран"
          activePlaceholder
          disabled={isSaving || preferences.busy}
          value={tariffId ?? ''}
          onChange={(value) => setTariffId(value || null)}
          fullWidth
        />
        {tariffs.some((tariff) => !hasMonthlyTariff(tariff)) && (
          <p className="text-sm">
            Вручную можно назначить только тарифы с оплатой за месяц.
            Тарифы с предоплатой за полный срок пользователь подключает сам.
            Для скрытого тарифа разрешите доступ ниже.
          </p>
        )}
        {error && (
          <Notice tone="error" role="alert" className="rounded-md">
            {error}
          </Notice>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <AppButton
            variant="secondary"
            disabled={isSaving || preferences.busy}
            onClick={() => modalsFunc.user?.topup(user?._id)}
          >
            Пополнить баланс
          </AppButton>
          <AppButton
            onClick={handleSave}
            disabled={
              isSaving ||
              preferences.busy ||
              !tariffId ||
              !selectedTariff ||
              !hasMonthlyTariff(selectedTariff) ||
              String(user?.tariffId ?? '') === String(tariffId ?? '')
            }
            aria-busy={isSaving}
          >
            {isSaving ? 'Сохранение…' : 'Сохранить'}
          </AppButton>
        </div>
        {preferences.data?.canGiftTariff === true && (
          <TariffGift
            user={user}
            preferences={preferences}
            disabled={isSaving || tariffId !== preferences.data.tariffId}
            onSuccess={onSuccess}
          />
        )}
        <PersonalTariffSettings preferences={preferences} />
      </FormWrapper>
    )
  }

  return {
    title: 'Смена тарифа',
    closeButtonShow: true,
    declineButtonName: 'Закрыть',
    Children: UserTariffChangeModal,
  }
}

export default userTariffChangeFunc
