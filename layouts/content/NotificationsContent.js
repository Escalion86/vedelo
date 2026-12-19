'use client'

import styles from './CabinetServices.module.css'
import PushNotificationsSettings from '@components/PushNotificationsSettings'

const NotificationsContent = () => (
  <div className={styles.push}>
    <h2 className={styles.heading}>Push-уведомления</h2>
    <PushNotificationsSettings />
  </div>
)

export default NotificationsContent
