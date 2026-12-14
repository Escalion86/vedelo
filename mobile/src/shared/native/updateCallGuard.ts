import { requireOptionalNativeModule } from 'expo-modules-core'
import { Platform } from 'react-native'

type UpdateCallGuard = {
  isUpdateCallActive?: () => Promise<boolean>
  addListener: (name: 'updateCallState', listener: (event: { active: boolean }) => void) => { remove(): void }
}

const guard = Platform.OS === 'android' ? requireOptionalNativeModule<UpdateCallGuard>('VedeloDevice') : null

export async function isUpdateCallActive(): Promise<boolean> {
  try {
    return await guard?.isUpdateCallActive?.() === true
  } catch {
    return false
  }
}

export function subscribeUpdateCallState(onChange: (active: boolean) => void): () => void {
  let closed = false
  let previous: boolean | undefined
  let subscription: { remove(): void } | undefined
  const notify = (active: boolean) => {
    if (closed || active === previous) return
    previous = active
    onChange(active)
  }
  if (guard?.isUpdateCallActive) {
    try {
      subscription = guard.addListener('updateCallState', event => notify(event.active === true))
    } catch {
      // Older native bridges may expose only the one-shot check.
    }
  }
  void isUpdateCallActive().then(active => {
    if (previous === undefined) notify(active)
  })
  return () => {
    if (closed) return
    closed = true
    subscription?.remove()
  }
}
