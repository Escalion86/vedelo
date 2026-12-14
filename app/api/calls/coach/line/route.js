import { getCallCoachContext } from '@server/callCoach'
import { getTenantAiSettings } from '@server/aiSettings'
import {
  getCoachLine,
  publicCoachLine,
  saveCoachLine,
} from '@server/callCoachLine'
import { revokePbx } from '@server/callCoachPbx'

const headers = { 'Cache-Control': 'no-store' }
const fail = (status, error) =>
  Response.json({ success: false, error }, { status, headers })
const success = (row) =>
  Response.json({ success: true, line: publicCoachLine(row) }, { headers })

async function handle(request, write) {
  try {
    const context = await getCallCoachContext(request)
    if (context instanceof Response) return context
    const { user, tenantId } = context
    const owner = String(tenantId)
    const userId = String(user._id)
    if (new URL(request.url).search)
      return fail(400, 'Не передавайте параметры в адресе')
    if (!write) return success(await getCoachLine(owner, userId))

    const limit = 2048
    const tooLarge = () => fail(413, 'Слишком большой запрос')
    if (Number(request.headers.get('content-length')) > limit) return tooLarge()
    let bytes = 0
    const body = request.body?.pipeThrough(
      new TransformStream({
        transform(chunk, controller) {
          bytes += chunk.byteLength
          if (bytes > limit) controller.error(new Error('BODY_LIMIT'))
          else controller.enqueue(chunk)
        },
      })
    )
    const input = await new Response(body).json().catch(() => null)
    if (bytes > limit) return tooLarge()
    if (input?.enabled === true) {
      const settings = await getTenantAiSettings(tenantId, { user })
      if (settings.aiIntegrationEnabled === false)
        return fail(403, 'Включите ИИ в настройках интеграций')
    }
    const result = await saveCoachLine(owner, userId, input)
    if (result.error) return fail(result.status, result.error)
    if (result.changed) await revokePbx(owner, userId)
    return success(result.row)
  } catch {
    return fail(503, 'Настройки линии временно недоступны')
  }
}

export function GET(request) {
  return handle(request, false)
}
export function PUT(request) {
  return handle(request, true)
}
