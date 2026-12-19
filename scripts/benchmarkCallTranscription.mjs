// node scripts/benchmarkCallTranscription.mjs
// Add --confirm-two-paid-requests only for an authorized AITunnel run.
// The default is offline. No CRM data, dotenv, audio storage or analytics.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const endpoint = 'https://api.aitunnel.ru/v1/audio/transcriptions'
const models = ['whisper-1', 'gpt-transcribe']
const sampleRate = 16000
const headerBytes = 44
const maxBytes = headerBytes + 8 * sampleRate * 2
const timeoutMs = 12000 // server/callCoach.js

// Generate PCM in memory with the installed offline Russian Windows voice.
// Never pass a user-selected path, text or the provider's key to the child.
function syntheticWav() {
  if (process.platform !== 'win32') throw new Error('Для синтеза нужна Windows с русским голосом.')
  const command = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Speech
    $voice = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    $stream = [System.IO.MemoryStream]::new()
    try {
      $voice.SelectVoiceByHints([System.Speech.Synthesis.VoiceGender]::Female,
        [System.Speech.Synthesis.VoiceAge]::Adult, 0, [System.Globalization.CultureInfo]'ru-RU')
      if ($voice.Voice.Culture.Name -ne 'ru-RU') { throw 'language' }
      $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,
        [System.Speech.AudioFormat.AudioBitsPerSample]::Sixteen,
        [System.Speech.AudioFormat.AudioChannel]::Mono)
      $voice.SetOutputToAudioStream($stream, $format)
      $voice.Rate = 1
      $voice.Speak('Начало в девятнадцать двадцать. Доход двадцать тысяч. Расход четыре тысячи.')
      $data = $stream.ToArray()
      [Console]::OpenStandardOutput().Write($data, 0, $data.Length)
    } finally { $voice.Dispose(); $stream.Dispose() }
  `
  const root = process.env.SystemRoot
  const result = spawnSync(join(root, 'System32/WindowsPowerShell/v1.0/powershell.exe'), [
    '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(command, 'utf16le').toString('base64'),
  ], {
    env: { SystemRoot: root, WINDIR: root }, windowsHide: true,
    maxBuffer: maxBytes, timeout: 20000,
  })
  if (result.status !== 0 || !result.stdout?.length) throw new Error('Не удалось синтезировать тестовую фразу.')
  const pcm = result.stdout
  const header = Buffer.alloc(headerBytes)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + pcm.length, 4)
  header.write('WAVEfmt ', 8)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(pcm.length, 40)
  return Buffer.concat([header, pcm])
}

export function scoreNumbers(transcript) {
  const text = transcript.toLowerCase().replace(/\s+/gu, ' ')
    .replace(/девятнадцать/gu, '19').replace(/двадцать/gu, '20').replace(/четыре/gu, '4')
    .replace(/(\d+) *(?:тысяч[аи]?|тыс\.?)(?!\p{L})/gu, (_, value) => String(Number(value) * 1000))
    .replace(/(\d)[ .](\d{3})(?!\d)/gu, '$1$2')
  const time = /(?<!\d)19 *(?:[:.,-]| ) *20(?!\d)/u.test(text)
  const income = /(?<!\p{L})доход[ :—–-]+20000(?!\d)/u.test(text)
  const expense = /(?<!\p{L})расход[ :—–-]+4000(?!\d)/u.test(text)
  return { time, income, expense, correct: Number(time) + Number(income) + Number(expense), total: 3 }
}

async function measure(model, file, key, send, now) {
  // Match call_transcription, without voice-command prompts or keywords.
  const body = new FormData()
  body.set('model', model)
  body.set(model === 'gpt-transcribe' ? 'languages[]' : 'language', 'ru')
  body.set('response_format', 'json')
  body.set('file', file, 'fragment.wav')
  const started = now()
  const elapsed = () => Math.round(now() - started)
  const signal = AbortSignal.timeout(timeoutMs)
  let response
  try {
    response = await send(endpoint, {
      method: 'POST', headers: { Authorization: 'Bearer ' + key },
      redirect: 'error', body, signal,
    })
    if (!response.ok) return { model, elapsedMs: elapsed(), error: 'HTTP_' + response.status }
    const data = await response.json()
    const raw = data?.usage?.cost_rub
    const value = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN
    const costRub = Number.isFinite(value) && value >= 0 ? value : null
    const text = typeof data?.text === 'string' ? data.text.trim() : ''
    return {
      model, elapsedMs: elapsed(), costRub,
      ...(text ? { numbers: scoreNumbers(text) } : { error: 'EMPTY_TRANSCRIPT' }),
    }
  } catch {
    return { model, elapsedMs: elapsed(), error: signal.aborted ? 'TIMEOUT' : response ? 'INVALID_RESPONSE' : 'NETWORK' }
  }
}

export async function benchmark(args = [], {
  synthesize = syntheticWav, readKey = () => process.env.AITUNNEL_KEY,
  send = globalThis.fetch, now = () => performance.now(),
} = {}) {
  const live = args.length === 1 && args[0] === '--confirm-two-paid-requests'
  if (args.length && !live) throw new Error('Неизвестный параметр проверки.')
  const wav = synthesize()
  if (!Buffer.isBuffer(wav) || wav.length > maxBytes ||
    wav.length <= headerBytes || wav.length % 2 !== 0)
    throw new Error('Разрешена только фиксированная синтетическая запись.')
  const durationMs = Math.round((wav.length - headerBytes) * 1000 / (sampleRate * 2))
  if (!live) return { mode: 'offline', durationMs, models, requests: 0 }
  const key = readKey()?.trim()
  if (!key) throw new Error('Для измерения нужен AITUNNEL_KEY.')
  const file = new Blob([wav], { type: 'audio/wav' })
  const results = []
  for (const model of models) results.push(await measure(model, file, key, send, now))
  return { mode: 'live', durationMs, timeoutMs, results }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const report = await benchmark(process.argv.slice(2))
    console.log(JSON.stringify(report, null, 2))
    if (report.results?.some(row => row.error)) process.exitCode = 1
  } catch {
    // A native error can include the full shell command, paths or credentials.
    console.error('Проверка не запущена. Нужен русский голос Windows. Для платного измерения проверьте параметры и доступ к AITunnel.')
    process.exitCode = 1
  }
}
