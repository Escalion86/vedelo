import { replyToThread, replyError } from '@server/messengerReply'
import { historyPage, parseBefore } from '@server/messengerHistory'
import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import AvitoConversations from '@models/AvitoConversations'
import AvitoMessages from '@models/AvitoMessages'
import dbConnect from '@server/dbConnect'
import { requireTenantIntegrationAccess } from '@server/integrationAccess'

const isObjectId = (value) =>
  Boolean(value && mongoose.Types.ObjectId.isValid(String(value)))

const jsonError = (message, status = 400, code = 'avito_error') =>
  NextResponse.json(
    { success: false, error: { code, type: 'avito', message } },
    { status }
  )

export const GET = async (req, { params }) => {
  const accessResult = await requireTenantIntegrationAccess('avito', req)
  if (!accessResult.ok) {
    return jsonError(accessResult.error, accessResult.status, 'tariff_required')
  }
  const { tenantId } = accessResult

  const routeParams = await params
  const id = String(routeParams?.id || '').trim()
  if (!isObjectId(id))
    return jsonError('Некорректный ID переписки', 400, 'bad_id')

  await dbConnect()
  const conversation = await AvitoConversations.findOne({
    _id: id,
    tenantId,
  })
    .select('-raw')
    .lean()
  if (!conversation) return jsonError('Переписка не найдена', 404, 'not_found')

  let before
  try {
    before = parseBefore(new URL(req.url).searchParams.get('before'))
  } catch {
    return jsonError('Некорректная позиция истории', 400, 'bad_cursor')
  }
  const page = await historyPage(
    AvitoMessages,
    { tenantId, conversationId: id },
    300,
    before
  )
  return NextResponse.json(
    { success: true, data: { conversation, ...page } },
    { status: 200 }
  )
}

export const POST = async (req, { params }) => {
  const accessResult = await requireTenantIntegrationAccess('avito', req)
  if (!accessResult.ok) {
    return jsonError(accessResult.error, accessResult.status, 'tariff_required')
  }
  const { tenantId } = accessResult

  const routeParams = await params
  const id = String(routeParams?.id || '').trim()
  if (!isObjectId(id))
    return jsonError('Некорректный ID переписки', 400, 'bad_id')

  const body = await req.json().catch(() => ({}))
  const text = typeof body?.text === 'string' ? body.text.trim() : ''
  if (!text) return jsonError('Введите текст сообщения', 400, 'empty_text')

  await dbConnect()
  try {
    const message = await replyToThread({
      tenantId,
      provider: 'avito',
      conversationId: id,
      text,
      requestId: req.headers?.get('Idempotency-Key'),
    })
    const safeMessage = message.toObject?.() ?? { ...message }
    delete safeMessage.raw
    return NextResponse.json(
      { success: true, data: { message: safeMessage } },
      { status: 201 }
    )
  } catch (error) {
    const failure = replyError(error)
    return jsonError(failure.message, failure.status, failure.code)
  }
}
