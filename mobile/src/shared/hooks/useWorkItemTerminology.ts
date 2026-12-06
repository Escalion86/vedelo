import { useQuery } from '@tanstack/react-query'
import { readMobileTerminologySettings as fetchTerminologySettings } from '../api/terminologySettings'
import type { MobileSettings } from '../domain/types'
import { resolveMobileWorkItemTerminology } from '../domain/workItemTerminology'
import { listCachedEntities } from '../storage/cache'

export const MOBILE_SETTINGS_QUERY_KEY = ['mobile-site-settings'] as const

export const readMobileTerminologySettings = () => fetchTerminologySettings()

export const useWorkItemTerminology = () => {
  const query = useQuery({
    queryKey: MOBILE_SETTINGS_QUERY_KEY,
    queryFn: readMobileTerminologySettings,
  })
  const hasTerminology = query.data?.custom?.primaryEntityTerminology !== undefined || query.data?.custom?.onboardingActivityPreset !== undefined
  const cached = useQuery({
    queryKey: ['cached-entities', 'siteSettings'],
    queryFn: () => listCachedEntities<MobileSettings>('siteSettings'),
    enabled: !hasTerminology,
  })
  const settings = hasTerminology ? query.data : cached.data?.[0] || query.data
  return { ...resolveMobileWorkItemTerminology(settings), settings, query }
}
