export const MAX_CALL_AUDIO_BYTES = 20 * 1024 * 1024
const extensions = ['mp3', 'm4a', 'mp4', 'wav', 'webm', 'ogg', 'flac']
export const CALL_AUDIO_FORMATS = 'MP3, M4A, MP4, WAV, WebM, OGG, FLAC'
export const CALL_AUDIO_ACCEPT = extensions.map((ext) => '.' + ext).join(',')

export const callAudioExtension = (name) =>
  typeof name === 'string' ? name.match(/\.([a-z0-9]+)$/i)?.[1].toLowerCase() : undefined

export function validateCallAudioFile(file) {
  if (!file || !Number.isSafeInteger(file.size) || file.size < 1)
    return 'Выберите непустой аудиофайл'
  if (file.size > MAX_CALL_AUDIO_BYTES) return 'Размер записи не должен превышать 20 МБ'
  if (!extensions.includes(callAudioExtension(file.name)))
    return 'Выберите аудиозапись в одном из форматов ' + CALL_AUDIO_FORMATS
  return ''
}

export function canUploadCallAudio(call) {
  if (!['new', 'ready', 'failed'].includes(call?.status) || call.linkedEventId ||
      call.transcript || call.aiSummary || call.analysisProvider) return false
  return !Object.entries(call.aiExtractedFields || {}).some(([key, value]) =>
    key !== '_id' && (Array.isArray(value) ? value.length > 0 : Boolean(value) || (key === 'budget' && value === 0))
  )
}
