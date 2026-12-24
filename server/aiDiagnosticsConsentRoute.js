import { NextResponse } from 'next/server'
import mongoose from 'mongoose'
import getRequestContext from '@server/getRequestContext'
import dbConnect from '@server/dbConnect'
import { mobileError, mobileSuccess } from '@server/mobile/routeHelpers'
import { changeDiagnosticConsent, diagnosticIdentity, getDiagnosticConsent } from './aiDiagnostics.mjs'

const fail = (status, message) => Object.assign(new Error(message), { status, safe: true })
const noStore = response => {
  response.headers.set('Cache-Control', 'private, no-store, max-age=0')
  response.headers.set('Vary', 'Cookie, Authorization, Origin')
  return response
}

// Ограничены и размер тела, и ожидание тела/сессии/БД. Клиент при любом
// неуспехе должен перечитать GET, а не считать изменение подтверждённым.
export async function diagnosticsConsentRoute(req, mobile = false) {
  let timer, bodyReader, active = true
  const deadline = Date.now() + 5000
  const alive = () => { if (!active || Date.now() >= deadline) throw fail(503, 'Не удалось сохранить настройки') }
  const errorResponse = error => {
    const status = error.safe ? error.status : 503
    const message = error.safe ? error.message : 'Настройки конфиденциальности временно недоступны'
    return noStore(mobile ? mobileError(status === 409 ? 'CONSENT_CONFLICT' : 'CONSENT_ERROR', message, status)
      : NextResponse.json({ error: message }, { status }))
  }
  try {
    return await Promise.race([(async () => {
      const origin = req.headers.get('origin')
      const site = req.headers.get('sec-fetch-site')
      const url = new URL(req.url)
      // Как в yandex-id/link: публичный адрес задают Host и протокол прокси,
      // а не внутренний URL Next.js. X-Forwarded-Host не используем.
      const host = req.headers.get('host') || url.host
      const protocol = req.headers.get('x-forwarded-proto') === 'https' ? 'https:' : url.protocol
      if ((origin && origin !== `${protocol}//${host}`) || (site && !['same-origin', 'none'].includes(site)))
        throw fail(403, 'Межсайтовый запрос запрещён')
      const context = await getRequestContext(req)
      alive()
      if (mobile && (context.authType !== 'mobile' || !req.headers.get('authorization')?.startsWith('Bearer ')))
        throw fail(401, 'Не авторизован')
      if (req.method === 'POST' && context.authType !== 'mobile' && !origin)
        throw fail(403, 'Не удалось проверить источник запроса')
      await dbConnect()
      alive()
      const pair = await diagnosticIdentity(mongoose.connection.db, context)
      alive()
      let body
      if (req.method === 'POST') {
        if (req.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
          throw fail(415, 'Ожидается JSON')
        const reader = req.body?.getReader()
        if (!reader) throw fail(400, 'Некорректный запрос')
        bodyReader = reader
        const chunks = []; let size = 0
        try {
          while (true) {
            const { done, value } = await reader.read()
            alive()
            if (done) break
            size += value.byteLength
            if (size > 1024) throw fail(413, 'Запрос слишком длинный')
            chunks.push(Buffer.from(value))
          }
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw fail(400, 'Некорректный запрос') }
        } finally { void reader.cancel().catch(() => {}) }
      }
      alive()
      const data = req.method === 'POST'
        ? await changeDiagnosticConsent(mongoose.connection.db, pair, body, () => { alive(); return true })
        : await getDiagnosticConsent(mongoose.connection.db, pair)
      alive()
      return noStore(mobile ? mobileSuccess(data) : NextResponse.json(data))
    })(), new Promise((_, reject) => { timer = setTimeout(() => reject(fail(503, 'Настройки конфиденциальности временно недоступны')), 5000) })])
  } catch (error) { return errorResponse(error) }
  finally { active = false; clearTimeout(timer); void bodyReader?.cancel().catch(() => {}) }
}
