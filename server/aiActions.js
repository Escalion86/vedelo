import mongoose from 'mongoose'
import AiActionPlans from '@models/AiActionPlans'
import AiEditPlans from '@models/AiEditPlans'
import Clients from '@models/Clients'
import Events from '@models/Events'
import Transactions from '@models/Transactions'
import PersonalItems from '@models/PersonalItems'
import { AI_EDIT_FIELDS, editError, validateAiEditPatch, validateAiTransactionFields } from '@helpers/aiEditContract.mjs'
import { paymentAmountCorrection } from '@helpers/aiTransactionRequest.mjs'
import { paymentSummary } from '@helpers/paymentSummary.mjs'
import { findClientByAiContacts, hasAiClientContacts, normalizeAiClientContacts } from '@helpers/aiEventDraftContacts.mjs'
import { transactionEventFilter, transactionsForEvent } from '@helpers/transactionAllocations.mjs'
import { paymentFingerprint, planDto as eventPlanDto, prepareAiEdit, versionFilter } from '@server/aiEdit'
import { clientLabel, personalLabels, prepareRecordEdit, recordEditTarget, recordScope } from '@server/aiRecordEdit'
import { isAiWorkChain, prepareAiWorkChain } from '@server/aiWorkChain'
import { insertPersonalItem, personalItemId, savePersonalItemChanges } from '@server/personalItemRoutes'
import { normalizeAdditionalEvents } from '@server/eventApiNormalization'
import { getGoogleCalendarSyncAccount, getGoogleCalendarSyncCreateFields, scheduleGoogleCalendarSync } from '@server/googleCalendarSyncQueue'
import { recordCrmItemCreated } from '@server/acquisitionFunnel'
import { recordActivityHistory } from '@server/activityHistory'
import { notifyTaskCreated } from '@server/taskPushNotifications'

const models = { event: Events, client: Clients, transaction: Transactions, personalItem: PersonalItems }
const labels = {
  status: 'Статус', kind: 'Тип', timeZone: 'Часовой пояс', preferredContactChannel: 'Канал связи',
  max: 'MAX', telegramPhone: 'Прежний телефон Telegram',
  telegramPhoneUnavailable: 'Telegram недоступен по телефону', maxPhoneUnavailable: 'MAX недоступен по телефону',
  ...personalLabels,
}
const scopeFor = ({ tenantId, userId }) => ({ tenantId, userId })
const personalScope = ({ tenantId, userId }) => ({ tenantId, ownerUserId: userId })
const planScope = (args, id) => {
  if (typeof id !== 'string' || !/^[a-f\d]{24}$/i.test(id)) throw editError('Некорректный план')
  return { ...scopeFor(args), _id: id }
}
const conflict = () => editError('Данные изменились. Проверьте уже выполненные действия и подготовьте оставшиеся заново.', 409)
const previewExpiry = () => new Date(Date.now() + 30 * 60 * 1000)
const untouched = () => ({ executionStartedAt: null, 'completed.0': { $exists: false }, expiresAt: { $gt: new Date() } })
const receiptFor = (plan, index) => String(plan._id) + ':' + index

function dto(plan) {
  const created = plan.steps.filter(step => step.entity === 'transaction' && step.operation === 'create')
  const { income, expense, profit } = paymentSummary(created.map(step => step.patch))
  return {
    actionPlan: true, planId: String(plan._id), title: plan.title,
    completed: [...plan.completed].sort((a, b) => a - b),
    done: plan.completed.length === plan.steps.length,
    canRevise: !plan.executionStartedAt,
    ...(created.length && { transactionSummary: { count: created.length, income, expense, net: profit } }),
    steps: plan.steps.map(({ entity, operation, description, patch, before, kind }) => ({
      entity, operation, description: description || '',
      ...(entity === 'personalItem' && { kind: kind || patch.kind }),
      changes: Object.entries(patch)
        .filter(([, value]) => operation !== 'create' || (value != null && value !== '' && (!Array.isArray(value) || value.length)))
        .map(([field, after]) => ({
          field, label: AI_EDIT_FIELDS[entity]?.[field] || labels[field] || field,
          before: before?.[field] ?? null, after,
        })),
    })),
  }
}

function links(plan) {
  const client = plan.steps.find(step => step.entity === 'client' && step.operation === 'create')
  const event = plan.steps.find(step => step.entity === 'event')
  return { client, event, clientId: client?.id || plan.existingClientId || null }
}

function createFields(plan, step) {
  const { clientId, event } = links(plan)
  return {
    ...step.patch, _id: step.id, tenantId: plan.tenantId, syncVersion: 1,
    ...(step.entity !== 'client' && { clientId }),
    ...(step.entity === 'transaction' && {
      eventId: event.id, aiEditPaymentFingerprint: paymentFingerprint(event.id, step.patch),
    }),
  }
}

async function checkDependencies(plan, access) {
  const { tenantId } = plan
  const { clientId, event, client } = links(plan)
  const pending = plan.steps.filter((_, index) => !plan.completed.includes(index))
  const update = pending.find(step => step.operation === 'update')
  if (update && !await models[update.entity].exists({
    ...recordScope(plan, update), _id: update.id, ...versionFilter(update.before),
  })) throw conflict()
  const linkedId = clientId || pending[0]?.before?.clientId
  if (linkedId && !pending.includes(client) && !await Clients.exists({ tenantId, _id: linkedId }))
    throw editError('Связанный клиент недоступен. Проверьте карточку клиента.', 409)
  if (client && pending.includes(client) && hasAiClientContacts(normalizeAiClientContacts(client.patch))) {
    const clients = await Clients.find({ tenantId, _id: { $ne: client.id } })
      .select('phone whatsapp viber email vk telegram instagram').lean()
    if (findClientByAiContacts(clients, client.patch))
      throw editError('Уже есть клиент с такими контактами. Проверьте совпадение.', 409)
  }
  if (!event) return
  if (pending.includes(event)) {
    if (Number.isFinite(access.eventsPerMonth) && access.eventsPerMonth > 0) {
      const now = new Date()
      const month = offset => new Date(now.getFullYear(), now.getMonth() + offset, 1)
      const count = await Events.countDocuments({ tenantId, createdAt: { $gte: month(0), $lt: month(1) } })
      if (count >= access.eventsPerMonth) throw editError('Достигнут месячный лимит по тарифу', 403)
    }
    if (event.patch.eventDate && await Events.exists({
      tenantId, _id: { $ne: event.id }, clientId, eventDate: new Date(event.patch.eventDate),
      eventType: event.patch.eventType || '', status: { $in: ['draft', 'active'] },
    })) throw editError('Найдена похожая запись на это время. Проверьте её перед созданием.', 409)
  } else if (!await Events.exists({
    tenantId, _id: event.id, clientId, status: 'active',
    aiEditReceipts: receiptFor(plan, plan.steps.indexOf(event)),
  })) throw conflict()
  const payments = pending.filter(step => step.entity === 'transaction')
  if (!payments.length) return
  if (event.patch.status !== 'active') throw editError('Подтвердите заявку перед добавлением транзакций')
  const fingerprints = new Map(payments.map(step => [paymentFingerprint(event.id, step.patch), step.id]))
  const rows = await Transactions.find({ tenantId, ...transactionEventFilter(event.id) })
    .select('eventId allocations amount category type paymentMethod date +aiEditPaymentFingerprint').lean()
  if (payments.length !== fingerprints.size || transactionsForEvent(rows, event.id).some(row => {
    const id = fingerprints.get(paymentFingerprint(event.id, row)) || fingerprints.get(row.aiEditPaymentFingerprint)
    return id && String(row._id) !== id
  })) throw editError('Найдены похожие транзакции. Проверьте оплаты перед повтором.', 409)
}

export function aiActionTarget(text) {
  return isAiWorkChain(text) ? { chain: true } : recordEditTarget(text)
}

export async function prepareAiActions(args, previous) {
  const { target, text, access, inputSource } = args
  const draft = target.chain ? await prepareAiWorkChain({
    ...args, previousSteps: previous?.steps.map(({ entity, operation, patch }) => ({ entity, operation, patch })),
  }) : await prepareRecordEdit({ ...args, previous: previous?.steps[0] })
  if (!draft.steps?.length) return draft
  if (previous && (String(previous.existingClientId || '') !== String(draft.existingClientId || '') ||
    previous.steps.length !== draft.steps.length || previous.steps.some((step, index) =>
      step.entity !== draft.steps[index].entity || step.operation !== draft.steps[index].operation)))
    return { question: 'Уточнение меняет состав действий или клиента. Подготовьте новый запрос.' }
  const plan = new AiActionPlans({
    ...scopeFor(args), ...draft, requestText: text, inputSource, expiresAt: previewExpiry(),
  })
  let name = ''
  if (plan.existingClientId) {
    const existing = await Clients.findOne({ tenantId: plan.tenantId, _id: plan.existingClientId })
      .select('firstName secondName thirdName phone').lean()
    if (!existing) throw conflict()
    name = clientLabel(existing)
  }
  for (const step of plan.steps) {
    if (step.operation === 'create') {
      step.id = new mongoose.Types.ObjectId().toString()
      if (step.entity === 'personalItem') {
        step.requestId = 'ai:' + plan._id
        step.id = personalItemId(personalScope(plan), step.requestId)
      }
      if (step.entity === 'client') name = clientLabel(step.patch)
      else if (step.entity === 'transaction') step.description = 'К новой записи · ' + (links(plan).event.patch.eventType || 'Без названия')
      else if (name) step.description = 'Клиент · ' + name
    }
    if (step.entity !== 'personalItem') {
      const fields = step.operation === 'create' ? createFields(plan, step) :
        { ...step.before, ...step.patch, tenantId: plan.tenantId }
      await new models[step.entity](fields).validate()
    }
  }
  await checkDependencies(plan, access)
  await plan.save()
  return dto(plan)
}

async function reviseAmount(previous, correction, text, access, actionPlan) {
  const payments = previous.steps.filter(step => step.entity === 'transaction')
  const target = payments[correction.index]
  if (!target) return { question: 'Такой транзакции в плане нет. Уточните номер операции.' }
  if (target.contractRemainder !== undefined)
    return { question: 'Сумма полной оплаты рассчитана по остатку договора. Для другой суммы подготовьте отдельный платёж.' }
  const { amount } = validateAiEditPatch('transaction', { amount: correction.amount })
  validateAiTransactionFields({ ...target.patch, amount }, target.before)
  const steps = previous.steps.map(step => step === target
    ? { ...step, patch: { ...step.patch, amount } } : step)
  // Only previously validated, server-owned fields are reused. The old
  // preview is invalidated below before the replacement id leaves the server.
  const base = { ...scopeFor(previous), steps, inputSource: previous.inputSource,
    requestText: text, expiresAt: previewExpiry() }
  if (actionPlan) {
    const plan = new AiActionPlans({ ...base, title: previous.title, existingClientId: previous.existingClientId })
    await checkDependencies(plan, access)
    await plan.save()
    return dto(plan)
  }
  const { tenantId, eventId, eventSnapshot, serviceNames, clientName, timeZone } = previous
  if (!await Events.exists({ tenantId, _id: eventId, ...versionFilter(eventSnapshot) })) throw conflict()
  const created = steps.filter(step => step.entity === 'transaction' && step.operation === 'create')
  if (new Set(created.map(step => paymentFingerprint(eventId, step.patch))).size !== created.length)
    return { question: 'Получились одинаковые транзакции. Проверьте сумму и номер операции.' }
  return eventPlanDto(await AiEditPlans.create({ ...base, eventId, eventSnapshot, serviceNames, clientName, timeZone }))
}

export async function reviseAiPlan(args, id, actionPlan) {
  const Model = actionPlan ? AiActionPlans : AiEditPlans
  const scope = planScope(args, id)
  const previous = await Model.findOne({ ...scope, ...untouched() }).lean()
  if (!previous?.requestText) throw editError('План устарел или уже выполняется. Проверьте результат.', 409)
  const text = previous.requestText + '\nУточнение: ' + args.text
  if (text.length > 12000) throw editError('Слишком длинное уточнение. Сократите запрос.')
  const base = { ...scopeFor(args), text, inputSource: previous.inputSource }
  const first = previous.steps[0]
  const correction = paymentAmountCorrection(args.text)
  let result
  if (correction && previous.steps.some(step => step.entity === 'transaction')) {
    result = await reviseAmount(previous, correction, text, args.access, actionPlan)
  } else if (actionPlan) {
    result = await prepareAiActions({
      ...base, access: args.access,
      target: first.operation === 'create' ? { chain: true } : { entity: first.entity, kind: first.kind },
      recordTarget: { entity: first.entity, id: first.id },
    }, previous)
  } else {
    result = await prepareAiEdit({ ...base, eventId: String(previous.eventId), previous })
  }
  if (!result.planId) return result
  // Only one revision or confirmation can claim the original preview.
  const replaced = await Model.deleteOne({ ...scope, ...untouched() })
  if (!replaced.deletedCount) {
    await Model.deleteOne({ ...planScope(args, result.planId), ...untouched() })
    throw conflict()
  }
  return result
}

async function hasReceipt(plan, index) {
  const step = plan.steps[index]
  return models[step.entity].exists({
    tenantId: plan.tenantId, _id: step.id, aiEditReceipts: receiptFor(plan, index),
    ...(step.entity === 'personalItem' && personalScope(plan)),
  })
}

async function recover(plan) {
  for (let index = 0; index < plan.steps.length; index++) {
    if (!plan.completed.includes(index) && await hasReceipt(plan, index)) plan.completed.push(index)
  }
  return dto(plan)
}

export async function pendingAiActions(args) {
  const rows = await AiActionPlans.find({
    ...scopeFor(args), executionStartedAt: { $ne: null }, doneAt: null,
  }).sort({ executionStartedAt: -1 }).limit(20).lean()
  return { plans: await Promise.all(rows.map(recover)) }
}

async function writeStep(plan, index, { context, req, access }) {
  const { tenantId, user } = context
  const step = plan.steps[index]
  const receipt = receiptFor(plan, index)
  const Model = models[step.entity]
  if (step.entity === 'personalItem') {
    const scope = personalScope(plan)
    const patch = JSON.parse(JSON.stringify(step.patch))
    const result = step.operation === 'create'
      ? await insertPersonalItem(scope, { ...patch, requestId: step.requestId, clientId: String(links(plan).clientId) }, receipt)
      : await savePersonalItemChanges({ ...scope, _id: step.id }, { ...patch, syncVersion: step.before.syncVersion }, { receipt })
    if (!result.ok || !await hasReceipt(plan, index)) throw conflict()
    return
  }
  let saved
  if (step.operation === 'update') {
    saved = await Model.findOneAndUpdate({
      ...recordScope(plan, step), _id: step.id, ...versionFilter(step.before), aiEditReceipts: { $ne: receipt },
    }, {
      $set: step.patch, $inc: { syncVersion: 1 }, $addToSet: { aiEditReceipts: receipt },
    }, { returnDocument: 'after', runValidators: true })
    if (!saved) throw conflict()
  } else {
    const fields = { ...createFields(plan, step), aiEditReceipts: [receipt] }
    if (step.entity === 'event') {
      const account = access.allowCalendarSync
        ? await getGoogleCalendarSyncAccount(user._id, tenantId, user.impersonation?.active) : null
      fields.requestCreatedAt = new Date()
      fields.additionalEvents = normalizeAdditionalEvents(step.patch.additionalEvents, { user: account ?? user })
      Object.assign(fields, getGoogleCalendarSyncCreateFields({ event: fields, user: account, access }))
    }
    saved = await Model.create(fields)
  }
  if (step.entity === 'event') {
    if (saved.calendarSyncStatus === 'pending') scheduleGoogleCalendarSync(tenantId, saved._id)
    for (const task of saved.additionalEvents || []) {
      if (!task.done) await notifyTaskCreated({ tenantId, event: saved, task }).catch(() => {})
    }
    await recordCrmItemCreated({ userId: user._id, hasNextAction: Boolean(saved.additionalEvents?.length) })
  }
  await recordActivityHistory({
    req, context, entityType: step.entity, entityId: step.id, batchId: String(plan._id),
    operation: step.operation, before: step.before, after: saved.toJSON(),
    summary: 'Сохранено с ИИ по подтверждению пользователя',
  })
}

export async function applyAiActions(args) {
  const { context: { tenantId, user }, planId, access } = args
  const scope = planScope({ tenantId, userId: user._id }, planId)
  let plan = await AiActionPlans.findOne(scope).lean()
  if (!plan) throw editError('План не найден. Проверьте актуальную версию.', 404)
  if (plan.doneAt) return dto(plan)
  if (!plan.executionStartedAt) {
    if (plan.expiresAt <= new Date()) throw editError('План устарел. Подготовьте новый запрос.', 409)
    try {
      await checkDependencies(plan, access)
    } catch (error) {
      if (error.safe && error.status === 409) return { ...dto(plan), conflict: true, error: error.message }
      throw error
    }
    const claim = await AiActionPlans.updateOne({ ...scope, ...untouched() }, {
      $set: { executionStartedAt: new Date() }, $unset: { expiresAt: 1, requestText: 1 },
    })
    if (!claim.matchedCount) {
      plan = await AiActionPlans.findOne({ ...scope, executionStartedAt: { $ne: null } }).lean()
      if (!plan) throw conflict()
      if (plan.doneAt) return dto(plan)
    } else plan.executionStartedAt = new Date()
  }
  await recover(plan)
  for (let i = 0; i < plan.steps.length; i++) {
    if (plan.completed.includes(i)) continue
    try {
      await checkDependencies(plan, access)
      await writeStep(plan, i, args)
    } catch (error) {
      if (!await hasReceipt(plan, i)) {
        const stale = error.safe || error.code === 11000
        return { ...dto(plan), conflict: stale,
          error: error.safe ? error.message : stale ? 'Проверьте возможный дубль перед повтором.'
            : 'Не все действия сохранены. Продолжите с первого невыполненного шага.' }
      }
    }
    plan.completed.push(i)
    await AiActionPlans.updateOne(scope, { $addToSet: { completed: i } })
  }
  await AiActionPlans.updateOne(scope, { $set: {
    completed: plan.completed, doneAt: new Date(), expiresAt: new Date(Date.now() + 7 * 86400_000),
  }, $unset: { requestText: 1 } })
  return dto(plan)
}
