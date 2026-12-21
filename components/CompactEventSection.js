import FieldHelp from './FieldHelp'
import { useEffect, useId, useRef } from 'react'
import cn from 'classnames'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import CabinetIcon from './CabinetIcon'
import AiBadge from './AiBadge'

const Section = ({
  title,
  help,
  summary,
  icon,
  iconClassName = '',
  iconStyle,
  children,
  initiallyOpen = false,
  scrollOnOpen = false,
  invalid = false,
  wrapSummary = false,
  noDivider = false,
  highlighted = false,
  aiHighlighted = false,
}) => {
  const ref = useRef(null)
  const id = useId()
  useEffect(() => {
    if (!scrollOnOpen) return
    const frame = requestAnimationFrame(() => {
      if (!ref.current?.open) return
      ref.current.querySelector('summary')?.scrollIntoView?.({ block: 'start', behavior: 'instant' })
    })
    return () => cancelAnimationFrame(frame)
  }, [scrollOnOpen])
  useEffect(() => {
    if (invalid && ref.current) ref.current.open = true
  }, [invalid])
  return (
    <div className="relative">
      <details
        ref={ref}
        open={initiallyOpen || undefined}
        className={cn('compact-event-section', {
          'compact-event-section--highlighted': highlighted,
        })}
        data-ai-filled={aiHighlighted ? 'true' : undefined}
        style={noDivider ? { borderBottom: 'none' } : undefined}
      >
        <summary aria-controls={id}>
          {typeof icon === 'string' ? (
            <CabinetIcon name={icon} className="compact-event-section-icon" />
          ) : icon ? (
            <FontAwesomeIcon
              icon={icon}
              className={`compact-event-section-icon ${iconClassName}`}
              style={iconStyle}
            />
          ) : null}
          <span className="min-w-0 flex-1">
            <span
              className={cn(
                'block leading-5 font-semibold',
                invalid && 'text-[var(--cabinet-danger)]'
              )}
            >
              {title}
              {aiHighlighted ? <AiBadge title="Заполнено ИИ" /> : null}
            </span>
            {summary ? (
              <span
                className={`mt-1 block text-sm leading-5 text-[var(--cabinet-muted)] ${wrapSummary ? '[overflow-wrap:anywhere] whitespace-normal' : 'truncate'}`}
              >
                {summary}
              </span>
            ) : null}
          </span>
          {help ? (
            <span aria-hidden="true" className="h-6 w-6 shrink-0" />
          ) : null}
          <CabinetIcon
            name="down"
            size={15}
            className="compact-event-chevron shrink-0"
          />
        </summary>
        <div id={id} className="compact-event-section-body">
          {children}
        </div>
      </details>
      {help ? (
        <div
          className={cn(
            'absolute top-5',
            highlighted ? 'right-9' : 'right-6'
          )}
        >
          <FieldHelp text={help} label={title} />
        </div>
      ) : null}
    </div>
  )
}

export default Section
