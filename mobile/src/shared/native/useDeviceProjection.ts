import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { AppState } from 'react-native'
import type { MobileSettings } from '../domain/types'
import { subscribeCacheChanges } from '../storage/cache'
import { useSyncRunState } from '../hooks/useSyncRunState'
import { MOBILE_SETTINGS_QUERY_KEY } from '../hooks/useWorkItemTerminology'
import { useAuth } from '../auth/AuthProvider'
import { device, deviceSession } from './device'
import { publishDeviceProjection } from './publishDeviceProjection'
import { canUseCallerCoach } from './callerCoach'
import { subscribeCallerScript } from './callerScriptStore'

export function useDeviceProjection() {
  const { user, loading } = useAuth()
  const coachAllowed = canUseCallerCoach(user)
  const sync = useSyncRunState()
  const syncedAt = sync?.lastCompletedAt ?? sync?.lastSuccessAt
  const queryClient = useQueryClient()
  useEffect(() => {
    if (loading || !user || !device) return
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    let revision = 0
    const publish = async () => {
      const request = ++revision
      const captured = deviceSession()
      if (!active || !captured || captured.identity !== JSON.stringify([user._id, user.tenantId || user._id])) return
      await publishDeviceProjection(captured, {
        isCurrent: () => active && request === revision,
        getSettings: () => queryClient.getQueryData<MobileSettings | null>(MOBILE_SETTINGS_QUERY_KEY),
      })
    }
    const schedulePublish = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => { if (active) void publish().catch(() => undefined) }, 100)
    }
    const unsubscribeScript = coachAllowed ? subscribeCallerScript(schedulePublish) : undefined
    const unsubscribe = subscribeCacheChanges(type => {
      if (['clients', 'events', 'siteSettings'].includes(type)) schedulePublish()
    })
    const unsubscribeSettings = queryClient.getQueryCache().subscribe(event => {
      if (event.type === 'updated' && event.action.type === 'success' && event.query.queryKey[0] === MOBILE_SETTINGS_QUERY_KEY[0]) {
        schedulePublish()
      }
    })
    void publish().catch(() => undefined)
    const listener = AppState.addEventListener('change', state => { if (state === 'active') void publish().catch(() => undefined) })
    return () => {
      active = false
      revision++
      if (timer) clearTimeout(timer)
      unsubscribe()
      unsubscribeSettings()
      unsubscribeScript?.()
      listener.remove()
    }
  }, [loading, user?._id, user?.tenantId, syncedAt, queryClient, coachAllowed])
}
