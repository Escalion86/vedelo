import { startLiveCallCapture } from './liveCallCapture.mjs'

export const MAX_TRANSCRIPT_LENGTH = 12000
const MAX_PENDING_AUDIO = 5
const TIP_INTERVAL_MS = 4000

// Привязываем каждый запрос к кабинету, где включили микрофон. Сеанс
// авторизации в другой вкладке может измениться посреди разговора.
async function post(ownerId, path, body, signal) {
  const headers = { 'X-Coach-Owner': ownerId }
  const multipart = body instanceof FormData
  if (!multipart) headers['Content-Type'] = 'application/json'
  const request = new AbortController()
  const cancel = () => request.abort()
  signal.addEventListener('abort', cancel, { once: true })
  const timeout = setTimeout(cancel, path === '/draft' ? 100000 : 30000)
  let response
  let data
  try {
    response = await fetch('/api/calls/coach' + path, {
      method: 'POST',
      headers,
      body: multipart ? body : JSON.stringify(body),
      signal: request.signal,
      cache: 'no-store',
    })
    data = await response.json()
  } catch {
    if (request.signal.aborted)
      throw new Error('Время ожидания истекло. Повторите попытку.')
    throw new Error('Проверьте подключение к интернету и повторите попытку.')
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', cancel)
  }
  if (!response.ok || !data || data.error) {
    throw new Error(
      data?.error || 'Помощник временно недоступен. Повторите попытку.'
    )
  }
  return data
}

export const prepareCallDraft = (ownerId, transcript, signal) =>
  post(ownerId, '/draft', { transcript }, signal)

// Не задерживаем распознавание при проблемах с передачей на телефон.
// Отправляем по порядку, без очереди устаревших подсказок.
function shareTips(ownerId, setStatus) {
  const sessionId = globalThis.crypto?.randomUUID?.()
  if (!sessionId) {
    setStatus('error')
    return
  }
  let closed = false
  let pending
  let sending = false

  async function send(action, tip) {
    const request = new AbortController()
    const timeout = setTimeout(() => request.abort(), 6000)
    try {
      const response = await fetch('/api/calls/coach/live', {
        method: 'POST',
        headers: { 'X-Coach-Owner': ownerId, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, sessionId, tip }),
        cache: 'no-store',
        keepalive: action === 'stop',
        signal: request.signal,
      })
      if (!response.ok || !(await response.json()).success) throw new Error()
    } finally {
      clearTimeout(timeout)
    }
  }

  function stop() {
    if (closed) return
    closed = true
    pending = undefined
    send('stop').catch(() => {})
  }

  async function flush(start) {
    if (closed || sending) return
    sending = true
    try {
      if (start) await send('start')
      if (!closed) setStatus('on')
      while (!closed && pending !== undefined) {
        const tip = pending
        pending = undefined
        await send('publish', tip)
      }
    } catch {
      if (!closed) setStatus('error')
      stop()
    } finally {
      sending = false
    }
  }
  flush(true)
  return {
    publish(tip) {
      if (closed) return
      pending = tip.slice(0, 400)
      flush(false)
    },
    stop,
  }
}

export function createLiveCallSession({
  ownerId,
  script,
  withTab,
  shareWithAndroid = false,
  initialText,
  onChange,
}) {
  const controller = new AbortController()
  const { signal } = controller
  const queue = []
  let capture
  let phase = 'starting'
  let transcript = initialText.trim()
  let tip = ''
  let recognizing = false
  let advising = false
  let timer
  let nextTipAt = 0
  let stopMessage = ''
  let relay
  let sharing = ''

  function notify(error = '') {
    onChange({ phase, transcript, tip, recognizing, advising, error, sharing })
  }

  function cancel() {
    relay?.stop()
    clearTimeout(timer)
    queue.length = 0
    controller.abort()
  }

  function finish(error = stopMessage) {
    if (signal.aborted) return
    cancel()
    if (!error && phase === 'finishing' && !transcript) {
      error = 'Речь не распознана. Проверьте источник звука и повторите попытку.'
    }
    phase = transcript ? 'done' : 'setup'
    recognizing = false
    advising = false
    notify(error)
  }

  function stop(message = '') {
    relay?.stop()
    if (signal.aborted) return
    if (phase !== 'listening') return finish(message)
    clearTimeout(timer)
    stopMessage = message
    phase = 'finishing'
    advising = false
    capture.stop()
    if (signal.aborted) return
    if (!recognizing) finish()
    else notify()
  }

  // Распознавание продолжается, пока готовится совет. На несколько новых
  // реплик за это время запрашиваем одну подсказку по последнему контексту.
  function scheduleTip() {
    if (phase !== 'listening' || advising || timer) return
    timer = setTimeout(
      async () => {
        timer = null
        advising = true
        nextTipAt = Date.now() + TIP_INTERVAL_MS
        const current = transcript
        notify()
        try {
          const data = await post(
            ownerId,
            '',
            {
              script,
              transcript: current.slice(-MAX_TRANSCRIPT_LENGTH),
              previousTip: tip,
            },
            signal
          )
          if (signal.aborted || phase !== 'listening') return
          tip = data.tip
          relay?.publish(tip)
          advising = false
          notify()
          if (transcript !== current) scheduleTip()
        } catch (error) {
          if (phase === 'listening') finish(error.message)
        }
      },
      Math.max(0, nextTipAt - Date.now())
    )
  }

  async function transcribe() {
    if (recognizing) return
    recognizing = true
    notify()
    try {
      while (queue.length) {
        const form = new FormData()
        form.set('audio', queue.shift(), 'speech.wav')
        const data = await post(ownerId, '/transcribe', form, signal)
        if (signal.aborted) return
        if (data.transcript) {
          transcript = [transcript, data.transcript].filter(Boolean).join('\n')
          notify()
          scheduleTip()
        }
      }
      recognizing = false
      if (phase === 'finishing') finish()
      else notify()
    } catch (error) {
      finish(error.message)
    }
  }

  function addAudio(blob) {
    if (signal.aborted) return
    if (queue.length >= MAX_PENDING_AUDIO) {
      finish(
        'Распознавание отстаёт. Часть речи пропущена. Проверьте соединение и запустите помощника снова.'
      )
      return
    }
    queue.push(blob)
    transcribe()
  }

  return {
    async start() {
      notify()
      try {
        capture = await startLiveCallCapture({
          withTab,
          onAudio: addAudio,
          onError: stop,
          signal,
        })
        if (signal.aborted) return
        phase = 'listening'
        if (shareWithAndroid) {
          sharing = 'starting'
          relay = shareTips(ownerId, (state) => {
            if (signal.aborted || phase !== 'listening') return
            sharing = state
            notify()
          })
        }
        notify()
      } catch (error) {
        finish(error.message)
      }
    },
    stop,
    cancel,
  }
}
