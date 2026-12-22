import { lookup } from 'node:dns/promises'
import { get } from 'node:https'
import { BlockList, isIPv4 } from 'node:net'

export const maxRadistPhotoBytes = 8 * 1024 * 1024
const privateAddresses = new BlockList()
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 3],
]) privateAddresses.addSubnet(prefix, bits)

// Адреса из публичных примеров фотографий Радиста. У общего хранилища разрешён только бакет Радиста.
export function radistPhotoSource(value) {
  if (typeof value !== 'string' || value.length > 4096 || !value.startsWith('https://') || /[\s\\]/u.test(value)) return null
  try {
    const url = new URL(value)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.hash) return null
    // Не допускаем ни двойного декодирования, ни кодированных разделителей в пути.
    if (!/^\/[a-z\d_./~%-]+$/i.test(url.pathname) || /%(?![\da-f]{2})|%(?:00|25|2e|2f|5c)|\/\//i.test(url.pathname)) return null
    if (url.hostname === 'radist2.cdn.radist.online' ||
      (url.hostname === 'ams3.digitaloceanspaces.com' && /^\/radist2\/.+/.test(url.pathname))) return url
  } catch { /* Некорректный адрес от поставщика. */ }
  return null
}

// Проверяется именно адрес, который получит соединение, без повторного DNS-резолвинга.
const lookupPublic = (hostname, options, callback) => {
  lookup(hostname, { family: 4, all: true }).then((addresses) => {
    if (!addresses.length || addresses.some(({ address, family }) =>
      family !== 4 || !isIPv4(address) || privateAddresses.check(address))) {
      callback(new Error('radist_photo_address'))
    } else if (options.all) callback(null, addresses)
    else callback(null, addresses[0].address, 4)
  }, callback)
}

const rasterTypes = new Set(['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
function rasterType(bytes) {
  if (bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg'
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png'
  if (['GIF87a', 'GIF89a'].includes(bytes.toString('latin1', 0, 6))) return 'image/gif'
  if (bytes.toString('latin1', 0, 4) === 'RIFF' &&
    ['WEBPVP8 ', 'WEBPVP8L', 'WEBPVP8X'].includes(bytes.toString('latin1', 8, 16))) return 'image/webp'
  return null
}

async function readRaster(response) {
  const headers = response.headers
  const declared = headers['content-type']?.split(';', 1)[0].trim().toLowerCase()
  const length = headers['content-length']
  if (response.statusCode !== 200 ||
    (declared && declared !== 'application/octet-stream' && !rasterTypes.has(declared)) ||
    (headers['content-encoding'] && headers['content-encoding'] !== 'identity') ||
    (length != null && (!/^\d+$/.test(length) || Number(length) > maxRadistPhotoBytes))) return null
  const chunks = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > maxRadistPhotoBytes) return null
    chunks.push(chunk)
  }
  if (length != null && Number(length) !== size) return null
  const bytes = Buffer.concat(chunks, size)
  const type = rasterType(bytes)
  return type && (!rasterTypes.has(declared) || declared === type) ? { bytes, type } : null
}

export async function downloadRadistPhoto(value) {
  const url = radistPhotoSource(value)
  if (!url) return null
  // Не используем общий агент/прокси, не передаём ключ, сессию, referer и не следуем редиректам.
  return new Promise((resolve) => {
    get(url, {
      agent: false, family: 4, lookup: lookupPublic, signal: AbortSignal.timeout(6000),
      headers: { Accept: [...rasterTypes].join(', '), 'Accept-Encoding': 'identity' },
    }, (response) => {
      readRaster(response).catch(() => null).then((result) => {
        if (!result) response.destroy()
        resolve(result)
      })
    }).on('error', () => resolve(null))
  }).catch(() => null)
}
