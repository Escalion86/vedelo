import cn from 'classnames'
import InputWrapper from './InputWrapper'
import NumberStepButton from './NumberStepButton'
import styles from './NumberStepper.module.css'

const MINUTE_STEP = 5

const parseNonNegativeInt = (raw) => {
  const value = Number(String(raw ?? '').replace(/[^\d]/g, ''))
  return Number.isFinite(value) ? value : 0
}

const InputDuration = ({
  label = 'Продолжительность',
  help,
  value = 0,
  onChange,
  min = 0,
  max,
  disabled = false,
  error = false,
  required,
  noMargin = false,
  className,
  inputClassName,
}) => {
  const parsed = Number(value)
  const total = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 0
  const hours = Math.floor(total / 60)
  const minutes = total % 60

  const emit = (nextTotal) => {
    if (typeof onChange !== 'function') return
    nextTotal = Number.isFinite(nextTotal) ? Math.max(0, nextTotal) : 0
    if (typeof min === 'number') nextTotal = Math.max(min, nextTotal)
    if (typeof max === 'number') nextTotal = Math.min(max, nextTotal)
    onChange(nextTotal)
  }

  const effectiveMin = typeof min === 'number' ? min : 0
  const renderPart = (isHours) => {
    const name = isHours ? 'Часы' : 'Минуты'
    const step = isHours ? 60 : MINUTE_STEP
    const down = !disabled && (isHours ? total - step >= effectiveMin : total > effectiveMin)
    const up = !disabled && (typeof max !== 'number' || (isHours ? total + step <= max : total < max))

    const change = (direction) => {
      if (direction > 0 ? up : down) emit(total + direction * step)
    }

    return (
      <div className={styles.part}>
        <NumberStepButton
          direction="down"
          label={isHours ? 'Уменьшить часы' : 'Уменьшить минуты'}
          disabled={!down}
          repeat
          onStep={() => change(-1)}
        />
        <input
          aria-label={name}
          type="number"
          inputMode="numeric"
          min={0}
          max={isHours ? undefined : 59}
          className={cn(
            'hide-number-spin h-7 focus:outline-none',
            disabled && 'cursor-not-allowed',
            inputClassName
          )}
          value={isHours ? hours : minutes}
          disabled={disabled}
          onWheel={(e) => e.target.blur()}
          onKeyDown={(event) => {
            if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
              event.preventDefault()
              change(event.key === 'ArrowUp' ? 1 : -1)
            }
          }}
          onChange={(e) => {
            const part = parseNonNegativeInt(e.target.value)
            emit(isHours ? part * 60 + minutes : hours * 60 + part)
          }}
        />
        <span>{isHours ? 'ч' : 'мин'}</span>
        <NumberStepButton
          direction="up"
          label={isHours ? 'Увеличить часы' : 'Увеличить минуты'}
          disabled={!up}
          repeat
          onStep={() => change(1)}
        />
      </div>
    )
  }

  return (
    <InputWrapper
      label={label}
      help={help}
      value={total}
      className={cn(styles.duration, className)}
      wrapperClassName={styles.clock}
      required={required}
      error={error}
      disabled={disabled}
      fullWidth
      noMargin={noMargin}
      paddingX={false}
      paddingY={false}
    >
      {renderPart(true)}
      {renderPart(false)}
    </InputWrapper>
  )
}

export default InputDuration
