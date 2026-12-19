'use client'

import MobileBottomNav from '@components/MobileBottomNav'
import WhatsNewToast from '@components/WhatsNewToast'
import styles from './CabinetWrapper.module.css'

export default function CabinetWrapper({ children, calendar, selectedDate }) {
  return (
    <div className={styles.frame} data-cabinet-frame="">
      {children}
      <MobileBottomNav calendar={calendar} selectedDate={selectedDate} />
      <WhatsNewToast />
    </div>
  )
}
