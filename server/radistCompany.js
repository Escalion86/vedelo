import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'
import {
  configs,
  connectAccount,
  hookDigest,
  unseal,
  partnerCompany,
  partnerKey,
  partnerReady,
  positive,
  problem,
  registerPartnerClient,
  validKey,
} from './radistApi'
import { currentRadistAccess } from './radistRouting'
import { assignedOperator, notifyRequest, requests } from './radistRequests'
import { claimCompany, occupied, owners, registrations } from './radistOwnership'
import { confirmPreview, invalidPreview, partnerDetails, validateExisting } from './radistPartner'

export { claimCompany } from './radistOwnership'
const denied = () => problem('Недопустимая привязка компании.', 403)
const uncertain = () =>
  Object.assign(problem('Результат регистрации неизвестен. Нужна проверка оператором.', 409), {
    wizardCode: 'registration_unknown',
  })
export async function requireRadistAccess(tenantId, role) {
  const access = await currentRadistAccess(tenantId)
  if (!access || (role && role !== access.user.role)) throw problem('Нет доступа', 403)
  return access.user.role
}

// В старом пилоте до привязки сохранялись только _id кабинета и номер компании.
function legacyRegistration(reg, tenantId) {
  return reg?._id === tenantId && positive(reg.companyId) && !partnerCompany(reg.companyId) &&
    Object.keys(reg).length === 2
}
function serverBinding(tenantId) {
  const companyId = Number(process.env.RADIST_CLIENT_COMPANY_ID)
  const apiKey = process.env.RADIST_CLIENT_API_KEY?.trim()
  if (
    process.env.RADIST_CLIENT_TENANT_ID === tenantId &&
    positive(companyId) &&
    String(companyId) === process.env.RADIST_CLIENT_COMPANY_ID &&
    !partnerCompany(companyId) &&
    validKey(apiKey) &&
    !partnerKey(apiKey)
  )
    return { companyId, apiKey }
}
export async function companyStatus(tenantId, cfg) {
  const reg = !cfg && (await registrations().findOne({ _id: tenantId }))
  const companyId = cfg?.companyId || reg?.companyId || null
  const legacy = legacyRegistration(reg, tenantId)
  const disconnected = reg?.disconnected === true || (legacy &&
    !await occupied(tenantId, companyId) && !await owners().findOne(
      { _id: companyId, tenantId: { $ne: tenantId } }, { projection: { _id: 1 } }
    ))
  const existing = reg?.existing && !disconnected
  const operator = !cfg && (!reg || disconnected || (existing && reg.state === 'rejected')) &&
    partnerReady() && await assignedOperator()
  const available = Boolean(operator)
  const canBind = !cfg && !reg && !!serverBinding(tenantId) &&
    (await currentRadistAccess(tenantId))?.user.role === 'dev'
  return {
    state: cfg ? 'ready' : !reg ? 'empty' : disconnected ? 'disconnected' :
      existing ? reg.state : companyId && !legacy ? 'waiting' : 'unknown',
    companyId: existing ? reg.proposedId : companyId,
    ...(existing && reg.state === 'rejected' ? { reason: reg.reason } : {}),
    requestedKind: cfg?.requestedKind || reg?.kind || null,
    canLinkExisting: !disconnected && available && Boolean(await partnerDetails(operator)),
    canRegister: !reg && !!available,
    canRequestAccess: disconnected && !!available,
    canBind,
    canStart: !!cfg && !partnerCompany(companyId),
  }
}
function registrationBody(input) {
  const { name, companyName, email, phone, consent } = input
  const text = (value, max) =>
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= max &&
    value === value.trim() &&
    !/\p{C}/u.test(value)
  if (
    consent !== true ||
    !text(name, 255) ||
    !/^\p{L}[\p{L}\p{M}.'’ -]* \p{L}[\p{L}\p{M}.'’ -]*$/u.test(name) ||
    !text(companyName, 128) ||
    /[<>]/.test(companyName) ||
    !text(phone, 16) ||
    !/^\+[1-9]\d{9,14}$/.test(phone) ||
    !text(email, 254) ||
    !/^[a-z0-9_+%-]+(?:\.[a-z0-9_+%-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(
      email
    ) ||
    email.indexOf('@') > 64
  )
    throw problem('Проверьте контактные данные и согласие на их передачу.')
  return { name, company_name: companyName, email, phone }
}
export async function disconnectCompany(cfg) {
  const { _id, companyId, requestId, fingerprint } = cfg
  if (!partnerCompany(companyId)) await claimCompany(_id, companyId)
  // Закрываем заявку до удаления ключа, даже если удаление из очереди ранее прервалось.
  const scope = requestId
    ? { _id, tenantId: _id, companyId, requestId }
    : { _id, companyId, requestId: { $exists: false } }
  // В старом пилоте у регистрации не было ссылки на очередь. Служебная привязка
  // без регистрации остаётся отдельной и не создаёт заявки при отключении.
  if (requestId || await registrations().findOne(scope)) {
    const result = await registrations().updateOne(
      scope,
      {
        $set: { tenantId: _id, disconnected: true, requestId: requestId || randomUUID() },
        $addToSet: { revoked: fingerprint || hookDigest(unseal(cfg)) },
      }
    )
    if (!result.matchedCount) throw denied()
  }
  await configs().deleteOne({ _id, companyId, credentials: cfg.credentials })
  await mongoose.connection.db.collection('radistWizardQr').deleteOne({ tenantId: _id, companyId })
}

async function requestCompany(tenantId, input, reg, role) {
  const { action, consent, kind } = input
  const create = action === 'register'
  const allowed = ['action', 'consent', 'kind']
  if (create) allowed.push('name', 'companyName', 'phone', 'email')
  if (Object.keys(input).some((k) => !allowed.includes(k)) || consent !== true ||
    !['telegram', 'vk_direct', 'max_personal', 'whatsapp'].includes(kind))
    throw problem('Проверьте канал и согласие.')
  const body = create && registrationBody(input)
  if (reg?.existing && !reg.disconnected) throw invalidPreview()
  if (reg && !reg.companyId) throw uncertain()
  const legacy = legacyRegistration(reg, tenantId)
  if (reg && !reg.disconnected && !legacy) return
  if ((create && reg) || (!create && !reg)) throw problem('Обновите состояние заявки.', 409)
  const operatorId = await assignedOperator()
  if (!partnerReady() || !operatorId) throw problem('Регистрация недоступна.', 503)
  await requireRadistAccess(tenantId, role)
  const requestId = randomUUID()
  const ref = { _id: requestId, tenantId: operatorId, target: tenantId }
  const scope = { _id: tenantId, tenantId, requestId }
  const fields = { requestId, operatorId, kind, consent, role, createdAt: new Date(), disconnected: false }
  // Ссылка без соответствующего намерения невидима. До отправки резервируем кабинет.
  if (!create) {
    if (!legacy && (reg.tenantId !== tenantId || reg.disconnected !== true || !reg.requestId)) throw denied()
    await claimCompany(tenantId, reg.companyId)
  }
  await requests().insertOne(ref)
  if (!create) {
    const filter = legacy
      ? { _id: tenantId, companyId: reg.companyId, $expr: { $eq: [{ $size: { $objectToArray: '$$ROOT' } }, 2] } }
      : { _id: tenantId, tenantId, companyId: reg.companyId, disconnected: true, requestId: reg.requestId }
    const result = await registrations().updateOne(filter, {
      $set: { ...fields, tenantId },
      $unset: { existing: '', proposedId: '', referenceDigest: '', state: '', reason: '' },
    })
    if (!result.matchedCount) {
      await requests().deleteOne(ref)
      throw denied()
    }
    return notifyRequest(operatorId)
  }
  await registrations().insertOne({ ...scope, ...fields })
  try {
    const result = await registerPartnerClient(body)
    if (!positive(result?.id) || partnerCompany(result.id) || result.is_partner) throw uncertain()
    await claimCompany(tenantId, result.id)
    const saved = await registrations().updateOne(scope, { $set: { companyId: result.id } })
    if (!saved.matchedCount) throw uncertain()
  } catch (error) {
    if (error.wizardCode === 'email_exists' ||
      (error.wizardCode === 'provider_error' && [400, 401, 403, 422, 429].includes(error.status))) {
      await registrations().deleteOne({ ...scope, companyId: { $exists: false } })
      await requests().deleteOne(ref)
      throw error
    }
    await notifyRequest(operatorId)
    throw uncertain()
  }
  await notifyRequest(operatorId)
}

async function existingCompany(tenantId, input, reg, role) {
  validateExisting(input)
  const { action, companyId: proposedId, kind, reference } = input
  const operatorId = await assignedOperator()
  if (!operatorId || !partnerReady()) throw problem('Подключение недоступно.', 409)
  if (reg && (!reg.existing || reg.state !== 'rejected' || reg.companyId || reg.disconnected)) {
    if (action === 'linkExisting' && reg.existing && reg.operatorId === operatorId &&
      reg.role === role && reg.kind === kind && reg.proposedId === proposedId &&
      reg.referenceDigest === hookDigest(reference) && !reg.disconnected && reg.consent) return
    throw invalidPreview()
  }
  const preview = await confirmPreview(tenantId, operatorId, input, reg?.requestId || null)
  if (preview) return preview
  await requireRadistAccess(tenantId, role)
  if (await assignedOperator() !== operatorId) throw invalidPreview()
  const requestId = randomUUID()
  const ref = { _id: requestId, tenantId: operatorId, target: tenantId }
  const scope = { _id: tenantId, tenantId }
  const fields = { ...scope, requestId, operatorId, kind, role, createdAt: new Date(),
    existing: true, proposedId, referenceDigest: hookDigest(reference),
    consent: true, disconnected: false, state: 'linking' }
  await requests().insertOne(ref)
  if (reg) {
    const result = await registrations().replaceOne({ ...scope, requestId: reg.requestId,
      existing: true, state: 'rejected', companyId: { $exists: false } }, fields)
    if (!result.matchedCount) throw invalidPreview()
    await requests().deleteOne({ _id: reg.requestId, tenantId: reg.operatorId, target: tenantId })
  } else await registrations().insertOne(fields)
  await notifyRequest(operatorId)
}

export async function setupCompany(tenantId, input, role) {
  const reg = await registrations().findOne({ _id: tenantId })
  if (['previewExisting', 'linkExisting'].includes(input.action))
    return existingCompany(tenantId, input, reg, role)
  if (['register', 'requestAccess'].includes(input.action))
    return requestCompany(tenantId, input, reg, role)
  if (role !== 'dev' || reg) throw denied()
  const binding = input.action === 'bindServer'
    ? serverBinding(tenantId)
    : { apiKey: input.apiKey, companyId: input.companyId }
  if (!binding) throw denied()
  if (
    typeof binding.apiKey === 'string' &&
    binding.apiKey.trim() === process.env.RADIST_CLIENT_API_KEY?.trim()
  ) {
    const assigned = serverBinding(tenantId)
    if (!assigned || (binding.companyId != null && binding.companyId !== assigned.companyId))
      throw denied()
    binding.companyId = assigned.companyId
  }
  const next = await connectAccount(tenantId, {
    apiKey: binding.apiKey,
    companyId: binding.companyId,
  })
  if (next.companies) return next
  await requireRadistAccess(tenantId, 'dev')
  await claimCompany(tenantId, next.companyId)
  await configs().insertOne(next)
}
