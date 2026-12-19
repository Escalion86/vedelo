'use client'

import {
  faArrowsRotate,
  faPencilAlt,
  faTrashAlt,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { motion, useDragControls } from 'framer-motion'
import PropTypes from 'prop-types'
import { useEffect, useRef } from 'react'

const SWIPE_LIMIT = 104
const SWIPE_TRIGGER_DISTANCE = 64
const SWIPE_START = 10
const AXIS_RATIO = 1.65
const INTERACTIVE =
  'button, a, input, select, textarea, [role="button"], [data-prevent-parent-click]'

const SwipeableCard = ({
  children,
  onSwipeLeft,
  onSwipeRight,
  rightAction,
  className,
}) => {
  const suppressClick = useRef(false)
  const controls = useDragControls()
  const direction = useRef(null)
  const pending = useRef(null)
  const swipeEnabled = Boolean(onSwipeLeft || onSwipeRight)
  const canEdit = Boolean(onSwipeLeft)
  const canAct = Boolean(onSwipeRight)

  useEffect(() => {
    const cancel = () => {
      direction.current = 0
      clearTimeout(pending.current)
    }
    window.addEventListener('blur', cancel)
    document.addEventListener('visibilitychange', cancel)
    return () => {
      cancel()
      window.removeEventListener('blur', cancel)
      document.removeEventListener('visibilitychange', cancel)
    }
  }, [canEdit, canAct, rightAction])

  const handlePointerDownCapture = (event) => {
    suppressClick.current = false
    direction.current = null
    const control = event.target.closest(INTERACTIVE)
    // У заголовка и фона карточки общий жест. Меню и кнопки связи работают отдельно.
    if (
      control &&
      control !== event.currentTarget.firstElementChild &&
      !control.hasAttribute('data-card-open')
    ) return
    controls.start(event)
  }

  const trackDirection = (_, { offset: { x, y } }) => {
    if (
      direction.current !== null ||
      Math.max(Math.abs(x), Math.abs(y)) < SWIPE_START
    )
      return
    direction.current =
      Math.abs(x) > Math.abs(y) * AXIS_RATIO ? Math.sign(x) : 0
  }

  const handleDragEnd = (event, info) => {
    // Framer Motion вызывает onDragEnd и при системной отмене с последним смещением.
    if (event.type !== 'pointerup') return
    trackDirection(event, info)
    const { x, y } = info.offset
    if (
      direction.current !== Math.sign(x) ||
      Math.abs(x) < SWIPE_TRIGGER_DISTANCE ||
      Math.abs(x) <= Math.abs(y) * AXIS_RATIO
    )
      return
    const action = x < 0 ? onSwipeLeft : onSwipeRight
    if (action) pending.current = setTimeout(action, 0)
  }

  const handleClickCapture = (event) => {
    if (!suppressClick.current) return
    suppressClick.current = false
    event.preventDefault()
    event.stopPropagation()
    event.nativeEvent?.stopImmediatePropagation?.()
  }

  if (!swipeEnabled) return children

  return (
    <div className={`card-swipe-row ${className || ''}`}>
      {onSwipeRight ? (
        <div
          className={`card-swipe-action card-swipe-action--${rightAction === 'status' ? 'status' : 'delete'}`}
          aria-hidden="true"
        >
          <FontAwesomeIcon
            icon={rightAction === 'status' ? faArrowsRotate : faTrashAlt}
          />
          <span>{rightAction === 'status' ? 'Статус' : 'Удалить'}</span>
        </div>
      ) : null}
      {onSwipeLeft ? (
        <div
          className="card-swipe-action card-swipe-action--edit"
          aria-hidden="true"
        >
          <FontAwesomeIcon icon={faPencilAlt} />
          <span>Изменить</span>
        </div>
      ) : null}
      <motion.div
        className="card-swipe-content"
        drag="x"
        dragControls={controls}
        dragListener={false}
        dragConstraints={{
          left: onSwipeLeft ? -SWIPE_LIMIT : 0,
          right: onSwipeRight ? SWIPE_LIMIT : 0,
        }}
        dragDirectionLock
        dragElastic={false}
        dragMomentum={false}
        dragSnapToOrigin="x"
        dragTransition={{ bounceStiffness: 520, bounceDamping: 38 }}
        onPointerDownCapture={handlePointerDownCapture}
        onDragStart={() => {
          suppressClick.current = true
        }}
        onDrag={trackDirection}
        onDragEnd={handleDragEnd}
        onClickCapture={handleClickCapture}
        style={{ touchAction: 'pan-y' }}
      >
        {children}
      </motion.div>
    </div>
  )
}

SwipeableCard.propTypes = {
  children: PropTypes.node.isRequired,
  onSwipeLeft: PropTypes.func,
  onSwipeRight: PropTypes.func,
  rightAction: PropTypes.oneOf(['status']),
  className: PropTypes.string,
}

SwipeableCard.defaultProps = {
  onSwipeLeft: null,
  onSwipeRight: null,
  className: '',
}

export default SwipeableCard
