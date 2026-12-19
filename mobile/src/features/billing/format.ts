import type { MobileBilling, MobileTariff, TariffMonths } from './types'

export const formatRubles = (value: number) =>
  `${Math.max(Number(value || 0), 0).toLocaleString('ru-RU')} ₽`

export const tariffTerms: readonly TariffMonths[] = [1, 3, 6, 12]

export const formatTariffPeriod = (months: TariffMonths) =>
  months === 1 ? '1 месяц' : months === 3 ? '3 месяца' : `${months} месяцев`

export function allowedTariffMonths(tariff: MobileTariff): readonly TariffMonths[] {
  if (!tariff.price) return [1]
  if (tariff.allowedMonths === undefined) return tariffTerms
  return tariffTerms.filter((term) => Array.isArray(tariff.allowedMonths) && tariff.allowedMonths.includes(term))
}

export function tariffPriceLabel(tariff: MobileTariff, current = false) {
  if (!tariff.price) return current ? 'Бесплатный тариф' : 'Бесплатно'
  const allowed = allowedTariffMonths(tariff)
  if (allowed.includes(1)) return `${formatRubles(tariff.price)}${current ? ' в месяц' : '/мес'}`
  if (!allowed.length) return 'Нет доступных сроков оплаты'
  const prefix = allowed.length > 1 ? `${allowed.slice(0, -1).join(', ')} или ` : ''
  return `Оплата за ${prefix}${formatTariffPeriod(allowed[allowed.length - 1])}`
}

export const formatBillingDate = (value?: string | null) => {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('ru-RU')
}

export const formatBalanceRunway = (billing?: MobileBilling | null) => {
  if (!billing) return 'Баланс: данные загружаются'
  const balance = formatRubles(billing.account.balance)
  if (billing.account.unlimited) return `Баланс: ${balance} (тариф бесплатный)`
  const fundedUntil = formatBillingDate(billing.account.fundedUntil)
  return fundedUntil
    ? `Баланс: ${balance} (хватит до ${fundedUntil})`
    : `Баланс: ${balance}`
}

export const getAiTariffLabel = (tariff: {
  allowAi?: boolean
  aiIncludedRubPerMonth?: number
}) => {
  if (!tariff?.allowAi) return ''
  const included = Math.max(Number(tariff.aiIncludedRubPerMonth || 0), 0)
  return included > 0
    ? `ИИ (включено до ${formatRubles(included)}/мес)`
    : 'ИИ'
}

export const getTariffFeatures = (tariff: MobileBilling['tariffs'][number]) =>
  [
    tariff.allowCalendarSync && 'Календарь',
    tariff.allowStatistics && 'Статистика',
    tariff.allowDocuments && 'Документы',
    (tariff.allowProposals ?? tariff.allowDocuments) && 'Коммерческие предложения',
    tariff.allowTelephony && 'Телефония',
    tariff.allowCallCoach === true && 'Помощник разговора',
    getAiTariffLabel(tariff),
    tariff.allowAvitoIntegration && 'Avito',
    tariff.allowVkIntegration && 'VK',
    tariff.allowOzonPayIntegration && 'Интернет-эквайринг Ozon Pay',
    tariff.allowPublicLeadApi && 'API заявок',
  ].filter(Boolean) as string[]
