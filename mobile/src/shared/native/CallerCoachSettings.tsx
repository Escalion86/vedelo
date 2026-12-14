import { useState } from 'react'
import { Button, Field, Notice, SectionTitle, Surface } from '../ui/components'
import { useAuth } from '../auth/AuthProvider'
import { canUseCallerCoach, defaultCallerScript, parseCallerScript } from './callerCoach'
import { readCallerScript, saveCallerScript } from './callerScriptStore'

export function CallerCoachSettings() {
  const { user, loading } = useAuth()
  if (loading || !user || !canUseCallerCoach(user)) return null
  return <ScriptEditor key={user._id} owner={user._id} />
}

function ScriptEditor({ owner }: { owner: string }) {
  const [script, setScript] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)
  const validation = script === null ? '' : parseCallerScript(script).error

  const edit = async () => {
    setBusy(true)
    setSaved(false)
    setError('')
    try {
      setScript(await readCallerScript(owner))
    } catch {
      setError('Не удалось открыть сценарий. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  const save = async () => {
    if (script === null || validation) return
    setBusy(true)
    setError('')
    try {
      await saveCallerScript(owner, script)
      setScript(null)
      setSaved(true)
    } catch {
      setError('Не удалось сохранить сценарий на телефоне. Попробуйте ещё раз.')
    } finally {
      setBusy(false)
    }
  }

  return <Surface>
    <SectionTitle help="Для советов по ходу разговора подключите IP-телефонию с передачей звука в «Ведело». Получите согласие собеседника на анализ разговора и нажмите «Подключить ИИ». Номер и сценарий отправятся на сервер для поиска звонка в АТС и подготовки советов. Без АТС можно получать подсказки из раздела «Звонки» в веб-версии.">Помощник разговора</SectionTitle>
    <Notice message="В карточке звонка нажмите «Открыть помощника». Шаги сценария доступны без интернета. Для советов ИИ звук поступает из АТС." />
    {error ? <Notice tone="danger" message={error} /> : null}
    {saved ? <Notice tone="success" accessibilityLiveRegion="polite" message="Сценарий сохранён на этом телефоне." /> : null}
    {script === null ? (
      <Button title="Настроить сценарий" variant="secondary" loading={busy} onPress={() => void edit()} />
    ) : <>
      <Field
        label="Каждая строка — один шаг"
        help="До 12 шагов по 240 символов. Пустые строки пропускаются. Сценарий хранится на телефоне и передаётся на сервер при подключении ИИ."
        value={script}
        onChangeText={setScript}
        editable={!busy}
        multiline
        numberOfLines={8}
        style={{ minHeight: 180, maxHeight: 320 }}
        error={validation}
      />
      <Button title="Сохранить сценарий" loading={busy} disabled={!!validation} onPress={() => void save()} />
      <Button title="Подставить пример" variant="secondary" disabled={busy || script === defaultCallerScript} onPress={() => setScript(defaultCallerScript)} />
      <Button title="Отмена" variant="secondary" disabled={busy} onPress={() => { setError(''); setScript(null) }} />
    </>}
  </Surface>
}
