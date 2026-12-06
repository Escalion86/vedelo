import dbConnect from '@server/dbConnect'
import { getSignedEntityAudioContent } from '@server/entityDocumentFiles'

export const runtime = 'nodejs'

const rejected = (status) => new Response(null, { status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' } })

const respond = async (req, { params }, head) => {
  const { id } = await params
  const token = new URL(req.url).searchParams.get('token')
  try {
    const response = await getSignedEntityAudioContent({
      id, token, range: req.headers.get('range'), head, connect: dbConnect,
    })
    return response || rejected(404)
  } catch {
    return rejected(503)
  }
}

export const GET = (req, context) => respond(req, context, false)
export const HEAD = (req, context) => respond(req, context, true)
