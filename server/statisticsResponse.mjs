import { gzip } from 'node:zlib'
import { promisify } from 'node:util'
const compress = promisify(gzip)

// Только кодирование транспорта: DTO, число строк и суммы не сокращаются.
// Сжатие асинхронно, чтобы не блокировать цикл событий большой статистикой.
export const statisticsResponse = async (payload, acceptEncoding = '') => {
  const json = JSON.stringify(payload)
  const gzipAccepted = acceptEncoding.split(',').some(part => {
    const [encoding, ...parameters] = part.trim().toLowerCase().split(';')
    const quality = parameters.find(p => p.trim().startsWith('q='))
    return encoding === 'gzip' && (!quality || Number(quality.trim().slice(2)) > 0)
  })
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store',
    Vary: 'Accept-Encoding',
  }
  if (gzipAccepted && Buffer.byteLength(json) >= 1024) {
    headers['Content-Encoding'] = 'gzip'
    return new Response(await compress(json), { status: 200, headers })
  }
  return new Response(json, { status: 200, headers })
}
