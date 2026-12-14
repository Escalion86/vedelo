import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react'
import { AppState, Linking, Platform, StyleSheet, Text, View } from 'react-native'
import * as Application from 'expo-application'
import Constants from 'expo-constants'
import {
  addAppUpdateDownloadProgressListener, downloadAppUpdate, getAppUpdateInstallState,
  hasAppUpdateInstaller, installAppUpdate, requestAppUpdateInstallPermission,
} from '../../shared/native/appUpdateInstaller'
import { Button, Notice, SectionTitle, Surface } from '../../shared/ui/components'
import { radius, spacing, typography, type Palette } from '../../shared/ui/theme'
import { useThemeStyles } from '../../shared/ui/ThemeProvider'
import { checkAppUpdate, isVedeloAndroidPackage, parseNativeVersionCode, type AppRelease, type AppUpdateResult } from './appUpdate'

type UpdateState = AppUpdateResult | { kind: 'idle' | 'error' }
type InstallState = Awaited<ReturnType<typeof getAppUpdateInstallState>>
type Activity = 'check' | 'download' | 'permission' | 'install' | 'store'
type Progress = { receivedBytes: number; totalBytes?: number }

const errorCode = (error: unknown) => error && typeof error === 'object' && 'code' in error ? error.code : null

const downloadError = (error: unknown) => {
  switch (errorCode(error)) {
    case 'APK_UPDATE_INVALID': return 'Не удалось подтвердить подлинность файла обновления. Проверьте наличие новой версии.'
    case 'APK_UPDATE_STORAGE': return 'Не удалось сохранить обновление. Проверьте, достаточно ли места на устройстве.'
    case 'APK_UPDATE_SOURCE': return 'Адрес файла обновления недоступен. Проверьте наличие новой версии.'
    default: return 'Не удалось скачать обновление. Проверьте подключение и попробуйте ещё раз.'
  }
}

const missingFile = 'Файл обновления недоступен. Скачайте его ещё раз.'
const megabytes = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 })

export const DownloadProgress = ({ receivedBytes, totalBytes }: Progress) => {
  const styles = useThemeStyles(createStyles)
  const received = megabytes.format(receivedBytes / 1_000_000)
  const percent = totalBytes && totalBytes > 0 ? Math.min(100, Math.floor(receivedBytes / totalBytes * 100)) : undefined
  return <View style={styles.progress}>
    {percent !== undefined ? <View style={styles.track} accessible accessibilityRole="progressbar" accessibilityLabel="Скачивание обновления"
      accessibilityValue={{ min: 0, max: 100, now: percent }}>
      <View style={[styles.fill, { width: `${percent}%` }]} />
    </View> : null}
    <Text style={styles.hint}>{percent !== undefined && totalBytes
      ? `${percent}% · ${received} из ${megabytes.format(totalBytes / 1_000_000)} МБ`
      : `Скачано ${received} МБ`}</Text>
  </View>
}

export const useAppUpdateManager = (onChecked?: (result: AppUpdateResult) => void) => {
  const [update, setUpdate] = useState<UpdateState>({ kind: 'idle' })
  const [installState, setInstallState] = useState<InstallState>('missing')
  const [activity, setActivity] = useState<Activity | null>(null)
  const [progress, setProgress] = useState<Progress | null>(null)
  const [actionError, setActionError] = useState('')
  const request = useRef<AbortController | null>(null)
  const operation = useRef<symbol | null>(null)
  const progressSubscription = useRef<ReturnType<typeof addAppUpdateDownloadProgressListener>>(null)
  const packageName = Application.applicationId
  const supported = Platform.OS === 'android' && isVedeloAndroidPackage(packageName)
  const installedCode = parseNativeVersionCode(Application.nativeBuildVersion)
  const channel = Constants.expoConfig?.extra?.androidUpdateChannel
  const isPlay = channel === 'play'
  const installerAvailable = supported && !isPlay && hasAppUpdateInstaller()
  const release = update.kind === 'available' ? update.release : null
  const needsPermissionFor = installState === 'permission' ? release?.versionCode : undefined

  useEffect(() => () => {
    operation.current = null
    request.current?.abort()
    request.current = null
    progressSubscription.current?.remove()
    progressSubscription.current = null
  }, [])

  useEffect(() => {
    if (needsPermissionFor === undefined) return
    let latest = 0
    const listener = AppState.addEventListener('change', state => {
      if (state !== 'active') return
      const token = ++latest
      void getAppUpdateInstallState(needsPermissionFor).then(result => {
        if (latest === token) setInstallState(result)
      }).catch(() => undefined)
    })
    return () => {
      latest++
      listener.remove()
    }
  }, [needsPermissionFor])

  const run = useCallback(async (
    next: Activity,
    work: (isActive: () => boolean) => Promise<void>,
    onError: (error: unknown) => void,
  ) => {
    if (operation.current) return
    const token = Symbol()
    operation.current = token
    const isActive = () => operation.current === token
    setActivity(next)
    setActionError('')
    try {
      await work(isActive)
    } catch (error) {
      if (isActive()) onError(error)
    } finally {
      if (isActive()) {
        operation.current = null
        setActivity(null)
      }
    }
  }, [])

  const restore = useCallback(async (cached: AppRelease) => {
    if (operation.current) return
    const state = await getAppUpdateInstallState(cached.versionCode).catch(() => 'missing' as const)
    if (operation.current) return
    setUpdate(previous => previous.kind === 'idle' ? { kind: 'available', release: cached } : previous)
    setInstallState(state)
  }, [])

  const check = useCallback((silent = false) => {
    if (installedCode === null || !installerAvailable || !isVedeloAndroidPackage(packageName)) return
    return run('check', async isActive => {
      const controller = new AbortController()
      request.current = controller
      const timeout = setTimeout(() => controller.abort(), 10_000)
      try {
        const result = await checkAppUpdate(packageName, installedCode, controller.signal, channel === 'eas-apk' ? channel : undefined)
        if (!isActive()) return
        if (result.kind === 'available') {
          const state = await getAppUpdateInstallState(result.release.versionCode)
          if (!isActive()) return
          setInstallState(state)
        }
        setUpdate(result)
        onChecked?.(result)
      } finally {
        clearTimeout(timeout)
        if (request.current === controller) request.current = null
      }
    }, () => {
      if (silent) return
      if (release) setActionError('Не удалось проверить обновление. Проверьте подключение и повторите проверку.')
      else setUpdate({ kind: 'error' })
    })
  }, [channel, installedCode, installerAvailable, onChecked, packageName, release, run])

  const download = () => {
    if (!release) return
    return run('download', async isActive => {
      setProgress(null)
      const subscription = addAppUpdateDownloadProgressListener(event => {
        if (isActive() && event.versionCode === release.versionCode) setProgress(event)
      })
      progressSubscription.current = subscription
      try {
        await downloadAppUpdate(release.downloadUrl, release.versionCode)
        if (!isActive()) return
        const state = await getAppUpdateInstallState(release.versionCode)
        if (!isActive()) return
        setInstallState(state)
        if (state === 'missing') setActionError(missingFile)
      } finally {
        if (subscription && progressSubscription.current === subscription) {
          subscription.remove()
          progressSubscription.current = null
        }
      }
    }, error => setActionError(downloadError(error)))
  }

  const requestPermission = () => {
    if (!release) return
    return run('permission', async isActive => {
      const state = await getAppUpdateInstallState(release.versionCode)
      if (!isActive()) return
      setInstallState(state)
      if (state === 'permission') await requestAppUpdateInstallPermission()
      if (state === 'missing') setActionError(missingFile)
    }, () => setActionError('Не удалось открыть настройки установки. Попробуйте ещё раз.'))
  }

  const install = () => {
    if (!release) return
    return run('install', async isActive => {
      const state = await getAppUpdateInstallState(release.versionCode)
      if (!isActive()) return
      setInstallState(state)
      if (state === 'ready') await installAppUpdate(release.versionCode)
      if (state === 'missing') setActionError(missingFile)
    }, error => {
      switch (errorCode(error)) {
        case 'APK_UPDATE_PERMISSION':
          setInstallState('permission')
          break
        case 'APK_UPDATE_MISSING':
        case 'APK_UPDATE_INVALID':
          setInstallState('missing')
          setActionError('Не удалось проверить скачанный файл. Скачайте обновление ещё раз.')
          break
        default:
          setActionError('Не удалось открыть установщик Android. Попробуйте ещё раз.')
      }
    })
  }

  const openPlay = () => run('store', async () => {
    if (!packageName) return
    await Linking.openURL(`https://play.google.com/store/apps/details?id=${encodeURIComponent(packageName)}`)
  }, () => setActionError('Не удалось открыть Google Play. Попробуйте ещё раз.'))

  const installedVersion = [
    Application.nativeApplicationVersion ? `Версия ${Application.nativeApplicationVersion}` : '',
    installedCode !== null ? `сборка ${installedCode}` : '',
  ].filter(Boolean).join(' · ')
  const busy = activity !== null
  const checkingFile = Boolean(progress?.totalBytes && progress.receivedBytes >= progress.totalBytes)

  return {
    supported, isPlay, installedVersion, installedCode, installerAvailable,
    cacheKey: installerAvailable && installedCode !== null
      ? `vedelo.update.v1.${packageName}.${channel === 'eas-apk' ? channel : 'apk'}.${installedCode}`
      : null,
    update, activity, actionError, release, busy, progress, checkingFile, installState,
    restore, check, download, install, requestPermission, openPlay,
  }
}

export type AppUpdateManager = ReturnType<typeof useAppUpdateManager>
export const AppUpdateContext = createContext<AppUpdateManager | null>(null)

export const AppUpdateSection = () => {
  const manager = useContext(AppUpdateContext)
  return manager ? <UpdateControls manager={manager} /> : <StandaloneUpdateSection />
}

const StandaloneUpdateSection = () => {
  const manager = useAppUpdateManager()
  return <UpdateControls manager={manager} />
}

const UpdateControls = ({ manager }: { manager: AppUpdateManager }) => {
  const styles = useThemeStyles(createStyles)
  const {
    supported, isPlay, installedVersion, installedCode, installerAvailable,
    update, activity, actionError, release, busy, progress, checkingFile, installState,
    check, download, install, requestPermission, openPlay,
  } = manager
  if (!supported) return null

  return <Surface testID="settings-app-update">
    <SectionTitle>Установленная версия</SectionTitle>
    {installedVersion ? <Text style={styles.hint}>{installedVersion}</Text> : null}
    {actionError ? <Notice tone="danger" message={actionError} /> : null}
    {isPlay ? <Button title="Открыть Google Play" variant="secondary" loading={activity === 'store'} onPress={() => void openPlay()} /> : <>
      {installedCode === null ? <Notice tone="warning" message="Не удалось определить номер установленной сборки." /> : null}
      {!installerAvailable ? <Notice tone="warning" message="В этой сборке встроенное обновление недоступно." /> : null}
      {update.kind === 'error' ? <Notice tone="warning" message="Не удалось проверить обновление. Проверьте подключение и попробуйте ещё раз." /> : null}
      {update.kind === 'unpublished' ? <Notice message="Обновление пока не опубликовано." /> : null}
      {update.kind === 'current' ? <Notice tone="success" message="У вас актуальная версия." /> : null}
      {release?.releaseNotes ? <Text style={styles.hint}>{release.releaseNotes}</Text> : null}
      {release && installState === 'missing' ? <>
        <Notice tone="info" message={`Доступна версия ${release.versionName}.`} />
        <Button title="Скачать обновление" loading={activity === 'download'}
          loadingTitle={checkingFile ? 'Проверяем файл…' : 'Скачиваем обновление…'} disabled={busy}
          onPress={() => void download()} />
        {activity === 'download' && progress ? <DownloadProgress {...progress} /> : null}
      </> : null}
      {release && installState === 'permission' ? <>
        <Notice tone="warning" message="Обновление скачано. Разрешите «Ведело» устанавливать приложения в настройках Android, затем вернитесь сюда." />
        <Button title="Открыть настройки установки" loading={activity === 'permission'} disabled={busy} onPress={() => void requestPermission()} />
      </> : null}
      {release && installState === 'ready' ? <>
        <Notice tone="success" message={`Версия ${release.versionName} скачана. Подтвердите обновление в окне Android.`} />
        <Button title="Установить обновление" loading={activity === 'install'} loadingTitle="Открываем установщик…" disabled={busy}
          onPress={() => void install()} />
      </> : null}
      <Button title={update.kind === 'error' ? 'Повторить проверку' : 'Проверить обновление'} variant={release ? 'secondary' : 'primary'}
        loading={activity === 'check'} loadingTitle="Проверяем…" disabled={installedCode === null || !installerAvailable || busy} onPress={() => void check()} />
    </>}
  </Surface>
}

const createStyles = (palette: Palette) => StyleSheet.create({
  hint: { fontFamily: typography.fontFamily, color: palette.cardMuted, fontSize: 13, lineHeight: 18 },
  progress: { gap: spacing.xs },
  track: { height: 6, borderRadius: radius.pill, backgroundColor: palette.border, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: palette.primary },
})
