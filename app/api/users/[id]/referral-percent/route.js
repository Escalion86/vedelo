import mongoose from 'mongoose'
import { billingIdentity } from '@helpers/personalTariffs.mjs'
import SiteSettings from '@models/SiteSettings'
import Users from '@models/Users'
import dbConnect from '@server/dbConnect'
import getTenantContext from '@server/getTenantContext'
import { getGlobalReferralPercent } from '@server/referralRewards'

const headers = { 'Cache-Control': 'no-store' }
const fail = (error, status) =>
  Response.json({ success: false, error }, { status, headers })

async function handle(request, { params }, write) {
  const { user, tenantId, session } = await getTenantContext()
  if (!user?._id || !tenantId) return fail('Не авторизован', 401)
  if (
    user.role !== 'dev' ||
    user.archive ||
    user.impersonation?.active ||
    session?.user?.impersonation?.active
  )
    return fail('Нет доступа', 403)

  const { id } = await params
  if (!mongoose.isObjectIdOrHexString(id))
    return fail('Некорректный пользователь', 400)

  let percentOverride
  if (write) {
    const body = await request.json().catch(() => null)
    percentOverride = body?.percentOverride
    if (
      !body ||
      Object.keys(body).length !== 1 ||
      (percentOverride !== null &&
        (!Number.isFinite(percentOverride) ||
          percentOverride < 0 ||
          percentOverride > 100 ||
          Math.round(percentOverride * 100) / 100 !== percentOverride))
    )
      return fail('Укажите процент от 0 до 100 с точностью до сотых', 400)
  }

  await dbConnect()
  // Developers can manage other workspaces. Resolve the target tenant on the server.
  const target = await Users.findOne({ _id: id, archive: { $ne: true } })
    .select('tenantId referralPercentOverride')
    .lean()
  if (!target) return fail('Пользователь не найден', 404)

  const globalPercent = await getGlobalReferralPercent({
    SiteSettingsModel: SiteSettings,
  })
  if (write) {
    const result = await Users.updateOne(
      { ...billingIdentity(target), archive: { $ne: true } },
      percentOverride === null
        ? { $unset: { referralPercentOverride: 1 } }
        : { $set: { referralPercentOverride: percentOverride } },
      { runValidators: true }
    )
    if (!result.matchedCount) return fail('Пользователь не найден', 404)
  } else {
    percentOverride = target.referralPercentOverride ?? null
  }
  return Response.json(
    { success: true, data: { globalPercent, percentOverride } },
    { headers }
  )
}

export const GET = (request, context) => handle(request, context, false)
export const PUT = (request, context) => handle(request, context, true)
