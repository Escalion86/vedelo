import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { Readable } from 'node:stream'
import getRequestContext from '@server/getRequestContext'
import { isLocalAiDeveloper } from '@server/aiSettings'

const files = new Set([
  "config.json",
  "GigaAM-LICENSE.txt",
  "LICENSE.txt",
  "NOTICE.txt",
  "PYTORCH-LICENSE.txt",
  "PYTORCH-NOTICE.txt",
  "ru55.pt",
  "v4_ctc_e2e_vocab.txt",
  "v4_ctc.int8.onnx"
])

export async function GET(request) {
  const { user, tenantId, mobileSessionId, authType } = await getRequestContext(request)
  if (!user || authType !== 'mobile' || !mobileSessionId) return new Response(null, { status: 401 })
  if (!isLocalAiDeveloper(user, tenantId) || String(tenantId) !== process.env.VEDELO_SILERO_DEV_OWNER) {
    return new Response(null, { status: 403 })
  }
  const file = new URL(request.url).searchParams.get('file')
  const root = process.env.VEDELO_VOICE_PACK_DIR
  if (!files.has(file) || !root || !isAbsolute(root)) return new Response(null, { status: 404 })
  let handle
  try {
    handle = await open(join(root, file), constants.O_RDONLY | constants.O_NOFOLLOW)
    const stat = await handle.stat()
    if (!stat.isFile()) throw new Error()
    return new Response(Readable.toWeb(handle.createReadStream()), { headers: {
      'Content-Type': 'application/octet-stream', 'Content-Length': String(stat.size),
      'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    } })
  } catch {
    await handle?.close()
    return new Response(null, { status: 404 })
  }
}
