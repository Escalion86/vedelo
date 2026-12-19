import { createHash } from 'node:crypto'
import { isObjectIdOrHexString } from 'mongoose'
import Clients from '@models/Clients'
import PersonalItems from '@models/PersonalItems'
import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import { personalCalendarJob, schedulePersonalCalendarSync } from '@server/personalCalendarSync'
import { PersonalItemInputError, personalItemDto, personalItemFields } from './personalItems'

const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const json = (body, status) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } })
const success = (item) => json({ success: true, data: personalItemDto(item) }, 200)
const fail = (error, status = 400) => json({ success: false, error }, status)
const notFound = () => fail('Запись не найдена.', 404)
const conflict = (item, error = 'Запись уже изменилась. Обновите список.') =>
  json({ success: false, error, data: personalItemDto(item) }, 409)

const withOwner = (handler) => async (request, context) => {
  try {
    const { user, tenantId } = await getRequestContext(request)
    if (!isObjectIdOrHexString(user?._id) || !isObjectIdOrHexString(tenantId))
      return fail('Не авторизован', 401)
    const scope = { tenantId, ownerUserId: user._id }
    if (context?.params) {
      const { id } = await context.params
      if (id !== undefined && !isObjectIdOrHexString(id)) return notFound()
      if (id) scope._id = id
    }
    await dbConnect()
    return await handler(request, scope)
  } catch (error) {
    if (error instanceof PersonalItemInputError) return fail(error.message)
    return fail('Не удалось обработать запись. Повторите попытку.', 500)
  }
}

const readInput = async (request) => {
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw new PersonalItemInputError('Проверьте данные записи.')
  return body
}

const checkClient = async (tenantId, clientId) => {
  if (clientId && !(await Clients.exists({ tenantId, _id: clientId })))
    throw new PersonalItemInputError('Выбранный клиент недоступен.')
}

export const listPersonalItems = withOwner(async (request, scope) => {
  const includeDeleted = new URL(request.url).searchParams.get('includeDeleted') === '1'
  const filter = includeDeleted ? scope : { ...scope, deletedAt: null }
  const items = await PersonalItems.find(filter).sort({ updatedAt: -1, _id: -1 }).lean()
  return json({ success: true, data: items.map(personalItemDto) }, 200)
})

export const getPersonalItem = withOwner(async (_request, scope) => {
  if (!scope._id) return notFound()
  const item = await PersonalItems.findOne({ ...scope, deletedAt: null }).lean()
  return item ? success(item) : notFound()
})

export const personalItemId = (scope, requestId) =>
  hash(['personal-item', scope.tenantId, scope.ownerUserId, requestId]).slice(0, 24)

export async function insertPersonalItem(scope, body, receipt) {
  if (!scope.tenantId || !scope.ownerUserId) return notFound()
  const { requestId } = body
  if (typeof requestId !== 'string' || !/^[a-z\d_.:-]{1,128}$/i.test(requestId))
    return fail('Нужен идентификатор создания записи.')

  const fields = personalItemFields(body)
  // The built-in unique _id reserves this request even on a standalone MongoDB
  // and after deletion. Distinct owners can safely use the same requestId.
  const _id = personalItemId(scope, requestId)
  const creationFingerprint = hash(fields)
  const find = () => PersonalItems.findOne({ ...scope, _id }).select('+creationFingerprint').lean()
  const replay = (item) => item.creationFingerprint === creationFingerprint
    ? success(item)
    : conflict(item, 'С этим идентификатором уже создана другая запись.')
  const existing = await find()
  if (existing) return replay(existing)
  await checkClient(scope.tenantId, fields.clientId)
  const calendarJob = await personalCalendarJob(scope, fields)
  try {
    const item = await PersonalItems.create({
      ...scope,
      _id,
      requestId,
      creationFingerprint,
      ...(receipt && { aiEditReceipts: [receipt] }),
      ...fields,
      ...(calendarJob && { calendarJob }),
      completedAt: fields.status === 'completed' ? new Date() : null,
    })
    schedulePersonalCalendarSync(item, calendarJob)
    return success(item)
  } catch (error) {
    if (error.code !== 11000) throw error
    const winner = await find()
    if (!winner) throw error
    return replay(winner)
  }
}

export const createPersonalItem = withOwner(async (request, scope) =>
  insertPersonalItem(scope, await readInput(request)))

const buildUpdate = async (body, current, updateFingerprint) => {
  const fields = personalItemFields(body, current)
  if (fields.clientId !== (current.clientId?.toString() ?? null))
    await checkClient(current.tenantId, fields.clientId)
  const update = {
    $set: {
      ...fields,
      updateFingerprint,
      completedAt: fields.status === 'completed' ? current.completedAt ?? new Date() : null,
    },
    $inc: { syncVersion: 1 },
  }
  if (fields.status !== current.status) update.$set.reminderLeaseUntil = null
  if (fields.remindAt?.getTime() !== current.remindAt?.getTime()) {
    update.$inc.reminderVersion = 1
    update.$set.reminderLeaseUntil = null
    update.$set.reminderSentAt = null
  }
  return update
}

// Keep only the identity and receipts needed to reconcile offline retries.
const tombstone = () => ({
  $inc: { syncVersion: 1, reminderVersion: 1 },
  $set: { deletedAt: new Date(), reminderLeaseUntil: null, reminderSentAt: null },
  $unset: {
    title: 1, description: 1, clientId: 1, startAt: 1, endAt: 1, timeZone: 1,
    remindAt: 1, status: 1, completedAt: 1, updateFingerprint: 1,
  },
})

// Only server-prepared changes may carry a receipt. The HTTP payload cannot set it.
export async function savePersonalItemChanges(scope, body, { remove = false, receipt } = {}) {
  if (!scope._id || !scope.tenantId || !scope.ownerUserId) return notFound()
  const { syncVersion } = body
  if (!Number.isSafeInteger(syncVersion) || syncVersion < 1)
    return fail('Нужна актуальная версия записи.')
  const fingerprint = hash(Object.keys(body).sort().map((key) => [key, body[key]]))
  const find = () => PersonalItems.findOne(scope).select('+updateFingerprint +calendarLinks').lean()
  const reconcile = (item) => {
    if (!item) return notFound()
    const sameWrite = remove ? item.deletedAt : item.updateFingerprint === fingerprint
    return sameWrite && item.syncVersion === syncVersion + 1 ? success(item) : conflict(item)
  }
  const current = await find()
  if (!current || current.deletedAt || current.syncVersion !== syncVersion)
    return reconcile(current)
  const changes = remove ? tombstone() : await buildUpdate(body, current, fingerprint)
  if (receipt) changes.$addToSet = { aiEditReceipts: receipt }
  const calendarJob = await personalCalendarJob(scope, changes.$set, current)
  if (calendarJob) changes.$set.calendarJob = calendarJob
  const item = await PersonalItems.findOneAndUpdate(
    { ...scope, deletedAt: null, syncVersion },
    changes,
    { returnDocument: 'after' }
  ).lean()
  if (!item) return reconcile(await find())
  schedulePersonalCalendarSync(item, calendarJob, current)
  return success(item)
}

const mutate = (remove) => withOwner(async (request, scope) =>
  savePersonalItemChanges(scope, await readInput(request), { remove }))

export const updatePersonalItem = mutate(false)
export const deletePersonalItem = mutate(true)
