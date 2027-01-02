import { device } from './device'

export const privateVoice = (user?: { role?: string; _id?: string; tenantId?: string } | null) =>
  process.env.EXPO_PUBLIC_VOICE_PACKS === '1' && user?.role === 'dev' && !!user._id && user._id === user.tenantId

export function stopVoice() {
  if (process.env.EXPO_PUBLIC_VOICE_PACKS === '1') device?.stopVoice?.()
}

export async function transcribeHere(uri: string) {
  try {
    if (device?.transcribeVoice) return await device.transcribeVoice(uri)
  } catch { /* Never upload the recording after a local failure. */ }
  throw new Error('Не удалось распознать запись на телефоне. Проверьте голосовые пакеты в интеграциях.')
}

export async function speakHere(text: string, voice = '') {
  if (!device?.speakVoice) throw new Error('Озвучка недоступна')
  await device.speakVoice(text, voice)
}
