import { transcribeAudioBlob } from '@server/callTranscription'
import {
  COACH_TIMEOUT_MS,
  MAX_COACH_AUDIO_BYTES,
  coachError,
  handleCallCoach,
} from '@server/callCoach'

async function transcribeFragment(form, settings) {
  const audio = form.get('audio')
  if (
    !(audio instanceof Blob) ||
    !audio.size ||
    form.getAll('audio').length !== 1
  ) {
    return coachError(400, 'Передайте один фрагмент разговора')
  }
  if (audio.size > MAX_COACH_AUDIO_BYTES) {
    return coachError(413, 'Размер фрагмента превышает 1 МБ')
  }
  const header = Buffer.from(await audio.slice(0, 12).arrayBuffer())
  if (
    audio.type !== 'audio/wav' ||
    audio.size <= 44 ||
    header.toString('ascii', 0, 4) !== 'RIFF' ||
    header.toString('ascii', 8) !== 'WAVE'
  ) {
    return coachError(400, 'Ожидается звуковой фрагмент в формате WAV')
  }

  try {
    const transcript = await transcribeAudioBlob(
      audio,
      'fragment.wav',
      settings,
      {
        // Fu02 обрабатывает голосовой ввод без облачного резерва.
        feature: settings.localAiFu02Selected
          ? 'voice_transcription'
          : 'call_transcription',
        timeoutMs: COACH_TIMEOUT_MS,
        live: true,
        allowEmpty: true,
      }
    )
    return Response.json({ success: true, transcript })
  } catch (error) {
    switch (error?.message) {
      case 'TRANSCRIPTION_EMPTY':
        return coachError(502, 'Сервис распознавания вернул некорректный ответ')
      case 'FU02_TRANSCRIPTION_NOT_CONFIGURED':
      case 'FU02_TRANSCRIPTION_UNAVAILABLE':
        return coachError(
          503,
          'Распознавание Fu02 недоступно. Проверьте подключение в настройках ИИ'
        )
      case 'TRANSCRIPTION_API_KEY_REQUIRED':
      case 'TRANSCRIPTION_PROVIDER_UNSUPPORTED':
        return coachError(
          503,
          'Проверьте настройки провайдера распознавания речи'
        )
      default:
        throw error
    }
  }
}

export function POST(request) {
  return handleCallCoach(request, transcribeFragment, { audio: true })
}
