import mongoose from 'mongoose'
import Users from '@models/Users'
import { radistOwner } from '@helpers/radistAccess'
import { sendMultiChannelPushToTenant } from '@server/multiChannelPush'
import { withThread } from '@server/messengerState'
import { configs, connectAccount, hookDigest, partnerKey, positive, problem, validKey } from './radistApi'
import { currentRadistAccess } from './radistRouting'

// В кабинете одна регистрация (включая старые записи с _id кабинета).
// В очереди оператора — только случайная ссылка на текущую заявку.
export const registrations = () => mongoose.connection.db.collection('radistRegistrations')
export const requests = () => mongoose.connection.db.collection('radistRequests')
const forbidden = () => problem('Нет доступа к заявкам Радиста.', 403)
const stale = () => problem('Заявка не ожидает активации. Обновите список.', 409)
const rejectedKey = () => problem('Проверьте ключ: нужен действующий ключ только для компании из заявки с правами на подключения, сообщения и вебхуки.', 422)

export async function assignedOperator() {
  const id = process.env.RADIST_OPERATOR_TENANT_ID
  if (!id || !/^[a-f0-9]{24}$/.test(id)) return null
  const user = await Users.findById(id).select('_id role tenantId archive impersonation').lean()
  return user?.role === 'dev' && radistOwner(user, id) ? id : null
}

export async function requireOperator(context) {
  const { tenantId, user, session } = context || {}
  if (!tenantId || ![user, session?.user].every((u) =>
    u?.role === 'dev' && radistOwner(u, tenantId)) || tenantId !== await assignedOperator())
    throw forbidden()
  return tenantId
}

export async function notifyRequest(tenantId, activated = false) {
  try {
    await sendMultiChannelPushToTenant({
      tenantId,
      source: 'radist_requests',
      payload: {
        title: 'Ведело · Радист',
        body: activated ? 'Доступ подтверждён. Продолжите подключение канала.' : 'Новая заявка требует проверки.',
        data: { url: activated ? '/cabinet/integrations' : '/cabinet/radist-requests' },
      },
    })
  } catch {
    // Уведомление не определяет состояние заявки.
  }
}

async function openRequest({ _id, tenantId, target }) {
  const reg = await registrations().findOne({ _id: target, tenantId: target, operatorId: tenantId,
    requestId: _id, consent: true, disconnected: { $ne: true } })
  if (!reg || await configs().findOne({ _id: target }, { projection: { _id: 1 } })) return null
  return reg
}

export async function listRequests(context) {
  const tenantId = await requireOperator(context)
  const rows = []
  for await (const ref of requests().find({ tenantId })) {
    const reg = await openRequest(ref)
    if (!reg) continue
    const { requestId: id, companyId = null, kind, createdAt } = reg
    rows.push({ id, companyId, kind, createdAt, state: positive(companyId) ? 'waiting' : 'unknown' })
  }
  return { requests: rows }
}

export async function activateRequest(context, input, readContext) {
  const tenantId = await requireOperator(context)
  const { id, apiKey } = input || {}
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || !validKey(apiKey) ||
    Object.keys(input).some((k) => !['id', 'apiKey'].includes(k)))
    throw problem('Проверьте заявку и ключ.')
  const scope = { _id: id, tenantId }
  const ref = await requests().findOne(scope)
  if (!ref) throw stale()
  const { target } = ref
  return withThread(target, 'radist-admin', 'config', async () => {
    const reg = await openRequest(ref)
    if (!positive(reg?.companyId) || !['dev', 'user'].includes(reg.role)) throw stale()
    const { companyId, kind, role } = reg
    const fingerprint = hookDigest(apiKey)
    const verify = async (operator) => {
      const current = await openRequest(ref)
      if (!current || current.companyId !== companyId || current.kind !== kind || current.role !== role ||
        !await requests().findOne({ ...scope, target })) throw stale()
      if (!await mongoose.connection.db.collection('radistCompanyOwners').findOne({ _id: companyId, tenantId: target }) ||
        (await currentRadistAccess(target))?.user.role !== role ||
        await requireOperator(operator) !== tenantId) throw forbidden()
      if (partnerKey(apiKey) || current.revoked?.includes(fingerprint) ||
        (apiKey === process.env.RADIST_CLIENT_API_KEY?.trim() &&
          (target !== process.env.RADIST_CLIENT_TENANT_ID || String(companyId) !== process.env.RADIST_CLIENT_COMPANY_ID)))
        throw rejectedKey()
    }
    await verify(context)
    let cfg
    try {
      cfg = await connectAccount(target, { apiKey, companyId }, true)
    } catch (error) {
      if (!error?.publicError || ![401, 403].includes(error.status)) throw error
      await verify(await readContext())
      throw rejectedKey()
    }
    await verify(await readContext())
    // Только вставка. Даже при потере ответа активная конфигурация закрывает заявку.
    await configs().insertOne({ ...cfg, requestedKind: kind, requestId: id, fingerprint })
    await requests().deleteOne({ ...scope, target })
    await notifyRequest(target, true)
    return { activated: true }
  })
}
