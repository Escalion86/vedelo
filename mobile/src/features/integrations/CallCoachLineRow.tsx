import { useCallback, useRef, useState, type ComponentProps } from 'react'
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native'
import { useFocusEffect } from 'expo-router'
import { api } from '../../shared/api/client'
import { Button, Field, Notice } from '../../shared/ui/components'
import { useTheme, useThemeStyles } from '../../shared/ui/ThemeProvider'
import { spacing, typography, type Palette } from '../../shared/ui/theme'
import { IntegrationRow } from './IntegrationRow'
import { lineError, prepareLine, readCoachLine, type CoachLine, type LineFields, type LineUpdate } from './callCoachLine'
import type { OperationGate } from './useIntegrationSession'

const endpoint = '/calls/coach/line'
const messages = {
  off: 'Помощник отключён. Укажите номера и включите помощника, чтобы передать линию на подтверждение.',
  pending: 'Линия ждёт подтверждения. Администратор АТС должен проверить и подключить маршрут.',
  ready: 'Маршрут подтверждён. Во время звонка нажмите «Открыть помощника» в карточке клиента.',
}
const chips = {
  off: { label: 'Отключён', tone: 'neutral' },
  pending: { label: 'Ждёт подтверждения', tone: 'warning' },
  ready: { label: 'Подключён', tone: 'success' },
} as const

type Props = { ownerId: string; gate: OperationGate }
type Status = CoachLine['status']

export function CallCoachLineRow({ ownerId, gate, ...row }: Props &
  Pick<ComponentProps<typeof IntegrationRow>, 'description' | 'icon' | 'selected' | 'onPress'>) {
  const [status, setStatus] = useState<Status>()
  return <View testID="integration-inline-call-coach">
    <IntegrationRow title="Помощник разговора" {...row} status={status && chips[status]} />
    {row.selected ? <LineForm key={ownerId} ownerId={ownerId} gate={gate} onStatus={setStatus} /> : null}
  </View>
}

function LineForm({ ownerId, gate, onStatus }: Props & { onStatus: (value?: Status) => void }) {
  const { palette } = useTheme()
  const styles = useThemeStyles(createStyles)
  const [line, setLine] = useState<CoachLine | null>(null)
  const [draft, setDraft] = useState<LineFields | null>(null)
  const [busy, setBusy] = useState<'read' | 'save' | 'disable' | null>('read')
  const [error, setError] = useState('')
  const [needsRead, setNeedsRead] = useState(false)
  const [confirmOff, setConfirmOff] = useState(false)
  const request = useRef<AbortController | null>(null)
  const focused = useRef(false)

  const load = useCallback(async (body?: LineUpdate) => {
    if (!focused.current || request.current) return
    if (gate.owner) {
      setBusy(null)
      setError('Завершите предыдущее действие и повторите попытку.')
      return
    }
    const token = Symbol('call-coach-line')
    gate.owner = token
    const controller = new AbortController()
    request.current = controller
    const options = { headers: { 'X-Coach-Owner': ownerId }, signal: controller.signal }
    setBusy(body ? body.enabled ? 'save' : 'disable' : 'read')
    setConfirmOff(false)
    setError('')
    try {
      const response = body ? await api.put(endpoint, body, options) : await api.get(endpoint, options)
      if (request.current !== controller) return
      const next = readCoachLine(response, body)
      setLine(next)
      setDraft(null)
      setNeedsRead(false)
      onStatus(next.status)
    } catch (reason) {
      if (request.current !== controller) return
      setError(lineError(reason, !!body))
      if (body) setNeedsRead(true)
      onStatus(undefined)
    } finally {
      if (gate.owner === token) gate.owner = null
      if (request.current === controller) {
        request.current = null
        setBusy(null)
      }
    }
  }, [gate, ownerId, onStatus])

  useFocusEffect(useCallback(() => {
    focused.current = true
    void load()
    return () => {
      focused.current = false
      request.current?.abort()
      request.current = null
    }
  }, [load]))

  if (!line && busy) return <ActivityIndicator accessibilityLabel="Загрузка настроек линии" color={palette.primary} />
  const issue = error ? <Notice tone="danger" message={error} /> : null
  if (!line || needsRead) return <View style={styles.form}>
    {issue}
    <Button title={line ? 'Проверить статус' : 'Повторить загрузку линии'} variant="secondary"
      loading={busy === 'read'} onPress={() => void load()} />
  </View>

  const initial: LineFields = {
    did: line.did, mobile: line.mobile, callerId: line.callerId === line.did ? '' : line.callerId,
    displayMode: line.displayMode,
  }
  const values = draft || initial
  const update = (patch: Partial<LineFields>) => {
    setError('')
    const next = { ...values, ...patch }
    setDraft((Object.keys(initial) as (keyof LineFields)[]).some(k => initial[k] !== next[k]) ? next : null)
  }
  const submit = () => {
    const body = prepareLine(values)
    if (typeof body === 'string') setError(body)
    else void load(body)
  }
  const blocked = !!busy || confirmOff
  const phone = { keyboardType: 'phone-pad', maxLength: 40, editable: !blocked, autoComplete: 'off' } as const
  return <View style={styles.form}>
    <Notice tone={line.status === 'ready' ? 'success' : 'info'} message={messages[line.status]} />
    <Field {...phone} label="Входящий номер Novofon" value={values.did} onChangeText={did => update({ did })} />
    <Field {...phone} label="Мобильный для переадресации" value={values.mobile} onChangeText={mobile => update({ mobile })} />
    <Field {...phone} label="Номер компании (АОН)" value={values.callerId} placeholder={values.did || 'Как входящий номер'}
      onChangeText={callerId => update({ callerId })} />
    <Text style={styles.note}>Если оставить АОН пустым, будет использован входящий номер.</Text>
    <Text style={styles.label}>Какой номер виден на мобильном</Text>
    {(['company', 'caller'] as const).map(mode => <Button key={mode}
      title={mode === 'company' ? 'Номер компании' : 'Номер клиента'}
      disabled={blocked} variant={mode === values.displayMode ? 'primary' : 'secondary'}
      accessibilityState={{ selected: mode === values.displayMode }} onPress={() => update({ displayMode: mode })} />)}
    <Text style={styles.note}>Номер определяет оператор. Выбор помогает найти звонок на АТС.</Text>
    {line.enabled && draft ? <Notice tone="warning" message="После изменения настроек администратор АТС должен заново подтвердить маршрут." /> : null}
    {issue}
    {confirmOff ? <>
      <Notice tone="warning" message="Анализ разговора остановится. Переадресация Novofon продолжит работать. Для повторного включения потребуется подтверждение АТС." />
      <Button title="Подтвердить отключение" variant="danger" onPress={() => void load({ enabled: false })} />
      <Button title="Отмена" variant="secondary" onPress={() => setConfirmOff(false)} />
    </> : <>
      <Button title={line.enabled ? 'Сохранить изменения' : 'Включить помощника'}
        disabled={blocked || !values.did.trim() || !values.mobile.trim() || (line.enabled && !draft)}
        loading={busy === 'save'} onPress={submit} />
      <Button title="Проверить статус" variant="secondary" disabled={blocked || !!draft} loading={busy === 'read'} onPress={() => void load()} />
      {line.enabled ? <Button title="Отключить помощника" variant="danger" disabled={blocked} loading={busy === 'disable'} onPress={() => setConfirmOff(true)} /> : null}
    </>}
  </View>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  form: { gap: spacing.sm, paddingVertical: spacing.sm, minWidth: 0 },
  label: { fontFamily: typography.fontFamily, color: palette.text, fontSize: 14, fontWeight: '700' },
  note: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 13, lineHeight: 18 },
})
