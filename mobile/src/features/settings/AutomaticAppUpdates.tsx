import { useCallback, useEffect, useRef, useState, type PropsWithChildren } from 'react'
import { AppState, Keyboard } from 'react-native'
import NetInfo from '@react-native-community/netinfo'
import * as SecureStore from 'expo-secure-store'
import { subscribeUpdateCallState } from '../../shared/native/updateCallGuard'
import { Notice } from '../../shared/ui/components'
import { AppUpdateContext, DownloadProgress, useAppUpdateManager, type AppUpdateManager } from './AppUpdateSection'
import { AppUpdateSheet } from './AppUpdateSheet'
import { UpdateAvailableContext, UpdateMenuContext } from './updateNavigation'
import {
  CHECK_INTERVAL, RETRY_INTERVAL, SNOOZE_INTERVAL, initialSchedule, isCheckDue, readSchedule,
  recordResult, shouldRemind, type UpdateSchedule,
} from './appUpdateSchedule'
import type { AppUpdateResult } from './appUpdate'

type Props = PropsWithChildren<{ enabled: boolean; overview: boolean }>

export function AutomaticAppUpdates({ enabled, overview, children }: Props) {
  const [schedule, setSchedule] = useState<UpdateSchedule | null>(null)
  const [menu, setMenu] = useState(false)
  const [active, setActive] = useState(AppState.currentState === 'active')
  const [online, setOnline] = useState(true)
  const [typing, setTyping] = useState(false)
  const [inCall, setInCall] = useState<boolean | null>(null)
  const [now, setNow] = useState(Date.now)
  const retryAfter = useRef(0)
  const storageQueue = useRef(Promise.resolve())
  const onChecked = useCallback((result: AppUpdateResult) => {
    const time = Date.now()
    retryAfter.current = 0
    setNow(time)
    setSchedule(prev => recordResult(prev ?? initialSchedule, result, time))
  }, [])
  const manager = useAppUpdateManager(onChecked)
  const { cacheKey, installedCode, restore, release, check, busy } = manager
  const allowed = enabled && !!cacheKey

  useEffect(() => {
    if (!allowed) return
    setActive(AppState.currentState === 'active')
    setTyping(Keyboard.isVisible())
    setNow(Date.now())
    const app = AppState.addEventListener('change', state => {
      setActive(state === 'active')
      if (state === 'active') setNow(Date.now())
    })
    const show = Keyboard.addListener('keyboardDidShow', () => setTyping(true))
    const hide = Keyboard.addListener('keyboardDidHide', () => setTyping(false))
    const unsubscribe = NetInfo.addEventListener(state => {
      const connected = state.isConnected !== false && state.isInternetReachable !== false
      if (!connected) retryAfter.current = 0
      setOnline(connected)
    })
    return () => { app.remove(); show.remove(); hide.remove(); unsubscribe() }
  }, [allowed])

  useEffect(() => {
    if (!allowed || !cacheKey || installedCode === null || schedule) return
    let disposed = false
    void SecureStore.getItemAsync(cacheKey).catch(() => null).then(async raw => {
      if (disposed) return
      const cached = readSchedule(raw, installedCode, Date.now())
      if (cached.release) await restore(cached.release)
      if (!disposed) setSchedule(prev => prev ?? cached)
    })
    return () => { disposed = true }
  }, [allowed, cacheKey, installedCode, restore, schedule])

  useEffect(() => {
    if (!schedule || !cacheKey) return
    // Keep a rapid "later" tap after a successful check from being lost to an older write.
    storageQueue.current = storageQueue.current.then(() =>
      SecureStore.setItemAsync(cacheKey, JSON.stringify(schedule))
    ).catch(() => undefined)
  }, [schedule, cacheKey])

  useEffect(() => {
    if (!allowed || !active || !schedule || busy) return
    const time = Date.now()
    const due = isCheckDue(schedule, time) ? time : schedule.checkedAt + CHECK_INTERVAL
    const next = Math.max(due, retryAfter.current)
    if (online && next <= time) {
      retryAfter.current = time + RETRY_INTERVAL
      void check(true)
      return
    }
    const reminder = schedule.remindAt && schedule.remindAt > time ? schedule.remindAt : Infinity
    const wake = Math.min(online ? next : Infinity, reminder)
    if (!Number.isFinite(wake)) return
    const timer = setTimeout(() => setNow(Date.now()), Math.max(1, wake - time))
    return () => clearTimeout(timer)
  }, [allowed, active, online, schedule, busy, check, now])

  const pending = !!(allowed && active && schedule && release && shouldRemind(schedule, now))
  useEffect(() => {
    if (!pending) return
    const unsubscribe = subscribeUpdateCallState(setInCall)
    return () => { unsubscribe(); setInCall(null) }
  }, [pending])

  const later = () => {
    setSchedule(current => current?.release && !current.release.mandatory
      ? { ...current, remindAt: Date.now() + SNOOZE_INTERVAL }
      : current)
  }

  return <AppUpdateContext.Provider value={manager}>
    <UpdateAvailableContext.Provider value={!!release}>
      <UpdateMenuContext.Provider value={setMenu}>
        {children}
        {pending && overview && !typing && !menu && inCall === false
          ? <UpdatePrompt manager={manager} onLater={later} /> : null}
      </UpdateMenuContext.Provider>
    </UpdateAvailableContext.Provider>
  </AppUpdateContext.Provider>
}

function UpdatePrompt({ manager, onLater }: { manager: AppUpdateManager; onLater: () => void }) {
  const { release, busy, installState, activity, progress, checkingFile, actionError } = manager
  if (!release) return null
  const permission = installState === 'permission'
  const ready = installState === 'ready'
  const action = permission ? manager.requestPermission : ready ? manager.install : manager.download
  const label = permission ? 'Открыть настройки установки' : ready ? 'Установить обновление' : 'Скачать обновление'
  return <AppUpdateSheet release={release} busy={busy} onLater={onLater}
    actionLabel={checkingFile && activity === 'download' ? 'Проверяем файл…' : label}
    onUpdate={() => void action()}
    onRefresh={release.mandatory ? () => void manager.check() : undefined}
    status={<>
      {actionError ? <Notice tone="danger" message={actionError} /> : null}
      {activity === 'download' && progress ? <DownloadProgress {...progress} /> : null}
      {permission ? <Notice message="Разрешите «Ведело» устанавливать приложения в настройках Android и вернитесь сюда." /> : null}
      {ready ? <Notice tone="success" message="Файл проверен. Подтвердите установку в окне Android." /> : null}
    </>} />
}
