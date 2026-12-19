'use client'

import Link from 'next/link'
import { useAtomValue } from 'jotai'
import useCabinetPlan from '@helpers/useCabinetPlan'
import getPersonFullName from '@helpers/getPersonFullName'
import loggedUserAtom from '@state/atoms/loggedUserAtom'
import tariffsAtom from '@state/atoms/tariffsAtom'
import styles from './UserMenu.module.css'

export default function UserMenu({ dock = false }) {
  const loggedUser = useAtomValue(loggedUserAtom)
  const tariffs = useAtomValue(tariffsAtom)
  const account = useCabinetPlan(loggedUser, tariffs)
  const fullName = getPersonFullName(loggedUser, { fallback: 'Личный профиль' })
  const initials = fullName
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0))
    .join('')

  return (
    <Link
      href="/cabinet/profile"
      prefetch={false}
      className={dock ? styles.dock : styles.trigger}
      title={fullName}
      aria-label="Личный профиль"
    >
      <span className={styles.avatar}>{initials}</span>
      {dock && (
        <span className={'vd-user-label ' + styles.label}>
          <strong>{fullName}</strong>
          <small>{account.title}</small>
        </span>
      )}
      {account.warning && <span className={styles.dot} />}
    </Link>
  )
}
