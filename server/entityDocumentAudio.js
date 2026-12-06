import { createHash, createHmac } from 'node:crypto'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import mongoose from 'mongoose'
import { decode, encode } from 'next-auth/jwt'
import getAuthSecret from './getAuthSecret.js'

const AUDIO_TYPES = new Map([
  ['mp3', ['audio/mpeg', 'audio/mp3', 'audio/x-mp3', 'audio/x-mpeg']],
  ['m4a', ['audio/mp4', 'audio/m4a', 'audio/x-m4a', 'audio/aac']],
  ['aac', ['audio/aac', 'audio/x-aac', 'audio/aacp']],
  ['wav', ['audio/wav', 'audio/x-wav', 'audio/wave', 'audio/vnd.wave']],
  ['amr', ['audio/amr', 'audio/amr-wb', 'audio/3gpp']],
  ['ogg', ['audio/ogg', 'audio/opus', 'application/ogg']],
  ['opus', ['audio/ogg', 'audio/opus', 'application/ogg']],
])

const AUDIO_KEY_PREFIX = 'vedelo/audio/'
const SIGNED_URL_PURPOSE = 'vedelo:entity-document-audio:v1'
const ACCESS_TTL_SECONDS = 5 * 60
const isId = (value) => typeof value === 'string' && /^[a-f0-9]{24}$/i.test(value)
const audioBucket = () => new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
  bucketName: 'entityDocumentAudio',
})

export const getEntityAudioType = (extension) => AUDIO_TYPES.get(extension)
export const isEntityAudioKey = (storageKey) => storageKey.startsWith(AUDIO_KEY_PREFIX)
export const makeEntityAudioKey = (id) => `${AUDIO_KEY_PREFIX}${id}`
const audioIdFromKey = (storageKey) => storageKey.slice(AUDIO_KEY_PREFIX.length)

const asciiAt = (bytes, offset, value) =>
  bytes.toString('latin1', offset, offset + value.length) === value

const isMp3Frame = (bytes, offset) => {
  if (offset + 4 > bytes.length) return false
  const mode = bytes[offset + 1]
  const rate = bytes[offset + 2]
  return bytes[offset] === 0xff && (mode & 0xe0) === 0xe0 && (mode & 0x18) !== 0x08 &&
    (mode & 0x06) === 0x02 && (rate & 0xf0) !== 0 && (rate & 0xf0) !== 0xf0 && (rate & 0x0c) !== 0x0c
}

const isMp3 = (bytes) => {
  if (!asciiAt(bytes, 0, 'ID3')) return isMp3Frame(bytes, 0)
  if (bytes.length < 10) return false
  const size = bytes.subarray(6, 10)
  if (size.some((byte) => byte > 0x7f)) return false
  const tagLength = size.reduce((total, byte) => total * 128 + byte, 0)
  const footer = bytes[3] === 4 && (bytes[5] & 0x10) !== 0 ? 10 : 0
  return isMp3Frame(bytes, 10 + tagLength + footer)
}

const isAdtsAac = (bytes) => {
  if (bytes.length < 7 || bytes[0] !== 0xff || (bytes[1] & 0xf6) !== 0xf0 || (bytes[2] & 0x3c) === 0x3c) return false
  const frameSize = ((bytes[3] & 3) << 11) | (bytes[4] << 3) | (bytes[5] >> 5)
  return frameSize >= ((bytes[1] & 1) ? 7 : 9) && frameSize <= bytes.length
}

// M4A uses an MP4 container. A generic ftyp marker alone also accepts videos.
function* mp4Boxes(bytes, start, end) {
  for (let cursor = start; cursor + 8 <= end;) {
    const length = bytes.readUInt32BE(cursor)
    const headerSize = length === 1 ? 16 : 8
    if (cursor + headerSize > end) return
    const size = length === 1 ? Number(bytes.readBigUInt64BE(cursor + 8)) : (length || end - cursor)
    if (size < headerSize || size > end - cursor) return
    yield { type: bytes.toString('ascii', cursor + 4, cursor + 8), start: cursor + headerSize, end: cursor + size }
    cursor += size
  }
}

const isM4a = (bytes) => {
  if (!asciiAt(bytes, 4, 'ftyp')) return false
  let hasAudio = false
  for (const movie of mp4Boxes(bytes, 0, bytes.length)) {
    if (movie.type !== 'moov') continue
    for (const track of mp4Boxes(bytes, movie.start, movie.end)) {
      if (track.type !== 'trak') continue
      for (const media of mp4Boxes(bytes, track.start, track.end)) {
        if (media.type !== 'mdia') continue
        for (const handler of mp4Boxes(bytes, media.start, media.end)) {
          if (handler.type !== 'hdlr' || handler.start + 12 > handler.end) continue
          if (asciiAt(bytes, handler.start + 8, 'vide')) return false
          if (asciiAt(bytes, handler.start + 8, 'soun')) hasAudio = true
        }
      }
    }
  }
  return hasAudio
}

const isWav = (bytes) => {
  if (!asciiAt(bytes, 0, 'RIFF') || !asciiAt(bytes, 8, 'WAVE')) return false
  const length = 8 + bytes.readUInt32LE(4)
  if (length < 12 || length > bytes.length) return false
  let hasFormat = false
  for (let cursor = 12; cursor + 8 <= length;) {
    const chunkSize = bytes.readUInt32LE(cursor + 4)
    if (chunkSize > length - cursor - 8) return false
    if (asciiAt(bytes, cursor, 'fmt ') && chunkSize >= 16) hasFormat = true
    if (hasFormat && asciiAt(bytes, cursor, 'data')) return chunkSize > 0
    cursor += 8 + chunkSize + (chunkSize % 2)
  }
  return false
}

const isOggAudio = (bytes, extension) => {
  if (bytes.length < 27 || !asciiAt(bytes, 0, 'OggS') || bytes[4] !== 0 || !(bytes[5] & 2)) return false
  const headerLength = 27 + bytes[26]
  if (headerLength > bytes.length) return false
  const opus = bytes.length >= headerLength + 19 && asciiAt(bytes, headerLength, 'OpusHead')
  return opus || (extension === 'ogg' && asciiAt(bytes, headerLength, '\u0001vorbis'))
}

export const matchesEntityAudioFormat = (bytes, extension) => {
  switch (extension) {
    case 'mp3': return isMp3(bytes)
    case 'm4a': return isM4a(bytes)
    case 'aac': return isAdtsAac(bytes)
    case 'wav': return isWav(bytes)
    case 'amr': return (bytes.length > 6 && asciiAt(bytes, 0, '#!AMR\n')) || (bytes.length > 9 && asciiAt(bytes, 0, '#!AMR-WB\n'))
    case 'ogg':
    case 'opus': return isOggAudio(bytes, extension)
    default: return false
  }
}

const ownership = ({ tenantId, entityType, entityId, documentId }) => ({
  tenantId: String(tenantId), entityType, entityId: String(entityId), documentId,
})

const findAudio = (id, owner) => audioBucket().find({
  _id: new mongoose.Types.ObjectId(id),
  ...Object.fromEntries(Object.entries(ownership(owner)).map(([field, value]) => [`metadata.${field}`, value])),
}).limit(1).next()

export const deleteEntityAudio = async (storageKey, owner) => {
  const audioId = audioIdFromKey(storageKey)
  if (!isId(audioId)) return
  const found = await findAudio(audioId, owner)
  if (!found) return
  try {
    await audioBucket().delete(found._id)
  } catch (error) {
    // Concurrent repeat after the first delete is equivalent to success.
    if (await findAudio(audioId, owner)) throw error
  }
}

export const uploadEntityAudio = async ({ bytes, name, contentType, ...owner }) => {
  const stream = audioBucket().openUploadStream(name, {
    metadata: { ...ownership(owner), contentType },
  })
  const storageKey = makeEntityAudioKey(stream.id)
  try {
    await pipeline(Readable.from(bytes), stream)
  } catch (error) {
    await stream.abort().catch(() => undefined)
    await deleteEntityAudio(storageKey, owner).catch(() => undefined)
    throw error
  }
  return { storageKey, name, contentType, size: bytes.length, checksum: `sha256:${createHash('sha256').update(bytes).digest('hex')}` }
}

const secret = () => createHmac('sha256', getAuthSecret()).update(SIGNED_URL_PURPOSE).digest('hex')

export const createEntityAudioAccessUrl = async ({ storageKey, disposition, userId, ...owner }) => {
  const id = audioIdFromKey(storageKey)
  const subject = String(userId || '')
  if (!isId(id) || !isId(subject) || !await findAudio(id, owner)) return null
  const origin = new URL(process.env.DOMAIN || process.env.NEXTAUTH_URL || 'http://localhost:3000')
  if (!['https:', 'http:'].includes(origin.protocol) || (process.env.NODE_ENV === 'production' && origin.protocol !== 'https:')) {
    throw new Error('Некорректный адрес сервера для доступа к аудио')
  }
  const token = await encode({
    token: { purpose: SIGNED_URL_PURPOSE, id, ...ownership(owner), disposition, subject },
    secret: secret(),
    maxAge: ACCESS_TTL_SECONDS,
  })
  const url = new URL(`/api/entity-document-audio/${id}`, origin.origin)
  url.searchParams.set('token', token)
  return { url: url.href, expiresAt: new Date(Date.now() + ACCESS_TTL_SECONDS * 1000).toISOString() }
}

export const parseEntityAudioAccess = async (id, token) => {
  if (!isId(id) || typeof token !== 'string' || token.length > 2048) return null
  const scope = await decode({ token, secret: secret() }).catch(() => null)
  if (!scope || scope.id !== id || scope.purpose !== SIGNED_URL_PURPOSE || !isId(scope.tenantId) || !isId(scope.entityId) || !isId(scope.subject) ||
    !['events', 'clients'].includes(scope.entityType) || typeof scope.documentId !== 'string' || !/^[\w-]{1,80}$/.test(scope.documentId) ||
    !['inline', 'attachment'].includes(scope.disposition) || !(scope.exp > Math.floor(Date.now() / 1000))) return null
  return scope
}

const parseAudioRange = (value, size) => {
  const match = /^bytes=(\d*)-(\d*)$/.exec(value)
  if (!match || (!match[1] && !match[2])) return null
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size, Number(match[2]) + 1) : size
  return start < end ? { start, end } : null
}

export const readEntityAudio = async ({ id, owner, range, head }) => {
  const file = await findAudio(id, owner)
  if (!file) return null
  const { length, filename, metadata } = file
  const headers = {
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store',
    'Content-Type': metadata.contentType,
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  }
  const slice = range ? parseAudioRange(range, length) : null
  if (range && !slice) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${length}` } })
  const name = encodeURIComponent(filename).replace(/['()*]/g, (value) => `%${value.charCodeAt(0).toString(16)}`)
  headers['Content-Disposition'] = `${owner.disposition}; filename*=UTF-8''${name}`
  headers['Content-Length'] = String(slice ? slice.end - slice.start : length)
  if (slice) headers['Content-Range'] = `bytes ${slice.start}-${slice.end - 1}/${length}`
  const stream = head ? null : Readable.toWeb(audioBucket().openDownloadStream(file._id, slice ?? {}))
  return new Response(stream, { status: slice ? 206 : 200, headers })
}
