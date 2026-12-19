'use client'

import { useRef, useState, useSyncExternalStore } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { useAtomValue } from 'jotai'
import { useOverdueTaskCount } from '@helpers/usePersonalItems'
import useEventCreateMenu from '@helpers/useEventCreateMenu'
import useWorkItemTerminology from '@helpers/useWorkItemTerminology'
import useCabinetPlan from '@helpers/useCabinetPlan'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import unreadNewsSelector from '@state/selectors/unreadNewsSelector'
import UserMenu from '@layouts/UserMenu'
import CabinetIcon from './CabinetIcon'
import CabinetLauncher from './CabinetLauncher'
import styles from './CabinetDock.module.css'

const phoneQuery = '(max-width: 603px)'
const watch = (notify) => {
  const size = window.matchMedia(phoneQuery)
  size.addEventListener('change', notify)
  return () => size.removeEventListener('change', notify)
}
export const usePhoneNavigation = () =>
  useSyncExternalStore(
    watch,
    () => window.matchMedia(phoneQuery).matches,
    () => false
  )

export const mainRoutes = (terms) => [
  ['attention', 'star', 'Важное'],
  ['eventsUpcoming', 'work', terms.pluralCapitalized],
  ['eventsUpcoming?view=calendar', 'date', 'Календарь'],
  ['tasks', 'task', 'Задачи'],
  ['clients', 'people', 'Клиенты'],
  ['transactions', 'wallet', 'Транзакции'],
  ['statistics', 'chart', 'Статистика'],
  ['history', 'history', 'История действий'],
]
const menu = ['menu', 'menu', 'Ещё']
const isDev = process.env.NEXT_PUBLIC_VEDELO_DEV === '1'

function watchRail(notify) {
  window.addEventListener('storage', notify)
  return () => window.removeEventListener('storage', notify)
}

function storedRail() {
  try {
    return localStorage.getItem('vedelo.nav.rail') === '1'
  } catch {
    return false
  }
}

export default function CabinetDock({ mobile, calendar, selectedDate }) {
  const path = usePathname()
  const page = path?.split('/')[2] || ''
  const terms = useWorkItemTerminology()
  const count = useOverdueTaskCount(true)
  const user = useAtomValue(loggedUserAtom)
  const tariffs = useAtomValue(tariffsAtom)
  const unreadNews = useAtomValue(unreadNewsSelector)
  const plan = useCabinetPlan(user, tariffs)
  const menuAlert = Boolean(unreadNews?.length || plan.warning)
  const [override, setOverride] = useState(null)
  const rail = useSyncExternalStore(watchRail, storedRail, () => false)
  const collapsed = override ?? rail
  const trigger = useRef(null)
  const [open, setOpen] = useState(false)
  const { items, draftModals, createDisabled } = useEventCreateMenu(
    null,
    undefined,
    true,
    selectedDate
  )
  const routes = mainRoutes(terms)
  const active = calendar
    ? 2
    : ['eventsPast', 'events'].includes(page)
      ? 1
      : routes.findIndex(([key]) => key === page)
  const selected = mobile && (active === 2 || active === 3) ? 1 : active
  const to = (i) => {
    const [href, icon, name] = routes[i] || menu
    const label = mobile && i === -1 ? 'Меню' : name
    const current = i === selected || (i === -1 && mobile && selected >= 5)
    return (
      <Link
        key={href}
        href={'/cabinet/' + href}
        prefetch={false}
        className={styles.item}
        title={label}
        aria-label={label}
        aria-current={current ? 'page' : undefined}
        onClick={() => setOpen(false)}
      >
        <CabinetIcon name={icon} />
        <span>{label}</span>
        {i === -1 && menuAlert && (
          <i className={styles.dot} data-menu-dot aria-hidden="true" />
        )}
        {i === 0 && count > 0 && <b>{count > 99 ? '99+' : count}</b>}
        {mobile && i === -1 && isDev && (
          <small className={styles.test}>Тест</small>
        )}
      </Link>
    )
  }
  const collapse = () => {
    try {
      localStorage.setItem('vedelo.nav.rail', collapsed ? '0' : '1')
    } catch {}
    setCollapsed(!collapsed)
  }
  const add = (
    <button
      type="button"
      ref={trigger}
      aria-label={open ? 'Закрыть меню создания' : 'Создать запись'}
      title="Создать запись"
      aria-expanded={open}
      aria-haspopup="dialog"
      className={styles.add}
      disabled={createDisabled}
      onClick={() => setOpen(!open)}
    >
      <CabinetIcon name="add" />
      {!mobile && <span>Создать</span>}
    </button>
  )
  const logos = (
    <div className={styles.brand}>
      <Link href="/" aria-label="Ведело">
        <svg aria-hidden="true" viewBox="0 0 36 36">
          <rect width="36" height="36" rx="11" fill="var(--cabinet-primary)" />
          <path
            d="M9 17.4 15.4 24 27 11.6"
            stroke="var(--cabinet-on-primary)"
            fill="none"
            strokeWidth="3.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span>Ведело</span>
      </Link>
      {isDev && (
        <small className={styles.test} title="Тестовая копия данных">
          Тест
        </small>
      )}
    </div>
  )
  return (
    <>
      {draftModals}
      {open && (
        <CabinetLauncher
          items={items}
          tasksFirst={page === 'tasks'}
          paymentsFirst={page === 'transactions' || page === 'statistics'}
          anchor={trigger}
          onClose={() => setOpen(false)}
          date={selectedDate}
          mobile={mobile}
        />
      )}
      {mobile ? (
        <nav
          className={styles.bottom + ' mobile-bottomnav'}
          aria-label="Основная навигация"
          data-open={open}
        >
          {to(0)}
          {to(1)}
          {add}
          {to(4)}
          {to(-1)}
        </nav>
      ) : (
        <aside className={styles.side} data-rail={collapsed}>
          <nav aria-label="Основная навигация">
            {logos}
            {add}
            <div className={styles.group}>{[0, 1, 2, 3, 4].map(to)}</div>
            <div className={styles.group}>{[5, 6, 7].map(to)}</div>
            <div className={styles.group}>{to(-1)}</div>
            <div className={styles.bottomGroup}>
              <button
                type="button"
                className={styles.item + ' ' + styles.fold}
                aria-expanded={!collapsed}
                aria-label={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
                onClick={collapse}
                title={collapsed ? 'Развернуть меню' : 'Свернуть меню'}
              >
                <CabinetIcon name="dsrail" />
                <span>Свернуть</span>
              </button>
              <UserMenu dock />
            </div>
          </nav>
        </aside>
      )}
    </>
  )
}
