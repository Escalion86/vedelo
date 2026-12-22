export const TARIFF_TRIAL_MAX_DAYS = 365

export const extendTariffTrialUntil = (endsAt, days) => {
  if (!endsAt || !Number.isInteger(days) || days < 1 || days > TARIFF_TRIAL_MAX_DAYS)
    return null
  const until = new Date(+new Date(endsAt) + days * 86_400_000)
  return Number.isFinite(+until) ? until : null
}
