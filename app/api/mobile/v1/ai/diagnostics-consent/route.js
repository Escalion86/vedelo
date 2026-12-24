import { diagnosticsConsentRoute } from '@server/aiDiagnosticsConsentRoute'

export const dynamic = 'force-dynamic'
export const GET = req => diagnosticsConsentRoute(req, true)
export const POST = req => diagnosticsConsentRoute(req, true)
