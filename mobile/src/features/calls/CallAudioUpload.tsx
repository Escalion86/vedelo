import { useCallback, useRef, useState, useSyncExternalStore } from 'react'
import { Alert, Text } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { getDocumentAsync } from 'expo-document-picker'
import { randomUUID } from 'expo-crypto'
import { api } from '../../shared/api/client'
import { getAuthSessionEpoch, subscribeAuthSession } from '../../shared/auth/tokenStore'
import type { Call } from '../../shared/domain/types'
import { Button, CompactField, Notice, Surface } from '../../shared/ui/components'
import { useTheme } from '../../shared/ui/ThemeProvider'
import { checkedCall, successfulData } from './communication'
import { audioFile, audioForm, audioFormats, audioUploadError, partialAudioResult, validAudioPhone, type AudioSelection } from './callAudio'
import type { useCommunicationSession } from './useCommunicationSession'

export const useCallsAccount = () => useSyncExternalStore(subscribeAuthSession, getAuthSessionEpoch)

type Props = {
  session: ReturnType<typeof useCommunicationSession>
  callId?: string
  disabled: boolean
  uploading: boolean
  setUploading: (busy: boolean) => void
  onResult: (call: Call) => void
  refresh: () => Promise<void>
}

export const CallAudioUpload = ({ session, callId, disabled, uploading, setUploading, onResult, refresh }: Props) => {
  const { palette } = useTheme()
  const owner = getAuthSessionEpoch()
  const [file, setFile] = useState<AudioSelection | null>(null)
  const [phone, setPhone] = useState('')
  const [picking, setPicking] = useState(false)
  const [error, setError] = useState('')
  const confirmation = useRef(0)
  const request = useRef<AbortController | null>(null)

  const clear = useCallback(() => {
    confirmation.current++
    setFile(null); setPhone(''); setError(''); setPicking(false)
  }, [])
  useFocusEffect(useCallback(() => () => {
    request.current?.abort()
    request.current = null
    clear()
    setUploading(false)
  }, [clear, setUploading]))

  const current = (token: number) => session.valid(token) && owner === getAuthSessionEpoch()
  const pick = async () => {
    const token = session.begin()
    if (token === null) return
    setPicking(true); setError('')
    try {
      // Android streams content:// directly. No second copy of the recording in the app cache.
      const result = await getDocumentAsync({
        type: ['audio/*', 'video/mp4', 'video/webm', 'application/ogg'],
        multiple: false, copyToCacheDirectory: false,
      })
      if (!current(token) || result.canceled) return
      const selected = result.assets[0] && audioFile(result.assets[0])
      if (!selected) { setError('Проверьте файл. Выберите запись в формате ' + audioFormats + '.'); return }
      setFile({ ...selected, operationId: randomUUID() })
    } catch { if (current(token)) setError('Не удалось открыть файл. Выберите запись на устройстве.') }
    finally { if (current(token)) setPicking(false); session.end(token) }
  }

  const send = async (selection: AudioSelection) => {
    const token = session.begin()
    if (token === null) return
    const controller = new AbortController()
    request.current = controller
    const assertCurrent = () => {
      if (!current(token) || request.current !== controller || controller.signal.aborted) throw new Error('upload_inactive')
    }
    const timer = setTimeout(() => controller.abort(), 5 * 60_000)
    setUploading(true); setError('')
    let recheck = false
    try {
      const response = await api.upload<unknown>('/mobile/v1/calls/upload-audio', audioForm(selection, phone, callId), {
        signal: controller.signal, skipRefresh: true, assertCurrent, includeErrorData: true,
      })
      assertCurrent()
      const call = checkedCall(successfulData(response), callId)
      clear(); onResult(call)
    } catch (reason) {
      if (!current(token) || request.current !== controller) return
      const partial = partialAudioResult(reason, callId)
      if (partial) { clear(); onResult(partial) }
      else { setError(audioUploadError(reason)); recheck = true }
    } finally {
      clearTimeout(timer)
      if (request.current === controller) {
        request.current = null
        if (current(token)) setUploading(false)
      }
      session.end(token)
    }
    // A lost response can hide a completed, billable job. Re-read only, keeping this operation ID.
    if (recheck && current(token)) void refresh()
  }

  const confirm = () => {
    if (!file || session.busy() || disabled) return
    const token = session.token()
    const ticket = ++confirmation.current
    const dismiss = () => { if (ticket === confirmation.current) confirmation.current++ }
    Alert.alert('Отправить запись на анализ?',
      'Аудио и текст разговора будут переданы провайдеру ИИ. За распознавание и анализ могут списаться средства. Ведело сохранит текст и разбор. Аудиофайл в CRM не хранится. Подтвердите, что у вас есть согласие участников на обработку записи.',
      [
        { text: 'Отмена', style: 'cancel', onPress: dismiss },
        { text: 'Подтверждаю', onPress: () => {
          if (ticket !== confirmation.current || !current(token)) return
          dismiss(); void send(file)
        } },
      ], { cancelable: true, onDismiss: dismiss })
  }

  const phoneError = validAudioPhone(phone) ? '' : 'Введите от 7 до 15 цифр или оставьте поле пустым.'
  // Keep the selection and its id in memory across a failed verification read, but never offer
  // another transmission until the server has returned the current access and call state.
  if (disabled && !uploading && !file) return null
  return <>
    {!file ? <Button title="Загрузить аудио" variant="secondary" onPress={() => void pick()} disabled={disabled}
      loading={picking} loadingTitle="Выбираем запись…" accessibilityHint={audioFormats} /> : null}
    {file ? <Surface>
      <Text style={{ color: palette.text }} numberOfLines={2}>{file.name}</Text>
      <Text style={{ color: palette.cardMuted }}>{Math.ceil(file.size / 1024)} КБ</Text>
      {!callId ? <CompactField label="Телефон клиента (необязательно)" value={phone} keyboardType="phone-pad" maxLength={32}
        editable={!uploading && !error && !disabled} onChangeText={setPhone} error={phoneError} /> : null}
      <Button usesAi title={error ? 'Повторить отправку' : 'Распознать и разобрать'} loading={uploading}
        loadingTitle="Распознаём и анализируем…" disabled={disabled || !!phoneError} onPress={confirm} />
      {!uploading ? <Button title="Отмена" variant="secondary" onPress={clear} /> : null}
    </Surface> : null}
    {error ? <Notice tone="warning" message={error} /> : null}
  </>
}
