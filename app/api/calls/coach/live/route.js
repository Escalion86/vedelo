import { coachError, handleCallCoach } from '@server/callCoach'
import { detachPbx, readPbx, revokePbx } from '@server/callCoachPbx'

export const runtime = 'nodejs'

const TIP_MS = 30_000
const SESSION_MS = 15 * 60_000
const UUID = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/i

// Только проверенные идентификаторы пространства и пользователя из сессии.
// Никакой истории. Удаляем данные по таймеру даже при закрытии обоих клиентов.
const sessions = new Map()

function closeSession(owner, session) {
  clearTimeout(session.tipTimer)
  clearTimeout(session.sessionTimer)
  sessions.delete(owner)
}

function updateSession(owner, session, tip) {
  clearTimeout(session.tipTimer)
  clearTimeout(session.sessionTimer)
  const now = Date.now()
  session.tip = tip
  session.tipExpiresAt = tip ? now + TIP_MS : 0
  if (tip) {
    session.tipTimer = setTimeout(() => {
      session.tip = ''
    }, TIP_MS)
    session.tipTimer.unref?.()
  }
  session.expiresAt = now + SESSION_MS
  session.sessionTimer = setTimeout(
    () => closeSession(owner, session),
    SESSION_MS
  )
  session.sessionTimer.unref?.()
  sessions.set(owner, session)
}

async function relayTip(input, settings, identity) {
  const { tenantId, userId } = identity
  if (settings.tenantId !== tenantId || settings.userId !== userId)
    return coachError(403, 'Аккаунт изменился. Откройте помощника заново')
  const scope = JSON.stringify([tenantId, userId])
  const { action, sessionId, tip, listenerId, phone, script } = input
  const badInput = () =>
    coachError(400, 'Проверьте параметры передачи подсказки')
  const fields = Object.keys(input).length
  const mobile = action === 'read' && fields === 4
  if (mobile || action === 'detach') {
    if (typeof listenerId !== 'string' || !UUID.test(listenerId))
      return badInput()
    if (action === 'detach') {
      if (fields !== 2) return badInput()
      detachPbx(identity, listenerId)
      return Response.json({ success: true })
    }
    if (
      typeof phone !== 'string' ||
      !/^\d{7,15}$/.test(phone) ||
      typeof script !== 'string' ||
      !script.trim() ||
      script.length > 4000
    )
      return badInput()
    const response = await readPbx(input, settings, identity)
    if (response) return response
  }
  if (!['read', 'start', 'publish', 'stop'].includes(action)) return badInput()
  if (
    !mobile &&
    fields !== (action === 'read' ? 1 : action === 'publish' ? 3 : 2)
  )
    return badInput()
  if (
    action !== 'read' &&
    (typeof sessionId !== 'string' || !UUID.test(sessionId))
  )
    return badInput()

  const now = Date.now()
  let session = sessions.get(scope)
  if (session && session.expiresAt <= now) {
    closeSession(scope, session)
    session = null
  }
  if (action === 'read') {
    const expiresInMs = session?.tip
      ? Math.max(0, session.tipExpiresAt - now)
      : 0
    return Response.json({
      success: true,
      ...(mobile && { source: 'web' }),
      active: Boolean(session),
      tip: expiresInMs ? session.tip : '',
      expiresInMs,
    })
  }
  if (action === 'start') {
    if (session) closeSession(scope, session)
    updateSession(scope, { sessionId }, '')
  } else {
    if (session?.sessionId !== sessionId)
      return coachError(409, 'Передача подсказок завершена. Начните заново')
    if (action === 'stop') {
      closeSession(scope, session)
    } else {
      if (typeof tip !== 'string') return badInput()
      if (tip.length > 400)
        return coachError(413, 'Сократите подсказку до 400 символов')
      updateSession(scope, session, tip.trim())
    }
  }
  return Response.json({ success: true })
}

function revokeLive(owner) {
  const scope = JSON.stringify([owner, owner])
  const session = sessions.get(scope)
  if (session) closeSession(scope, session)
  revokePbx(owner, owner)
}

export function POST(request) {
  return handleCallCoach(request, relayTip, { live: true, onRevoke: revokeLive })
}
