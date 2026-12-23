import { NextResponse } from 'next/server'
import getRequestContext from '@server/getRequestContext'
import { getAiAssistantAccess, limitAiAssistant } from '@server/aiAssistantAccess'
import { handleAiPhotoDraft } from '@server/aiPhotoDraft'

export const runtime = 'nodejs'

const fail = (status, error) => NextResponse.json({ error, fields: null }, {
  status, headers: { 'Cache-Control': 'private, no-store' },
})

export async function POST(request) {
  try {
    const context = await getRequestContext(request)
    if (!context.tenantId || !context.user?._id) return fail(401, 'Неавторизованный доступ')
    const access = await getAiAssistantAccess(context)
    if (!access?.allowAi) return fail(403, 'Фото-черновик доступен только в тарифе с ИИ')
    const limited = await limitAiAssistant(context, { fields: null })
    if (limited) return limited
    // Распознавание фото и заполнение полей — один вход, не два.
    return await handleAiPhotoDraft(request)
  } catch {
    return fail(502, 'Не удалось распознать фото. Переснимите заметку, выберите другое фото или повторите позже.')
  }
}
