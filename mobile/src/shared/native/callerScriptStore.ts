import * as SecureStore from 'expo-secure-store'
import { defaultCallerScript, parseCallerScript } from './callerCoach'

const scriptKey = (owner: string) => `vedelo_caller_script_${owner}`
const listeners = new Set<() => void>()

export const readCallerScript = async (owner: string) => {
  const script = await SecureStore.getItemAsync(scriptKey(owner))
  return script && !parseCallerScript(script).error ? script : defaultCallerScript
}

export const saveCallerScript = async (owner: string, text: string) => {
  const { steps, error } = parseCallerScript(text)
  if (error) throw new Error(error)
  await SecureStore.setItemAsync(scriptKey(owner), steps.join('\n'), {
    keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
  })
  listeners.forEach(listener => listener())
}

export const subscribeCallerScript = (listener: () => void) => {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
