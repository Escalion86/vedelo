import { COACH_TIMEOUT_MS } from '@server/callCoach'
import { requestCallCoachTip } from '@server/callCoachAdvice'
import { transcribeAudioBlob } from '@server/callTranscription'

const HEADER_BYTES = 44
const RATE = 8000
const MAX_PCM_BYTES = 8 * RATE * 2
const MAX_TEXT = 12000

// Контракт с АТС допускает только PCM16 mono с фиксированным заголовком.
export function isPbxWav(wav) {
  if (!(wav instanceof Uint8Array)) return false
  const size = wav.byteLength - HEADER_BYTES
  if (size <= 0 || size > MAX_PCM_BYTES || size % 2 !== 0) return false
  const bytes = Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength)
  return (
    bytes.toString('latin1', 0, 4) === 'RIFF' &&
    bytes.readUInt32LE(4) === 36 + size &&
    bytes.toString('latin1', 8, 16) === 'WAVEfmt ' &&
    bytes.readUInt32LE(16) === 16 &&
    bytes.readUInt16LE(20) === 1 &&
    bytes.readUInt16LE(22) === 1 &&
    bytes.readUInt32LE(24) === RATE &&
    bytes.readUInt32LE(28) === RATE * 2 &&
    bytes.readUInt16LE(32) === 2 &&
    bytes.readUInt16LE(34) === 16 &&
    bytes.toString('latin1', 36, 40) === 'data' &&
    bytes.readUInt32LE(40) === size
  )
}

// Как у веб-помощника, на вход распознавания подаём WAV с частотой 16 кГц.
function toSpeechBlob(wav) {
  const input = Buffer.from(wav.buffer, wav.byteOffset, wav.byteLength)
  const size = (input.length - HEADER_BYTES) * 2
  const output = Buffer.alloc(HEADER_BYTES + size)
  input.copy(output, 0, 0, HEADER_BYTES)
  output.writeUInt32LE(36 + size, 4)
  output.writeUInt32LE(RATE * 2, 24)
  output.writeUInt32LE(RATE * 4, 28)
  output.writeUInt32LE(size, 40)
  for (let i = HEADER_BYTES, j = HEADER_BYTES; i < input.length; i += 2, j += 4) {
    const sample = input.readInt16LE(i)
    const next = i + 2 < input.length ? input.readInt16LE(i + 2) : sample
    output.writeInt16LE(sample, j)
    output.writeInt16LE((sample + next) >> 1, j + 2)
  }
  return new Blob([output], { type: 'audio/wav' })
}

function failure(stage, transcript) {
  const error = new Error('PBX_COACH_FAILED')
  error.stage = stage
  // Текст нужен только для следующего фрагмента, исключаем его из JSON.
  if (transcript) Object.defineProperty(error, 'transcript', { value: transcript })
  return error
}

export async function analyzePbxChunk({
  wav,
  script,
  transcript = '',
  previousTip = '',
  settings,
  signal,
}) {
  if (
    settings?.allowCallCoach !== true ||
    !settings.tenantId ||
    settings.tenantId !== settings.userId ||
    settings.aiIntegrationEnabled === false ||
    signal?.aborted ||
    !isPbxWav(wav)
  ) {
    throw failure('transcribe')
  }

  const context = transcript.slice(-MAX_TEXT)
  let phrase
  try {
    const text = await transcribeAudioBlob(
      toSpeechBlob(wav),
      'fragment.wav',
      settings,
      {
        feature: settings.localAiFu02Selected
          ? 'voice_transcription'
          : 'call_transcription',
        timeoutMs: COACH_TIMEOUT_MS,
        live: true,
        allowEmpty: true,
      }
    )
    phrase = text.trim()
  } catch {
    throw failure('transcribe')
  }
  if (signal?.aborted) throw failure('transcribe')
  if (!phrase) return { transcript: context, tip: previousTip }

  const updated = [context, phrase].filter(Boolean).join('\n').slice(-MAX_TEXT)
  let result
  try {
    result = await requestCallCoachTip(
      { script, transcript: updated, previousTip },
      settings
    )
  } catch {
    throw failure('advice', updated)
  }
  if (signal?.aborted || result.error) throw failure('advice', updated)
  return { transcript: updated, tip: result.tip }
}
