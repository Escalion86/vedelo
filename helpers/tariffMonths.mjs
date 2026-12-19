export const TARIFF_MONTHS = Object.freeze([1, 3, 6, 12])

export const tariffMonthsLabel = (months) =>
  months === 1 ? '1 месяц' : months === 3 ? '3 месяца' : months + ' месяцев'

export const addMonths = (date, count) => {
  const next = new Date(date)
  const day = next.getDate()
  next.setMonth(next.getMonth() + count)
  if (next.getDate() < day) next.setDate(0)
  return next
}

export const isValidTariffMonths = (value) =>
  Array.isArray(value) && value.length > 0 && value.length <= TARIFF_MONTHS.length &&
  value.every((months) => TARIFF_MONTHS.includes(months)) && new Set(value).size === value.length

// No setting on a legacy plan means all periods. Do not silently relax
// a corrupt paid plan's restrictions when charging a customer.
export const allowedTariffMonths = (tariff) => {
  if (Number(tariff?.price) === 0) return [1]
  const selected = tariff?.allowedMonths
  if (selected === undefined || selected === null) return [...TARIFF_MONTHS]
  if (!isValidTariffMonths(selected)) return []
  return TARIFF_MONTHS.filter((months) => selected.includes(months))
}

export const hasMonthlyTariff = (tariff) => allowedTariffMonths(tariff).includes(1)

// Upgrades keep a partial term and the discounts of every paid interval.
// Only offer them when that does not circumvent a minimum prepayment.
export const acceptsRemainingPeriods = (tariff, periods) => {
  const allowed = allowedTariffMonths(tariff)
  return allowed.includes(1) && periods.every((period) => allowed.includes(period.months ?? 1))
}

export const tariffMonthsMessage = (tariff) => {
  const available = allowedTariffMonths(tariff)
  if (!available.length) return 'У тарифа нет доступных сроков оплаты'
  const terms = available.map(tariffMonthsLabel)
  return 'Этот тариф можно оплатить только на ' + terms.join(' или ')
}
