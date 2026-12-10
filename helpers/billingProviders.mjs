const WEB_BILLING_PROVIDERS = Object.freeze({
  tochka: Object.freeze({
    id: 'tochka',
    title: 'Точка Банк',
    paymentButtonLabel: 'Оплатить через Точку',
  }),
  'ozon-pay': Object.freeze({
    id: 'ozon-pay',
    title: 'Ozon Банк',
    paymentButtonLabel: 'Оплатить через Ozon Pay',
  }),
  yookassa: Object.freeze({
    id: 'yookassa',
    title: 'ЮKassa',
    paymentButtonLabel: 'Оплатить через ЮKassa',
  }),
})

export const PRIMARY_WEB_BILLING_PROVIDER = WEB_BILLING_PROVIDERS.tochka
export const BILLING_PROVIDER_OPTIONS = Object.freeze(Object.values(WEB_BILLING_PROVIDERS))

export const getWebBillingProvider = (id) =>
  typeof id === 'string' && Object.hasOwn(WEB_BILLING_PROVIDERS, id)
    ? WEB_BILLING_PROVIDERS[id]
    : null

export const getVisibleWebBillingProviders = ({ isDeveloper = false, paymentProvider } = {}) => {
  const active = getWebBillingProvider(paymentProvider) || PRIMARY_WEB_BILLING_PROVIDER
  return isDeveloper && active.id !== 'yookassa'
    ? [active, WEB_BILLING_PROVIDERS.yookassa]
    : [active]
}
