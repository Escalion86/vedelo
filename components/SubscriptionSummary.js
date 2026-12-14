import AppButton from '@components/AppButton'
import Notice from '@components/Notice'

const rubles = (value) => `${Number(value).toLocaleString('ru-RU')} ₽`
const statuses = {
  requested: 'Заявка на возврат принята',
  pending: 'Возврат обрабатывается',
  succeeded: 'Возврат проведён',
  review: 'Возврат на ручной проверке',
}

const RefundAmounts = ({ amounts }) => (
  <dl className="space-y-1 tabular-nums">
    {[
      ['На исходные способы оплаты', amounts.refundAmount],
      ['Бонусами на баланс', amounts.bonusAmount],
      ['Сумма для ручной проверки', amounts.manualAmount],
    ].map(([label, amount]) => amount > 0 ? (
      <div key={label} className="flex flex-wrap justify-between gap-x-3">
        <dt>{label}</dt>
        <dd className="font-semibold">{rubles(amount)}</dd>
      </div>
    ) : null)}
  </dl>
)

export default function SubscriptionSummary({ subscription, pending, disabled, openModal, onChange }) {
  if (!subscription) return null
  const {
    ownBalance, bonusBalance, untrackedBalance, prepaidAmount,
    activeUntil, autoRenew, autoRenewAvailable = true, cancellation, lastCancellation,
  } = subscription
  const end = activeUntil && new Date(activeUntil).toLocaleDateString('ru-RU')
  const allowTermination = cancellation?.quoteKey && (!lastCancellation || lastCancellation.status === 'succeeded')
  const toggleLabel = autoRenew ? 'Отключить автопродление' : 'Включить автопродление'
  const toggleRenewal = () => openModal({
    title: `${toggleLabel}?`,
    text: autoRenew
      ? `Оплаченные функции останутся доступны до ${end}. Затем подключится бесплатный тариф. С баланса ничего не спишется.`
      : `После ${end} тариф будет продлеваться каждый месяц по действующей цене, если на балансе хватит средств.`,
    confirmButtonName: autoRenew ? 'Отключить' : 'Включить',
    showDecline: true,
    waitForConfirm: true,
    onConfirm: () => onChange({ action: 'autoRenew', enabled: !autoRenew }),
  })
  const terminate = () => openModal({
    title: 'Завершить подписку сейчас?',
    text: (
      <div className="space-y-3 text-sm leading-5">
        <p>Платные функции отключатся сразу. Отменить это действие нельзя.</p>
        {pending && <p>Запланированный переход на «{pending.title}» отменится.</p>}
        <p>Суммы за неиспользованное время рассчитаны по цене покупки с учётом скидок.</p>
        <RefundAmounts amounts={cancellation} />
        {cancellation.refundAmount > 0 || cancellation.manualAmount > 0
          ? <p>Заявку на возврат денег проверит поддержка.</p> : null}
        {cancellation.bonusAmount > 0 && <p>Бонусы можно использовать только в Ведело.</p>}
      </div>
    ),
    confirmButtonName: 'Завершить подписку',
    confirmButtonVariant: 'danger',
    showDecline: true,
    waitForConfirm: true,
    onConfirm: () => onChange({ action: 'terminate', quoteKey: cancellation.quoteKey }),
  })

  return (
    <section className="mb-4 space-y-3 text-sm" aria-label="Баланс и подписка">
      <dl className="flex flex-wrap gap-x-6 gap-y-2 tabular-nums">
        {[
          ['Собственные средства', ownBalance],
          ['Бонусы', bonusBalance],
          ...(untrackedBalance > 0 ? [['Без подтверждённого источника', untrackedBalance]] : []),
          ...(end ? [['Остаток предоплаты', prepaidAmount]] : []),
        ].map(([label, amount]) => (
          <div key={label}>
            <dt className="text-gray-600">{label}</dt>
            <dd className="font-semibold">{rubles(amount)}</dd>
          </div>
        ))}
      </dl>
      {end && (
        <div className="space-y-2">
          <p>Подписка оплачена до {end}. {pending
            ? 'После окончания срока запланирована смена тарифа.'
            : !autoRenewAvailable
              ? 'Продление только вручную. Без новой оплаты платный доступ завершится.'
              : autoRenew ? 'Автопродление включено.' : 'Автопродление отключено.'}</p>
          <div className="flex flex-wrap gap-2">
            {!pending && autoRenewAvailable && (
              <AppButton size="sm" variant="secondary" disabled={disabled} onClick={toggleRenewal}>
                {toggleLabel}
              </AppButton>
            )}
            {allowTermination && (
              <AppButton size="sm" variant="secondary" disabled={disabled} onClick={terminate}>
                Завершить подписку досрочно
              </AppButton>
            )}
          </div>
        </div>
      )}
      {lastCancellation && (
        <Notice role="status" tone={lastCancellation.status === 'review' ? 'warning' : 'info'}>
          <p className="mb-1 font-semibold">{statuses[lastCancellation.status]}</p>
          <RefundAmounts amounts={lastCancellation} />
        </Notice>
      )}
    </section>
  )
}
