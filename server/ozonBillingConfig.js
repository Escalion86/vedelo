import { OZON_PAY_VAT_RATES } from './ozonPayClient.mjs'

export const OZON_BILLING_PROVIDER = 'ozon-pay'

const readKey = (name) => String(process.env[name] || '').trim()
const validKey = (value) => /^[\x21-\x7e]{1,256}$/.test(value) && !value.includes('|')

export function getOzonBillingCredentials() {
  const accessKey = readKey('OZON_BILLING_ACCESS_KEY')
  const secretKey = readKey('OZON_BILLING_SECRET_KEY')
  const notificationSecretKey = readKey('OZON_BILLING_NOTIFICATION_SECRET_KEY')
  if (![accessKey, secretKey, notificationSecretKey].every(validKey)) return null
  return { accessKey, secretKey, notificationSecretKey, vat: readKey('OZON_BILLING_VAT') }
}

export function isOzonBillingConfigured() {
  const settings = getOzonBillingCredentials()
  return Boolean(settings && OZON_PAY_VAT_RATES.includes(settings.vat))
}
