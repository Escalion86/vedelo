import { faArrowDown } from '@fortawesome/free-solid-svg-icons/faArrowDown'
import { faArrowUp } from '@fortawesome/free-solid-svg-icons/faArrowUp'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useLayoutEffect, useRef } from 'react'
import styles from './NumberStepper.module.css'

const HOLD_DELAY = 450
const MOVE_LIMIT = 12

// Короткий клик обрабатывает сама кнопка (включая Enter и пробел).
// При удержании работаем с актуальным значением контролируемого поля.
export default function NumberStepButton({
  direction, label, disabled, onStep, repeat = false,
}) {
  const active = useRef(null)
  const skipClick = useRef(false)
  const action = useRef(onStep)

  const stop = () => {
    const press = active.current
    if (!press) return
    clearTimeout(press.timer)
    window.removeEventListener('blur', press.cancel)
    document.removeEventListener('visibilitychange', press.cancel)
    active.current = null
  }
  useLayoutEffect(() => {
    action.current = onStep
  }, [onStep])
  useLayoutEffect(() => stop, [disabled, repeat])

  const start = (event) => {
    if (!event.isPrimary || event.button !== 0 || disabled) return
    stop()
    skipClick.current = false
    if (!repeat) return
    const press = {
      id: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      cancel: () => {
        skipClick.current = true
        stop()
      },
    }
    active.current = press
    event.currentTarget.setPointerCapture(event.pointerId)
    window.addEventListener('blur', press.cancel)
    document.addEventListener('visibilitychange', press.cancel)
    const tick = () => {
      if (active.current !== press) return
      skipClick.current = true
      press.timer = setTimeout(tick, 115)
      action.current()
    }
    press.timer = setTimeout(tick, HOLD_DELAY)
  }

  return (
    <button
      type="button"
      className={styles.step}
      disabled={disabled}
      aria-label={label}
      title={label}
      data-step-direction={direction}
      onPointerDown={start}
      onPointerMove={(event) => {
        const press = active.current
        if (press?.id !== event.pointerId) return
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > MOVE_LIMIT)
          press.cancel()
      }}
      onPointerUp={stop}
      onPointerCancel={() => active.current?.cancel()}
      onLostPointerCapture={stop}
      onContextMenu={repeat ? (event) => event.preventDefault() : undefined}
      onClick={(event) => {
        if (event.detail && skipClick.current) {
          skipClick.current = false
          return
        }
        onStep()
      }}
    >
      <FontAwesomeIcon
        icon={direction === 'up' ? faArrowUp : faArrowDown}
        aria-hidden="true"
      />
    </button>
  )
}
