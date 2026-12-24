'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import PropTypes from 'prop-types'
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome'
import { faMicrophone } from '@fortawesome/free-solid-svg-icons'
import AppButton from '@components/AppButton'
import VoiceDraftOverlay from '@components/VoiceDraftOverlay'

const speechSupported = () =>
  typeof window !== 'undefined' &&
  Boolean(window.speechSynthesis) &&
  typeof window.SpeechSynthesisUtterance === 'function'

const findRussianVoice = (voices) =>
  voices.find((voice) => /^ru(?:[-_]|$)/i.test(voice.lang || '')) ||
  voices.find((voice) => /рус/i.test(voice.name || '')) ||
  null

export default function VoiceClarificationOverlay({ dialogId, question, requestText, error, actions, onClose, onSubmit }) {
  const [provider, setProvider] = useState('loading')
  const [speaking, setSpeaking] = useState(false)
  const [recording, setRecording] = useState(false)
  const utteranceRef = useRef(null)
  const audioRef = useRef(null)
  const audioUrlRef = useRef('')
  const ttsAbortRef = useRef(null)
  const speechRequestRef = useRef(0)

  const stopBrowserUtterance = useCallback(() => {
    const utterance = utteranceRef.current
    utteranceRef.current = null
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : null
    try { synth?.cancel?.() } catch {}
    if (utterance) {
      utterance.onstart = null
      utterance.onend = null
      utterance.onerror = null
    }
  }, [])

  const stopAudioPlayback = useCallback(() => {
    const audio = audioRef.current
    audioRef.current = null
    if (!audio) return
    audio.onplay = null
    audio.onended = null
    audio.onerror = null
    try {
      audio.pause()
      audio.currentTime = 0
    } catch {}
  }, [])

  const startBrowserUtterance = useCallback(() => {
    if (!speechSupported()) return false
    const synth = window.speechSynthesis
    stopBrowserUtterance()
    const utterance = new window.SpeechSynthesisUtterance(question)
    utterance.lang = 'ru-RU'
    utterance.rate = 1
    let voices = []
    try { voices = synth.getVoices?.() || [] } catch {}
    const voice = findRussianVoice(voices)
    if (voice) utterance.voice = voice
    utterance.onstart = () => {
      if (utteranceRef.current === utterance) setSpeaking(true)
    }
    utterance.onend = () => {
      if (utteranceRef.current !== utterance) return
      utteranceRef.current = null
      setSpeaking(false)
    }
    utterance.onerror = () => {
      if (utteranceRef.current !== utterance) return
      utteranceRef.current = null
      setSpeaking(false)
    }
    utteranceRef.current = utterance
    try {
      synth.speak(utterance)
      return true
    } catch {
      utteranceRef.current = null
      return false
    }
  }, [question, stopBrowserUtterance])

  const playAudioUrl = useCallback(async (url, requestId) => {
    if (!url || requestId !== speechRequestRef.current) return
    stopAudioPlayback()
    stopBrowserUtterance()
    let fellBack = false
    const fallbackToBrowser = () => {
      if (fellBack || requestId !== speechRequestRef.current) return
      fellBack = true
      audioRef.current = null
      setSpeaking(false)
      const started = startBrowserUtterance()
      setProvider(started ? 'browser' : 'none')
    }
    if (typeof window === 'undefined' || typeof window.Audio !== 'function') {
      fallbackToBrowser()
      return
    }
    const audio = new window.Audio(url)
    audioRef.current = audio
    audio.onplay = () => {
      if (requestId === speechRequestRef.current) setSpeaking(true)
    }
    audio.onended = () => {
      if (requestId === speechRequestRef.current) setSpeaking(false)
    }
    audio.onerror = fallbackToBrowser
    try {
      await audio.play()
      if (requestId === speechRequestRef.current) setSpeaking(true)
    } catch {
      fallbackToBrowser()
    }
  }, [startBrowserUtterance, stopAudioPlayback, stopBrowserUtterance])

  const loadServerSpeech = useCallback(async () => {
    const requestId = ++speechRequestRef.current
    ttsAbortRef.current?.abort?.()
    const controller = new AbortController()
    ttsAbortRef.current = controller
    try {
      const response = await fetch('/api/events/ai-voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: question }),
        signal: controller.signal,
      })
      if (requestId !== speechRequestRef.current) return
      const contentType = response.headers.get('content-type') || ''
      if (!response.ok || !/^audio\//i.test(contentType))
        throw new Error('TTS_UNAVAILABLE')
      const blob = await response.blob()
      if (requestId !== speechRequestRef.current) return
      if (!blob.size || (blob.type && !/^audio\//i.test(blob.type)))
        throw new Error('TTS_EMPTY')
      const url = URL.createObjectURL(blob)
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = url
      setProvider('audio')
      await playAudioUrl(url, requestId)
    } catch (err) {
      if (requestId !== speechRequestRef.current || err?.name === 'AbortError') return
      const started = startBrowserUtterance()
      setProvider(started ? 'browser' : 'none')
    } finally {
      if (ttsAbortRef.current === controller) ttsAbortRef.current = null
    }
  }, [playAudioUrl, question, startBrowserUtterance])

  useEffect(() => {
    if (error) return
    void loadServerSpeech()
    return () => {
      speechRequestRef.current += 1
      ttsAbortRef.current?.abort?.()
      ttsAbortRef.current = null
      stopBrowserUtterance()
      stopAudioPlayback()
    }
  }, [error, loadServerSpeech, stopAudioPlayback, stopBrowserUtterance])

  useEffect(() => () => {
    speechRequestRef.current += 1
    ttsAbortRef.current?.abort?.()
    ttsAbortRef.current = null
    stopBrowserUtterance()
    stopAudioPlayback()
    if (audioUrlRef.current) {
      URL.revokeObjectURL(audioUrlRef.current)
      audioUrlRef.current = ''
    }
  }, [stopAudioPlayback, stopBrowserUtterance])

  const repeatSpeech = () => {
    if (provider === 'audio' && audioUrlRef.current) {
      const requestId = ++speechRequestRef.current
      setSpeaking(true)
      void playAudioUrl(audioUrlRef.current, requestId)
      return
    }
    if (provider === 'browser') {
      setSpeaking(true)
      startBrowserUtterance()
    }
  }

  const stopSpeech = () => {
    speechRequestRef.current += 1
    ttsAbortRef.current?.abort?.()
    ttsAbortRef.current = null
    stopBrowserUtterance()
    stopAudioPlayback()
    setSpeaking(false)
  }

  const openRecorder = () => {
    stopSpeech()
    setRecording(true)
  }

  const submitRecording = (transcript) => {
    setRecording(false)
    onSubmit(transcript)
  }

  if (recording) {
    return (
      <VoiceDraftOverlay
        dialogId={dialogId}
        onClose={() => setRecording(false)}
        onTranscript={submitRecording}
      />
    )
  }

  const controlsVisible = !error && provider !== 'none'

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/80 px-6 py-6 text-white"
      role="dialog"
      aria-modal="true"
      aria-label="Уточните запрос голосом"
    >
      <div className="relative flex max-h-[calc(100dvh-3rem)] w-full max-w-lg flex-col items-center gap-4 overflow-y-auto text-center">
        {requestText ? (
          <p className="line-clamp-3 max-w-full text-sm break-words text-white/65">{requestText}</p>
        ) : null}
        <div className="w-full rounded-2xl border border-white/15 bg-white/5 px-4 py-4">
          <p className="mb-1 text-xs font-semibold tracking-wide text-white/55 uppercase">Уточните, пожалуйста</p>
          <p className="whitespace-pre-wrap break-words text-xl leading-snug font-semibold">{question}</p>
        </div>
        {controlsVisible ? (
          <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-white/70" aria-live="polite">
            <span>
              {provider === 'loading'
                ? 'Готовлю озвучку…'
                : speaking ? 'Говорю…' : 'Озвучка завершена'}
            </span>
            {provider !== 'loading' ? (
              <button
                type="button"
                className="min-h-10 cursor-pointer rounded px-3 text-sm font-medium text-white underline decoration-white/40 underline-offset-4 hover:decoration-white"
                onClick={repeatSpeech}
              >
                Повторить
              </button>
            ) : null}
          </div>
        ) : null}
        {error ? <p role="alert" className="max-w-full break-words text-sm text-red-200">{error}</p> : null}
        <button
          type="button"
          className="mt-1 flex h-32 w-32 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/20 bg-white/10 text-white shadow-2xl transition-transform duration-75 hover:scale-105 focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none"
          onClick={openRecorder}
          aria-label="Ответить голосом"
          title="Ответить голосом"
        >
          <FontAwesomeIcon icon={faMicrophone} className="h-14 w-14" />
        </button>
        <p className="text-sm text-white/75">Нажмите на микрофон, чтобы ответить голосом</p>
        {actions}
        <AppButton variant="secondary" className="mt-1 min-h-11 min-w-28" onClick={onClose}>
          Закрыть
        </AppButton>
      </div>
    </div>
  )
}

VoiceClarificationOverlay.propTypes = {
  dialogId: PropTypes.string,
  question: PropTypes.string.isRequired,
  requestText: PropTypes.string,
  error: PropTypes.string,
  actions: PropTypes.node,
  onClose: PropTypes.func.isRequired,
  onSubmit: PropTypes.func.isRequired,
}
