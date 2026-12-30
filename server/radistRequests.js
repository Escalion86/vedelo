import mongoose from 'mongoose'
import Users from '@models/Users'
import { radistOwner } from '@helpers/radistAccess'
import { sendMultiChannelPushToTenant } from '@server/multiChannelPush'
import { withThread } from '@server/messengerState'
import { configs, connectAccount, hookDigest, partnerCompany, partnerKey, positive, problem, validKey } from './radistApi'
import { assignedElsewhere, claimCompany, owners, registrations } from './radistOwnership'
import { onlyFields, partnerDetails, savePartner, validReference } from './radistPartner'
import { currentRadistAccess } from './radistRouting'

// В кабинете одна регистрация (включая старые записи с _id кабинета).
// В очереди оператора — только случайная ссылка на текущую заявку.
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

const numberOf = (reg) => reg.existing ? reg.proposedId : reg.companyId
const validCompany = (id) => positive(id) && !partnerCompany(id)
const stateOf = (reg) => reg.existing ? reg.state : validCompany(reg.companyId) ? 'waiting' : 'unknown'

export async function listRequests(context) {
  const tenantId = await requireOperator(context)
  const rows = [], completed = []
  // После активации ссылка очереди удалена. Сверяем текущую регистрацию
  // назначенного оператора с подключением, в том числе для старых заявок.
  const scope = { operatorId: tenantId, disconnected: { $ne: true },
    $or: [{ consent: true }, { existing: true, state: 'rejected' }],
    $expr: { $eq: ['$tenantId', '$_id'] } }
  for await (const reg of registrations().find(scope)) {
    const { requestId: id, tenantId: target, kind, createdAt, existing } = reg
    const companyId = numberOf(reg) ?? null
    const cfg = await configs().findOne({ _id: target }, { projection: { requestId: 1, companyId: 1 } })
    if (cfg ? cfg.requestId !== id || cfg.companyId !== companyId :
      !await requests().findOne({ _id: id, tenantId, target })) continue
    const state = cfg ? 'active' : stateOf(reg)
    const row = { id, companyId, kind, createdAt, state,
      ...(existing ? { existing: true } : {}), ...(state === 'rejected' ? { reason: reg.reason } : {}) }
    if (cfg || state === 'rejected') completed.push(row)
    else rows.push(row)
  }
  return { requests: rows, completed, partner: await partnerDetails(tenantId) }
}

async function decide(reg, input) {
  const { from, state, reason, reference } = input
  if (!reg.existing || reg.state !== from || reg.companyId || reg.claiming) throw stale()
  const fields = ['action', 'id', 'from', 'state']
  const update = { state }
  if (state === 'rejected' && ['linking', 'review', 'waiting'].includes(from)) {
    if (!['ownership', 'partner', 'details'].includes(reason)) throw problem('Выберите причину отказа.')
    fields.push('reason')
    update.reason = reason
    update.consent = false
  } else if (state === 'waiting' && ['linking', 'review'].includes(from)) {
    fields.push('reference')
    if (!validReference(reference)) throw problem('Введите код из подтверждения поддержки Радиста.')
    if (hookDigest(reference) !== reg.referenceDigest) throw problem('Код заявки не совпадает.', 422)
  } else if (state !== 'review' || from !== 'linking') throw problem('Недопустимый переход заявки.', 409)
  if (!onlyFields(input, fields)) throw problem('Проверьте поля решения.')
  const scope = { _id: reg.tenantId, tenantId: reg.tenantId, operatorId: reg.operatorId,
    requestId: reg.requestId, existing: true, proposedId: reg.proposedId, disconnected: false }
  const result = await registrations().updateOne(
    { ...scope, state: from, consent: true, claiming: { $ne: true },
      companyId: { $exists: false }, referenceDigest: reg.referenceDigest },
    { $set: update, ...(state === 'rejected' ? { $unset: { referenceDigest: '' } } : {}) }
  )
  if (!result.matchedCount || !await registrations().findOne({ ...scope, ...update })) throw stale()
  return { updated: true }
}

export async function changeRequest(context, input, readContext) {
  const tenantId = await requireOperator(context)
  const { id, apiKey, action } = input || {}
  if (action === 'savePartner') return savePartner(tenantId, input)
  if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) ||
    (action !== 'decision' && (!validKey(apiKey) || !onlyFields(input, ['id', 'apiKey']))))
    throw problem('Проверьте заявку и ключ.')
  const scope = { _id: id, tenantId }
  const ref = await requests().findOne(scope)
  if (!ref) throw stale()
  const { target } = ref
  return withThread(target, 'radist-admin', 'config', async () => {
    const reg = await openRequest(ref)
    if (!reg || !['dev', 'user'].includes(reg.role)) throw stale()
    if (action === 'decision') {
      if (await requireOperator(await readContext()) !== tenantId) throw forbidden()
      return decide(reg, input)
    }
    const { kind, role, existing } = reg
    const companyId = numberOf(reg)
    if (!validCompany(companyId) || stateOf(reg) !== 'waiting') throw stale()
    const fingerprint = hookDigest(apiKey)
    const verify = async (operator) => {
      const current = await openRequest(ref)
      if (!current || current.existing !== existing || stateOf(current) !== 'waiting' ||
        numberOf(current) !== companyId || current.referenceDigest !== reg.referenceDigest ||
        (existing && current.companyId != null && current.companyId !== companyId) ||
        current.kind !== kind || current.role !== role || !await requests().findOne({ ...scope, target })) throw stale()
      if ((!existing || current.companyId) && !await owners().findOne({ _id: companyId, tenantId: target })) throw stale()
      if ((await currentRadistAccess(target))?.user.role !== role ||
        await requireOperator(operator) !== tenantId) throw forbidden()
      if (await assignedElsewhere(target, companyId) || partnerKey(apiKey) || current.revoked?.includes(fingerprint) ||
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
    if (existing) {
      // При неопределённом исходе резерва разрешён лишь повтор той же активации.
      const filter = { _id: target, tenantId: target, operatorId: tenantId, requestId: id,
        state: 'waiting', existing: true, proposedId: companyId, kind, role, consent: true,
        disconnected: false, referenceDigest: reg.referenceDigest }
      if (!(await registrations().updateOne(filter, { $set: { claiming: true } })).matchedCount) throw stale()
      try {
        await claimCompany(target, companyId)
      } catch (error) {
        if (!error.publicError || error.status !== 403) throw error
        if (!await owners().findOne({ _id: companyId, tenantId: target }))
          await registrations().updateOne(filter, { $unset: { claiming: '' } })
        throw problem('Не удалось закрепить компанию. Проверьте заявку.', 409)
      }
      const saved = await registrations().updateOne({ ...filter, claiming: true },
        { $set: { companyId }, $unset: { claiming: '' } })
      if (!saved.matchedCount) throw stale()
      await verify(await readContext())
    }
    // Только вставка. Даже при потере ответа активная конфигурация закрывает заявку.
    await configs().insertOne({ ...cfg, requestedKind: kind, requestId: id, fingerprint })
    if (!await configs().findOne({ _id: target, companyId, requestId: id, fingerprint })) throw stale()
    await requests().deleteOne({ ...scope, target })
    await notifyRequest(target, true)
    return { activated: true }
  })
}
