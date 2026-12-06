const { readFileSync, writeFileSync } = require('node:fs')
const { dirname, join } = require('node:path')

const moduleRoot = dirname(require.resolve('expo-background-task/package.json'))
const file = join(moduleRoot, 'android/src/main/java/expo/modules/backgroundtask/BackgroundTaskScheduler.kt')
const source = readFileSync(file, 'utf8')

// Keep the active worker during a headless restore. The SDK 55 package can
// select a finished entry left by APPEND. Backport Expo fixes #44663 and #51442.
const selectWorker = 'return workInfos.firstOrNull()'
const activeWorker = `return workInfos.firstOrNull { it.state == WorkInfo.State.RUNNING }
        ?: workInfos.firstOrNull { it.state == WorkInfo.State.ENQUEUED }
        ?: workInfos.firstOrNull()`
const stopMarker = '    // Stop the current worker (if any)'
const keepWorker = `    if (cancelExisting) {
      val state = getWorkerInfo(context)?.state
      if (state == WorkInfo.State.RUNNING || state == WorkInfo.State.ENQUEUED) return true
    }

${stopMarker}`

let patched = source
if (!patched.includes(activeWorker)) {
  if (!patched.includes(selectWorker)) throw new Error('Review the Expo BackgroundTask worker lookup before upgrading the package')
  patched = patched.replace(selectWorker, activeWorker)
}
if (!patched.includes('Worker is already scheduled, skipping cancel-and-replace scheduling') && !patched.includes(keepWorker)) {
  if (!patched.includes(stopMarker)) throw new Error('Review the Expo BackgroundTask scheduler before upgrading the package')
  patched = patched.replace(stopMarker, keepWorker)
}
if (patched !== source) writeFileSync(file, patched, 'utf8')
