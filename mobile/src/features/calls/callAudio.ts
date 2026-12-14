import type { DocumentPickerAsset } from 'expo-document-picker'
import type { Call } from '../../shared/domain/types'
import { checkedCall, record, serverId } from './communication'

const mimeTypes: Record<string, string> = {
  mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'video/mp4', wav: 'audio/wav',
  webm: 'audio/webm', ogg: 'audio/ogg', flac: 'audio/flac',
}
export const audioFormats = 'MP3, M4A, MP4, WAV, WebM, OGG или FLAC до 20 МБ'
export const canAttachAudio = (call: Call) => serverId(call._id)
  && ['new', 'ready', 'failed'].includes(call.status || '')
  && call.provider !== 'android' && !call.linkedEventId && !call.transcript && !call.aiSummary
  && !Object.entries(call.aiExtractedFields || {}).some(([key, value]) =>
    key !== '_id' && (Array.isArray(value) ? value.length > 0 : Boolean(value) || key === 'budget' && value === 0))

export const validAudioPhone = (phone: string) => !phone.trim()
  || /^\+?[\d ()-]+$/.test(phone.trim()) && /^\d{7,15}$/.test(phone.replace(/\D/g, ''))

export const audioFile = ({ name, size, uri }: DocumentPickerAsset) => {
  const extension = name.match(/\.([a-z0-9]+)$/i)?.[1]?.toLowerCase()
  if (!extension || !Object.hasOwn(mimeTypes, extension) || !/^(?:content|file):\/\//.test(uri)
    || !size || !Number.isSafeInteger(size) || size <= 0 || size > 20 * 1024 * 1024) return null
  return { name, uri, size, extension }
}

export type AudioSelection = NonNullable<ReturnType<typeof audioFile>> & { operationId: string }
export const audioForm = (file: AudioSelection, phone: string, callId?: string) => {
  const data = new FormData()
  // Only the local preview needs the original filename, which can include a number or a client name.
  data.append('audio', { uri: file.uri, type: mimeTypes[file.extension], name: 'recording.' + file.extension } as unknown as Blob)
  data.append('operationId', file.operationId)
  if (callId) data.append('callId', callId)
  else if (phone.trim()) data.append('phone', phone.trim())
  return data
}

export const partialAudioResult = (reason: unknown, id?: string) => {
  if (!record(reason) || !reason.responseData) return null
  try { return checkedCall(reason.responseData, id) } catch { return null }
}

export const audioUploadError = (reason: unknown) => {
  switch (record(reason) && reason.status) {
    case 401: return 'Сеанс истёк. Обновите журнал и повторите вход, если потребуется.'
    case 402: return 'Для обработки не хватает средств или исчерпан лимит ИИ.'
    case 403: return 'Нет доступа. Проверьте тариф и настройки ИИ.'
    case 400: case 413: case 415: case 422: return 'Не удалось обработать файл. Проверьте формат, размер записи и номер телефона.'
    case 409: return 'Состояние звонка изменилось. Проверьте журнал, прежде чем отправлять файл снова.'
    case 429: return 'Достигнут лимит запросов. Повторите попытку позже.'
    default: return 'Результат не подтверждён. Проверьте журнал. Если текст сохранился, нажмите «Сделать AI-разбор» в карточке звонка.'
  }
}
