'use client'

import Link from 'next/link'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import CabinetIcon from '@components/CabinetIcon'
import css from './CatalogWorkspace.module.css'

const SplitListContext = createContext(false)

export function useCatalogSelection(initial) {
  const [key, setKey] = useState(initial)
  const [open, setOpen] = useState(false)
  const trigger = useRef(null)
  const select = (value) => {
    trigger.current = document.activeElement
    setKey(value)
    setOpen(true)
  }
  return { key, open, select, trigger, back: () => setOpen(false) }
}

export function CatalogWorkspace({ selection, title, list, children }) {
  const master = useRef(null)
  const detail = useRef(null)
  const back = useRef(null)
  const [split, setSplit] = useState(false)
  const { open, key, trigger } = selection
  useEffect(() => {
    // Учитываем реальную ширину панелей, в том числе при сворачивании бокового меню.
    const left = master.current
    const right = detail.current
    const observer = new ResizeObserver(() => {
      setSplit(left.clientWidth > 0 && right.clientWidth > 0)
    })
    observer.observe(left)
    observer.observe(right)
    return () => observer.disconnect()
  }, [])
  useEffect(() => {
    if (open) {
      if (detail.current) detail.current.scrollTop = 0
      if (back.current?.offsetWidth) back.current.focus({ preventScroll: true })
    } else if (trigger.current?.isConnected)
      trigger.current.focus({ preventScroll: true })
  }, [open, key, trigger])
  return (
    <div className={css.frame}>
      <div className={css.columns} data-detail={open}>
        <div ref={master} className={css.left} data-split={split}>
          <SplitListContext.Provider value={split}>
            <div className={css.stack}>{list}</div>
          </SplitListContext.Provider>
        </div>
        <section ref={detail} className={css.right} aria-label={title}>
          <div className={css.stack}>
            <button
              type="button"
              className={css.back}
              onClick={selection.back}
              ref={back}
            >
              <CabinetIcon name="back" size={18} />
              Назад
            </button>
            {children}
          </div>
        </section>
      </div>
    </div>
  )
}

export function CatalogHeading({ children, action }) {
  return (
    <div className={css.heading}>
      <h2>{children}</h2>
      {action}
    </div>
  )
}

export function CatalogRow({
  name,
  description,
  icon,
  avatar,
  badge,
  active,
  href,
  onClick,
  ...rest
}) {
  const split = useContext(SplitListContext)
  const Element = href ? Link : onClick ? 'button' : 'div'
  return (
    <Element
      {...(href
        ? { href }
        : onClick
          ? { type: 'button', onClick, 'aria-pressed': split ? active : undefined }
          : {})}
      className={css.row}
      {...rest}
    >
      {avatar ? (
        <span className={css.avatar}>{avatar}</span>
      ) : (
        icon && <CabinetIcon name={icon} size={19} />
      )}
      <span className={css.copy}>
        <strong>{name}</strong>
        {description && <small>{description}</small>}
      </span>
      {badge != null && <span className={css.badge}>{badge}</span>}
      {(href || onClick) && <CabinetIcon name="next" size={16} />}
    </Element>
  )
}

export function CatalogAction({ children, icon, href, tone, ...rest }) {
  const Element = href ? 'a' : 'button'
  return (
    <Element
      className={css.action}
      data-tone={tone}
      {...(href ? { href } : { type: 'button' })}
      {...rest}
    >
      {icon && <CabinetIcon name={icon} size={18} />}
      {children}
    </Element>
  )
}

export function CatalogTabs({ options, value, onChange, label }) {
  return (
    <div className={css.tabs} role="group" aria-label={label}>
      {options.map((name, index) => (
        <button
          key={name}
          type="button"
          aria-pressed={index === value}
          onClick={() => onChange(index)}
        >
          {name}
        </button>
      ))}
    </div>
  )
}
