import { isSileroVoice } from '@helpers/sileroVoices.mjs'
import { NextResponse } from 'next/server'
import getRequestContext from '@server/getRequestContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { getDevSileroVoice, synthesizeDevSilero } from '@server/devSilero'
import dbConnect from '@server/dbConnect'
import { checkRateLimit, rateLimitResponse } from '@server/rateLimit'
import {
  MAX_SPEECH_TEXT_LENGTH,
  getSpeechKitConfig,
  synthesizeSpeechKit,
} from '@server/speechKitTts'

const MAX_BODY_LENGTH = 8000

export async function POST(request) {
  try {
    const { tenantId, user } = await getRequestContext(request)
    if (!tenantId || !user?._id) {
      return NextResponse.json(
        { success: false, code: 'UNAUTHORIZED', error: 'Не авторизован' },
        { status: 401 }
      )
    }

    await dbConnect()
    const tariffAccess = await getUserTariffAccess(user._id)
    if (!tariffAccess?.allowAi || (!tariffAccess.hasTariff && !tariffAccess.trialActive)) {
      return NextResponse.json(
        { success: false, code: 'AI_ACCESS_REQUIRED', error: 'Для озвучки нужен действующий тариф с ИИ' },
        { status: 403 }
      )
    }

    const limit = await checkRateLimit({
      req: request,
      scope: 'ai_voice_tts',
      limit: 60,
      windowMs: 10 * 60 * 1000,
      keyParts: [tenantId, user._id],
    })
    if (!limit.ok) return rateLimitResponse(NextResponse, limit)

    const raw = await request.text()
    if (raw.length > MAX_BODY_LENGTH) {
      return NextResponse.json(
        { success: false, code: 'TTS_BODY_TOO_LARGE', error: 'Запрос слишком длинный' },
        { status: 413 }
      )
    }
    let body
    try { body = JSON.parse(raw) } catch {
      return NextResponse.json(
        { success: false, code: 'TTS_BAD_REQUEST', error: 'Некорректный запрос' },
        { status: 400 }
      )
    }
    const preview = body?.previewVoice !== undefined
    if (preview && !isSileroVoice(body.previewVoice)) {
      return NextResponse.json({ success: false, error: 'Неизвестный голос' }, { status: 400 })
    }
    const local = await getDevSileroVoice(tenantId, user, tariffAccess.user, body?.previewVoice)
    if (preview && !local) {
      return NextResponse.json({ success: false, error: 'Нет доступа' }, { status: 403 })
    }
    if (!local && !getSpeechKitConfig(process.env)) {
      return NextResponse.json(
        {
          success: false,
          code: 'TTS_NOT_CONFIGURED',
          error: 'Синтез речи не настроен',
        },
        { status: 503 }
      )
    }

    const text = preview ? 'Здравствуйте! На какое время поставить мероприятие?'
      : typeof body?.text === 'string' ? body.text.trim() : ''
    if (!text) {
      return NextResponse.json(
        { success: false, code: 'TTS_TEXT_REQUIRED', error: 'Текст для озвучки не передан' },
        { status: 400 }
      )
    }
    if (text.length > MAX_SPEECH_TEXT_LENGTH) {
      return NextResponse.json(
        { success: false, code: 'TTS_TEXT_TOO_LONG', error: 'Текст для озвучки слишком длинный' },
        { status: 413 }
      )
    }

    const { audio, contentType } = local
      ? await synthesizeDevSilero(text, local, request.signal)
      : await synthesizeSpeechKit(text)
    return new Response(audio, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(audio.length),
        'Cache-Control': local ? 'no-store' : 'private, max-age=600',
        'X-Content-Type-Options': 'nosniff',
      },
    })
  } catch (error) {
    const code = error?.code || 'TTS_FAILED'
    console.error('[events/ai-voice/tts] failed', {
      code,
      providerStatus: error?.providerStatus,
    })
    if (code === 'TTS_TEXT_REQUIRED' || code === 'TTS_TEXT_TOO_LONG' || code === 'TTS_NOT_CONFIGURED') {
      return NextResponse.json(
        { success: false, code, error: error.message },
        { status: error.status || 400 }
      )
    }
    return NextResponse.json(
      { success: false, code, error: 'Не удалось подготовить озвучку' },
      { status: error.status || 502 }
    )
  }
}
