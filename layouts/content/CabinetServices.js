'use client'

import { useEffect, useRef } from 'react'
import CabinetIcon from '@components/CabinetIcon'
import styles from './CabinetServices.module.css'

export function ServiceRow({ icon, title, caption, value, tone = 'normal', selected, onClick, disabled }) {
  return <button type="button" className={styles.row} data-service-row="" aria-pressed={selected} onClick={onClick} disabled={disabled}>
    {icon && <span className={styles.icon}><CabinetIcon name={icon} size={19} /></span>}
    <span className={styles.copy}>
      <b>{title}</b>
      {caption && <small>{caption}</small>}
    </span>
    {value != null && <span className={styles.badge} data-tone={tone}>{value}</span>}
    <CabinetIcon name="next" size={16} />
  </button>
}

export function ServiceTabs({ label, options, value, onChange }) {
  return <div role="group" aria-label={label} className={styles.tabs}>
    {options.map(item => <button key={item.value} type="button" aria-pressed={item.value === value}
      onClick={() => onChange(item.value)}>{item.name}</button>)}
  </div>
}

export function ServiceWorkspace({ list, children, opened, onClose, backLabel, paneKey, className = '' }) {
  const panel = useRef(null)
  const back = useRef(null)
  const directory = useRef(null)
  useEffect(() => {
    if (!opened) return
    if (panel.current) panel.current.scrollTop = 0
    if (back.current?.getClientRects().length) back.current.focus({ preventScroll: true })
  }, [opened, paneKey])
  const close = () => {
    onClose?.()
    const active = directory.current?.querySelector('[data-service-row][aria-pressed=true]')
    requestAnimationFrame(() => active?.focus({ preventScroll: true }))
  }
  return <div className={styles.layout + ' ' + className} data-open={opened && Boolean(children) ? 'true' : 'false'}>
    <div className={styles.directory} ref={directory}>{list}</div>
    {children && <div ref={panel} className={styles.pane}>
      {onClose && <button className={styles.back} type="button" onClick={close}>
        <CabinetIcon name="back" size={18} />{backLabel || 'К списку'}
      </button>}
      {children}
    </div>}
  </div>
}
