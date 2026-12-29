import styles from '@layouts/content/CabinetServices.module.css'

export default function IntegrationSuccess({ label }) {
  return (
    <span className={styles.integrationSuccess} role="img" aria-label={label} title={label}>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="10" cy="10" r="8.5" />
        <path d="m6 10 2.7 2.7 5.3-5.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  )
}
