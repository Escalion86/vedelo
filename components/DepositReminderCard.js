import { useRef, useState } from 'react'
import Icon from '@components/CabinetIcon'
import styles from '@layouts/modals/modalsFunc/AdditionalEvent.module.css'
import QuickActionButtons from '@components/QuickActionButtons'
import Notice from '@components/Notice'
import formatDateTime from '@helpers/formatDateTime'
import {
  getEventAddressLine,
  getPostponeActionsForSegment,
} from '@helpers/upcomingEventsOverview'

const DepositReminderCard = ({
  event,
  segment,
  onOpen,
  onReceive,
  onPostpone,
}) => {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)
  const address = getEventAddressLine(event)
  const postpone = async (offset) => {
    if (busy.current) return
    busy.current = true
    setSaving(true)
    setError('')
    try {
      await onPostpone(offset)
    } catch {
      setError('Не удалось перенести ожидание задатка')
    } finally {
      busy.current = false
      setSaving(false)
    }
  }
  return (
    <div className={styles.deposit + ' additional-event-list-card'} data-segment={segment}>
      <button
        type="button"
        className={styles.record}
        onClick={onOpen}
      >
        <span className={styles.line}>
          <strong>{segment === 'overdue' ? 'Просрочен задаток' : 'Жду задаток'}</strong>
          <Icon name="next" size={16} />
        </span>
        <span className={styles.when}>
          <Icon name="clock" size={15} />{formatDateTime(event.depositDueAt) || 'Без срока'}
        </span>
        <span className={styles.label}>
          {event.eventType}
          {event.eventDate
            ? ` • начало ${formatDateTime(event.eventDate, true, false, true, false)}`
            : ''}
        </span>
        {address ? <span className={styles.label}>{address}</span> : null}
        {Number(event.depositExpectedAmount) > 0 ? (
          <span className={styles.badge}>
            Ожидается:{' '}
            {Number(event.depositExpectedAmount).toLocaleString('ru-RU')} ₽
          </span>
        ) : null}
      </button>
      <QuickActionButtons
        wrapperClassName={styles.depositActions}
        actions={[
          {
            key: 'receive',
            label: 'Задаток получен',
            variant: 'primary',
            className: 'min-h-10 w-full tablet:w-auto',
            onClick: onReceive,
            disabled: saving,
          },
          ...getPostponeActionsForSegment(segment).map((action) => ({
            ...action,
            variant: 'secondary',
            className: 'min-h-10 w-full tablet:w-auto',
            disabled: saving,
            onClick: () => postpone(action.targetDayOffset),
          })),
        ]}
      />
      {error ? (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      ) : null}
    </div>
  )
}

export default DepositReminderCard
