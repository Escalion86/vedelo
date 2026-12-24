import { NextResponse } from 'next/server'
import getRequestContext from '@server/getRequestContext'
import dbConnect from '@server/dbConnect'
import { applyAiEdit, getAiEditPlan, prepareAiEdit, searchAiEditEvents } from '@server/aiEdit'
import { getAiBalanceErrorMessage, isAiBalanceError } from '@server/aiBilling'
import { resolveAiEventIntent } from '@server/aiEventIntent'
import { prepareAiRecordDraft } from '@server/aiRecordDraft'
import { aiActionTarget, applyAiActions, pendingAiActions, prepareAiActions, reviseAiPlan } from '@server/aiActions'
import { processEventAiDraft } from '@server/eventAiDraft'
import { parseClipboardPhone, requestsClipboardPhone } from '@helpers/aiAssistantClipboard.mjs'
import { aiAssistantTarget, aiIntentQuestion, aiReadOnlyQuestion, explicitAiEventRequestKind, newWorkTaskIndex } from '@helpers/aiEventRequestKind.mjs'
import { aiEventReference, aiTimeZone } from '@helpers/aiEventReference.mjs'
import { paymentInstructionSource } from '@helpers/aiTransactionRequest.mjs'
import { withAiDiagnostics } from '../../../../server/aiDiagnostics.mjs'

const hasAi = (access) => access?.allowAi && (access.hasTariff || access.trialActive)
const tariffRequired = () => NextResponse.json({ error: 'Для помощника нужен действующий тариф с ИИ' }, { status: 403 })

export async function GET(req) {
  try {
    const context = await getRequestContext(req)
    if (!context.tenantId || !context.user?._id) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 })
    const { getAiAssistantAccess } = await import('@server/aiAssistantAccess')
    const access = await getAiAssistantAccess(context)
    if (!access) return NextResponse.json({ error: 'Нет доступа к кабинету' }, { status: 403 })
    await dbConnect()
    const params = new URL(req.url).searchParams
    if (params.get('pendingActions') === '1') {
      if (!hasAi(access)) return tariffRequired()
      return NextResponse.json(await pendingAiActions({ tenantId: context.tenantId, userId: context.user._id }),
        { headers: { 'Cache-Control': 'private, no-store' } })
    }
    // Уже выданный личный план можно перечитать, чтобы сверить результат.
    // Это не даёт прав на новую подготовку или продолжение записи.
    return NextResponse.json(await getAiEditPlan({
      planId: params.get('planId'),
      tenantId: context.tenantId, userId: context.user._id,
    }), { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    return NextResponse.json({ error: error.safe ? error.message : 'Не удалось проверить изменения' }, { status: error.safe ? error.status : 502 })
  }
}

export async function POST(req) {
  return withAiDiagnostics(req, 'ai-edit', diagnostic => postWithDiagnostics(req, diagnostic))
}

async function postWithDiagnostics(req, diagnostic) {
  try {
    const context = await getRequestContext(req)
    if (!context.tenantId || !context.user?._id) return NextResponse.json({ error: 'Не авторизован' }, { status: 401 })
    const { getAiAssistantAccess, limitAiAssistant } = await import('@server/aiAssistantAccess')
    const access = await getAiAssistantAccess(context)
    if (!hasAi(access)) return tariffRequired()
    const raw = await req.text()
    await diagnostic.authorize(context)
    if (raw.length > 16000) return NextResponse.json({ error: 'Запрос слишком длинный' }, { status: 413 })
    let body
    try { body = JSON.parse(raw) } catch { return NextResponse.json({ error: 'Некорректный запрос' }, { status: 400 }) }
    diagnostic.mode(body?.mode)
    await dbConnect()
    if (body?.mode === 'apply') {
      const apply = body.actionPlan === true ? applyAiActions : applyAiEdit
      return NextResponse.json(await apply({ planId: body.planId, context, req, access }))
    }
    const text = typeof body?.text === 'string' ? body.text.trim() : ''
    if (!text || text.length > 12000) return NextResponse.json({ error: 'Введите запрос до 12000 символов' }, { status: 400 })
    diagnostic.input(text, body.inputSource)
    if (body.mode === 'create' && !body.eventId) {
      const kind = explicitAiEventRequestKind(text, { allowQuestion: false })
      if (aiAssistantTarget(text) || aiActionTarget(text)?.chain || ['edit', 'clarify'].includes(kind))
        return NextResponse.json({ intent: 'question', question: 'Здесь заполняется новая заявка для выбранного клиента. Для других действий откройте помощника через «+» или из нужной карточки.' })
      const limited = await limitAiAssistant(context)
      if (limited) return limited
      return processEventAiDraft({
        text, tenantId: context.tenantId, userId: context.user._id,
        strict: true, skipClientResolution: true,
      })
    }
    const auto = body.mode === 'auto' && !body.eventId
    const voice = body.inputSource === 'voice'
    if (body.revisePlanId !== undefined) {
      if (!auto || body.supportsActionPlan !== true)
        return NextResponse.json({ error: 'Уточнение недоступно для этого запроса' }, { status: 400 })
      const limited = await limitAiAssistant(context)
      if (limited) return limited
      return NextResponse.json(await reviseAiPlan({
        tenantId: context.tenantId, userId: context.user._id, text, access,
      }, body.revisePlanId, body.actionPlan === true))
    }
    const target = auto ? aiAssistantTarget(text) : null
    const action = auto && !target?.summary ? aiActionTarget(text) : null
    const explicit = explicitAiEventRequestKind(text, { allowQuestion: !(auto && voice) })
    // A chain for a new job must not pick up a payment addressed to an
    // existing job. Inspect the payment clause, not the new job's date.
    if (explicit === 'clarify' && action?.chain) {
      const clause = paymentInstructionSource(text.split('\nВопрос помощника:')[0]).split(/[;!?]|\.\s/u)[0]
      if (aiEventReference(clause, aiTimeZone()))
        return NextResponse.json({ intent: 'clarify', question: 'Транзакции относятся к существующей записи. Новую заявку оформите отдельно.' })
    }
    if (!body.eventId && explicit === 'question' && !target?.summary)
      return NextResponse.json({ intent: 'question', question: aiReadOnlyQuestion })
    if (body.recordTarget !== undefined && (!action?.entity || !body.recordTarget))
      return NextResponse.json({ error: 'Выберите подходящую запись' }, { status: 400 })
    if (!action && target?.question) return NextResponse.json({ intent: 'clarify', question: target.question })
    if (!action && !body.eventId && explicit === 'clarify')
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
    if (action && body.supportsActionPlan !== true)
      return NextResponse.json({ intent: 'question', question: 'Для этого действия обновите приложение или используйте веб-версию.' })
    if (!action && target?.entity && body.supportsRecordDraft === false)
      return NextResponse.json({ intent: 'question', question: 'Для открытия этой формы обновите приложение или используйте веб-версию.' })

    // Один допуск на всю подготовку, включая определение намерения и черновик.
    const limited = await limitAiAssistant(context)
    if (limited) return limited
    if (action) {
      const result = await prepareAiActions({ ...args, access, target: action, recordTarget: body.recordTarget })
      return NextResponse.json(result.question && !result.recordCandidates?.length ? { intent: 'clarify', ...result } : result)
    }
    if (target?.entity) {
      return NextResponse.json(await prepareAiRecordDraft({ ...args, ...target }))
    }
    if (auto && !target?.summary && !target?.linked) {
      const intent = await resolveAiEventIntent(voice ? { ...args, text } : args)
      if (intent.intent === 'question')
        return NextResponse.json({ intent: 'question', question: aiReadOnlyQuestion })
      if (intent.intent === 'clarify')
        return NextResponse.json({ intent: 'clarify', question: aiIntentQuestion })
      if (intent.needsClipboardPhone && !clipboardPhone)
        return NextResponse.json({ needsClipboardPhone: true, question: 'Вставьте телефон клиента из буфера обмена и повторите запрос.' })
      if (intent.intent === 'create') {
        const taskIndex = newWorkTaskIndex(text)
        if (taskIndex >= 0 && body.supportsRecordDraft === false)
          return NextResponse.json({ intent: 'question', question: 'Для создания заявки с задачами обновите приложение или используйте веб-версию.' })
        return processEventAiDraft({ ...args, clientPhone: clipboardPhone, strict: true, taskIndex,
          deferClientCreation: body.deferClientCreation === true || taskIndex >= 0 })
      }
    }
    const result = body.eventId ? await prepareAiEdit(args) : await searchAiEditEvents(args)
    return NextResponse.json({ intent: 'edit', ...result })
  } catch (error) {
    if (isAiBalanceError(error)) return NextResponse.json({ error: getAiBalanceErrorMessage(error) }, { status: 402 })
    return NextResponse.json({ error: error.safe ? error.message : 'Не удалось выполнить запрос. Проверьте результат перед повтором.' }, { status: error.safe ? error.status : 502 })
  }
}
