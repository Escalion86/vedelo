import Calls from '@models/Calls'
import { canUploadCallAudio } from '@helpers/callAudioUpload.mjs'
import { getTenantAiSettings } from '@server/aiSettings'
import { isAiBalanceError } from '@server/aiBilling'
import { readCallAudioFile } from '@server/callAudioFile'
import { normalizeCallInput, processClaimedCallRecording } from '@server/calls'
import dbConnect from '@server/dbConnect'
import { requireAiTariffAccess } from '@server/telephonyAccess'

export const runtime = 'nodejs'

const reply = (status, error, data) => Response.json(
  { success: status === 200, error, data },
  { status, headers: { 'Cache-Control': 'no-store' } }
)
const conflict = () => reply(409, 'Звонок изменился или уже обрабатывается. Обновите журнал')

function previousResult(call, input) {
  const { audioUpload, ...data } = call
  if (audioUpload?.operationId !== input.operationId ||
      audioUpload.fingerprint !== input.fingerprint || call.status === 'processing')
    return conflict()
  if (call.status === 'failed')
    return reply(502, call.processingError || 'Запись не обработана. Откройте звонок в журнале', data)
  return reply(200, undefined, data)
}

async function uploadAudio(request) {
  const access = await requireAiTariffAccess(request)
  if (!access.ok) return reply(access.status, access.error)
  const { tenantId, user } = access
  const expectedOwner = request.headers.get('X-Call-Owner')
  if (expectedOwner !== null && expectedOwner !== String(tenantId))
    return reply(403, 'Аккаунт изменился. Откройте журнал звонков заново')
  const input = await readCallAudioFile(request)
  if (input.error) return reply(input.status, input.error)
  const { callId, operationId, fingerprint, phone } = input
  await dbConnect()

  // The provider key has a unique index per tenant. A network retry of a new
  // upload must not create another call or start another paid transcription.
  const source = { provider: 'upload', providerCallId: operationId }
  const lookup = callId ? { tenantId, _id: callId, provider: { $ne: 'android' } } : { tenantId, ...source }
  const find = () => Calls.findOne(lookup).select('+audioUpload').lean()
  const existing = await find()
  if (callId && !existing) return reply(404, 'Звонок не найден')
  if (existing && (!callId || existing.audioUpload?.operationId === operationId))
    return previousResult(existing, input)
  if (existing && !canUploadCallAudio(existing)) return conflict()

  const settings = await getTenantAiSettings(tenantId, { user })
  if (settings.aiIntegrationEnabled === false)
    return reply(403, 'Включите ИИ в настройках интеграций')

  const claim = { audioUpload: { operationId, fingerprint }, status: 'processing', processingError: '' }
  let call
  if (existing) {
    call = await Calls.findOneAndUpdate(
      { ...lookup, status: existing.status, updatedAt: existing.updatedAt ?? null },
      { $set: claim },
      { returnDocument: 'after' }
    ).lean()
    if (!call) return conflict()
  } else {
    const initial = await normalizeCallInput({ ...source, phone }, tenantId)
    try {
      call = await Calls.create({ ...initial, tenantId, ...claim })
    } catch (error) {
      if (error?.code !== 11000) throw error
      const duplicate = await find()
      return duplicate ? previousResult(duplicate, input) : conflict()
    }
  }

  try {
    const result = await processClaimedCallRecording({
      call, tenantId, upload: { ...input, settings },
    })
    return reply(200, undefined, result)
  } catch (error) {
    const data = await Calls.findOne({ tenantId, _id: call._id, 'audioUpload.operationId': operationId }).lean()
    if (data?.status !== 'failed') return conflict()
    return reply(isAiBalanceError(error) ? 402 : 502, data.processingError, data)
  }
}

export async function POST(request) {
  try {
    return await uploadAudio(request)
  } catch {
    return reply(500, 'Не удалось подтвердить обработку. Проверьте журнал звонков перед повтором')
  }
}
