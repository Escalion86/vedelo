import { parseAppRelease, type AppRelease, type AppUpdateResult } from './appUpdate'

export const CHECK_INTERVAL = 6 * 60 * 60 * 1000
export const SNOOZE_INTERVAL = 24 * 60 * 60 * 1000
export const RETRY_INTERVAL = 15 * 60 * 1000

export type UpdateSchedule = {
  checkedAt: number
  release?: AppRelease
  remindAt?: number
}

export const initialSchedule: UpdateSchedule = { checkedAt: 0 }

export function readSchedule(raw: string | null, installedCode: number, now: number): UpdateSchedule {
  if (!raw) return initialSchedule
  try {
    const data = JSON.parse(raw)
    if (!Number.isSafeInteger(data?.checkedAt) || data.checkedAt < 1 || data.checkedAt > now)
      return initialSchedule
    if (!data.release) return { checkedAt: data.checkedAt }
    const release = parseAppRelease(data.release)
    if (!release || release.versionCode <= installedCode) return initialSchedule
    const remindAt = Number.isSafeInteger(data.remindAt) && data.remindAt <= now + SNOOZE_INTERVAL
      ? data.remindAt : undefined
    return { checkedAt: data.checkedAt, release, remindAt }
  } catch {
    return initialSchedule
  }
}

export function recordResult(previous: UpdateSchedule, result: AppUpdateResult, now: number): UpdateSchedule {
  if (result.kind !== 'available') return { checkedAt: now }
  const { release } = result
  const same = previous.release?.versionCode === release.versionCode
  return { checkedAt: now, release, remindAt: same && !release.mandatory ? previous.remindAt : undefined }
}

export function isCheckDue(state: UpdateSchedule, now: number) {
  return !state.checkedAt || state.checkedAt > now || now - state.checkedAt >= CHECK_INTERVAL
}

export function shouldRemind(state: UpdateSchedule, now: number) {
  return Boolean(state.release && (state.release.mandatory || !state.remindAt || state.remindAt <= now))
}

// Start on an overview screen. No editor, onboarding step or incoming intent is interrupted.
export function isUpdateOverview(segments: readonly string[]) {
  return segments[0] === '(tabs)' && segments.length <= 2 &&
    ['index', 'events', 'clients', 'tasks', 'finance'].includes(segments[1] || 'index')
}
