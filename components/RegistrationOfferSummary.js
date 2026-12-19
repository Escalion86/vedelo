import CabinetIcon from './CabinetIcon'
import { getNounDays } from '@helpers/getNoun'
import { normalizeRegistrationWelcomeBrand } from '@helpers/brand.mjs'
import styles from './RegistrationOfferSummary.module.css'

// Подробности находятся в том же потоке прокрутки, что и остальная форма.
export default function RegistrationOfferSummary({ plan, context }) {
  const { offer, title, term, until } = plan
  if (!offer) return null

  const { days, deadline, featureLabels, welcomeMessage } = offer
  const billing = context === 'billing'
  const features = Array.isArray(featureLabels) ? featureLabels.filter(Boolean) : []
  const welcome = normalizeRegistrationWelcomeBrand(welcomeMessage).trim()
  return (
    <section className={styles.offer} aria-label="Пробный доступ" data-context={context}>
      {!billing && (
        <div className={styles.line}>
          <CabinetIcon name="gift" size={21} />
          <div>
            <strong>Тариф «{title}»</strong>
            <time dateTime={until.toISOString()}>{term}</time>
          </div>
        </div>
      )}
      {context !== 'profile' && (
        <details>
          <summary>
            {days > 0 ? `Пробный период · ${getNounDays(days)}` : 'Условия пробного доступа'}
            <CabinetIcon name="down" size={17} />
          </summary>
          <div className={styles.info}>
            <p>Доступ до {deadline.date}, {deadline.time}. Автоматического списания не будет.</p>
            {features.length > 0 && (
              <>
                <strong>Что входит в тариф</strong>
                <ul>
                  {features.map((label) => <li key={label}>{label}</li>)}
                </ul>
              </>
            )}
            {welcome && <p className={styles.welcome}>{welcome}</p>}
          </div>
        </details>
      )}
    </section>
  )
}
