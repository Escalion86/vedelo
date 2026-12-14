const SAMPLE_RATE = 16000
const VOICE_RMS = 0.009

// Каждый запрос распознавания получает самостоятельный файл PCM16 mono.
const makeWav = (frames, sampleCount, sampleRate) => {
  const dataBytes = sampleCount * 2
  const buffer = new ArrayBuffer(44 + dataBytes)
  const view = new DataView(buffer)
  const tag = (offset, value) => {
    for (let i = 0; i < value.length; i++) {
      view.setUint8(offset + i, value.charCodeAt(i))
    }
  }
  tag(0, 'RIFF')
  view.setUint32(4, 36 + dataBytes, true)
  tag(8, 'WAVE')
  tag(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  tag(36, 'data')
  view.setUint32(40, dataBytes, true)
  let offset = 44
  for (const frame of frames) {
    for (const sample of frame) {
      view.setInt16(offset, Math.max(-1, Math.min(1, sample)) * 32767, true)
      offset += 2
    }
  }
  return new Blob([buffer], { type: 'audio/wav' })
}

export const createSegmenter = (onAudio, sampleRate = SAMPLE_RATE) => {
  const PRE_ROLL = sampleRate * 0.25
  const PAUSE = sampleRate * 0.6
  const MAX_SAMPLES = sampleRate * 7
  const MIN_VOICE = sampleRate * 0.06
  let frames = []
  let samples = 0
  let voiced = 0
  let quiet = 0

  const flush = () => {
    const audio = voiced >= MIN_VOICE ? makeWav(frames, samples, sampleRate) : null
    frames = []
    samples = 0
    voiced = 0
    quiet = 0
    if (audio) onAudio(audio)
  }

  const push = (frame) => {
    frames.push(frame)
    samples += frame.length
    let energy = 0
    for (const sample of frame) energy += sample * sample
    if (Math.sqrt(energy / frame.length) >= VOICE_RMS) {
      voiced += frame.length
      quiet = 0
    } else {
      quiet += frame.length
    }
    if (!voiced) {
      while (samples > PRE_ROLL) samples -= frames.shift().length
    } else if (quiet >= PAUSE || samples >= MAX_SAMPLES) {
      flush()
    }
  }

  return { push, flush }
}

export async function startLiveCallCapture({
  withTab,
  onAudio,
  onError,
  signal,
}) {
  const media = globalThis.navigator?.mediaDevices
  if (
    !media?.getUserMedia ||
    !globalThis.AudioContext ||
    !globalThis.AudioWorkletNode
  ) {
    throw new Error(
      'Для работы с микрофоном откройте кабинет по HTTPS в современном браузере.'
    )
  }
  if (withTab && !media.getDisplayMedia) {
    throw new Error(
      'Захват звука вкладки доступен в Chrome и Edge на компьютере.'
    )
  }

  const segmenter = createSegmenter(onAudio)
  const tracks = []
  let context
  let processor
  let closed = false
  let started = false

  const release = () => {
    if (closed) return
    closed = true
    signal?.removeEventListener('abort', release)
    for (const track of tracks) {
      track.removeEventListener('ended', lostSource)
      track.stop()
    }
    if (processor) {
      processor.port.onmessage = null
      processor.port.close()
      processor.disconnect()
    }
    if (context) {
      context.onstatechange = null
      context.close().catch(() => {})
    }
  }

  const lostSource = () => {
    if (closed) return
    release()
    if (started) {
      segmenter.flush()
      onError('Источник звука отключён. Помощник остановлен.')
    }
  }

  const watchStream = (stream) => {
    // Разрешение браузера может прийти уже после отмены запуска.
    if (closed) {
      stream.getTracks().forEach((track) => track.stop())
      throw new Error()
    }
    tracks.push(...stream.getTracks())
    if (!stream.getAudioTracks().length) throw new Error()
    for (const track of stream.getTracks()) {
      if (track.readyState === 'ended') throw new Error()
      track.addEventListener('ended', lostSource)
    }
    return stream
  }

  let message =
    'Не удалось включить обработку звука. Попробуйте обновить браузер.'
  try {
    if (signal?.aborted) throw new Error()
    signal?.addEventListener('abort', release)
    context = new AudioContext({ sampleRate: SAMPLE_RATE })
    // Вызовы resume и getDisplayMedia должны начаться непосредственно по клику.
    const resumed = context.resume().then(
      () => true,
      () => false
    )
    let tab
    if (withTab) {
      message = 'Выберите вкладку со звонком и включите передачу звука вкладки.'
      tab = watchStream(
        await media.getDisplayMedia({
          video: { displaySurface: 'browser' },
          audio: { suppressLocalAudioPlayback: false },
          systemAudio: 'exclude',
          selfBrowserSurface: 'exclude',
          surfaceSwitching: 'exclude',
        })
      )
      // Браузер требует видео при выборе вкладки. В граф попадает только звук.
      for (const track of tab.getVideoTracks()) {
        const surface = track.getSettings().displaySurface
        if (surface && surface !== 'browser') throw new Error()
        track.enabled = false
      }
    }
    message =
      'Не удалось включить микрофон. Проверьте устройство и разрешение в браузере.'
    const microphone = watchStream(await media.getUserMedia({ audio: true }))
    message =
      'Не удалось запустить обработку звука. Проверьте доступ к источникам и повторите.'
    await context.audioWorklet.addModule('/live-call-worklet.js')
    if (!(await resumed) || closed || context.state !== 'running')
      throw new Error()
    processor = new AudioWorkletNode(context, 'live-call', {
      channelCount: 1,
      channelCountMode: 'explicit',
    })
    processor.onprocessorerror = lostSource
    context.onstatechange = () => {
      if (context.state !== 'running') lostSource()
    }
    processor.port.onmessage = ({ data }) => segmenter.push(data)
    context.createMediaStreamSource(microphone).connect(processor)
    if (tab) context.createMediaStreamSource(tab).connect(processor)
    processor.connect(context.destination)
    started = true
    return {
      stop() {
        if (closed) return
        release()
        segmenter.flush()
      },
    }
  } catch {
    release()
    if (signal?.aborted) throw new DOMException('Запуск отменён', 'AbortError')
    throw new Error(message)
  }
}
