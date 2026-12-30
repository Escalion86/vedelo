import mongoose from 'mongoose'
import { configs, partnerCompany, positive, problem } from './radistApi'

export const registrations = () => mongoose.connection.db.collection('radistRegistrations')
export const owners = () => mongoose.connection.db.collection('radistCompanyOwners')
const denied = () => problem('Недопустимая привязка компании.', 403)

export async function assignedElsewhere(tenantId, companyId) {
  if (String(companyId) !== process.env.RADIST_CLIENT_COMPANY_ID ||
    !process.env.RADIST_CLIENT_TENANT_ID || tenantId === process.env.RADIST_CLIENT_TENANT_ID) return false
  // Смена назначения не отменяет резерв или действующее подключение старого пилота.
  const options = { projection: { _id: 1 } }
  return !await owners().findOne({ _id: companyId, tenantId }, options) &&
    !await configs().findOne({ _id: tenantId, companyId }, options)
}

export async function occupied(tenantId, companyId) {
  const filter = { companyId, _id: { $ne: tenantId } }
  const options = { projection: { _id: 0, companyId: 1 } }
  return await configs().findOne(filter, options) || await registrations().findOne(filter, options)
}
// Резервирование номера не снимается при локальном отключении: у кабинета остаётся архив.
export async function claimCompany(tenantId, companyId) {
  if (!positive(companyId) || partnerCompany(companyId) ||
    await assignedElsewhere(tenantId, companyId) || await occupied(tenantId, companyId)) throw denied()
  try {
    await owners().updateOne(
      { _id: companyId, tenantId },
      { $setOnInsert: { tenantId } },
      { upsert: true }
    )
  } catch (error) {
    if (error.code === 11000) throw denied()
    throw error
  }
}
