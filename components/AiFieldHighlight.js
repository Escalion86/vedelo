import PropTypes from 'prop-types'
import cn from 'classnames'
import { createContext } from 'react'
import AiBadge from './AiBadge'

export const AiFieldContext = createContext(false)

const AiFieldHighlight = ({ active, children, className, labelled = false, inline = false }) => (
  <div
    className={cn(
      'relative min-w-0',
      inline && 'flex flex-wrap items-center gap-1',
      className
    )}
    data-ai-filled={active ? 'true' : undefined}
  >
    {!labelled && !inline && active ? <AiBadge title="Заполнено ИИ" /> : null}
    <AiFieldContext.Provider value={labelled && active}>
      {children}
    </AiFieldContext.Provider>
    {!labelled && inline && active ? <AiBadge title="Заполнено ИИ" /> : null}
  </div>
)

AiFieldHighlight.propTypes = {
  active: PropTypes.bool,
  children: PropTypes.node.isRequired,
  className: PropTypes.string,
  labelled: PropTypes.bool,
  inline: PropTypes.bool,
}

AiFieldHighlight.defaultProps = {
  active: false,
  className: '',
}

export default AiFieldHighlight
