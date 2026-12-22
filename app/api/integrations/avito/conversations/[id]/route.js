import { acknowledgeAvito } from '@server/avitoReadReceipts'
import { validMessageIds, withThread } from '@server/messengerState'
import { configs } from '@server/radistApi'
import { archivedDirect } from '@server/radistRouting'
import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import AvitoConversations from '@models/AvitoConversations'
import Clients from '@models/Clients'
import Events from '@models/Events'
import dbConnect from '@server/dbConnect'
import { requireTenantIntegrationAccess } from '@server/integrationAccess'

const isObjectId = (value) =>
  Boolean(value && mongoose.Types.ObjectId.isValid(String(value)))

const jsonError = (message, status = 400, code = 'avito_error') =>
  NextResponse.json(
    { success: false, error: { code, type: 'avito', message } },
    { status }
  )

export const PATCH = async (req, { params }) => {
  const accessResult = await requireTenantIntegrationAccess('avito', req)
  if (!accessResult.ok) {
    return jsonError(accessResult.error, accessResult.status, 'tariff_required')
  }
  const { tenantId } = accessResult

  const routeParams = await params
  const id = String(routeParams?.id || '').trim()
  if (!isObjectId(id))
    return jsonError('Некорректный ID переписки', 400, 'bad_id')

  const body = (await req.json().catch(() => null)) ?? {}
  const eventId = new URL(req.url).searchParams.get('eventId')
  if (eventId !== null && !isObjectId(eventId))
    return jsonError('Некорректный ID заявки', 400, 'bad_event_id')
  await dbConnect()

  const update = {}
  if (body.clientId !== undefined) {
    if (!body.clientId) {
      update.clientId = null
    } else if (isObjectId(body.clientId)) {
      const client = await Clients.findOne({ _id: body.clientId, tenantId })
        .select('_id')
        .lean()
      if (!client) return jsonError('Клиент не найден', 404, 'client_not_found')
      update.clientId = body.clientId
    } else {
      return jsonError('Некорректный ID клиента', 400, 'bad_client_id')
    }
  }
  if (body.eventId !== undefined) {
    if (!body.eventId) {
      update.eventId = null
    } else if (isObjectId(body.eventId)) {
      const event = await Events.findOne({ _id: body.eventId, tenantId })
        .select('_id')
        .lean()
      if (!event)
        return jsonError('Мероприятие не найдено', 404, 'event_not_found')
      update.eventId = body.eventId
    } else {
      return jsonError('Некорректный ID мероприятия', 400, 'bad_event_id')
    }
  }
  if (body.status !== undefined) {
    const status = String(body.status || '').trim()
    if (['open', 'closed', 'ignored'].includes(status)) update.status = status
  }
  if (
    body.messageIds !== undefined &&
    (body.markRead !== true || !validMessageIds(body.messageIds))
  )
    return jsonError('Проверьте список сообщений', 400, 'bad_receipt')
  const scope = { _id: id, tenantId, ...(eventId ? { eventId } : {}) }
  const hasUpdate = Object.keys(update).length > 0
  let conversation
  if (hasUpdate || body.markRead === true) {
    const [thread, cfg] = await Promise.all([
      AvitoConversations.findOne(scope).lean(),
      configs().findOne({ _id: String(tenantId) }, { projection: { sources: 1 } }),
    ])
    if (thread && archivedDirect(cfg?.sources, 'avito', thread))
      return jsonError('Прямой канал в архиве.', 409, 'archived')
    conversation = thread
  } else {
    conversation = await AvitoConversations.findOne(scope).lean()
  }
  if (conversation && hasUpdate) {
    const { avitoChatId } = conversation
    conversation = await withThread(tenantId, 'avito', avitoChatId, () =>
      AvitoConversations.findOneAndUpdate(
        { ...scope, avitoChatId }, { $set: update }, { returnDocument: 'after' }
      ).lean()
    )
  }
  let receipt = {}
  if (conversation && body.markRead === true) {
    const result = await acknowledgeAvito({
      scope: { ...scope, ...(eventId && hasUpdate ? { eventId: conversation.eventId } : {}) },
      messageIds: body.messageIds,
      localOnly: hasUpdate,
    })
    if (!result) return jsonError('Переписка не найдена', 404, 'not_found')
    const { conversation: saved, ...readReceipt } = result
    conversation = saved
    receipt = readReceipt
  }

  if (!conversation) return jsonError('Переписка не найдена', 404, 'not_found')

  const safeConversation = conversation.toObject?.() ?? { ...conversation }
  delete safeConversation.raw
  delete safeConversation.avitoReadReceipt
  return NextResponse.json(
    { success: true, data: { ...safeConversation, ...receipt } },
    { status: 200 }
  )
}
