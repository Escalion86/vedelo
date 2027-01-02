import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../shared/auth/AuthProvider'
import { getAccessToken } from '../../shared/auth/tokenStore'
import { speakHere, stopVoice } from '../../shared/native/localVoice'
import { device } from '../../shared/native/device'
import { Button, Notice, SectionTitle } from '../../shared/ui/components'

const packs = [
  { id: 'gigaam4', title: 'GigaAM v4', size: 239 },
  { id: 'silero55', title: 'Silero 5.5', size: 99 },
]

type SettingsProps = {
  required: boolean
  editable: boolean
  children: (guard: (enable: () => void) => void) => React.ReactNode
}

const allow = (enable: () => void) => enable()

export function VoicePackSettings(props: SettingsProps) {
  if (process.env.EXPO_PUBLIC_VOICE_PACKS !== '1' || !props.required) return <>{props.children(allow)}</>
  return <DeveloperSettings {...props} />
}

function DeveloperSettings(props: SettingsProps) {
  const { user } = useAuth()
  if (user?.role !== 'dev' || !user._id || user._id !== user.tenantId) return <>{props.children(allow)}</>
  if (!device?.voicePack) return <>
    {props.children(() => {})}
    <Notice tone="warning" message="Для установки голосовых пакетов обновите приложение на Android." />
  </>
  return <PackList key={user._id} {...props} />
}

function PackList({ children, editable }: SettingsProps) {
  const [voice, setVoice] = useState(() => device?.voiceChoice?.('') || 'xenia')
  const [playing, setPlaying] = useState(false)
  useEffect(() => () => stopVoice(), [])
  const [requested, setRequested] = useState(false)
  const [installed, setInstalled] = useState<Record<string, boolean>>({})
  const [busy, setBusy] = useState('check')
  const [error, setError] = useState('')
  const locked = useRef(false)
  useEffect(() => {
    let active = true
    Promise.all(packs.map(async ({ id }) => [id, await device!.voicePack!(id, 'check', '')]))
      .then(entries => { if (active) setInstalled(Object.fromEntries(entries)) })
      .catch(() => { if (active) setError('Не удалось проверить файлы. Откройте настройки заново.') })
      .finally(() => { if (active) setBusy('') })
    return () => { active = false }
  }, [])

  async function toggle(id: string) {
    if (!editable || busy || locked.current) return
    stopVoice()
    locked.current = true
    setBusy(id)
    setError('')
    try {
      const action = installed[id] ? 'remove' : 'install'
      const token = action === 'install' ? await getAccessToken() : ''
      if (token == null) return setError('Для загрузки войдите в аккаунт заново.')
      const ready = await device!.voicePack!(id, action, token)
      setInstalled(current => ({ ...current, [id]: ready }))
    } catch (e) {
      setError(String(e).includes('VOICE_NO_SPACE') ? 'Освободите место на телефоне и повторите загрузку.' :
        installed[id] ? 'Не удалось удалить пакет. Повторите попытку.' : 'Не удалось скачать пакет. Проверьте соединение и повторите загрузку.')
    } finally {
      locked.current = false
      setBusy('')
    }
  }

  const missing = packs.filter(pack => !installed[pack.id])
  const checked = packs.every(pack => typeof installed[pack.id] === 'boolean')
  function guard(enable: () => void) {
    if (!editable) return
    if (!checked || busy || locked.current || missing.length) {
      setRequested(true)
      return
    }
    setRequested(false)
    enable()
  }

  return <>
    {children(guard)}
    <SectionTitle>Голосовые модели на телефоне</SectionTitle>
    <Notice tone="info" message="GigaAM распознаёт речь, Silero озвучивает ответы. Оба пакета нужны для работы на телефоне. Сервер получает только текст для разбора команды." />
    {busy === 'check' ? <Notice tone="info" message="Проверяем файлы…" /> : null}
    {requested && checked && !busy ? missing.length ? (
      <Notice tone="warning" message={`Для включения установите: ${missing.map(pack => pack.title).join(' и ')}. Загрузка займёт ${missing.reduce((total, pack) => total + pack.size, 0)} МБ.`} />
    ) : <Notice tone="info" message="Оба пакета установлены. Нажмите кнопку включения ещё раз." /> : null}
    {packs.map(({ id, title, size }) => installed[id] === undefined ? null : (
      <Button key={id} variant="secondary" disabled={!editable || !!busy} loading={busy === id}
        title={installed[id] ? `Удалить ${title}` : `Скачать ${title} · ${size} МБ`}
        onPress={() => toggle(id)} />
    ))}
    {installed.silero55 ? <>
      <SectionTitle>Голос помощника</SectionTitle>
      {([['xenia', 'Ксения'], ['eugene', 'Евгений']] as const).map(([id, name]) => (
        <Button key={id} title={voice === id ? `✓ ${name}` : name} variant={voice === id ? 'primary' : 'secondary'}
          disabled={!editable || !!busy} onPress={() => {
            stopVoice()
            device?.voiceChoice?.(id)
            setVoice(id)
          }} />
      ))}
      <Button title={playing ? 'Остановить пример' : 'Прослушать пример'} variant="secondary" disabled={!!busy}
        onPress={async () => {
          if (playing) return stopVoice()
          setPlaying(true)
          setError('')
          try { await speakHere('На какое время поставить мероприятие?', voice) }
          catch { setError('Не удалось воспроизвести пример. Проверьте пакет озвучки.') }
          finally { setPlaying(false) }
        }} />
    </> : null}
    {error ? <Notice tone="danger" message={error} /> : null}
  </>
}
