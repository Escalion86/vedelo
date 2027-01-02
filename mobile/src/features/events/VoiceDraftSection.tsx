import { useEffect, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import { MaterialCommunityIcons } from '@expo/vector-icons'
import { File } from 'expo-file-system'
import { randomUUID } from 'expo-crypto'
import {
  RecordingPresets,
  requestRecordingPermissionsAsync,
  setAudioModeAsync,
  useAudioRecorder,
  useAudioRecorderState,
} from 'expo-audio'
import { stopVoice, transcribeHere } from '../../shared/native/localVoice'
import { api } from '../../shared/api/client'
import { Button, ErrorNotice, Field, SectionTitle, Surface } from '../../shared/ui/components'
import { AiBadge, aiActionAccessibilityHint } from '../../shared/ui/AiBadge'
import { radius, spacing, type Palette } from '../../shared/ui/theme'
import { countApplicableVoiceDraftFields, type VoiceDraftFields } from './voiceDraft'
import { useThemeStyles, useTheme } from '../../shared/ui/ThemeProvider'
import { useAiDraftAccess } from './useAiDraftAccess'
import { useDiagnosticsConsent } from './useDiagnosticsConsent'
import { subscribeAuthSession } from '../../shared/auth/tokenStore'

const MAX_RECORDING_MS = 120_000

export type AiAssistantInputSource = 'text' | 'voice'

type Props = {
  onApply: (fields: VoiceDraftFields) => void
  onAnalyzeText?: (text: string, inputSource: AiAssistantInputSource) => Promise<void>
  initialMode?: 'manual' | 'voice' | 'text'
  initialText?: string
  followUp?: boolean
  beforeProcess?: () => Promise<boolean>
  dialogId?: string
}

type TranscriptResponse = { success: boolean; transcript?: string }
type DraftResponse = { fields?: VoiceDraftFields | null; error?: string }

const durationLabel = (durationMillis: number) => {
  const totalSeconds = Math.max(0, Math.floor(durationMillis / 1000))
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = String(totalSeconds % 60).padStart(2, '0')
  return `${minutes}:${seconds}`
}

export const VoiceDraftSection = (props: Props) => {
  const access = useAiDraftAccess()
  if (access.loading) return props.initialMode && props.initialMode !== 'manual' ? <Surface><SectionTitle>Проверяем доступ к ИИ…</SectionTitle></Surface> : null
  if (!access.allowAi && !(access.localVoice && props.initialMode === 'voice' && !access.online)) return props.initialMode && props.initialMode !== 'manual'
    ? <ErrorNotice message={access.error || 'ИИ недоступен на текущем тарифе. Заполните форму вручную.'} /> : null
  return <VoiceDraftEditor {...props} access={access} />
}

const VoiceDraftEditor = ({ onApply, onAnalyzeText, initialMode, initialText, followUp, beforeProcess, dialogId, access }: Props & { access: ReturnType<typeof useAiDraftAccess> }) => {
  const privacy = useDiagnosticsConsent()
  const [ownDialogId] = useState(() => dialogId || randomUUID())
  const assertCurrent = () => { if (!mounted.current || !privacy.current()) throw new Error('SESSION_CHANGED') }
  const requestOptions = { headers: { 'X-Vedelo-Dialog': dialogId || ownDialogId }, assertCurrent }
  const ensureConsent = beforeProcess || privacy.ensure
  const operation = useRef(false)
  const styles = useThemeStyles(createStyles)
  const { palette } = useTheme()
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY)
  const recorderState = useAudioRecorderState(recorder, 250)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const recordingRef = useRef(false)
  const mounted = useRef(true)
  const inputSource = useRef<AiAssistantInputSource>('text')
  const [recording, setRecording] = useState(false)
  const [busy, setBusy] = useState(false)
  const [transcript, setTranscript] = useState(initialText || '')
  const [pendingFields, setPendingFields] = useState<VoiceDraftFields | null>(null)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')

  const clearTimer = () => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = null
  }
  const deleteRecording = (uri: string | null) => {
    if (!uri) return
    try {
      const file = new File(uri)
      if (file.exists) file.delete()
    } catch {
      // Recorder cache is also reclaimed by the operating system.
    }
  }

  const discardRecording = async () => {
    if (!recordingRef.current) return
    recordingRef.current = false
    clearTimer()
    try { await recorder.stop(); deleteRecording(recorder.uri) }
    finally { await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined) }
  }
  const cancelRecording = async () => {
    if (!recordingRef.current) return
    setBusy(true)
    setRecording(false)
    try { await discardRecording() }
    catch { if (mounted.current) setError('Не удалось завершить запись. Попробуйте снова.') }
    finally { if (mounted.current) setBusy(false) }
  }

  const requestDraft = async (text: string, source: AiAssistantInputSource) => {
    await access.assertAvailable()
    if (!mounted.current || !await ensureConsent() || !privacy.current()) return
    if (onAnalyzeText) {
      await onAnalyzeText(text, source)
      if (mounted.current) setMessage(followUp ? '' : 'Проверьте результат перед сохранением.')
      return
    }
    const response = await api.post<DraftResponse>('/mobile/v1/events/ai-draft', { text }, requestOptions)
    if (!mounted.current || !privacy.current()) return
    const fields = response.fields || null
    if (!fields || countApplicableVoiceDraftFields(fields) === 0) {
      throw new Error(response.error || 'Не удалось выделить поля мероприятия')
    }
    setPendingFields(fields)
    setMessage(`Распознано полей: ${countApplicableVoiceDraftFields(fields)}. Проверьте текст и примените черновик.`)
  }

  const finishRecording = async () => {
    if (!recordingRef.current) return
    recordingRef.current = false
    setRecording(false)
    clearTimer()
    setBusy(true)
    setError('')
    setMessage('Распознаю запись…')
    let uri: string | null = null
    try {
      await recorder.stop()
      uri = recorder.uri
      await setAudioModeAsync({ allowsRecording: false })
      if (!uri) throw new Error('Файл записи не создан')

      assertCurrent()
      let text: string
      if (access.localVoice) {
        text = (await transcribeHere(uri)).trim()
      } else {
        await access.assertAvailable()
        assertCurrent()
        const form = new FormData()
        form.append('audio', { uri, name: 'vedelo-voice-draft.m4a', type: 'audio/mp4' } as unknown as Blob)
        const response = await api.upload<TranscriptResponse>('/mobile/v1/events/voice-transcript', form, requestOptions)
        text = response.transcript?.trim() || ''
      }
      if (!mounted.current || !privacy.current()) return
      if (!text) throw new Error('Не удалось распознать речь')
      inputSource.current = 'voice'
      setTranscript(text)
      if (access.localVoice && (!access.online || !access.allowAi)) {
        setMessage('Запись расшифрована на телефоне. Текст не отправлен.')
        return
      }
      setMessage(onAnalyzeText ? 'Разбираю запрос…' : 'Собираю поля мероприятия…')
      await requestDraft(text, 'voice')
    } catch (reason) {
      setMessage('')
      setError(reason instanceof Error ? reason.message : 'Не удалось обработать голосовой черновик')
    } finally {
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
      deleteRecording(uri)
      setBusy(false)
    }
  }

  const startRecording = async () => {
    if (busy || recordingRef.current || operation.current) return
    operation.current = true
    setError('')
    setMessage('')
    setPendingFields(null)
    setBusy(true)
    try {
      if (access.localVoice) stopVoice()
      else await access.assertAvailable()
      if (!mounted.current || !await ensureConsent() || !privacy.current()) return
      const permission = await requestRecordingPermissionsAsync()
      if (!mounted.current || !privacy.current()) return
      if (!permission.granted) {
        setError('Без доступа к микрофону запись невозможна. Можно ввести текст вручную ниже.')
        return
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true })
      if (!mounted.current || !privacy.current()) {
        await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
        return
      }
      await recorder.prepareToRecordAsync()
      if (!mounted.current || !privacy.current()) {
        await recorder.stop().catch(() => undefined)
        deleteRecording(recorder.uri)
        await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
        return
      }
      recorder.record()
      recordingRef.current = true
      setRecording(true)
      timerRef.current = setTimeout(() => { void finishRecording() }, MAX_RECORDING_MS)
    } catch (reason) {
      recordingRef.current = false
      setRecording(false)
      await setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
      setError(reason instanceof Error ? reason.message : 'Не удалось начать запись')
    } finally {
      operation.current = false
      setBusy(false)
    }
  }

  const analyzeText = async () => {
    if (busy || recordingRef.current || operation.current) return
    const text = transcript.trim()
    if (!text) {
      setError('Запишите голос или введите описание мероприятия')
      return
    }
    operation.current = true
    setBusy(true)
    setError('')
    setMessage(onAnalyzeText ? 'Разбираю запрос…' : 'Собираю поля мероприятия…')
    setPendingFields(null)
    try {
      await requestDraft(text, inputSource.current)
    } catch (reason) {
      setMessage('')
      setError(reason instanceof Error ? reason.message : 'Не удалось подготовить черновик')
    } finally {
      operation.current = false
      setBusy(false)
    }
  }

  useEffect(() => {
    mounted.current = true
    const unsubscribe = subscribeAuthSession(() => {
      if (!privacy.current()) {
        mounted.current = false
        void discardRecording().catch(() => undefined)
      }
    })
    return () => {
      unsubscribe()
      mounted.current = false
      clearTimer()
      if (recordingRef.current) void discardRecording().catch(() => undefined)
      else void setAudioModeAsync({ allowsRecording: false }).catch(() => undefined)
    }
  }, [recorder])

  return (
    <Surface>
      {!beforeProcess ? privacy.ui : null}
      <View style={styles.titleRow}>
        <View style={styles.icon}><MaterialCommunityIcons name="microphone-outline" size={22} color={palette.primary} /></View>
        <View style={styles.grow}>
          <SectionTitle>{followUp ? 'Уточнение' : initialMode === 'text' ? 'ИИ: свободный текст' : 'ИИ: голосовой черновик'}</SectionTitle>
          <Text style={styles.hint}>{access.localVoice && initialMode !== 'text'
            ? 'Запись остаётся на телефоне. При наличии интернета текст отправляется ИИ для разбора.'
            : followUp ? 'Можно ответить голосом или текстом. Повторять запрос не нужно.'
            : 'Работает только с интернетом. Аудио и текст отправляются настроенному провайдеру распознавания и ИИ.'}</Text>
        </View>
      </View>

      {initialMode !== 'text' ? (recording ? (<>
        <Pressable testID="voice-draft-stop" accessibilityRole="button" accessibilityHint={aiActionAccessibilityHint}
          style={styles.recording} onPress={() => void finishRecording()}>
          <View style={styles.recordingDot} />
          <Text style={styles.recordingText}>Идёт запись · {durationLabel(recorderState.durationMillis)}</Text>
          <Text style={styles.stopText}>Остановить</Text>
          <AiBadge />
        </Pressable>
        <Button title="Отменить запись" variant="secondary" onPress={() => void cancelRecording()} />
      </>) : (
        <Button testID="voice-draft-start" title="Записать голос" usesAi variant="secondary" onPress={() => void startRecording()} disabled={busy || (!access.online && !access.localVoice)} />
      )) : null}
      {!access.online ? <ErrorNotice message={access.localVoice ? 'Без сети доступна диктовка. Для разбора нужен интернет.' : 'Для ИИ нужен интернет. Форму можно заполнить вручную.'} /> : null}

      <Field
        testID="voice-draft-text"
        label={followUp ? 'Ваш ответ' : 'Распознанный текст или описание'}
        value={transcript}
        onChangeText={(value) => {
          inputSource.current = 'text'
          setTranscript(value)
          setPendingFields(null)
          setMessage('')
        }}
        placeholder={followUp ? 'Дополните запрос…' : 'Например, свадьба 15 августа в 18:00, Красноярск, бюджет 50 тысяч…'}
        multiline
        editable={!recording && !busy}
      />
      <Button title={followUp ? 'Отправить ответ' : 'Разобрать текст'} usesAi onPress={() => void analyzeText()} loading={busy} disabled={recording || !transcript.trim() || !access.online || !access.allowAi} />
      {pendingFields ? <Button testID="voice-draft-apply" title="Применить к форме" variant="secondary" onPress={() => { onApply(pendingFields); setPendingFields(null); setMessage('Поля применены. Проверьте форму перед сохранением.') }} /> : null}
      {message ? <Text style={styles.message}>{message}</Text> : null}
      {error ? <ErrorNotice message={error} /> : null}
    </Surface>
  )
}

const createStyles = (palette: Palette) => StyleSheet.create({
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  icon: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.emptyIconBackground },
  grow: { flex: 1 },
  hint: { color: palette.cardMuted, fontSize: 12, lineHeight: 18, marginTop: 4 },
  recording: { minHeight: 50, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, borderRadius: radius.md, backgroundColor: palette.notice.danger.background },
  recordingDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: palette.notice.danger.text },
  recordingText: { flex: 1, color: palette.notice.danger.text, fontSize: 14, fontWeight: '700' },
  stopText: { color: palette.notice.danger.text, fontSize: 13, fontWeight: '800' },
  message: { color: palette.notice.success.text, fontSize: 13, lineHeight: 19, fontWeight: '600' },
})

