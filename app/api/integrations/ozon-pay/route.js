import OzonPaySettings from '@models/OzonPaySettings'
import { OZON_PAY_VAT_RATES } from '@server/ozonPayClient.mjs'
import { sealOzonCredentials, openOzonCredentials, OzonPayError } from '@server/ozonPayDomain.mjs'
import { ozonPayUrls } from '@server/ozonPayOrders'
import { ozonContext, ozonJson, ozonRoute, readOzonJson, requireOzonPayTariff } from '@server/ozonPayRoutes'

const settingsDto = (tenantId, settings) => ({
  configured: Boolean(settings),
  enabled: settings?.enabled === true,
  accessKey: settings?.accessKey || '',
  vat: settings?.vat || '',
  ...ozonPayUrls(tenantId),
})

const readKey = (value) => typeof value === 'string' ? value.trim() : ''
const isCredential = (value) => /^[\x21-\x7e]{1,256}$/.test(value) && !value.includes('|')

export const GET = ozonRoute(async (request) => {
  const { tenantId } = await ozonContext(request, { owner: true })
  await requireOzonPayTariff(tenantId)
  const settings = await OzonPaySettings.findOne({ _id: tenantId, tenantId }).lean()
  return ozonJson(settingsDto(tenantId, settings))
})

export const PUT = ozonRoute(async (request) => {
  const { tenantId } = await ozonContext(request, { owner: true })
  await requireOzonPayTariff(tenantId)
  const { enabled, accessKey, secretKey, notificationSecretKey, vat } = await readOzonJson(request)
  if (typeof enabled !== 'boolean') throw new OzonPayError('Укажите состояние интеграции')
  const filter = { _id: tenantId, tenantId }
  if (!enabled && accessKey === undefined && secretKey === undefined && notificationSecretKey === undefined && vat === undefined) {
    const settings = await OzonPaySettings.findOneAndUpdate(filter,
      { $set: { enabled: false }, $inc: { revision: 1 } }, { returnDocument: 'after' }).lean()
    return ozonJson(settingsDto(tenantId, settings))
  }

  const current = await OzonPaySettings.findOne(filter).select('+credentials').lean()
  const nextAccessKey = accessKey === undefined ? current?.accessKey : readKey(accessKey)
  const nextVat = vat ?? current?.vat
  if (!isCredential(nextAccessKey || '')) throw new OzonPayError('Укажите идентификатор токена Ozon Pay')
  if (!OZON_PAY_VAT_RATES.includes(nextVat)) throw new OzonPayError('Выберите ставку НДС для услуг')
  const savedKeys = current && nextAccessKey === current.accessKey && (secretKey === undefined || notificationSecretKey === undefined)
    ? openOzonCredentials(current)
    : null
  const nextSecretKey = secretKey === undefined ? savedKeys?.secretKey : readKey(secretKey)
  const nextNotificationKey = notificationSecretKey === undefined ? savedKeys?.notificationSecretKey : readKey(notificationSecretKey)
  if (!isCredential(nextSecretKey || '') || !isCredential(nextNotificationKey || ''))
    throw new OzonPayError('Укажите секретный ключ и ключ подписи уведомлений Ozon Pay')
  const credentials = sealOzonCredentials(tenantId, nextAccessKey, {
    secretKey: nextSecretKey, notificationSecretKey: nextNotificationKey,
  })
  const data = { accessKey: nextAccessKey, vat: nextVat, enabled, credentials }
  const conflict = () => new OzonPayError('Настройки изменились. Обновите страницу и повторите', 409)
  try {
    const settings = current
      ? await OzonPaySettings.findOneAndUpdate({ ...filter, revision: current.revision },
        { $set: data, $inc: { revision: 1 } }, { returnDocument: 'after' }).lean()
      : await OzonPaySettings.create({ ...filter, ...data, revision: 1 })
    if (!settings) throw conflict()
    return ozonJson(settingsDto(tenantId, settings))
  } catch (error) {
    if (error?.code === 11000) throw conflict()
    throw error
  }
})
