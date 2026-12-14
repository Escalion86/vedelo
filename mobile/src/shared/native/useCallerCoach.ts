import { useEffect } from 'react'
import { api } from '../api/client'
import { ApiError } from '../api/errors'
import type { MobileUser } from '../auth/types'
import { canUseCallerCoach } from './callerCoach'
import { device, deviceSession } from './device'

type Advice = {
  success: boolean
  source?: 'pbx' | 'web'
  active: boolean
  tip: string
  expiresInMs: number
  issue?: 'transcribe' | 'advice' | 'busy' | 'offline' | 'ended' | 'waiting'
}

const endpoint = '/calls/coach/live'

// Android drives the polling clock only while the developer is viewing live tips.
// Authentication and token refresh stay inside the usual mobile API client.
export function useCallerCoach(user: MobileUser | null) {
  const owner = user && canUseCallerCoach(user) ? user._id : null
  useEffect(() => {
    if (!device?.receiveCallerCoachTip || !owner) return
    const identity = JSON.stringify([owner, owner])
    const headers = { 'X-Coach-Owner': owner }
    const sameOwner = (generation: string) =>
      deviceSession()?.generation === generation && deviceSession()?.identity === identity
    let active: { listenerId: string; generation: string; request: AbortController } | undefined
    const detach = () => {
      if (!active) return
      const { generation, listenerId, request } = active
      active = undefined
      request.abort()
      if (!sameOwner(generation)) return
      void api.post(endpoint, { action: 'detach', listenerId }, {
        headers, nativeFetch: true, skipRefresh: true,
        assertCurrent: () => {
          if (!sameOwner(generation)) throw new Error('Сеанс завершён')
        },
      }).catch(() => undefined)
    }
    const subscription = device.addListener('callerCoachPoll', async event => {
      const { generation, listenerId } = event
      if (!sameOwner(generation) || !listenerId) return
      if (event.action === 'detach') {
        if (active?.generation === generation && active.listenerId === listenerId) detach()
        return
      }
      const { id, phone, script } = event
      const current = () => sameOwner(generation) && device?.isCallerCoachRequestCurrent?.(id)
      if (!current() || !/^[0-9]{7,15}$/.test(phone) || !script?.trim()) return
      if (active?.listenerId !== listenerId) detach()
      active?.request.abort()
      const request = new AbortController()
      active = { generation, listenerId, request }
      const respond = (state: string, tip = '', ttl = 0) => {
        if (request.signal.aborted || !current()) return
        device?.receiveCallerCoachTip?.(id, state, tip, ttl).catch(() => undefined)
      }
      try {
        const result = await api.post<Advice>(endpoint, { action: 'read', phone, script, listenerId }, {
          headers,
          nativeFetch: true,
          signal: request.signal,
          assertCurrent: () => {
            if (!current() || request.signal.aborted) throw new Error('Сеанс завершён')
          },
        })
        if (!result?.success || typeof result.active !== 'boolean') return respond('unavailable')
        const pbx = result.source === 'pbx'
        if (pbx && result.issue === 'waiting') return respond('pbxWaiting')
        if (pbx && result.issue === 'offline') return respond('pbxOffline')
        if (pbx && result.issue) return respond(result.issue)
        if (!result.active) return respond(pbx ? 'pbxWaiting' : 'waiting')
        if (typeof result.tip !== 'string' || !Number.isInteger(result.expiresInMs)) return respond('unavailable')
        respond(pbx ? 'pbx' : 'active', result.tip.slice(0, 400), Math.max(0, Math.min(30000, result.expiresInMs)))
      } catch (error) {
        const status = error instanceof ApiError ? error.status : 0
        if (status === 401 || status === 403) respond('denied')
        else respond(status === 404 ? 'unavailable' : 'offline')
      }
    })
    return () => {
      subscription.remove()
      detach()
    }
  }, [owner])
}
