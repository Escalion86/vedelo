import { NextResponse } from 'next/server'
import dbConnect from '@server/dbConnect'
import getRequestContext from '@server/getRequestContext'
import { getTenantAiSettings } from '@server/aiSettings'
import { transcribeAudioBlob } from '@server/callTranscription'
import { getAiAssistantAccess, limitAiAssistant } from '@server/aiAssistantAccess'
import { safeVoiceProviderCategory } from '../../../../server/aitunnelVoiceJournal.mjs'
import { withAiDiagnostics } from '../../../../server/aiDiagnostics.mjs'
import {
  getAiBalanceErrorMessage,
  isAiBalanceError,
} from '@server/aiBilling'

const MAX_AUDIO_BYTES = 25 * 1024 * 1024
const FU02_ERRORS = {
  FU02_TRANSCRIPTION_NOT_CONFIGURED: 'Укажите адрес распознавания аудио Fu02 в настройках ИИ.',
  FU02_TRANSCRIPTION_UNAVAILABLE: 'Распознавание Fu02 сейчас недоступно. Повторите запрос или выберите «ИИ Ведело».',
}

export async function POST(request) {
  return withAiDiagnostics(request, 'voice-transcript', diagnostic => postWithDiagnostics(request, diagnostic))
}

async function postWithDiagnostics(request, diagnostic) {
  try {
    const context = await getRequestContext(request)
    const { tenantId, user } = context
    if (!tenantId || !user?._id) {
      return NextResponse.json(
        { success: false, error: 'Неавторизованный доступ' },
        { status: 401 }
      )
    }

    await dbConnect()
    const tariffAccess = await getAiAssistantAccess(context)
    if (!tariffAccess?.allowAi) {
      return NextResponse.json(
        { success: false, error: 'Голосовой ввод доступен только в тарифе с ИИ' },
        { status: 403 }
      )
    }

    await diagnostic.authorize(context)
    const limited = await limitAiAssistant(context, { success: false })
    if (limited) return limited

    const formData = await request.formData()
    const audioFile = formData.get('audio')

    if (!audioFile || typeof audioFile.arrayBuffer !== 'function') {
      return NextResponse.json(
        { success: false, error: 'Аудиофайл не передан' },
        { status: 400 }
      )
    }

    if (!audioFile.size) {
      return NextResponse.json({ success: false, error: 'Запись пуста. Проверьте микрофон.' }, { status: 400 })
    }

    if (audioFile.size > MAX_AUDIO_BYTES) {
      return NextResponse.json(
        { success: false, error: 'Аудиофайл слишком большой' },
        { status: 413 }
      )
    }

    await diagnostic.voice(audioFile)
    const actor = tariffAccess.user ? { ...user, role: tariffAccess.user.role } : user
    const aiSettings = await getTenantAiSettings(tenantId, { user: actor })
    const { transcript, provider, model } = await transcribeAudioBlob(
      audioFile,
      audioFile.name || 'voice-draft.webm',
      aiSettings,
      { feature: 'voice_transcription', includeProvider: true }
    )

    return NextResponse.json({ success: true, transcript, provider, model })
  } catch (error) {
    if (Object.hasOwn(FU02_ERRORS, error?.message)) {
      return NextResponse.json({ success: false, error: FU02_ERRORS[error.message] }, { status: 503 })
    }
    if (isAiBalanceError(error)) {
      return NextResponse.json({ success: false, code: 'AI_BALANCE', error: getAiBalanceErrorMessage(error) }, { status: 402 })
    }
    const [status, code, message] = voiceError(error)
    const diagnostic = ['VOICE_PROVIDER_REJECTED', 'VOICE_PROVIDER_UNCONFIRMED'].includes(code) ? {
      category: safeVoiceProviderCategory(error.category),
      providerStatus: Number.isInteger(error.providerStatus) && error.providerStatus >= 400 && error.providerStatus <= 599
        ? error.providerStatus : undefined,
    } : {}
    // В журнал попадает только нормализованный код, не содержимое записи,
    // ответ провайдера или текст произвольного исключения.
    console.error('[events/voice-transcript] failed', { code, status, ...diagnostic })
    return NextResponse.json({ success: false, error: message, code, ...diagnostic }, { status })
  }
}

function voiceError(error) {
  if (error?.code === 'VOICE_PROVIDER_REJECTED') {
    const messages = {
      invalid_request: 'Сервис распознавания отклонил запрос.',
      model_not_found: 'Модель распознавания недоступна.',
      authentication_failed: 'Сервис распознавания отказал в доступе.',
      permission_denied: 'Сервис распознавания отказал в доступе.',
      insufficient_balance: 'Достигнут лимит сервиса распознавания.',
      budget_exceeded: 'Достигнут лимит сервиса распознавания.',
      sensitive_data_blocked: 'Запрос отклонён из-за ограничения сервиса распознавания.',
    }
    const message = Object.hasOwn(messages, error.category) ? messages[error.category] : messages.invalid_request
    return [422, error.code, `${message} Расходов нет. Если отказ повторяется, обратитесь в поддержку.`]
  }
  if (error?.code === 'VOICE_PROVIDER_UNCONFIRMED')
    return [409, error.code, 'Сервис распознавания вернул ошибку. Исход и стоимость требуют сверки. Не отправляйте запись повторно, обратитесь в поддержку.']
  if (error?.code === 'AI_INCLUDED_BUSY')
    return [409, error.code, 'Предыдущий запрос ИИ ещё выполняется или ожидает сверки. Если ошибка повторяется, обратитесь в поддержку. Повторять запись сейчас не нужно.']
  if (error?.code === 'VOICE_COST_UNCONFIRMED')
    return [409, error.code, 'Сервис не вернул текст. Стоимость запроса требует сверки. Не повторяйте запись, обратитесь в поддержку.']
  if (error?.code === 'AI_RECONCILIATION_REQUIRED' || error?.code === 'AI_OPERATION_INTERRUPTED')
    return [409, error.code, 'Запрос ИИ требует сверки. Не отправляйте запись повторно, обратитесь в поддержку.']
  if (error?.message === 'TRANSCRIPTION_API_KEY_REQUIRED' || error?.message === 'TRANSCRIPTION_PROVIDER_UNSUPPORTED')
    return [503, error.message, 'Не настроен сервис распознавания речи. Проверьте настройки ИИ.']
  if (error?.message === 'TRANSCRIPTION_EMPTY')
    return [422, 'TRANSCRIPTION_EMPTY', 'Не удалось распознать речь. Проверьте микрофон и произнесите фразу отчётливее.']
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError')
    return [504, 'TRANSCRIPTION_TIMEOUT', 'Сервис распознавания не ответил вовремя. Исход запроса не подтверждён. Не отправляйте запись повторно, обратитесь в поддержку.']
  if (/^TRANSCRIPTION_HTTP_[45]\d{2}$/.test(error?.message))
    return [502, error.message, 'Сервис распознавания вернул ошибку. Исход запроса не подтверждён. Не отправляйте запись повторно, обратитесь в поддержку.']
  return [500, 'TRANSCRIPTION_FAILED', 'Запись не удалось обработать на сервере. Обратитесь в поддержку и укажите время ошибки.']
}
