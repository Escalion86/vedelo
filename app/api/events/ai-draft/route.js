import { NextResponse } from 'next/server'
import getRequestContext from '@server/getRequestContext'
import { getAiAssistantAccess, limitAiAssistant } from '@server/aiAssistantAccess'
import { processEventAiDraft } from '@server/eventAiDraft'
import { withAiDiagnostics } from '../../../../server/aiDiagnostics.mjs'

// Общий текстовый контракт сохраняется для Web/PWA и mobile voice/text.
export async function POST(request) {
  return withAiDiagnostics(request, 'ai-draft', diagnostic => postWithDiagnostics(request, diagnostic))
}

async function postWithDiagnostics(request, diagnostic) {
  try {
    const context = await getRequestContext(request)
    const { tenantId, user } = context
    if (!tenantId || !user?._id) return NextResponse.json({ error: 'Неавторизованный доступ', fields: null }, { status: 401 })
    const access = await getAiAssistantAccess(context)
    if (!access?.allowAi) return NextResponse.json({ success: false, error: 'AI-черновик доступен только в тарифе с ИИ' }, { status: 403 })
    await diagnostic.authorize(context)
    const body = await request.json()
    const text = (body?.text ?? '').trim()
    if (!text) return NextResponse.json({ error: 'Пустой текст', fields: {} }, { status: 400 })
    if (text.length > 12000) return NextResponse.json({ error: 'Текст слишком длинный. Максимум 12000 символов', fields: {} }, { status: 413 })
    diagnostic.input(text, body.inputSource)
    const limited = await limitAiAssistant(context, { fields: null })
    if (limited) return limited
    return await processEventAiDraft({ text, tenantId, userId: user._id })
  } catch {
    return NextResponse.json({ error: 'Внутренняя ошибка сервера', fields: null }, { status: 500 })
  }
}
