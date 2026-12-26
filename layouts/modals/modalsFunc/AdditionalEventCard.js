import { useRef, useState } from 'react'
import DropDown from '@components/DropDown'
import SwipeableCard from '@components/SwipeableCard'
import Icon from '@components/CabinetIcon'
import menu from '@components/CardButtons.module.css'
import formatDateTime from '@helpers/formatDateTime'
import { formatEventDateRange } from '@helpers/formatEventDateRange.mjs'
import {
  linkedEventTiming,
  isAdditionalEventEvent,
  isAdditionalEventOverdue,
} from '@helpers/additionalEvents'
import { useEventClock } from '@helpers/useEventClock'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import styles from './AdditionalEvent.module.css'

function TaskMenu({ onOpenEvent, onEdit, onDelete, index }) {
  const terms = useWorkItemTerminology()
  const trigger = useRef(null)
  const options = useRef(null)
  const focus = (last = false) => requestAnimationFrame(() => {
    const buttons = options.current?.querySelectorAll('button')
    buttons?.[last ? buttons.length - 1 : 0]?.focus()
  })
  const navigate = e => {
    if (e.key === 'Escape') {
      e.stopPropagation()
      trigger.current.click()
      trigger.current.focus()
      return
    }
    const items = [...options.current.querySelectorAll('button')]
    const i = items.indexOf(e.target)
    const next = { ArrowUp: i - 1, ArrowDown: i + 1, Home: 0, End: items.length - 1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    items[(next + items.length) % items.length].focus()
  }
  return <div onClick={e => e.stopPropagation()}>
    <DropDown placement="right" renderInPortal menuPadding={false} menuClassName={menu.menu}
      trigger={open => <button ref={trigger} type="button" className={menu.trigger}
        aria-label="Открыть меню задачи" aria-haspopup="menu" aria-expanded={open}
        onClick={e => { if (!open && e.detail === 0) focus() }}
        onKeyDown={e => {
          if (!['ArrowDown','ArrowUp'].includes(e.key)) return
          e.preventDefault()
          if (!open) e.currentTarget.click()
          focus(e.key === 'ArrowUp')
        }}>
        <Icon name="dots" size={20} />
      </button>}>
      <div ref={options} onKeyDown={navigate}>
        {[
          ['work', 'Посмотреть ' + terms.accusative, onOpenEvent],
          ['edit', 'Редактировать', () => onEdit?.(index)],
          ['trash', 'Удалить', () => onDelete?.(index)],
        ].map(([icon, text, action]) =>
          <button key={icon} type="button" role="menuitem" className={menu.option}
            data-tone={icon === 'trash' ? 'danger' : undefined} onClick={() => action?.()}>
            <Icon name={icon} size={19} className={menu.icon} />{text}
          </button>
        )}
      </div>
    </DropDown>
  </div>
}

const AdditionalEventCard = ({
  item,
  index,
  onOpen,
  onOpenEvent,
  onToggleDone,
  onEdit,
  onDelete,
  children,
}) => {
  const [isToggleSaving, setIsToggleSaving] = useState(false)
  const isClickable = typeof onOpen === 'function'
  const isEvent = isAdditionalEventEvent(item)
  const done = !isEvent && Boolean(item?.done)
  const now = useEventClock(!done, item)
  const { linkedPhase, linkedLabel } = linkedEventTiming(item, now)
  const late = !isEvent && isAdditionalEventOverdue(item, now)
  const title = item?.title || (isEvent ? `Событие #${index + 1}` : `Задача #${index + 1}`)
  const displayDate =
    item?.displayDate ?? (done ? item?.doneAt : item?.date)
  const displayDateLabel =
    linkedLabel || item?.displayDateLabel || (done ? 'Выполнено' : '')
  const displayWhen =
    isEvent && item?.dateEnd
      ? formatEventDateRange(displayDate, item.dateEnd)
      : formatDateTime(displayDate)
  const typeLabel = isEvent ? 'Событие' : 'Задача'

  const handleToggleDoneClick = async () => {
    if (isToggleSaving) return
    setIsToggleSaving(true)
    try {
      await onToggleDone?.(index)
    } finally {
      setIsToggleSaving(false)
    }
  }

  const toggleLabel = done ? 'Отметить как не выполнено' : 'Отметить как выполнено'
  return (
    <SwipeableCard
      onSwipeLeft={onEdit ? () => onEdit(index) : null}
      onSwipeRight={onDelete ? () => onDelete(index) : null}
      className={styles.swipe}
    >
      <div role={isClickable ? 'group' : undefined}
        className={styles.card + ' additional-event-list-card'}
        data-kind={isEvent ? 'event' : 'task'}
        data-state={linkedPhase || (done ? 'done' : late ? 'late' : 'open')}
        onClick={onOpen}>
        <div className={styles.copy}>
          {isClickable ? (
            <button type="button" data-card-open className={styles.openTask}>
              <strong>{title}</strong>
            </button>
          ) : <strong>{title}</strong>}
          <div className={styles.when}>
            <Icon name={done ? 'check' : isEvent ? 'date' : 'clock'} size={15} />
            <span>
              <b className={styles.kind}>{typeLabel}</b>
              {' · '}
              {displayDateLabel && displayDateLabel + ' · '}
              {displayWhen || 'Без даты'}
            </span>
          </div>
          {item?.description && <p>{item.description}</p>}
          {children && <div className="mt-1">{children}</div>}
        </div>
        {!isEvent && (
          <button type="button" disabled={isToggleSaving} aria-busy={isToggleSaving}
            className={styles.toggle} aria-pressed={done}
            onClick={e => { e.stopPropagation(); handleToggleDoneClick() }}
            title={isToggleSaving ? 'Сохраняем' : toggleLabel}
            aria-label={isToggleSaving ? 'Сохраняем изменение' : toggleLabel}>
            <span>{isToggleSaving ? <Icon name="sync" size={15} /> :
              done && <Icon name="check" size={15} />}</span>
          </button>
        )}
        <TaskMenu {...{onOpenEvent,onEdit,onDelete,index}} />
      </div>
    </SwipeableCard>
  )
}

export const AdditionalEventCardSkeleton = () => (
  <div className={styles.card + ' additional-event-list-card'} data-state="pending" aria-busy="true">
    <div className={styles.skeletonDot} />
    <div className={styles.skeletonLines} />
    <span className="sr-only">Сохраняем задачу</span>
  </div>
)

export default AdditionalEventCard
