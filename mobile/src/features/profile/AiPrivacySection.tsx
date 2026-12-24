import { useCallback } from 'react'
import { useFocusEffect } from 'expo-router'
import { Button, Notice, SectionTitle, Surface } from '../../shared/ui/components'
import { diagnosticsExplanation, useDiagnosticsConsent } from '../events/useDiagnosticsConsent'

export function AiPrivacySection() {
  const privacy = useDiagnosticsConsent()
  useFocusEffect(useCallback(() => { void privacy.load() }, []))
  const consent = privacy.consent
  return <Surface>
    <SectionTitle>Конфиденциальность ИИ</SectionTitle>
    <Notice message={diagnosticsExplanation} />
    {consent ? <>
      <Notice message={consent.status === 'allowed' ? 'Сохранение диалогов разрешено'
        : consent.status === 'denied' ? 'Сохранение диалогов не разрешено' : 'Выбор ещё не сделан'} />
      {!consent.available ? <Notice message="Сохранение сейчас недоступно. Отзыв и удаление данных остаются доступны." /> : null}
      {consent.decidedAt ? <Notice message={`Решение на сервере: ${consent.decidedAt}. Версия: ${consent.version}.`} /> : null}
      <Notice message="Отзыв разрешения сразу удалит сохранённые диалоги и аудио." />
      <Button title="Не разрешать" variant="secondary" disabled={privacy.busy} onPress={() => void privacy.change('deny')} />
      {consent.available && consent.status !== 'allowed' ? <Button title="Разрешить" variant="secondary" disabled={privacy.busy}
        onPress={() => void privacy.change('allow')} /> : null}
      <Button title="Удалить сохранённые диалоги" variant="secondary" disabled={privacy.busy}
        onPress={() => void privacy.change('clear')} />
      {consent.audioEligible ? <Surface>
        <SectionTitle>Аудио для поддержки</SectionTitle>
        <Notice message="Отдельное добровольное разрешение на сохранение аудио для разбора ошибки специалистами поддержки, в зашифрованном виде на 24 часа. По умолчанию выключено. Можно отключить и удалить звук." />
        <Notice message={consent.audioUntil ? `Разрешено до ${consent.audioUntil}` : 'Сохранение аудио выключено'} />
        {consent.available && consent.status === 'allowed' && !consent.audioUntil ? <Button title="Разрешить аудио на 24 часа" variant="secondary"
          disabled={privacy.busy} onPress={() => void privacy.change('audio-on')} /> : null}
        <Button title="Отключить и удалить звук" variant="secondary" disabled={privacy.busy}
          onPress={() => void privacy.change('audio-off')} />
      </Surface> : null}
    </> : <Notice message="Настройка ещё не загружена. Работа помощника не ограничена." />}
    {privacy.ui}
    {privacy.message ? <Notice tone="success" message={privacy.message} /> : null}
    <Button title="Обновить конфиденциальность ИИ" variant="secondary" disabled={privacy.busy} onPress={() => void privacy.load()} />
  </Surface>
}
