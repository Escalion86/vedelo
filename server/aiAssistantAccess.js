import { NextResponse } from 'next/server'
import getUserTariffAccess from '@server/getUserTariffAccess'
import { checkRateLimit } from '@server/rateLimit'

const WINDOW_MS = 60_000
const USER_LIMIT = 24
const TENANT_LIMIT = 120

export async function getAiAssistantAccess({ tenantId, user }) {
  const access = await getUserTariffAccess(user._id)
  const currentUser = access?.user
  // Проверка тарифа возвращает свежего пользователя. Не используем
  // прежний кабинет, если принадлежность изменилась после проверки сессии.
  if (currentUser && (currentUser.archive || String(currentUser._id) !== String(user._id) ||
    String(currentUser.tenantId || currentUser._id) !== String(tenantId))) return null
  return access
}

export async function limitAiAssistant({ tenantId, user }, responseFields = {}) {
  // Штатный счётчик добавляет IP к ключу. У лимита кабинета и пользователя
  // этот компонент намеренно постоянный: сеть/клиент не меняют бюджет.
  const req = { headers: new Headers() }
  const userLimit = await checkRateLimit({
    req, scope: 'ai_assistant_user', keyParts: [tenantId, user._id],
    limit: USER_LIMIT, windowMs: WINDOW_MS,
  })
  // Не увеличиваем общий счётчик, если пользователь уже исчерпал свой.
  const result = userLimit.ok ? await checkRateLimit({
    req, scope: 'ai_assistant_tenant', keyParts: [tenantId],
    limit: TENANT_LIMIT, windowMs: WINDOW_MS,
  }) : userLimit
  if (result.ok) return null
  return NextResponse.json({ ...responseFields, error: 'Слишком много запросов к помощнику. Попробуйте позже.' }, {
    status: 429, headers: { 'Retry-After': String(result.retryAfter), 'Cache-Control': 'private, no-store' },
  })
}
