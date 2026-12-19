'use client'

import { useState } from 'react'
import Icon from '@components/CabinetIcon'
import NovofonCallButton from '@components/NovofonCallButton'
import ContactsIconsButtons from '@components/ContactsIconsButtons'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import cabinet from './CabinetTitle.module.css'
import styles from './WorkAgendaPanels.module.css'

export function Search({ label, value, onChange, placeholder }) {
  return (
    <div role="search" className={styles.search}>
      <Icon name="search" size={18} />
      <input type="search" autoComplete="off" aria-label={label} placeholder={placeholder}
        onChange={event => onChange(event.target.value)} value={value}
        onKeyDown={event => { if (event.key === 'Escape') onChange('') }} />
      {value && <button type="button" aria-label="Очистить поиск" onClick={event => {
        event.currentTarget.parentElement.querySelector('input').focus()
        onChange('')
      }}><Icon name="close" size={16} /></button>}
    </div>
  )
}

export function Header({ title, date, query, onChange, extra, filter, onCalendar, onNew, children }) {
  const [searchOpen, setSearchOpen] = useState(false)
  const terms = useWorkItemTerminology()
  const label = date ? 'Поиск в Важном' : 'Поиск по задаче, ' + terms.dative + ' или клиенту'
  const placeholder = date ? 'Клиент, ' + terms.label + ' или задача' : 'Задача, ' + terms.label + ' или клиент'
  return <>
    <div className={styles.head}>
      <div className={styles.heading}>
        <h1 className={cabinet.title}>{date ? title : <><span className={styles.wide}>{title}</span><span className={styles.narrow}>{terms.pluralCapitalized}</span></>}</h1>
        {date && <span className={styles.today}>{date}</span>}
      </div>
      {extra}
      <div className={styles.wideSearch}><Search label={label} value={query} onChange={onChange} placeholder={placeholder} /></div>
      <button type="button" className={styles.mobileAction} aria-label={searchOpen ? 'Закрыть поиск' : 'Поиск'}
        aria-expanded={searchOpen} onClick={event => {
          const area = event.currentTarget.closest('header')
          if (searchOpen) onChange('')
          else requestAnimationFrame(() => area?.querySelector('[data-mobile-search] input')?.focus())
          setSearchOpen(!searchOpen)
        }}><Icon name={searchOpen ? 'close' : 'search'} /></button>
      {onCalendar && <button type="button" className={styles.mobileAction} aria-label="Показать календарь" onClick={onCalendar}>
        <Icon name="date" />
      </button>}
      {filter}
      {onNew && <button type="button" className={styles.newLead} aria-label="Новая заявка" onClick={onNew}>
        <Icon name="add" size={18} />Заявка
      </button>}
    </div>
    {children}
    {(searchOpen || query) && <div data-mobile-search className={styles.smallSearch}>
      <Search label={label} value={query} onChange={onChange} placeholder={placeholder} />
    </div>}
  </>
}

export function Heading({ title, count, children }) {
  return <div className={styles.sectionHeading}>
    <h2>{title}{count > 0 && <span className={styles.counter}>{count}</span>}</h2>
    {children}
  </div>
}

export function TextLink({ onClick, children }) {
  return <button type="button" className={styles.link} onClick={onClick}>{children}<Icon name="next" size={14} /></button>
}

export function Initials({ name = '', index = 0 }) {
  return <span aria-hidden="true" className={styles.avatar} data-tone={index % 3}>
    {String(name).split(/\s+/).slice(0, 2).map(part => part[0]).join('').toUpperCase()}
  </span>
}

export function Call({ client }) {
  return client?.phone ? <NovofonCallButton client={client} preferred={client.preferredContactChannel === 'phone'}
    className={styles.call} /> : null
}

export function ContactButtons({ client, compact }) {
  return client ? <div className={styles.channels} data-compact={compact || undefined}>
    <ContactsIconsButtons user={client} compactButtons cabinetIcons />
  </div> : null
}

export function TaskContext({ eventDay, children }) {
  const terms = useWorkItemTerminology()
  return <span className={styles.taskContext}>
    {children && <span>{children}</span>}
    <span className={styles.eventDay} title={'Дата ' + terms.genitive + ' · ' + eventDay}>
      <Icon name="date" size={14} />
      <span className="sr-only">Дата {terms.genitive} </span>
      <span data-agenda-event-date="">{eventDay}</span>
    </span>
  </span>
}

export function Caption({ title, sub, eventDay, children }) {
  return <span className={styles.caption}>
    <b>{title}</b>
    {eventDay ? <small><TaskContext eventDay={eventDay}>{sub}</TaskContext></small> : sub && <small>{sub}</small>}
    {children}
  </span>
}
