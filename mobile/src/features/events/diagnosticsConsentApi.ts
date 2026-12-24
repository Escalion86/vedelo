import { z } from 'zod'
import { api } from '../../shared/api/client'
import { getAuthSessionEpoch } from '../../shared/auth/tokenStore'

export const DIAGNOSTICS_TIMEOUT_MS = 1500
export const diagnosticsConsentPath = '/mobile/v1/ai/diagnostics-consent'
const consentSchema = z.object({
  available: z.boolean(), status: z.enum(['unknown', 'allowed', 'denied']),
  version: z.literal('1'), revision: z.string().min(1),
  decidedAt: z.string().nullable(), audioEligible: z.boolean(), audioUntil: z.string().nullable(),
})
const responseSchema = z.object({ success: z.literal(true), data: consentSchema })
export type DiagnosticsConsent = z.infer<typeof consentSchema>
export type DiagnosticsAction = 'allow' | 'deny' | 'clear' | 'audio-on' | 'audio-off'

// No persistent or cross-screen consent cache. The existing authenticated client
// checks credentials; the epoch also prevents a queued request changing owners.
export async function diagnosticsConsentRequest(current: () => boolean, action?: DiagnosticsAction, consent?: DiagnosticsConsent) {
  const epoch = getAuthSessionEpoch()
  const controller = new AbortController()
  const assertCurrent = () => {
    if (!current() || epoch !== getAuthSessionEpoch() || controller.signal.aborted)
      throw new Error('Сессия изменилась или истекло время ожидания')
  }
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    assertCurrent()
    const options = { signal: controller.signal, assertCurrent, skipRefresh: true }
    const request = action
      ? api.post(diagnosticsConsentPath, { action, version: consent?.version, revision: consent?.revision }, options)
      : api.get(diagnosticsConsentPath, options)
    const result = await Promise.race([
      request,
      new Promise<never>((_, reject) => { timer = setTimeout(() => {
        controller.abort()
        reject(new Error('Время ожидания настройки истекло'))
      }, DIAGNOSTICS_TIMEOUT_MS) }),
    ])
    assertCurrent()
    return responseSchema.parse(result).data
  } finally { if (timer) clearTimeout(timer) }
}
