'use client'

import Link from 'next/link'
import CabinetIcon from '@components/CabinetIcon'
import styles from './UserMenu.module.css'

export default function CabinetHeader({
  title = '',
  titleLink,
  count = null,
  Action,
}) {
  return (
    <header className={styles.header}>
      <Link href="/cabinet/menu" title="Меню" aria-label="Меню">
        <CabinetIcon name="back" />
      </Link>
      <h1>{titleLink ? <Link href={titleLink}>{title}</Link> : title}</h1>
      {Number.isFinite(count) && (
        <span className="cabinet-title-count">{count}</span>
      )}
      {Action && <Action />}
    </header>
  )
}
