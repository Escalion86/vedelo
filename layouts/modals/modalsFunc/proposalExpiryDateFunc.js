import { useEffect, useState } from 'react'
import SingleDateCalendar from '@components/SingleDateCalendar'
import Notice from '@components/Notice'
import { dateKey } from '@helpers/webPeriodRange.mjs'

const openProposalExpiryDateModal = ({
  modalsFunc,
  title,
  onConfirm,
  onClose,
  mode = 'extend',
  currentValidUntil,
}) => {
  const isEdit = mode === 'edit'
  // Поле срока отправляет YYYY-MM-DD (UTC). Первый день должен быть будущим
  // именно для этого контракта, независимо от часового пояса браузера.
  const next = new Date()
  next.setUTCDate(next.getUTCDate() + 1)
  const minimum = new Date(next.getUTCFullYear(), next.getUTCMonth(), next.getUTCDate(), 12)
  let initial = minimum
  if (isEdit && currentValidUntil) {
    const parsed = new Date(currentValidUntil)
    if (!Number.isNaN(parsed.getTime())) {
      const currentDay = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate(), 12)
      if (currentDay >= minimum) initial = currentDay
    }
  }
  const fallbackError = isEdit
    ? 'Не удалось изменить срок. Попробуйте ещё раз.'
    : 'Не удалось продлить срок. Попробуйте ещё раз.'

  const ExpiryDateModal = ({ setOnConfirmFunc, closeModal }) => {
    const [selected, setSelected] = useState(initial)
    const [error, setError] = useState('')
    useEffect(() => {
      setOnConfirmFunc(async () => {
        setError('')
        const validUntil = dateKey(selected)
        if (new Date(validUntil).getTime() <= Date.now()) {
          setError('Выберите будущую дату.')
          return
        }
        try {
          await onConfirm(validUntil)
          closeModal()
        } catch (error) {
          setError(error.message || fallbackError)
        }
      })
    }, [selected, setOnConfirmFunc, closeModal])

    return (
      <div className="mx-auto w-full max-w-sm">
        <p className="card-title mb-3 break-words text-sm">{title}</p>
        <SingleDateCalendar
          value={selected}
          onChange={setSelected}
          minDate={minimum}
          label="Новый срок действия КП"
          autoFocus
        />
        <p className="card-muted mt-3 text-sm" role="status">
          Действует до: {selected.toLocaleDateString('ru-RU')}
        </p>
        {error ? (
          <Notice tone="error" role="alert" className="mt-2">{error}</Notice>
        ) : null}
      </div>
    )
  }

  modalsFunc.add({
    title: isEdit ? 'Изменить срок КП' : 'Продлить срок КП',
    confirmButtonName: isEdit ? 'Сохранить' : 'Продлить',
    confirmButtonPendingName: isEdit ? 'Сохраняем…' : 'Продлеваем…',
    closeButtonName: 'Отмена',
    declineButtonBgClassName: 'bg-transparent',
    onClose,
    Children: ExpiryDateModal,
  })
}

export default openProposalExpiryDateModal
