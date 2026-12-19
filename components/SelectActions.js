'use client'

import { Children, useEffect, useId, useRef, useState } from 'react'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faEllipsisV } from '@fortawesome/free-solid-svg-icons/faEllipsisV'
import { faXmark } from '@fortawesome/free-solid-svg-icons/faXmark'

function ActionsMenu({ label, disabled, children }) {
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const menu = useRef(null)
  const toggle = useRef(null)

  useEffect(() => {
    if (!open) return
    const close = () => setOpen(false)
    const closeOutside = (event) => {
      if (!menu.current?.contains(event.target)) close()
    }
    const handleEscape = (event) => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      close()
      toggle.current?.focus({ preventScroll: true })
    }
    const desktop = window.matchMedia('(min-width: 768px)')
    desktop.addEventListener('change', close)
    document.addEventListener('pointerdown', closeOutside, true)
    document.addEventListener('focusin', closeOutside, true)
    document.addEventListener('keydown', handleEscape, true)
    return () => {
      desktop.removeEventListener('change', close)
      document.removeEventListener('pointerdown', closeOutside, true)
      document.removeEventListener('focusin', closeOutside, true)
      document.removeEventListener('keydown', handleEscape, true)
    }
  }, [open])

  const title = label ? `Действия поля «${label}»` : 'Действия поля'
  return (
    <span ref={menu} className="flex items-center">
      <button
        ref={toggle}
        type="button"
        data-relation-toggle
        aria-label={title}
        aria-controls={panelId}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        className="flex size-9 cursor-pointer items-center justify-center rounded-[10px] bg-(--cabinet-paper) text-(--cabinet-accent) hover:ring-1 hover:ring-inset hover:ring-(--cabinet-divider) focus-visible:outline-2 focus-visible:outline-(--cabinet-accent) disabled:cursor-not-allowed disabled:opacity-50 md:hidden"
      >
        <FontAwesomeIcon icon={open ? faXmark : faEllipsisV} className="h-5 w-5" />
      </button>
      <span className="select-actions-panel">
        <span
          id={panelId}
          data-relation-actions
          role="group"
          aria-label={title}
          className="flex items-center gap-1 bg-white"
          onClickCapture={(event) => {
            if (!open || !event.target.closest('button')) return
            setOpen(false)
            toggle.current?.focus({ preventScroll: true })
          }}
        >
          {children}
        </span>
      </span>
    </span>
  )
}

export default function SelectActions({ label, disabled, children }) {
  const actions = Children.toArray(children)
  if (!actions.length) return null
  if (actions.length === 1) return <span data-relation-actions>{actions}</span>
  return (
    <ActionsMenu label={label} disabled={disabled}>
      {actions}
    </ActionsMenu>
  )
}
