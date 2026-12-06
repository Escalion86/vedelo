import type { MobileSettings } from '../domain/types'
import { api } from './client'

export const readMobileTerminologySettings = async (
  options?: { signal?: AbortSignal; assertCurrent?: () => void }
) => {
  const response = await api.get<{ success: true; data: MobileSettings | null }>('/mobile/v1/settings/terminology', options)
  return response.data
}
