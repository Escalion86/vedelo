import { randomBytes } from 'node:crypto'
import mongoose from 'mongoose'
import { hookDigest, partnerCompany, positive, problem } from './radistApi'

const partners = () => mongoose.connection.db.collection('radistPartners')
const previews = () => mongoose.connection.db.collection('radistPreviews')
export const invalidPreview = () => problem('Получите новое обращение и подтвердите отправку.', 409)
export const validReference = (value) => typeof value === 'string' && /^[a-f0-9]{12}$/.test(value)
export const onlyFields = (input, fields) => Object.keys(input).every((key) => fields.includes(key))

function details({ fullName, partnerName, promoCode }) {
  const valid = (value, limit, pattern) => typeof value === 'string' &&
    value.length <= limit && value === value.trim() && pattern.test(value)
  if (!valid(fullName, 180, /^\p{L}[\p{L}\p{M}’'. -]* \p{L}[\p{L}\p{M}’'. -]*$/u) ||
    !valid(partnerName, 128, /^[\p{L}\p{N}«"][\p{L}\p{M}\p{N}«»"’'&()., _-]*$/u) ||
    !valid(promoCode, 64, /^[\p{L}\p{N}][\p{L}\p{N}_-]*$/u)) return null
  return { fullName, partnerName, promoCode }
}

export async function partnerDetails(tenantId) {
  if (!tenantId) return null
  const saved = await partners().findOne({ _id: tenantId, tenantId })
  return details(saved || {
    fullName: process.env.RADIST_PARTNER_FULL_NAME,
    partnerName: process.env.RADIST_PARTNER_NAME,
    promoCode: process.env.RADIST_PARTNER_PROMO_CODE,
  })
}

export async function savePartner(tenantId, input) {
  const partner = details(input)
  if (!partner || !onlyFields(input, ['action', 'fullName', 'partnerName', 'promoCode']))
    throw problem('Проверьте ФИО, имя партнёра и промокод.')
  await partners().updateOne({ _id: tenantId, tenantId }, { $set: partner }, { upsert: true })
  if (JSON.stringify(await partnerDetails(tenantId)) !== JSON.stringify(partner))
    throw problem('Реквизиты изменились. Обновите страницу.', 409)
  return { saved: true }
}

export function validateExisting(input) {
  const { action, companyId, kind, consent, reference } = input
  const fields = ['action', 'companyId', 'kind']
  if (action === 'linkExisting') {
    fields.push('consent', 'reference')
    if (consent !== true || !validReference(reference)) throw problem('Проверьте согласие и код заявки.')
  }
  if (!onlyFields(input, fields) || !positive(companyId) ||
    partnerCompany(companyId) || !['telegram', 'vk_direct', 'max_personal', 'whatsapp'].includes(kind))
    throw problem('Проверьте канал и номер компании.')
}

// Предпросмотр не создаёт регистрацию. В базе только отпечаток, а не текст или код.
export async function confirmPreview(tenantId, operatorId, input, previousId) {
  const partner = await partnerDetails(operatorId)
  if (!partner) throw problem('Оператор ещё не настроил реквизиты партнёра.', 409)
  const { kind, companyId } = input
  const scope = { _id: tenantId, tenantId }
  const binding = { operatorId, kind, companyId, previousId, partnerDigest: hookDigest(JSON.stringify(partner)) }
  if (input.action === 'linkExisting') {
    if (!await previews().findOne({ ...scope, ...binding, digest: hookDigest(input.reference) }))
      throw invalidPreview()
    return
  }
  const reference = randomBytes(6).toString('hex')
  await previews().replaceOne(scope, { ...scope, ...binding, digest: hookDigest(reference) }, { upsert: true })
  const message = `Здравствуйте! Я клиент Радиста, ID ${companyId}.

Подтверждаю, что работаю с партнёром ${partner.fullName} по интеграции с Ведело.

Имя партнёра: ${partner.partnerName}
Промокод: ${partner.promoCode}
Код заявки: ${reference}

Прошу закрепить мою компанию за данным партнёром с сохранением действующей подписки, подключённых мессенджеров и истории переписки.`
  return { message, reference }
}
