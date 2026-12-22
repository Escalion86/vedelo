import mongoose from 'mongoose'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { canUseRadistPhotos, getRadistPhoto } from '@server/radistPhotos'

export const runtime = 'nodejs'

const headers = {
  'Cache-Control': 'private, no-store',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'X-Content-Type-Options': 'nosniff',
}
const empty = (status) => new Response(null, { status, headers })

export async function GET(_req, { params }) {
  const context = await getTenantContext()
  if (!context.tenantId) return empty(401)
  const { id: clientId, messageId } = await params
  if (![clientId, messageId].every((id) => typeof id === 'string' && mongoose.isObjectIdOrHexString(id))) return empty(404)

  await dbConnect()
  const canRead = async () => canUseRadistPhotos(context, await getUserTariffAccess(context.tenantId))
  if (!(await canRead())) return empty(403)
  const result = await getRadistPhoto({ tenantId: context.tenantId, clientId, messageId, canRead })
  if (!result) return empty(404)
  return new Response(result.bytes, { headers: {
    ...headers, 'Content-Type': result.type, 'Content-Length': String(result.bytes.length),
  } })
}

export const HEAD = () => new Response(null, { status: 405, headers: { ...headers, Allow: 'GET' } })
