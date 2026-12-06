import { device, type AppUpdateDownloadProgress } from './device'

export type { AppUpdateDownloadProgress, AppUpdateInstallState } from './device'

export const hasAppUpdateInstaller = () => Boolean(
  device?.downloadAppUpdate && device.getAppUpdateInstallState &&
  device.requestAppUpdateInstallPermission && device.installAppUpdate
)

export const downloadAppUpdate = async (downloadUrl: string, versionCode: number) => {
  if (!device?.downloadAppUpdate) throw new Error('APP_UPDATE_UNAVAILABLE')
  await device.downloadAppUpdate(downloadUrl, versionCode)
}

export const getAppUpdateInstallState = async (versionCode: number) => {
  if (!device?.getAppUpdateInstallState) throw new Error('APP_UPDATE_UNAVAILABLE')
  return device.getAppUpdateInstallState(versionCode)
}

export const requestAppUpdateInstallPermission = async () => {
  if (!device?.requestAppUpdateInstallPermission) throw new Error('APP_UPDATE_UNAVAILABLE')
  await device.requestAppUpdateInstallPermission()
}

export const installAppUpdate = async (versionCode: number) => {
  if (!device?.installAppUpdate) throw new Error('APP_UPDATE_UNAVAILABLE')
  await device.installAppUpdate(versionCode)
}

export const addAppUpdateDownloadProgressListener = (listener: (progress: AppUpdateDownloadProgress) => void) =>
  device?.downloadAppUpdate ? device.addListener('appUpdateDownloadProgress', listener) : null
