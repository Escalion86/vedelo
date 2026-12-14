import { createHash } from 'node:crypto'
import {
  callAudioExtension,
  MAX_CALL_AUDIO_BYTES,
  validateCallAudioFile,
} from '../helpers/callAudioUpload.mjs'
import { matchesEntityAudioFormat } from './entityDocumentAudio.js'
import { isAudioWebm } from './videoContainerValidation.js'

const mime = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', wav: 'audio/wav',
  webm: 'audio/webm', ogg: 'audio/ogg', flac: 'audio/flac',
}
const allowedFields = new Set(['audio', 'operationId', 'callId', 'phone'])
const operationPattern = /^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i
const bodyLimit = MAX_CALL_AUDIO_BYTES + 64 * 1024
const invalid = (error, status = 400) => ({ error, status })
const tooLarge = () => invalid('Размер записи не должен превышать 20 МБ', 413)

// Require the STREAMINFO block and a frame after the final metadata block.
function isFlac(bytes) {
  if (bytes.length < 48 || bytes.toString('latin1', 0, 4) !== 'fLaC' ||
      (bytes[4] & 127) !== 0 || bytes.readUIntBE(5, 3) !== 34) return false
  let offset = 4
  while (offset + 4 <= bytes.length) {
    const last = bytes[offset] & 128
    offset += 4 + bytes.readUIntBE(offset + 1, 3)
    if (last) return offset + 6 <= bytes.length &&
      bytes[offset] === 255 && (bytes[offset + 1] & 254) === 248
  }
  return false
}

function matchesAudio(bytes, extension) {
  if (extension === 'flac') return isFlac(bytes)
  if (extension === 'webm') return isAudioWebm(bytes)
  return matchesEntityAudioFormat(bytes, extension === 'mp4' ? 'm4a' : extension)
}

export async function readCallAudioFile(request) {
  const type = request.headers.get('content-type') || ''
  if (!/^multipart\/form-data\s*;/i.test(type) || !request.body)
    return invalid('Выберите один аудиофайл', 415)
  if (Number(request.headers.get('content-length')) > bodyLimit) return tooLarge()
  let size = 0
  const stream = request.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      size += chunk.byteLength
      if (size > bodyLimit) controller.error(new Error('AUDIO_LIMIT'))
      else controller.enqueue(chunk)
    },
  }))
  const form = await new Response(stream, { headers: { 'Content-Type': type } })
    .formData().catch(() => null)
  if (size > bodyLimit) return tooLarge()
  if (!form) return invalid('Не удалось прочитать файл. Выберите его заново')
  const seen = new Set()
  for (const [field, value] of form) {
    if (!allowedFields.has(field) || seen.has(field) ||
        (field !== 'audio' && typeof value !== 'string'))
      return invalid('Некорректные параметры загрузки')
    seen.add(field)
  }
  const operationId = form.get('operationId') || ''
  const callId = form.get('callId') || ''
  const phone = (form.get('phone') || '').trim()
  if (!operationPattern.test(operationId) ||
      (form.has('callId') && !/^[a-f\d]{24}$/i.test(callId)) || (callId && phone))
    return invalid('Некорректные параметры загрузки')
  if (phone && (!/^\+?[\d ()-]{7,40}$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ''))))
    return invalid('Проверьте номер телефона')
  const file = form.get('audio')
  const message = validateCallAudioFile(file)
  if (message) return invalid(message, file?.size > MAX_CALL_AUDIO_BYTES ? 413 : 400)
  const extension = callAudioExtension(file.name)
  const bytes = Buffer.from(await file.arrayBuffer())
  if (!matchesAudio(bytes, extension))
    return invalid('Не удалось прочитать аудиозапись. Проверьте формат файла и убедитесь, что в нём нет видео', 415)

  // Neither the original filename nor metadata supplied by the device goes into the call.
  return {
    operationId: operationId.toLowerCase(), callId, phone,
    fingerprint: createHash('sha256').update(phone).update('\0').update(bytes).digest('hex'),
    audio: file.slice(0, file.size, mime[extension]),
    name: 'recording.' + extension,
  }
}
