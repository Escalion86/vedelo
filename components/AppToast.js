'use client'

import {
  faCheck,
  faCircleExclamation,
  faInfo,
  faTriangleExclamation,
  faXmark,
} from '@fortawesome/free-solid-svg-icons'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { useSnackbar } from 'notistack'
import { forwardRef } from 'react'

const tones = {
  success: { icon: faCheck, label: 'Готово' },
  error: { icon: faCircleExclamation, label: 'Ошибка' },
  warning: { icon: faTriangleExclamation, label: 'Внимание' },
  info: { icon: faInfo, label: 'Информация' },
}

const AppToast = forwardRef(function AppToast(
  { id, message, variant, action, style, className = '' },
  ref
) {
  const { closeSnackbar } = useSnackbar()
  const tone = tones[variant] || tones.info
  return (
    <div
      ref={ref}
      style={style}
      className={`app-toast ${className}`}
      data-tone={variant}
    >
      <span className="app-toast-icon" aria-hidden="true">
        <FontAwesomeIcon icon={tone.icon} />
      </span>
      <div
        role={variant === 'error' ? 'alert' : 'status'}
        aria-atomic="true"
        className="app-toast-message"
      >
        <span className="sr-only">{tone.label}. </span>
        {message}
      </div>
      {action && (
        <div className="app-toast-action">
          {typeof action === 'function' ? action(id) : action}
        </div>
      )}
      <button
        type="button"
        aria-label="Закрыть уведомление"
        title="Закрыть уведомление"
        className="app-toast-close"
        onClick={() => closeSnackbar(id)}
      >
        <FontAwesomeIcon icon={faXmark} aria-hidden="true" />
      </button>
    </div>
  )
})

export default AppToast
