'use client'

import { useSyncExternalStore } from 'react'
import Icon from '@components/CabinetIcon'
import s from './CabinetExtraWorkspace.module.css'

const wideQuery = '(min-width: 688px)'
const watch = notify => {
  const size = window.matchMedia(wideQuery)
  size.addEventListener('change', notify)
  return () => size.removeEventListener('change', notify)
}
export const useSplitView = () => useSyncExternalStore(watch, () => window.matchMedia(wideQuery).matches, () => false)

export function ExtraTabs({ label, options, value, onChange }) {
  return <div role="group" aria-label={label} className={s.tabs}>
    {options.map(([id,text]) => <button key={id} type="button" aria-pressed={id === value}
      onClick={() => onChange(id)}>{text}</button>)}
  </div>
}

export function ExtraRow({ title, sub, icon, badge, tone, selected, onClick, children }) {
  return <button type="button" className={s.row} onClick={onClick} aria-pressed={selected}>
    {icon && <span className={s.glyph}><Icon name={icon} size={19} /></span>}
    <span className={s.copy}>
      <strong>{title}</strong>{sub && <small>{sub}</small>}{children}
    </span>
    {badge && <span className={s.badge} data-tone={tone}>{badge}</span>}
    <Icon name="next" size={15} />
  </button>
}

export function ExtraDetail({ title, sub, children, actions }) {
  return <article className={s.detail}>
    <div className={s.toolbar}>
      <div className={s.caption}><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
      {actions}
    </div>
    {children}
  </article>
}
