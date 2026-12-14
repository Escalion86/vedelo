import { useCallback, useEffect, useRef, useState } from 'react'
import { AppState, PermissionsAndroid, StyleSheet, Switch, Text, View } from 'react-native'
import * as Notifications from 'expo-notifications'
import { router, useFocusEffect } from 'expo-router'
import { Button, Notice, PageHeader, Screen, SectionTitle, Surface } from '../../src/shared/ui/components'
import { device as nativeDevice, deviceSession, type DeviceStatus } from '../../src/shared/native/device'
import { ensureCallerNotificationChannel, openCallerNotificationSettings, readCallerNotifications } from '../../src/shared/native/callerNotifications'
import { runCallerSetup, type CallerSetupResult } from '../../src/shared/native/callerSetup'
import { CallerCoachSettings } from '../../src/shared/native/CallerCoachSettings'
import { useAppLock } from '../../src/shared/auth/AppLockProvider'
import { useThemeStyles } from '../../src/shared/ui/ThemeProvider'
import { typography, type Palette } from '../../src/shared/ui/theme'

const stepMessages = {
  role: 'Выберите «Ведело» определителем звонков в окне Android.',
  contacts: 'Разрешите доступ к контактам или пропустите этот шаг.',
  notifications: 'Подтвердите уведомления или вернитесь из настроек Android.',
  overlay: 'Разрешите «Ведело» показ поверх других приложений и вернитесь назад.',
}

export default function AndroidSettingsScreen() {
  const device = nativeDevice
  const appLock = useAppLock()
  const styles = useThemeStyles(createStyles)
  const [status, setStatus] = useState<DeviceStatus | null>(null), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const [notifications, setNotifications] = useState<Awaited<ReturnType<typeof readCallerNotifications>> | null>(null)
  const [openSettingsOnNextPress, setOpenSettingsOnNextPress] = useState(false)
  const [setupOpen, setSetupOpen] = useState(false)
  const [setupOptions, setSetupOptions] = useState({ contacts: true, overlay: true })
  const [setupStep, setSetupStep] = useState<keyof typeof stepMessages | null>(null)
  const [setupResult, setSetupResult] = useState<CallerSetupResult | null>(null)
  const setupRequest = useRef<AbortController | null>(null)
  const lock = useRef(false)
  const refresh = useCallback(async () => {
    if (!device) return
    await Promise.all([device.getStatus().then(setStatus), readCallerNotifications().then(setNotifications)])
  }, [device])
  useFocusEffect(useCallback(() => {
    void refresh().catch(() => setError('Не удалось прочитать настройки Android'))
    return () => setupRequest.current?.abort()
  }, [refresh]))
  useEffect(() => {
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void refresh().catch(() => undefined) })
    return () => listener.remove()
  }, [refresh])
  const action = async (work: () => Promise<unknown>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true); setError('')
    try { await work(); await refresh() } catch { setError('Не удалось выполнить действие. Проверьте разрешения Android.') }
    finally { lock.current = false; setBusy(false) }
  }

  const configureNotifications = async () => {
    const current = await readCallerNotifications()
    const channel = current.allowed || current.canRequest
      ? await ensureCallerNotificationChannel(current.channel)
      : current.channel
    if (current.canRequest && !openSettingsOnNextPress) {
      const result = await Notifications.requestPermissionsAsync()
      setOpenSettingsOnNextPress(result.status !== 'granted')
    } else {
      await openCallerNotificationSettings(current.allowed && Boolean(channel))
    }
  }

  const configureContacts = async () => {
    const result = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_CONTACTS)
    if (result === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN) {
      await device?.startCallerSetupStep?.('contacts')
    }
  }

  const toggleWidgetTitles = async (widget: 'calendar' | 'upcoming') => {
    const session = deviceSession()
    if (!session) throw new Error('Widget preference requires an active session')
    const saved = widget === 'calendar'
      ? await device?.setCalendarWidgetTitles?.(session.generation, !status?.calendarWidgetTitles)
      : await device?.setUpcomingWidgetTitles?.(session.generation, !status?.upcomingWidgetTitles)
    if (!saved) throw new Error('Widget preference could not be saved')
  }

  const startSetup = async () => {
    if (!device?.startCallerSetupStep) return
    const controller = new AbortController()
    setupRequest.current = controller
    setSetupResult(null)
    try {
      const result = await runCallerSetup(device, setupOptions, setSetupStep, controller.signal)
      if (!controller.signal.aborted) setSetupResult(result)
    } catch (failure) {
      if (!controller.signal.aborted) throw failure
    } finally {
      setupRequest.current = null
      setSetupStep(null)
    }
  }

  const channelBlocked = notifications?.channel?.importance === Notifications.AndroidImportance.NONE
  let notificationMessage = ''
  if (notifications) {
    if (!notifications.allowed) {
      notificationMessage = openSettingsOnNextPress
        ? 'Уведомления о звонках пока запрещены. Разрешите их в настройках Android.'
        : 'Уведомления о звонках запрещены в Android.'
    } else if (channelBlocked) {
      notificationMessage = 'Категория «Определитель звонков» отключена в Android.'
    } else {
      notificationMessage = 'Уведомления о звонках разрешены. Они появятся, когда всплывающая карточка выключена или недоступна.'
    }
  }

  return <Screen keyboardShouldPersistTaps="handled"><PageHeader title="Возможности Android" />
    {!device ? <Notice message="Для этих функций установите новую нативную сборку APK." /> : <>
      {error ? <Notice tone="danger" message={error} /> : null}
      <Surface><SectionTitle>Определитель звонков</SectionTitle>
        <Notice message="Поиск по вашей CRM и, с разрешения, телефонной книге. Приложение не блокирует звонки и не записывает разговоры." />
        <Notice message="При выборе системной роли Android назначит Ведело определителем вместо текущего приложения." />
        {status?.roleAvailable === false ? <Notice tone="warning" message="На этом устройстве Android не предлагает роль определителя. Поиск номера вручную остаётся доступен." /> : null}
        {status?.callerEnabled && !status.roleHeld ? <Notice tone="warning" message="Определитель включён в приложении, но системная роль ещё не назначена. Для определения звонков нажмите «Выбрать определителем в Android» и подтвердите выбор в системном окне." /> : null}
        {device.startCallerSetupStep ? <>
          {!setupOpen ? (
            <Button title="Настроить определитель" disabled={busy || status?.roleAvailable === false} onPress={() => setSetupOpen(true)} />
          ) : <>
            <Notice message="После запуска Android последовательно покажет нужные окна. Уведомления пригодятся, когда карточка недоступна. Доступ к телефонной книге и показ всплывающей карточки можно пропустить." />
            <View style={styles.setupOption}>
              <Text style={styles.setupOptionText}>Искать в контактах телефона</Text>
              <Switch accessibilityLabel="Искать в контактах телефона" value={setupOptions.contacts} disabled={busy}
                onValueChange={contacts => setSetupOptions({ ...setupOptions, contacts })} />
            </View>
            <View style={styles.setupOption}>
              <Text style={styles.setupOptionText}>Показывать карточку поверх приложений</Text>
              <Switch accessibilityLabel="Показывать карточку поверх приложений" value={setupOptions.overlay} disabled={busy}
                onValueChange={overlay => setSetupOptions({ ...setupOptions, overlay })} />
            </View>
            <Button title="Начать настройку" disabled={busy} loading={setupStep !== null}
              onPress={() => void action(startSetup)} />
            {setupStep ? <Notice accessibilityLiveRegion="polite" message={stepMessages[setupStep]} /> : null}
            {setupResult?.status === 'role-declined' ? <Notice tone="warning" message="Android не назначил определитель. Можно запустить настройку снова." /> : null}
            {setupResult?.status === 'unavailable' ? <Notice tone="warning" message="На этом устройстве роль определителя недоступна." /> : null}
            {setupResult?.status === 'finished' ? <Notice tone="success" accessibilityLiveRegion="polite"
              message={[
                'Определитель включён.',
                `Телефонная книга ${setupResult.contactsAllowed ? 'доступна' : 'недоступна'}.`,
                `Уведомления ${setupResult.notificationsAllowed ? 'разрешены' : 'выключены'}.`,
                `Карточка ${setupResult.overlayEnabled ? 'включена' : 'выключена'}.`,
              ].join(' ')} /> : null}
            <Button title="Закрыть настройку" variant="secondary" disabled={busy} onPress={() => setSetupOpen(false)} />
          </>}
        </> : null}
        <Button title={status?.callerEnabled ? 'Выключить определитель' : 'Включить определитель'} disabled={busy} variant={device.startCallerSetupStep ? 'secondary' : 'primary'} onPress={() => void action(() => device.setPreference('callerEnabled', !status?.callerEnabled))} />
        <Button title={status?.roleHeld ? 'Системная роль выбрана' : 'Выбрать определителем в Android'} disabled={busy || status?.roleAvailable === false || status?.roleHeld} variant="secondary" onPress={() => void action(() => device.requestCallerRole())} />
        <Button title={status?.contactsAllowed ? 'Доступ к контактам разрешён' : 'Разрешить определение номеров из контактов'} disabled={busy || status?.contactsAllowed} variant="secondary" onPress={() => void action(configureContacts)} />
        <Button title={status?.overlayAllowed ? (status.overlayEnabled ? 'Выключить всплывающую карточку' : 'Включить всплывающую карточку') : 'Разрешить карточку поверх приложений'} disabled={busy} variant="secondary" onPress={() => void action(async () => {
          if (!status?.overlayAllowed) { await device.setPreference('overlayEnabled', true); await device.openOverlaySettings() }
          else await device.setPreference('overlayEnabled', !status.overlayEnabled)
        })} />
        {notificationMessage ? <Notice accessibilityLiveRegion="polite" message={notificationMessage} /> : null}
        <Button
          title={notifications?.canRequest && !openSettingsOnNextPress ? 'Разрешить уведомления о звонках' : 'Настройки уведомлений о звонках'}
          disabled={busy}
          variant="secondary"
          onPress={() => void action(configureNotifications)}
        />
        <Notice message={status?.snapshotAvailable ? 'Локальная копия CRM доступна.' : 'Локальная копия пока недоступна. Выполните синхронизацию.'} />
        <Button title="Проверить поиск номера" variant="secondary" onPress={() => router.push('/native/caller')} />
      </Surface>
      <CallerCoachSettings />
      <Surface><SectionTitle>Конфиденциальность и виджеты</SectionTitle>
        <Button title={appLock.enabled ? 'Выключить биометрическую блокировку' : 'Включить биометрическую блокировку'} disabled={busy} variant="secondary" onPress={() => void action(() => appLock.setEnabled(!appLock.enabled))} />
        <Button title="Импорт контактов телефона" variant="secondary" onPress={() => router.push('/native/contacts')} />
        <Notice message="Добавьте виджеты «Календарь Ведело» и «Предстоящие события» через меню виджетов Android. Названия на домашнем экране можно включить отдельно." />
        {device.setCalendarWidgetTitles ? <Button
          title={status?.calendarWidgetTitles ? 'Скрывать названия в виджете календаря' : 'Показывать названия в виджете календаря'}
          disabled={busy || !status} variant="secondary" onPress={() => void action(() => toggleWidgetTitles('calendar'))} /> : null}
        {device.setUpcomingWidgetTitles ? <Button
          title={status?.upcomingWidgetTitles ? 'Скрывать названия предстоящих событий' : 'Показывать названия предстоящих событий'}
          disabled={busy || !status} variant="secondary" onPress={() => void action(() => toggleWidgetTitles('upcoming'))} /> : null}
        <Button title={status?.showWhileLocked ? 'Скрывать подробности при блокировке и в сводке' : 'Разрешить подробности при блокировке и в сводке'} disabled={busy} variant="secondary" onPress={() => void action(() => device.setPreference('showWhileLocked', !status?.showWhileLocked))} />
        <Button title="Добавить ярлыки заявки, клиента и голоса" disabled={busy} onPress={() => void action(() => device.installShortcuts())} />
      </Surface>
    </>}
  </Screen>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  setupOption: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
  setupOptionText: { flex: 1, color: palette.text, fontFamily: typography.fontFamily },
})
