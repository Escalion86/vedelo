import { POST as uploadAudio } from '../../../../calls/upload-audio/route'
import { sanitizeMobileCallPayload } from '@server/mobile/calls'

export async function POST(request) {
  const response = await uploadAudio(request)
  return Response.json(sanitizeMobileCallPayload(await response.json()), {
    status: response.status,
    headers: { 'Cache-Control': 'no-store' },
  })
}
