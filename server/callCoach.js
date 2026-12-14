import { getAiBalanceErrorMessage, isAiBalanceError } from '@server/aiBilling'
import { getTenantAiSettings } from '@server/aiSettings'
import { canUseCallCoach } from '@helpers/callCoachAccess'
import { getLocalAiDeveloperContext } from '@server/localAiAccess'

export const MAX_COACH_AUDIO_BYTES = 1024 * 1024
export const COACH_TIMEOUT_MS = 12000

const headers = { 'Cache-Control': 'no-store' }

export const coachError = (status, error) =>
  Response.json({ success: false, error }, { status, headers })

export async function getCallCoachContext(request) {
  const { user, tenantId, status } = await getLocalAiDeveloperContext(request)
  if (status === 401) return coachError(401, 'Войдите в Ведело')
  if (status || !tenantId || !canUseCallCoach(user, tenantId))
    return coachError(
      403,
      'Помощник доступен только разработчику в своём пространстве'
    )
  // Сессия могла смениться в другой вкладке во время разговора.
  if (request.headers.get('X-Coach-Owner') !== String(tenantId))
    return coachError(403, 'Аккаунт изменился. Откройте помощника заново')
  return { user, tenantId }
}

// Ограничение действует и для потока без Content-Length, до разбора multipart.
async function readCoachInput(request, { audio, live }) {
  const limit = audio ? MAX_COACH_AUDIO_BYTES + 4096 : live ? 20 * 1024 : 128 * 1024
  const tooLarge = () => coachError(413, 'Слишком большой фрагмент разговора')
  if (Number(request.headers.get('content-length')) > limit) return tooLarge()

  let bytes = 0
  const stream = request.body?.pipeThrough(
    new TransformStream({
      transform(chunk, controller) {
        bytes += chunk.byteLength
        if (bytes > limit) controller.error(new Error('COACH_BODY_LIMIT'))
        else controller.enqueue(chunk)
      },
    })
  )
  const body = new Response(stream, {
    headers: { 'Content-Type': request.headers.get('content-type') || '' },
  })
  const input = await (audio ? body.formData() : body.json()).catch(() => null)
  if (bytes > limit) return tooLarge()
  if (!input) return coachError(400, 'Не удалось прочитать фрагмент разговора')
  if (!audio && !live) {
    if (typeof input.transcript !== 'string' || !input.transcript.trim()) {
      return coachError(400, 'Передайте текст разговора')
    }
    if (input.transcript.length > 12000) {
      return coachError(413, 'Сократите текст разговора до 12 000 символов')
    }
  }
  return input
}

export async function handleCallCoach(request, run, options = {}) {
  try {
    const context = await getCallCoachContext(request)
    if (context instanceof Response) return context
    const { user, tenantId } = context

    const input = await readCoachInput(request, options)
    if (input instanceof Response) return input
    const settings = await getTenantAiSettings(tenantId, { user })
    if (settings.aiIntegrationEnabled === false) {
      return coachError(403, 'Включите ИИ в настройках интеграций')
    }
    const response = await run(input, settings, {
      tenantId: String(tenantId),
      userId: String(user._id),
    })
    response.headers.set('Cache-Control', 'no-store')
    return response
  } catch (error) {
    if (isAiBalanceError(error))
      return coachError(402, getAiBalanceErrorMessage(error))
    if (error?.name === 'TimeoutError') {
      return coachError(504, 'ИИ не успел обработать фрагмент разговора')
    }
    return coachError(502, 'Помощник временно недоступен. Повторите попытку')
  }
}
