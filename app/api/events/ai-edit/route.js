import { NextResponse } from 'next/server'
import getRequestContext from '@server/getRequestContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import dbConnect from '@server/dbConnect'
import { applyAiEdit, getAiEditPlan, prepareAiEdit, searchAiEditEvents } from '@server/aiEdit'
import { getAiBalanceErrorMessage, isAiBalanceError } from '@server/aiBilling'
import { resolveAiEventIntent } from '@server/aiEventIntent'
import { processEventAiDraft } from '@server/eventAiDraft'
import { parseClipboardPhone, requestsClipboardPhone } from '@helpers/aiAssistantClipboard.mjs'
import { aiIntentQuestion, aiReadOnlyQuestion, explicitAiEventRequestKind } from '@helpers/aiEventRequestKind.mjs'

export async function GET(req) {
  try {
    const context = await getRequestContext(req)
    if (!context.tenantId || !context.user?._id) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 })
    await dbConnect()
    return NextResponse.json(await getAiEditPlan({
      planId: new URL(req.url).searchParams.get('planId'),
      tenantId: context.tenantId, userId: context.user._id,
    }), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return NextResponse.json({ error: error.safe ? error.message : 'Не удалось проверить изменения' }, { status: error.safe ? error.status : 502 })
  }
}

export async function POST(req) {
  try {
    const context = await getRequestContext(req)
    if (!context.tenantId || !context.user?._id) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 })
    const access = await getUserTariffAccess(context.user._id)
    if (!access?.allowAi || (!access.hasTariff && !access.trialActive))
      return NextResponse.json({ error: 'Для помощника нужен действующий тариф с ИИ' }, { status: 403 })
    const raw = await req.text()
    if (raw.length > 16000) return NextResponse.json({ error: 'Запрос слишком длинный' }, { status: 413 })
    let body
    try { body = JSON.parse(raw) } catch { return NextResponse.json({ error: 'Некорректный запрос' }, { status: 400 }) }
    await dbConnect()
    if (body?.mode === 'apply') return NextResponse.json(await applyAiEdit({ planId: body.planId, context, req, access }))
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > 12000) return NextResponse.json({ error: 'Введите запрос до 12000 символов' }, { status: 400 })
    if (body.mode === 'create' && !body.eventId) {
      return processEventAiDraft({
        text, tenantId: context.tenantId, userId: context.user._id,
        strict: true, skipClientResolution: true,
      })
    }
    const auto = body.mode === 'auto' && !body.eventId
    const voice = body.inputSource === 'voice'
    const explicit = explicitAiEventRequestKind(text, { allowQuestion: !(auto && voice) })
    if (!body.eventId && explicit === 'question')
      return NextResponse.json({ intent: 'question', question: aiReadOnlyQuestion })
    if (!body.eventId && explicit === 'clarify')
      return NextResponse.json({ intent: 'clarify', question: aiIntentQuestion })
    const args = {
      tenantId: context.tenantId, userId: context.user._id, text, eventId: body.eventId,
      ...(voice ? { inputSource: 'voice' } : {}),
    }
    const clipboardPhone = body.clipboardPhone ? parseClipboardPhone(body.clipboardPhone) : ''
    if (body.clipboardPhone && !clipboardPhone)
      return NextResponse.json({ error: 'Укажите один корректный телефон из буфера обмена' }, { status: 400 })
    if (requestsClipboardPhone(text) && !clipboardPhone)
      return NextResponse.json({ needsClipboardPhone: true, question: 'Вставьте телефон клиента из буфера обмена и повторите запрос.' })
    if (clipboardPhone) {
      args.text += `\nТелефон клиента из буфера обмена: +${clipboardPhone}.`
      args.clientPhone = clipboardPhone
    }
    if (auto) {
      const intent = await resolveAiEventIntent(voice ? { ...args, text } : args)
      if (intent.intent === 'question')
        return NextResponse.json({ intent: 'question', question: aiReadOnlyQuestion })
      if (intent.intent === 'clarify')
        return NextResponse.json({ intent: 'clarify', question: aiIntentQuestion })
      if (intent.needsClipboardPhone && !clipboardPhone)
        return NextResponse.json({ needsClipboardPhone: true, question: 'Вставьте телефон клиента из буфера обмена и повторите запрос.' })
      if (intent.intent === 'create') return processEventAiDraft({ ...args, clientPhone: clipboardPhone, strict: true, deferClientCreation: body.deferClientCreation === true })
    }
    const result = body.eventId ? await prepareAiEdit(args) : await searchAiEditEvents(args)
    return NextResponse.json({ intent: 'edit', ...result })
  } catch (error) {
    if (isAiBalanceError(error)) return NextResponse.json({ error: getAiBalanceErrorMessage(error) }, { status: 402 })
    return NextResponse.json({ error: error.safe ? error.message : 'Не удалось выполнить запрос. Проверьте результат перед повтором.' }, { status: error.safe ? error.status : 502 })
  }
}
