import { useEffect, useRef, useState } from 'react'
import Select from '@components/Select'
import { sileroVoices } from '@helpers/sileroVoices.mjs'
import AppButton from '@components/AppButton'
import Input from '@components/Input'
import IntegrationInput from '@components/IntegrationInput'
import Notice from '@components/Notice'
import { apiJson } from '@helpers/apiClient'

function VoicePreview({ voice, disabled }) {
  const active = useRef(null)
  const [status, setStatus] = useState('idle')
  useEffect(() => () => active.current?.abort(), [])

  const preview = async () => {
    if (active.current) {
      active.current.abort()
      setStatus('idle')
      return
    }
    const controller = new AbortController()
    active.current = controller
    const { signal } = controller
    const audio = new Audio()
    let url
    signal.addEventListener('abort', () => {
      active.current = null
      audio.pause()
      if (url) URL.revokeObjectURL(url)
    }, { once: true })
    const finish = (state) => {
      if (signal.aborted) return
      controller.abort()
      setStatus(state)
    }
    setStatus('loading')
    try {
      const response = await fetch('/api/events/ai-voice/tts', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ previewVoice: voice }), signal,
      })
      if (!response.ok) throw new Error()
      const blob = await response.blob()
      if (signal.aborted) return
      url = URL.createObjectURL(blob)
      audio.onended = () => finish('idle')
      audio.onerror = () => finish('error')
      audio.src = url
      await audio.play()
      if (!signal.aborted) setStatus('playing')
    } catch {
      finish('error')
    }
  }
  return (
    <>
      <AppButton className="justify-self-start" type="button" variant="secondary" disabled={disabled} onClick={preview}>
        {status === 'loading' ? 'Отменить загрузку' : status === 'playing' ? 'Остановить пример' : 'Прослушать пример'}
      </AppButton>
      {status === 'error' && (
        <div className="col-span-full"><Notice tone="error" role="alert">Не удалось воспроизвести пример. Попробуйте ещё раз.</Notice></div>
      )}
    </>
  )
}

const LocalAiCheck = ({ children, checked, onChange, disabled }) => (
  <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm has-[:disabled]:cursor-not-allowed">
    <input
      type="checkbox"
      className="h-5 w-5 shrink-0 cursor-pointer accent-general focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed"
      checked={checked}
      onChange={(event) => onChange(event.target.checked)}
      disabled={disabled}
    />
    {children}
  </label>
)

export default function LocalAiSettings({ provider, settings, saving, disabled, onSave }) {
  const isFu02 = provider === 'fu02'
  const isLegacyTranscriptionOnly = settings.aiTranscriptionProvider === 'local' &&
    settings.aiAnalysisProvider !== 'local'
  const [voice, setVoice] = useState(settings.localAiSileroVoice || 'xenia')
  const [values, setValues] = useState({
    localAiEnabled: settings.localAiEnabled === true,
    localAiBaseUrl: settings.localAiBaseUrl || '',
    localAiModel: settings.localAiModel || '',
    localAiTranscriptionUrl: settings.localAiTranscriptionUrl || '',
    localAiTimeoutMs: String(settings.localAiTimeoutMs ?? ''),
  })
  const [useLocalTranscription, setUseLocalTranscription] = useState(
    settings.aiTranscriptionProvider === 'local'
  )
  const [testing, setTesting] = useState(false)
  const [testResult, setTestResult] = useState(null)
  const [saveError, setSaveError] = useState('')
  const [showValidation, setShowValidation] = useState(false)
  const busy = saving || testing || disabled
  const timeoutText = values.localAiTimeoutMs.trim()
  const timeout = timeoutText ? Number(timeoutText) : null
  const invalidTimeout = timeout !== null &&
    (!/^\d+$/.test(timeoutText) || timeout < 1000 || timeout > 120000)

  const setValue = (name, value) => {
    setValues((current) => ({ ...current, [name]: value }))
    setSaveError('')
    if (name === 'localAiBaseUrl' || name === 'localAiModel') setTestResult(null)
  }

  const save = async (event) => {
    event.preventDefault()
    if (busy) return
    setShowValidation(true)
    if (invalidTimeout) return
    setSaveError('')
    try {
      if (isFu02) {
        await onSave({
          aiTranscriptionProvider: 'fu02',
          ...(settings.localAiSileroVoice ? { localAiSileroVoice: voice } : {}),
          localAiEnabled: true,
          localAiTranscriptionUrl: values.localAiTranscriptionUrl,
          localAiTimeoutMs: timeout,
        })
        return
      }
      const transcriptionProvider = useLocalTranscription
        ? 'local'
        : ['local', 'fu02'].includes(settings.aiTranscriptionProvider)
          ? settings.aiTranscriptionFallbackProvider || ''
          : undefined
      await onSave({
        ...values,
        localAiTimeoutMs: timeout,
        ...(isLegacyTranscriptionOnly ? {} : { aiAnalysisProvider: 'local' }),
        ...(transcriptionProvider === undefined ? {} : { aiTranscriptionProvider: transcriptionProvider }),
      })
    } catch (error) {
      setSaveError(error.message || (isFu02
        ? 'Не удалось сохранить настройки ИИ Ведело Fu02'
        : 'Не удалось сохранить настройки локального ИИ'))
    }
  }

  const testConnection = async () => {
    if (busy) return
    setTesting(true)
    setTestResult(null)
    try {
      setTestResult(await apiJson('/api/ai/local-test', {
        method: 'POST',
        body: JSON.stringify({
          localAiBaseUrl: values.localAiBaseUrl,
          localAiModel: values.localAiModel,
        }),
      }))
    } catch (error) {
      setTestResult({ success: false, error: error.message })
    } finally {
      setTesting(false)
    }
  }

  return (
    <form className="flex min-w-0 flex-col gap-3" onSubmit={save} aria-busy={saving || testing}>
      {isFu02 ? null : (
        <div>
          <LocalAiCheck
            checked={values.localAiEnabled}
            onChange={(value) => setValue('localAiEnabled', value)}
            disabled={busy}
          >
            Включить локальный ИИ
          </LocalAiCheck>
          <LocalAiCheck
            checked={useLocalTranscription}
            onChange={(value) => {
              setUseLocalTranscription(value)
              setSaveError('')
            }}
            disabled={busy || !values.localAiEnabled}
          >
            Распознавать аудио локально
          </LocalAiCheck>
        </div>
      )}
      <p className="text-sm text-[var(--ui-secondary-text)]">
        {isFu02
          ? 'Голосовой ввод распознаёт Fu02. Текст разбирает «ИИ Ведело» по условиям тарифа. Если Fu02 недоступен, выберите «ИИ Ведело» для облачного распознавания.'
          : 'Если локальный сервис недоступен, запрос обработает облачный провайдер.'}
      </p>
      <div className="tablet:grid-cols-2 grid grid-cols-1 gap-3">
        {isFu02 ? null : (
          <>
            <IntegrationInput
              label="Базовый URL чата"
              pasteScope={provider}
              ariaLabel="Базовый URL чата"
              placeholder="http://127.0.0.1:18010/v1"
              value={values.localAiBaseUrl}
              onChange={(value) => setValue('localAiBaseUrl', value)}
              disabled={busy}
              noMargin
              fullWidth
            />
            <IntegrationInput
              label="Локальная модель"
              pasteScope={provider}
              ariaLabel="Локальная модель"
              value={values.localAiModel}
              onChange={(value) => setValue('localAiModel', value)}
              disabled={busy}
              noMargin
              fullWidth
            />
          </>
        )}
        <IntegrationInput
          label="URL распознавания аудио"
          pasteScope={provider}
          ariaLabel="URL распознавания аудио"
          placeholder="http://127.0.0.1:18011/v1/audio/transcriptions"
          value={values.localAiTranscriptionUrl}
          onChange={(value) => setValue('localAiTranscriptionUrl', value)}
          disabled={busy}
          noMargin
          fullWidth
        />
        <div className="flex min-w-0 flex-col gap-1">
          <Input
            label="Таймаут, мс"
            ariaLabel="Таймаут, мс"
            help="От 1000 до 120000 мс. При пустом поле используется настройка сервера."
            placeholder="20000"
            value={values.localAiTimeoutMs}
            onChange={(value) => setValue('localAiTimeoutMs', value)}
            error={showValidation && invalidTimeout}
            disabled={busy}
            noMargin
            fullWidth
          />
          {showValidation && invalidTimeout ? (
            <p className="text-danger text-sm" role="alert">
              Укажите целое число от 1000 до 120000 мс
            </p>
          ) : null}
        </div>
      </div>
      {isFu02 && settings.localAiSileroVoice ? (
        <div className="grid min-w-0 items-end gap-2 tablet:grid-cols-2" data-voice-picker="">
          <Select label="Голос помощника" aria-label="Голос помощника" value={voice}
            onChange={setVoice} options={sileroVoices} disabled={busy} fullWidth noMargin />
          <VoicePreview key={voice} voice={voice} disabled={busy} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <AppButton type="submit" disabled={busy}>
          {saving ? 'Сохраняем…' : 'Сохранить настройки'}
        </AppButton>
        {isFu02 ? null : (
          <AppButton variant="secondary" disabled={busy} onClick={testConnection}>
            {testing ? 'Проверяем…' : 'Проверить подключение'}
          </AppButton>
        )}
      </div>
      {saveError ? <Notice tone="error" role="alert">{saveError}</Notice> : null}
      {testResult ? (
        <Notice
          tone={testResult.success ? 'success' : 'error'}
          role="status"
          className="wrap-anywhere whitespace-pre-wrap"
        >
          {testResult.success
            ? `${testResult.model} · ${testResult.latencyMs} мс`
            : testResult.error || 'Не удалось проверить подключение'}
        </Notice>
      ) : null}
    </form>
  )
}
